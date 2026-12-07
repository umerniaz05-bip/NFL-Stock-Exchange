-- =====================================================================
-- NFL Stock Exchange: ROLLBACK-ONLY test of public.apply_market_update
-- =====================================================================
-- Run AFTER migrations 001 and 002. Nothing is saved: like
-- 2_trade_test_rollback.sql, the DO block ends by raising an error that
-- carries the report, which undoes every change. The red ERROR box that
-- starts with "ROLLED BACK (nothing saved)" IS the test report.
-- Afterwards run   ROLLBACK;   on its own.
--
-- Uses fake season 2099 so it can never collide with real weeks.
-- =====================================================================

begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $test$
declare
    v_price   numeric;
    v_new     numeric;
    v_err     text;
    v_lines   text[] := '{}';
    v_n       int;
    v_pass    int;
    v_fail    int;

begin
    select price into v_price from public.players where id = 1;
    v_new := round(v_price * 1.05, 2);

    -- ---------- 1. Valid update ----------
    v_err := null;
    begin
        perform public.apply_market_update(2099, 1, 'test', now(), jsonb_build_array(jsonb_build_object(
            'player_id', 1, 'old_price', v_price, 'new_price', v_new, 'change_percent', 5.0,
            'status', 'played', 'points', 25, 'team', 'BAL', 'stats', jsonb_build_object('passing_yards', 300))));
    exception when others then v_err := sqlerrm;
    end;
    v_lines := v_lines || format('%s  1. valid week applied  [%s]',
        case when v_err is null
              and (select price from public.players where id = 1) = v_new
              and exists (select 1 from public.price_history where player_id = 1 and season = 2099 and week = 1 and price = v_new)
              and (select players_updated from public.market_updates where season = 2099 and week = 1) = 1
             then 'PASS' else 'FAIL' end, coalesce(v_err, 'price ' || v_price || ' -> ' || v_new));

    -- ---------- 2. Same week again: rejected ----------
    v_err := null;
    begin
        perform public.apply_market_update(2099, 1, 'test', now(), jsonb_build_array(jsonb_build_object(
            'player_id', 1, 'old_price', v_new, 'new_price', v_new, 'change_percent', 0, 'status', 'bye')));
    exception when others then v_err := sqlerrm;
    end;
    v_lines := v_lines || format('%s  2. duplicate week rejected  [%s]',
        case when v_err ilike '%already applied%' then 'PASS' else 'FAIL' end, coalesce(v_err, 'NOT rejected'));

    -- ---------- 3. Stale old_price: rejected, nothing from that week kept ----------
    v_err := null;
    begin
        perform public.apply_market_update(2099, 2, 'test', now(), jsonb_build_array(jsonb_build_object(
            'player_id', 1, 'old_price', v_price, 'new_price', v_price, 'change_percent', 0, 'status', 'bye')));
    exception when others then v_err := sqlerrm;
    end;
    v_lines := v_lines || format('%s  3. stale price rejected atomically  [%s]',
        case when v_err ilike '%price changed%'
              and not exists (select 1 from public.market_updates where season = 2099 and week = 2)
              and (select price from public.players where id = 1) = v_new
             then 'PASS' else 'FAIL' end, coalesce(v_err, 'NOT rejected'));

    -- ---------- 4. Swing over the cap: rejected ----------
    v_err := null;
    begin
        perform public.apply_market_update(2099, 3, 'test', now(), jsonb_build_array(jsonb_build_object(
            'player_id', 1, 'old_price', v_new, 'new_price', v_new * 2, 'change_percent', 100, 'status', 'played')));
    exception when others then v_err := sqlerrm;
    end;
    v_lines := v_lines || format('%s  4. over-cap change rejected  [%s]',
        case when v_err ilike '%over 10%' then 'PASS' else 'FAIL' end, coalesce(v_err, 'NOT rejected'));

    -- ---------- 5. Zero price: rejected ----------
    v_err := null;
    begin
        perform public.apply_market_update(2099, 4, 'test', now(), jsonb_build_array(jsonb_build_object(
            'player_id', 1, 'old_price', v_new, 'new_price', 0, 'change_percent', -10, 'status', 'played')));
    exception when others then v_err := sqlerrm;
    end;
    v_lines := v_lines || format('%s  5. non-positive price rejected  [%s]',
        case when v_err ilike '%positive%' then 'PASS' else 'FAIL' end, coalesce(v_err, 'NOT rejected'));

    -- ---------- 6. Older week after a newer one: rejected ----------
    insert into public.market_updates (season, week, source) values (2099, 9, 'test');
    v_err := null;
    begin
        perform public.apply_market_update(2099, 5, 'test', now(), jsonb_build_array(jsonb_build_object(
            'player_id', 1, 'old_price', v_new, 'new_price', v_new, 'change_percent', 0, 'status', 'bye')));
    exception when others then v_err := sqlerrm;
    end;
    v_lines := v_lines || format('%s  6. out-of-order week rejected  [%s]',
        case when v_err ilike '%older than%' then 'PASS' else 'FAIL' end, coalesce(v_err, 'NOT rejected'));

    -- ---------- 7. Permissions: only service_role may run it ----------
    v_lines := v_lines || format('%s  7. anon/authenticated cannot execute, service_role can',
        case when not has_function_privilege('anon', 'public.apply_market_update(int,int,text,timestamptz,jsonb)', 'EXECUTE')
              and not has_function_privilege('authenticated', 'public.apply_market_update(int,int,text,timestamptz,jsonb)', 'EXECUTE')
              and has_function_privilege('service_role', 'public.apply_market_update(int,int,text,timestamptz,jsonb)', 'EXECUTE')
             then 'PASS' else 'FAIL' end);

    -- ---------- 8. Migration data ----------
    select count(*) into v_n from public.players where gsis_id is not null;
    v_lines := v_lines || format('%s  8. players with NFL id: %s of 100',
        case when v_n = 100 then 'PASS' else 'FAIL' end, v_n);
    select count(*) into v_n from public.price_history where season = 2026 and week = 0;
    v_lines := v_lines || format('%s  9. starting-price rows: %s of 100',
        case when v_n = 100 then 'PASS' else 'FAIL' end, v_n);

    select count(*) filter (where l like 'PASS%'), count(*) filter (where l like 'FAIL%')
      into v_pass, v_fail from unnest(v_lines) as l;

    raise exception using message = format(
        E'ROLLED BACK (nothing saved). %s passed, %s failed.\n%s',
        v_pass, v_fail, array_to_string(v_lines, E'\n'));
end
$test$;

rollback;
