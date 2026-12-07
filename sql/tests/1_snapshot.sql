-- NFL Stock Exchange: read-only snapshot
-- Run BEFORE and AFTER the rollback test and compare the two rows.
-- Every value except taken_at (and possibly transactions_seq_last_value,
-- see the note in 2_trade_test_rollback.sql) should be identical.

select
    (select balance from public.users where id = 1)          as demo_balance,
    (select count(*) from public.holdings where user_id = 1) as demo_holdings,
    (select count(*) from public.transactions)               as transaction_count,
    (select max(id) from public.transactions)                as max_transaction_id,
    (select md5(coalesce(string_agg(t::text, '|' order by t.id), ''))
       from public.transactions t)                           as transactions_fingerprint,
    (select md5(coalesce(string_agg(h::text, '|' order by h.id), ''))
       from public.holdings h)                               as holdings_fingerprint,
    (select md5(coalesce(string_agg(u::text, '|' order by u.id), ''))
       from public.users u)                                  as users_fingerprint,
    (select count(*) from public.weekly_results)             as weekly_results_count,
    (select price from public.players where id = 1)          as lamar_price,
    (select s.last_value from pg_sequences s
      where format('%I.%I', s.schemaname, s.sequencename)
            = pg_get_serial_sequence('public.transactions', 'id'))
                                                             as transactions_seq_last_value,
    now()                                                    as taken_at;
