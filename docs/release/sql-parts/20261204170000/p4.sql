create trigger attempt_ledger after update of status on public.attempts
  for each row when (old.status::text is distinct from 'submitted' and new.status::text = 'submitted') execute function quizbox_league.ledger_attempt_live();

-- The administrator's status (slice C) now reports both live writers and the failures by source.
create or replace function public.league_ledger_live_status() returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
declare r jsonb;
begin
  perform quizbox_league.require_ledger_on();
  if not quizbox_league.is_admin() then raise exception 'LG_NOT_AUTHORISED' using errcode = '42501'; end if;
  select jsonb_build_object(
    'live_enabled', coalesce(quizbox_core.flag('flags.league_ledger_live'), false),
    'attempts_live_enabled', coalesce(quizbox_core.flag('flags.league_ledger_live_attempts'), false),
    'failures_total', (select count(*) from quizbox_league.ledger_live_failures),
    'failures_last_7_days', (select count(*) from quizbox_league.ledger_live_failures f where f.created_at > now() - interval '7 days'),
    'failures_by_source', coalesce((select jsonb_object_agg(source, n) from (select source, count(*) n from quizbox_league.ledger_live_failures group by source) z), '{}'::jsonb),
    'last_failure_at', (select max(created_at) from quizbox_league.ledger_live_failures),
    'recent', coalesce((select jsonb_agg(jsonb_build_object('source', x.source, 'source_ref', x.source_ref, 'sqlstate', x.sqlstate, 'message', x.message, 'at', x.created_at) order by x.id desc)
                          from (select * from quizbox_league.ledger_live_failures order by id desc limit 20) x), '[]'::jsonb)) into r;
  return r;
end $fn$;

-- ---------------------------------------------------------------------------------------------------------------------------------- permissions (only the objects of this migration)
revoke all on function quizbox_league.ledger_attempt_rows(uuid), quizbox_league.ledger_attempt_live() from public, anon, authenticated;
revoke all on function quizbox_league.ledger_source_rows(), public.league_ledger_backfill_preview(), public.league_ledger_backfill_apply(boolean, integer), public.league_ledger_reconcile(), public.league_ledger_live_status() from public, anon, authenticated;
grant execute on function public.league_ledger_backfill_preview(), public.league_ledger_backfill_apply(boolean, integer), public.league_ledger_reconcile(), public.league_ledger_live_status() to authenticated;


notify pgrst, 'reload schema';
