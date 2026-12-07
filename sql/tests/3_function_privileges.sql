-- NFL Stock Exchange: effective EXECUTE privileges (read-only, changes nothing)
-- has_function_privilege() reports the EFFECTIVE privilege, including
-- grants to PUBLIC and inherited role memberships.

select
    p.proname                                         as function,
    pg_get_function_identity_arguments(p.oid)         as arguments,
    case when p.prosecdef then 'SECURITY DEFINER'
         else 'SECURITY INVOKER' end                  as runs_as,
    pg_get_userbyid(p.proowner)                       as owner,
    has_function_privilege('anon',          p.oid, 'EXECUTE') as anon_can_execute,
    has_function_privilege('authenticated', p.oid, 'EXECUTE') as authenticated_can_execute,
    has_function_privilege('service_role',  p.oid, 'EXECUTE') as service_role_can_execute,
    coalesce(p.proacl::text,
             '(null = default: EXECUTE granted to PUBLIC)')   as raw_acl
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname in ('trade_player', 'finish_week')
order by p.proname;
