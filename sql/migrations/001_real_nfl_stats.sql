-- =====================================================================
-- NFL Stock Exchange: migration 001 - real NFL stats + price history
-- =====================================================================
-- Run once in the Supabase SQL Editor. Safe to re-run (IF NOT EXISTS /
-- CREATE OR REPLACE / ON CONFLICT DO NOTHING).
--
-- Adds:
--   players.gsis_id          official NFL player id used by nflverse
--   price_history            one row per player per NFL week
--   market_updates           one row per applied NFL week (blocks duplicates)
--   apply_market_update(...) applies ONE week atomically
--
-- Does NOT change prices, holdings, users, transactions, trade_player or
-- finish_week. Prices only change when you run `npm run market:update`.
-- =====================================================================

begin;

-- ---------- 1. Official NFL id on players ----------
alter table public.players
    add column if not exists gsis_id text unique;

-- ---------- 2. Weekly price history ----------
create table if not exists public.price_history (
    id             bigint generated always as identity primary key,
    player_id      int     not null references public.players(id) on delete cascade,
    season         int     not null,
    week           int     not null check (week between 0 and 22),  -- 0 = starting price
    price          numeric(10, 2) not null check (price > 0),
    change_percent numeric(6, 1)  not null default 0,
    status         text    not null
        check (status in ('start', 'played', 'bye', 'no_stats', 'unmatched')),
    points         numeric(7, 2),   -- performance points; NULL when no stats
    stats          jsonb,           -- real stats from nflverse; NULL when none
    created_at     timestamptz not null default now(),
    unique (player_id, season, week)
);

create index if not exists price_history_player_idx
    on public.price_history (player_id, season, week);

-- ---------- 3. Applied weeks (one row per NFL week) ----------
create table if not exists public.market_updates (
    season            int  not null,
    week              int  not null check (week between 1 and 22),
    source            text not null,
    source_updated_at timestamptz,          -- when nflverse last rebuilt the file
    players_updated   int  not null default 0,
    applied_at        timestamptz not null default now(),
    primary key (season, week)              -- makes duplicate weeks impossible
);

-- ---------- 4. Starting prices (week 0) so every chart has a first point ----------
insert into public.price_history (player_id, season, week, price, change_percent, status)
select id, 2026, 0, price, 0, 'start'
from public.players
on conflict (player_id, season, week) do nothing;

-- ---------- 5. Apply one NFL week atomically ----------
-- p_changes is a JSON array built by scripts/update-market.js:
--   [{ "player_id": 1, "old_price": 95, "new_price": 99.75,
--      "change_percent": 5.0, "status": "played", "points": 22.5,
--      "team": "BAL", "stats": {...} }, ...]
-- The whole call is one transaction: if anything fails, nothing is saved.
create or replace function public.apply_market_update(
    p_season            int,
    p_week              int,
    p_source            text,
    p_source_updated_at timestamptz,
    p_changes           jsonb
)
returns int
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    v_last  int;
    v_count int := 0;
    c       jsonb;
begin
    if p_week is null or p_week < 1 or p_week > 22 then
        raise exception 'Invalid NFL week: %', p_week;
    end if;
    if jsonb_typeof(p_changes) <> 'array' or jsonb_array_length(p_changes) = 0 then
        raise exception 'No price changes supplied';
    end if;

    -- One market update at a time.
    lock table public.market_updates in share row exclusive mode;

    if exists (select 1 from public.market_updates
               where season = p_season and week = p_week) then
        raise exception 'Week % of % was already applied', p_week, p_season;
    end if;

    select max(week) into v_last from public.market_updates where season = p_season;
    if v_last is not null and p_week < v_last then
        raise exception 'Week % is older than the last applied week (%)', p_week, v_last;
    end if;

    insert into public.market_updates (season, week, source, source_updated_at)
    values (p_season, p_week, p_source, p_source_updated_at);

    for c in select * from jsonb_array_elements(p_changes) loop
        if (c->>'new_price')::numeric <= 0 then
            raise exception 'Price must stay positive (player %)', c->>'player_id';
        end if;
        if abs((c->>'change_percent')::numeric) > 10 then
            raise exception 'Weekly change over 10%% (player %)', c->>'player_id';
        end if;

        -- old_price check: refuse if the price changed since it was calculated
        update public.players
           set price          = (c->>'new_price')::numeric,
               change_percent = (c->>'change_percent')::numeric,
               team           = coalesce(nullif(c->>'team', ''), team)
         where id = (c->>'player_id')::int
           and price = (c->>'old_price')::numeric;

        if not found then
            raise exception 'Player % not found or price changed since calculation',
                c->>'player_id';
        end if;

        insert into public.price_history
            (player_id, season, week, price, change_percent, status, points, stats)
        values (
            (c->>'player_id')::int, p_season, p_week,
            (c->>'new_price')::numeric,
            (c->>'change_percent')::numeric,
            c->>'status',
            (c->>'points')::numeric,
            case when jsonb_typeof(c->'stats') = 'object' then c->'stats' end
        );

        v_count := v_count + 1;
    end loop;

    update public.market_updates set players_updated = v_count
     where season = p_season and week = p_week;

    return v_count;
end;
$$;

-- ---------- 6. Permissions ----------
-- Only the server's secret key (service_role) may run updates or read the
-- new tables. The public anon key gets nothing.
revoke all on function public.apply_market_update(int, int, text, timestamptz, jsonb)
    from public, anon, authenticated;
grant execute on function public.apply_market_update(int, int, text, timestamptz, jsonb)
    to service_role;

alter table public.price_history  enable row level security;
alter table public.market_updates enable row level security;
revoke all on public.price_history, public.market_updates from anon, authenticated;
grant select on public.price_history, public.market_updates to service_role;

commit;
