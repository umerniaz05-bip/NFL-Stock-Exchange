-- =====================================================================
-- NFL Stock Exchange: ROLLBACK-ONLY test of user accounts (migration 003)
-- =====================================================================
-- Run AFTER migration 003. Nothing is saved: the DO block ends by raising
-- an error carrying the report, which undoes everything (including the two
-- test sign-ups). The red ERROR box starting "ROLLED BACK (nothing saved)"
-- IS the report. Afterwards run   ROLLBACK;   on its own.
-- =====================================================================

begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $test$
declare
    a_uid    uuid := 'aaaaaaaa-0000-4000-8000-000000000001';
    b_uid    uuid := 'bbbbbbbb-0000-4000-8000-000000000002';
    a_id     bigint;
    b_id     bigint;
    v_price  numeric;
    v_err    text;
    v_n      int;
    v_m      int;
    v_lines  text[] := '{}';
    v_demo_results int;
    v_demo_holdings int;
    v_pass   int;
    v_fail   int;
    v_ret    int;
    v_before text;
    v_demo_before text;
    v_participants int;
begin
    select price into v_price from public.players where id = 1;
    select count(*) into v_demo_results  from public.weekly_results where user_id = 1;
    select count(*) into v_demo_holdings from public.holdings       where user_id = 1;

    -- ---------- 1. Sign-up creates a $10,000 portfolio ----------
    insert into auth.users (id, email) values (a_uid, 'test-a@example.com'), (b_uid, 'test-b@example.com');
    select id into a_id from public.users where auth_user_id = a_uid;
    select id into b_id from public.users where auth_user_id = b_uid;
    v_lines := v_lines || format('%s  1. sign-up creates two $10,000 portfolios  [ids %s, %s]',
        case when a_id is not null and b_id is not null and a_id <> b_id and a_id <> 1 and b_id <> 1
              and (select balance from public.users where id = a_id) = 10000
              and (select balance from public.users where id = b_id) = 10000
             then 'PASS' else 'FAIL' end, a_id, b_id);

    -- ---------- 2. User A buys; user B is unaffected ----------
    v_err := null;
    begin perform public.trade_player(a_uid, 1, 2, 'buy');
    exception when others then v_err := sqlerrm; end;
    v_lines := v_lines || format('%s  2. A buys 2: A pays, B unchanged  [A=%s B=%s %s]',
        case when v_err is null
              and (select balance from public.users where id = a_id) = 10000 - 2 * v_price
              and (select balance from public.users where id = b_id) = 10000
              and (select shares from public.holdings where user_id = a_id and player_id = 1) = 2
              and not exists (select 1 from public.holdings where user_id = b_id)
              and (select count(*) from public.transactions where user_id = a_id) = 1
             then 'PASS' else 'FAIL' end,
        (select balance from public.users where id = a_id), (select balance from public.users where id = b_id),
        coalesce(v_err, ''));

    -- ---------- 3. B cannot sell A's shares ----------
    v_err := null;
    begin perform public.trade_player(b_uid, 1, 1, 'sell');
    exception when others then v_err := sqlerrm; end;
    v_lines := v_lines || format('%s  3. B selling A''s player is rejected  [%s]',
        case when v_err ilike '%Not enough shares%'
              and (select shares from public.holdings where user_id = a_id and player_id = 1) = 2
             then 'PASS' else 'FAIL' end, coalesce(v_err, 'NOT rejected'));

    -- ---------- 4. A sells everything: back to $10,000, holding removed ----------
    v_err := null;
    begin perform public.trade_player(a_uid, 1, 2, 'sell');
    exception when others then v_err := sqlerrm; end;
    v_lines := v_lines || format('%s  4. A sells 2: balance restored, holding row removed  [%s]',
        case when v_err is null
              and (select balance from public.users where id = a_id) = 10000
              and not exists (select 1 from public.holdings where user_id = a_id)
             then 'PASS' else 'FAIL' end, coalesce(v_err, ''));

    -- ---------- 5. Over-balance buy, bad input, no/unknown user ----------
    v_n := 0;
    begin perform public.trade_player(b_uid, 1, floor(10000 / v_price)::int + 1, 'buy');
    exception when others then if sqlerrm ilike '%Not enough money%' then v_n := v_n + 1; end if; end;
    begin perform public.trade_player(b_uid, 1, 0, 'buy');
    exception when others then v_n := v_n + 1; end;
    begin perform public.trade_player(b_uid, 1, 1, 'short');
    exception when others then v_n := v_n + 1; end;
    begin perform public.trade_player(null, 1, 1, 'buy');
    exception when others then if sqlerrm ilike '%Not logged in%' then v_n := v_n + 1; end if; end;
    begin perform public.trade_player(gen_random_uuid(), 1, 1, 'buy');
    exception when others then if sqlerrm ilike '%No portfolio%' then v_n := v_n + 1; end if; end;
    v_lines := v_lines || format('%s  5. bad trades rejected (money, 0 shares, bad action, no user, unknown user): %s of 5',
        case when v_n = 5 and (select balance from public.users where id = b_id) = 10000
             then 'PASS' else 'FAIL' end, v_n);

    -- ---------- 6. RLS: a logged-in user can only read their own rows ----------
    perform public.trade_player(a_uid, 1, 1, 'buy');
    perform set_config('request.jwt.claims', json_build_object('sub', a_uid, 'role', 'authenticated')::text, true);
    execute 'set local role authenticated';
    select count(*) into v_n from public.users;
    select count(*) into v_m from public.holdings;
    execute 'reset role';
    v_lines := v_lines || format('%s  6. as A: sees 1 portfolio (own), 1 holding (own)  [users=%s holdings=%s]',
        case when v_n = 1 and v_m = 1 then 'PASS' else 'FAIL' end, v_n, v_m);

    perform set_config('request.jwt.claims', json_build_object('sub', b_uid, 'role', 'authenticated')::text, true);
    execute 'set local role authenticated';
    select count(*) into v_n from public.holdings;
    select count(*) into v_m from public.weekly_results;
    execute 'reset role';
    v_lines := v_lines || format('%s  7. as B: cannot see A''s holdings or demo results  [holdings=%s results=%s]',
        case when v_n = 0 and v_m = 0 then 'PASS' else 'FAIL' end, v_n, v_m);

    -- ---------- 8. Logged-in users cannot write directly or run admin functions ----------
    v_n := 0;
    execute 'set local role authenticated';
    begin execute format('update public.users set balance = 1000000 where id = %s', b_id);
    exception when others then v_n := v_n + 1; end;
    begin perform public.trade_player(b_uid, 1, 1, 'buy');
    exception when others then v_n := v_n + 1; end;
    begin perform public.finish_week(2099, 1);
    exception when others then v_n := v_n + 1; end;
    begin perform public.apply_market_update(2099, 1, 'x', now(), '[]'::jsonb);
    exception when others then v_n := v_n + 1; end;
    execute 'reset role';
    v_lines := v_lines || format('%s  8. authenticated blocked: edit balance, call trade/finish_week/market update: %s of 4',
        case when v_n = 4 and (select balance from public.users where id = b_id) = 10000
             then 'PASS' else 'FAIL' end, v_n);

    -- ---------- 9. Anonymous visitors cannot trade, reset or read portfolios ----------
    v_n := 0;
    execute 'set local role anon';
    begin perform public.trade_player(a_uid, 1, 1, 'buy');
    exception when others then v_n := v_n + 1; end;
    begin perform public.finish_week(2026, 14);
    exception when others then v_n := v_n + 1; end;
    begin perform count(*) from public.users;
    exception when others then v_n := v_n + 1; end;
    execute 'reset role';
    v_lines := v_lines || format('%s  9. anon blocked from trading, finish_week and reading portfolios: %s of 3',
        case when v_n = 3 then 'PASS' else 'FAIL' end, v_n);

    -- ---------- 10. Demo user preserved ----------
    v_lines := v_lines || format('%s  10. demo user 1 kept (no login, same holdings and results)',
        case when exists (select 1 from public.users where id = 1 and auth_user_id is null)
              and (select count(*) from public.weekly_results where user_id = 1) = v_demo_results
              and (select count(*) from public.holdings where user_id = 1) = v_demo_holdings
             then 'PASS' else 'FAIL' end);

    -- ===================== finish_week =====================
    -- Participants = every user except demo user 1. A now holds 1 share of player 1.
    select count(*) into v_participants from public.users where id <> 1;
    v_demo_before := (select format('bal=%s holdings=%s results=%s',
                   (select balance from public.users where id = 1),
                   (select coalesce(string_agg(player_id || 'x' || shares, ',' order by player_id), '') from public.holdings where user_id = 1),
                   (select coalesce(string_agg(season || '/' || week_number || '=' || final_value, ',' order by id), '') from public.weekly_results where user_id = 1)));
    v_before := (select format('users=%s holdings=%s results=%s',
                   (select string_agg(id || ':' || balance, ',' order by id) from public.users where id <> 1),
                   (select coalesce(string_agg(user_id || '/' || player_id || 'x' || shares, ',' order by user_id, player_id), '') from public.holdings where user_id <> 1),
                   (select count(*) from public.weekly_results where user_id <> 1)));

    -- ---------- 11. Invalid seasons and weeks are rejected, nothing changes ----------
    v_n := 0;
    begin perform public.finish_week(2026, 0);    exception when others then if sqlerrm ilike '%Invalid week%'   then v_n := v_n + 1; end if; end;
    begin perform public.finish_week(2026, 19);   exception when others then if sqlerrm ilike '%Invalid week%'   then v_n := v_n + 1; end if; end;
    begin perform public.finish_week(2026, null); exception when others then if sqlerrm ilike '%Invalid week%'   then v_n := v_n + 1; end if; end;
    begin perform public.finish_week(1999, 14);   exception when others then if sqlerrm ilike '%Invalid season%' then v_n := v_n + 1; end if; end;
    begin perform public.finish_week(2101, 14);   exception when others then if sqlerrm ilike '%Invalid season%' then v_n := v_n + 1; end if; end;
    begin perform public.finish_week(null, 14);   exception when others then if sqlerrm ilike '%Invalid season%' then v_n := v_n + 1; end if; end;
    v_lines := v_lines || format('%s  11. invalid week 0/19/null and season 1999/2101/null rejected, no change: %s of 6',
        case when v_n = 6 and v_before = (select format('users=%s holdings=%s results=%s',
                   (select string_agg(id || ':' || balance, ',' order by id) from public.users where id <> 1),
                   (select coalesce(string_agg(user_id || '/' || player_id || 'x' || shares, ',' order by user_id, player_id), '') from public.holdings where user_id <> 1),
                   (select count(*) from public.weekly_results where user_id <> 1)))
             then 'PASS' else 'FAIL' end, v_n);

    -- ---------- 12. Atomic: a failure halfway through saves nothing ----------
    -- A temporary trigger makes the holdings DELETE fail AFTER results were inserted.
    execute $f$create function public.zz_test_block_delete() returns trigger language plpgsql
               as $b$ begin raise exception 'simulated failure during reset'; end $b$$f$;
    execute 'create trigger zz_test_block_delete before delete on public.holdings
             for each row execute function public.zz_test_block_delete()';
    v_err := null;
    begin perform public.finish_week(2026, 14);
    exception when others then v_err := sqlerrm; end;
    execute 'drop trigger zz_test_block_delete on public.holdings';
    execute 'drop function public.zz_test_block_delete()';
    v_lines := v_lines || format('%s  12. failure mid-reset: no results saved, holdings and cash intact  [%s]',
        case when v_err ilike '%simulated failure%' and v_before = (select format('users=%s holdings=%s results=%s',
                   (select string_agg(id || ':' || balance, ',' order by id) from public.users where id <> 1),
                   (select coalesce(string_agg(user_id || '/' || player_id || 'x' || shares, ',' order by user_id, player_id), '') from public.holdings where user_id <> 1),
                   (select count(*) from public.weekly_results where user_id <> 1)))
             then 'PASS' else 'FAIL' end, coalesce(v_err, 'did NOT fail'));

    -- ---------- 13. Week 14 completes for real users despite demo's Week 14 result ----------
    -- Raise player 1 by $10 so A (1 share) shows a $10 profit and B shows $0.
    update public.players set price = price + 10 where id = 1;
    v_err := null;
    begin select public.finish_week(2026, 14) into v_ret;
    exception when others then v_err := sqlerrm; end;
    v_lines := v_lines || format('%s  13. Week 14 finished for %s of %s participants despite demo''s Week 14 result  [%s]',
        case when v_err is null and v_ret = v_participants
             then 'PASS' else 'FAIL' end, v_ret, v_participants, coalesce(v_err, 'ok'));

    -- ---------- 14. Multi-user isolation: each user gets their own result ----------
    v_lines := v_lines || format('%s  14. A: final 10010 profit +10, B: final 10000 profit 0, one row each  [A=%s/%s B=%s/%s]',
        case when (select count(*) from public.weekly_results where season = 2026 and week_number = 14 and user_id = a_id) = 1
              and (select count(*) from public.weekly_results where season = 2026 and week_number = 14 and user_id = b_id) = 1
              and (select final_value from public.weekly_results where season = 2026 and week_number = 14 and user_id = a_id) = 10010 and (select profit_loss from public.weekly_results where season = 2026 and week_number = 14 and user_id = a_id) = 10
              and (select final_value from public.weekly_results where season = 2026 and week_number = 14 and user_id = b_id) = 10000 and (select profit_loss from public.weekly_results where season = 2026 and week_number = 14 and user_id = b_id) = 0
             then 'PASS' else 'FAIL' end,
        (select final_value from public.weekly_results where season = 2026 and week_number = 14 and user_id = a_id), (select profit_loss from public.weekly_results where season = 2026 and week_number = 14 and user_id = a_id), (select final_value from public.weekly_results where season = 2026 and week_number = 14 and user_id = b_id), (select profit_loss from public.weekly_results where season = 2026 and week_number = 14 and user_id = b_id));

    -- ---------- 15. Participants reset; demo user completely untouched ----------
    v_lines := v_lines || format('%s  15. participants reset to $10,000 with no holdings; demo unchanged  [demo %s]',
        case when not exists (select 1 from public.users where id <> 1 and balance <> 10000)
              and not exists (select 1 from public.holdings where user_id <> 1)
              and v_demo_before = (select format('bal=%s holdings=%s results=%s',
                   (select balance from public.users where id = 1),
                   (select coalesce(string_agg(player_id || 'x' || shares, ',' order by player_id), '') from public.holdings where user_id = 1),
                   (select coalesce(string_agg(season || '/' || week_number || '=' || final_value, ',' order by id), '') from public.weekly_results where user_id = 1)))
             then 'PASS' else 'FAIL' end, v_demo_before);

    -- ---------- 16. Finishing the same week twice is rejected, nothing added ----------
    select count(*) into v_n from public.weekly_results;
    v_err := null;
    begin perform public.finish_week(2026, 14);
    exception when others then v_err := sqlerrm; end;
    v_lines := v_lines || format('%s  16. finishing Week 14 again is rejected, no new rows  [%s]',
        case when v_err ilike '%already finished%'
              and (select count(*) from public.weekly_results) = v_n
             then 'PASS' else 'FAIL' end, coalesce(v_err, 'NOT rejected'));

    select count(*) filter (where l like 'PASS%'), count(*) filter (where l like 'FAIL%')
      into v_pass, v_fail from unnest(v_lines) as l;

    raise exception using message = format(
        E'ROLLED BACK (nothing saved). %s passed, %s failed.\n%s',
        v_pass, v_fail, array_to_string(v_lines, E'\n'));
end
$test$;

rollback;
