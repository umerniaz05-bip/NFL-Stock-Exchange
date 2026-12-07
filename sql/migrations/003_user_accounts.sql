-- =====================================================================
-- NFL Stock Exchange: migration 003 - real user accounts
-- =====================================================================
-- Run once in the Supabase SQL Editor, AFTER 001 and 002.
-- Safe to re-run.
--
-- What it does:
--   1. Links public.users (portfolios) to Supabase Auth via auth_user_id.
--   2. Creates a $10,000 portfolio automatically for every new sign-up.
--   3. Replaces trade_player(player, shares, action), which always traded
--      as demo user 1, with trade_player(auth_user_id, player, shares, action).
--      The Express server passes the id from its signed session cookie;
--      the browser never supplies it.
--   4. Replaces finish_week so it records/resets every signed-up user's
--      portfolio (not demo user 1, whose history is left untouched).
--   5. Turns on Row Level Security with "owner can read own rows" policies.
--   6. Only the server's secret key (service_role) can trade, finish weeks
--      or apply market updates. anon / authenticated users cannot.
--
-- Preserves: the demo user (id 1), its holdings, transactions and weekly
-- results, all players, prices, price history and market updates.
-- The demo user has no login, so it simply stays as historical data.
-- =====================================================================

begin;

-- ---------- 1. Link portfolios to Supabase Auth ----------
alter table public.users
    add column if not exists auth_user_id uuid unique
        references auth.users(id) on delete set null;

-- Make sure new portfolios get an id automatically, and that the id
-- counter is past the existing demo user (id 1).
do $$
declare
    v_seq text;
begin
    v_seq := pg_get_serial_sequence('public.users', 'id');
    if v_seq is null then
        create sequence if not exists public.users_id_seq owned by public.users.id;
        alter table public.users alter column id set default nextval('public.users_id_seq');
        v_seq := 'public.users_id_seq';
    end if;
    perform setval(v_seq, greatest((select coalesce(max(id), 0) from public.users), 1));
end $$;

-- ---------- 2. $10,000 portfolio for every new sign-up ----------
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
    insert into public.users (username, balance, auth_user_id)
    values (coalesce(new.email, new.id::text), 10000, new.id)
    on conflict (auth_user_id) do nothing;
    return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
    after insert on auth.users
    for each row execute function public.handle_new_user();

-- ---------- 3. Trading for the logged-in user ----------
-- Old version traded as user 1 and took no user at all.
drop function if exists public.trade_player(int, int, text);

create or replace function public.trade_player(
    p_auth_user_id uuid,
    p_player_id    int,
    p_shares       int,
    p_action       text
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    v_user_id bigint;
    v_balance numeric;
    v_price   numeric;
    v_owned   int;
    v_action  text := lower(coalesce(p_action, ''));
begin
    if p_auth_user_id is null then
        raise exception 'Not logged in';
    end if;
    if v_action not in ('buy', 'sell') then
        raise exception 'Invalid action';
    end if;
    if p_shares is null or p_shares < 1 or p_shares > 100000 then
        raise exception 'Invalid number of shares';
    end if;

    -- Lock this user's portfolio row so two trades can't race each other.
    select id, balance into v_user_id, v_balance
      from public.users
     where auth_user_id = p_auth_user_id
       for update;
    if v_user_id is null then
        raise exception 'No portfolio for this account';
    end if;

    select price into v_price from public.players where id = p_player_id;
    if v_price is null then
        raise exception 'Player not found';
    end if;

    select coalesce(sum(shares), 0) into v_owned
      from public.holdings
     where user_id = v_user_id and player_id = p_player_id;

    if v_action = 'buy' then
        if v_balance < v_price * p_shares then
            raise exception 'Not enough money';
        end if;

        update public.users set balance = balance - v_price * p_shares where id = v_user_id;

        if v_owned > 0 then
            update public.holdings set shares = shares + p_shares
             where user_id = v_user_id and player_id = p_player_id;
        else
            insert into public.holdings (user_id, player_id, shares)
            values (v_user_id, p_player_id, p_shares);
        end if;
    else
        if v_owned < p_shares then
            raise exception 'Not enough shares';
        end if;

        update public.users set balance = balance + v_price * p_shares where id = v_user_id;

        if v_owned = p_shares then
            delete from public.holdings
             where user_id = v_user_id and player_id = p_player_id;
        else
            update public.holdings set shares = shares - p_shares
             where user_id = v_user_id and player_id = p_player_id;
        end if;
    end if;

    insert into public.transactions (user_id, player_id, type, shares, price)
    values (v_user_id, p_player_id, v_action, p_shares, v_price);
end;
$$;

-- ---------- 4. Weekly portfolio reset for every participating user ----------
-- For each participating portfolio: record the week's final value
-- (cash + shares x current price) and profit/loss vs $10,000, then reset
-- to $10,000 cash with no holdings. Transactions are kept.
--
-- The original demo user (id 1) does NOT participate: its holdings, cash
-- and past weekly results (e.g. Week 14) are left exactly as they are, and
-- its results never block other users from finishing a week.
--
-- The whole call is one transaction: any error undoes every step.
-- (Dropped first because the return type may differ from the old version.)
drop function if exists public.finish_week(int, int);

create function public.finish_week(p_season int, p_week int)
returns int
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    c_demo_user constant bigint := 1;
    v_count int;
begin
    if p_season is null or p_season not between 2000 and 2100 then
        raise exception 'Invalid season: % (must be 2000-2100)', p_season;
    end if;
    if p_week is null or p_week not between 1 and 18 then
        raise exception 'Invalid week: % (must be 1-18)', p_week;
    end if;

    -- Lock every participating portfolio in id order BEFORE checking for
    -- duplicates. trade_player takes the same row lock, so trades wait for
    -- the reset, and a second finish_week waits and then sees the results.
    perform 1
       from public.users
      where id <> c_demo_user
      order by id
        for update;

    -- Duplicates: only participating users count, so the demo user's
    -- existing results never block a week.
    if exists (select 1 from public.weekly_results
                where season = p_season
                  and week_number = p_week
                  and user_id <> c_demo_user) then
        raise exception 'Week % of % was already finished', p_week, p_season;
    end if;

    insert into public.weekly_results (user_id, week_number, season, final_value, profit_loss)
    select u.id, p_week, p_season,
           u.balance + coalesce(v.invested, 0),
           u.balance + coalesce(v.invested, 0) - 10000
      from public.users u
      left join (select h.user_id, sum(h.shares * p.price) as invested
                   from public.holdings h join public.players p on p.id = h.player_id
                  group by h.user_id) v on v.user_id = u.id
     where u.id <> c_demo_user;
    get diagnostics v_count = row_count;

    delete from public.holdings where user_id <> c_demo_user;
    update public.users set balance = 10000 where id <> c_demo_user;

    return v_count;
end;
$$;

-- ---------- 5. Row Level Security ----------
-- The Express server uses the secret key (service_role), which bypasses
-- RLS, and always filters by the logged-in user. These policies are the
-- second line of defence: with a normal user token, a person can only
-- ever READ their own rows, and can't write anything directly.
alter table public.users          enable row level security;
alter table public.holdings       enable row level security;
alter table public.transactions   enable row level security;
alter table public.weekly_results enable row level security;

drop policy if exists "own portfolio"      on public.users;
drop policy if exists "own holdings"       on public.holdings;
drop policy if exists "own transactions"   on public.transactions;
drop policy if exists "own weekly results" on public.weekly_results;

create policy "own portfolio" on public.users
    for select to authenticated
    using (auth_user_id = auth.uid());

create policy "own holdings" on public.holdings
    for select to authenticated
    using (user_id in (select id from public.users where auth_user_id = auth.uid()));

create policy "own transactions" on public.transactions
    for select to authenticated
    using (user_id in (select id from public.users where auth_user_id = auth.uid()));

create policy "own weekly results" on public.weekly_results
    for select to authenticated
    using (user_id in (select id from public.users where auth_user_id = auth.uid()));

revoke insert, update, delete, truncate
    on public.users, public.holdings, public.transactions, public.weekly_results
    from anon, authenticated;
revoke all on public.users, public.holdings, public.transactions, public.weekly_results from anon;
grant select on public.users, public.holdings, public.transactions, public.weekly_results
    to authenticated;
grant select on public.users, public.holdings, public.weekly_results to service_role;

-- ---------- 6. Function permissions: server only ----------
revoke all on function public.trade_player(uuid, int, int, text) from public, anon, authenticated;
grant execute on function public.trade_player(uuid, int, int, text) to service_role;

revoke all on function public.finish_week(int, int) from public, anon, authenticated;
grant execute on function public.finish_week(int, int) to service_role;

revoke all on function public.apply_market_update(int, int, text, timestamptz, jsonb)
    from public, anon, authenticated;
grant execute on function public.apply_market_update(int, int, text, timestamptz, jsonb)
    to service_role;

revoke all on function public.handle_new_user() from public, anon, authenticated;

commit;
