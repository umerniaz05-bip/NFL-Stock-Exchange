-- =====================================================================
-- NFL Stock Exchange: ROLLBACK-ONLY test of public.trade_player
-- =====================================================================
-- Nothing in this script is saved. How the rollback actually works:
--
--   1. The script opens a transaction with BEGIN and contains no COMMIT.
--   2. The DO test block deliberately ends by raising an error that
--      carries the test report. A failed statement undoes all of its own
--      changes, so every trade made during the test is discarded.
--   3. That error also ABORTS the open transaction. When the editor sends
--      the whole script as one batch, PostgreSQL skips every statement
--      after the error, so the final ROLLBACK line usually never runs.
--      The connection is left holding an aborted transaction. An aborted
--      transaction cannot save anything: later commands are refused, and
--      even a COMMIT is treated as a rollback.
--
-- In the Supabase SQL Editor the result appears as a red ERROR box that
-- starts with "ROLLED BACK (nothing saved)". That box IS the test report;
-- it is not a crash.
--
-- AFTERWARD: run this on its own, as a separate query:
--
--     ROLLBACK;
--
-- It closes any aborted transaction left open on the connection. If none
-- is open, PostgreSQL only warns "there is no transaction in progress",
-- which is harmless.
--
-- Does NOT call finish_week. Does NOT change schema or permissions.
-- The helper functions are created in pg_temp (temporary, private to
-- this session) and are discarded by the rollback.
--
-- One non-transactional side effect, by PostgreSQL design: the three
-- successful test trades take ids from the transactions id sequence (and
-- one from the holdings id sequence). Rolling back removes the rows but
-- does not rewind the sequence, so the next real transaction id will skip
-- ahead (e.g. 5 -> 9). No records change and the app never relies on
-- consecutive ids.
-- =====================================================================

begin;

set local lock_timeout = '5s';        -- don't wait forever on the FOR UPDATE lock
set local statement_timeout = '60s';

-- Current state of demo user 1 / player 1, plus a fingerprint for
-- "nothing changed" comparisons.
create function pg_temp.nfl_state(
    out balance        numeric,
    out shares         int,
    out holding_rows   int,
    out other_holdings int,
    out tx_count       bigint,
    out fingerprint    text)
language sql as $$
    select b, s, r, o, t, format('bal=%s shares=%s rows=%s other=%s tx=%s', b, s, r, o, t)
    from (select
        (select u.balance from public.users u where u.id = 1),
        (select coalesce(sum(h.shares), 0)::int from public.holdings h
          where h.user_id = 1 and h.player_id = 1),
        (select count(*)::int from public.holdings h
          where h.user_id = 1 and h.player_id = 1),
        (select count(*)::int from public.holdings h
          where h.user_id = 1 and h.player_id is distinct from 1),
        (select count(*) from public.transactions)
    ) as x(b, s, r, o, t)
$$;

-- Formats one result line.
create function pg_temp.chk(ok boolean, name text, detail text)
returns text language sql as $$
    select case when coalesce(ok, false) then 'PASS  ' else 'FAIL  ' end
           || name || '  [' || coalesce(detail, '') || ']'
$$;

do $test$
declare
    v_price     numeric;
    v_start     record;
    v_before    record;
    s           record;
    v_tx        public.transactions%rowtype;
    v_max_tx_id bigint;
    v_err       text;
    v_too_many  int;
    v_new_tx    text;
    v_lines     text[] := '{}';
    v_pass      int;
    v_fail      int;
    r           record;
begin
    -- ---------- Preconditions ----------
    select price into v_price from public.players where id = 1;
    select * into v_start from pg_temp.nfl_state();
    select coalesce(max(id), 0) into v_max_tx_id from public.transactions;

    if v_price is null then
        raise exception 'ABORTED: player 1 not found. Nothing was changed.';
    end if;
    if v_start.balance is distinct from 10000
       or v_start.holding_rows + v_start.other_holdings <> 0 then
        raise exception 'ABORTED before any trade: demo user is not at $10,000 with no holdings (%). Nothing was changed.',
            v_start.fingerprint;
    end if;

    v_lines := v_lines || format('INFO  start: %s | Lamar Jackson price=%s',
                                 v_start.fingerprint, v_price);
    v_lines := v_lines || pg_temp.chk(v_start.tx_count = 5,
        '0. existing transaction count is 5', format('found %s', v_start.tx_count));

    -- ---------- 1. Buy 2 ----------
    v_err := null;
    begin
        perform public.trade_player(p_player_id => 1, p_shares => 2, p_action => 'buy');
    exception when others then v_err := sqlerrm;
    end;
    select * into s from pg_temp.nfl_state();
    select * into v_tx from public.transactions where id > v_max_tx_id order by id desc limit 1;

    v_lines := v_lines || pg_temp.chk(v_err is null, '1. buy 2: accepted',
        coalesce('error: ' || v_err, 'no error'));
    v_lines := v_lines || pg_temp.chk(s.balance = v_start.balance - 2 * v_price, '1. buy 2: balance',
        format('expected %s, got %s', v_start.balance - 2 * v_price, s.balance));
    v_lines := v_lines || pg_temp.chk(s.holding_rows = 1 and s.shares = 2 and s.other_holdings = 0,
        '1. buy 2: one holding row with 2 shares',
        format('rows=%s shares=%s other=%s', s.holding_rows, s.shares, s.other_holdings));
    v_lines := v_lines || pg_temp.chk(
        s.tx_count = v_start.tx_count + 1 and v_tx.user_id = 1 and v_tx.player_id = 1
        and lower(v_tx.type) = 'buy' and v_tx.shares = 2 and v_tx.price = v_price,
        '1. buy 2: transaction recorded at current price',
        format('tx_count=%s row=(user %s, player %s, %s, %s sh @ %s)',
               s.tx_count, v_tx.user_id, v_tx.player_id, v_tx.type, v_tx.shares, v_tx.price));

    -- ---------- 2. Sell 3 while owning 2 (insufficient shares) ----------
    select * into v_before from pg_temp.nfl_state();
    v_err := null;
    begin
        perform public.trade_player(p_player_id => 1, p_shares => 3, p_action => 'sell');
    exception when others then v_err := sqlerrm;
    end;
    select * into s from pg_temp.nfl_state();
    v_lines := v_lines || pg_temp.chk(v_err ilike '%Not enough shares%',
        '2. sell 3 of 2 owned: rejected with "Not enough shares"',
        coalesce('error: ' || v_err, 'NOT rejected'));
    v_lines := v_lines || pg_temp.chk(s.fingerprint = v_before.fingerprint,
        '2. sell 3 of 2 owned: no balance/holding/transaction change',
        format('before %s | after %s', v_before.fingerprint, s.fingerprint));

    -- ---------- 3. Sell 1 ----------
    v_err := null;
    begin
        perform public.trade_player(p_player_id => 1, p_shares => 1, p_action => 'sell');
    exception when others then v_err := sqlerrm;
    end;
    select * into s from pg_temp.nfl_state();
    select * into v_tx from public.transactions where id > v_max_tx_id order by id desc limit 1;

    v_lines := v_lines || pg_temp.chk(v_err is null, '3. sell 1: accepted',
        coalesce('error: ' || v_err, 'no error'));
    v_lines := v_lines || pg_temp.chk(s.balance = v_start.balance - v_price, '3. sell 1: balance',
        format('expected %s, got %s', v_start.balance - v_price, s.balance));
    v_lines := v_lines || pg_temp.chk(s.holding_rows = 1 and s.shares = 1,
        '3. sell 1: one holding row with 1 share',
        format('rows=%s shares=%s', s.holding_rows, s.shares));
    v_lines := v_lines || pg_temp.chk(
        s.tx_count = v_start.tx_count + 2 and lower(v_tx.type) = 'sell'
        and v_tx.shares = 1 and v_tx.price = v_price,
        '3. sell 1: transaction recorded',
        format('tx_count=%s row=(%s, %s sh @ %s)', s.tx_count, v_tx.type, v_tx.shares, v_tx.price));

    -- ---------- 4. Sell the final share ----------
    v_err := null;
    begin
        perform public.trade_player(p_player_id => 1, p_shares => 1, p_action => 'sell');
    exception when others then v_err := sqlerrm;
    end;
    select * into s from pg_temp.nfl_state();
    select * into v_tx from public.transactions where id > v_max_tx_id order by id desc limit 1;

    v_lines := v_lines || pg_temp.chk(v_err is null, '4. sell final share: accepted',
        coalesce('error: ' || v_err, 'no error'));
    v_lines := v_lines || pg_temp.chk(s.balance = v_start.balance,
        '4. sell final share: balance back to start, no phantom profit',
        format('expected %s, got %s', v_start.balance, s.balance));
    v_lines := v_lines || pg_temp.chk(s.holding_rows = 0,
        '4. sell final share: holding row removed (not left at 0 shares)',
        format('rows=%s shares=%s', s.holding_rows, s.shares));
    v_lines := v_lines || pg_temp.chk(
        s.tx_count = v_start.tx_count + 3 and lower(v_tx.type) = 'sell' and v_tx.shares = 1,
        '4. sell final share: transaction recorded',
        format('tx_count=%s row=(%s, %s sh)', s.tx_count, v_tx.type, v_tx.shares));

    -- ---------- 5. Sell 1 with 0 owned (insufficient shares) ----------
    select * into v_before from pg_temp.nfl_state();
    v_err := null;
    begin
        perform public.trade_player(p_player_id => 1, p_shares => 1, p_action => 'sell');
    exception when others then v_err := sqlerrm;
    end;
    select * into s from pg_temp.nfl_state();
    v_lines := v_lines || pg_temp.chk(v_err ilike '%Not enough shares%',
        '5. sell with 0 owned: rejected with "Not enough shares"',
        coalesce('error: ' || v_err, 'NOT rejected'));
    v_lines := v_lines || pg_temp.chk(s.fingerprint = v_before.fingerprint,
        '5. sell with 0 owned: no change, no transaction, no 0/negative holding',
        format('before %s | after %s', v_before.fingerprint, s.fingerprint));

    -- ---------- 6. Buy more than the balance allows (insufficient funds) ----------
    v_too_many := floor(v_start.balance / v_price)::int + 1;
    select * into v_before from pg_temp.nfl_state();
    v_err := null;
    begin
        perform public.trade_player(p_player_id => 1, p_shares => v_too_many, p_action => 'buy');
    exception when others then v_err := sqlerrm;
    end;
    select * into s from pg_temp.nfl_state();
    v_lines := v_lines || pg_temp.chk(v_err ilike '%Not enough money%',
        format('6. buy %s ($%s > $%s): rejected with "Not enough money"',
               v_too_many, v_too_many * v_price, v_start.balance),
        coalesce('error: ' || v_err, 'NOT rejected'));
    v_lines := v_lines || pg_temp.chk(s.fingerprint = v_before.fingerprint,
        '6. over-balance buy: no change, no transaction',
        format('before %s | after %s', v_before.fingerprint, s.fingerprint));

    -- ---------- 7-9. Invalid quantities and action ----------
    for r in
        select * from (values
            ('7. buy 0 shares',          0,  'buy'),
            ('8. buy -1 shares',         -1, 'buy'),
            ('9. invalid action "short"', 1, 'short')
        ) as t(name, qty, action)
    loop
        select * into v_before from pg_temp.nfl_state();
        v_err := null;
        begin
            perform public.trade_player(p_player_id => 1, p_shares => r.qty, p_action => r.action);
        exception when others then v_err := sqlerrm;
        end;
        select * into s from pg_temp.nfl_state();
        v_lines := v_lines || pg_temp.chk(v_err is not null and s.fingerprint = v_before.fingerprint,
            r.name || ': rejected, no change, no transaction',
            coalesce('error: ' || v_err, 'NOT rejected') || format(' | after %s', s.fingerprint));
    end loop;

    -- ---------- 10. Overall inside the transaction ----------
    select string_agg(format('%s %s@%s', lower(type), shares, price), ', ' order by id)
      into v_new_tx
      from public.transactions where id > v_max_tx_id;
    select * into s from pg_temp.nfl_state();

    v_lines := v_lines || pg_temp.chk(
        s.balance = v_start.balance and s.holding_rows = 0 and s.other_holdings = 0,
        '10. end state: $10,000 and no holdings',
        s.fingerprint);
    v_lines := v_lines || pg_temp.chk(
        v_new_tx = format('buy 2@%1$s, sell 1@%1$s, sell 1@%1$s', v_price),
        '10. exactly 3 new transactions, all from successful trades',
        coalesce(v_new_tx, 'none'));

    -- ---------- Report, then force rollback ----------
    select count(*) filter (where l like 'PASS%'), count(*) filter (where l like 'FAIL%')
      into v_pass, v_fail
      from unnest(v_lines) as l;

    raise exception using message = format(
        E'ROLLED BACK (nothing saved). %s passed, %s failed.\n%s',
        v_pass, v_fail, array_to_string(v_lines, E'\n'));
end
$test$;

rollback;
