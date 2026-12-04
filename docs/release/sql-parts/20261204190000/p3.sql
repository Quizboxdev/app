-- ---------------------------------------------------------------------------------------------------------------------------------- the report (counts only)
--   capture.on_now / windows / failures   is the capture on, how many windows so far, how many recording failures
--   responses_revised                     answers changed after grading, and revisions (all changes), and by how many learners
--   first_right_then_changed / first_wrong_then_changed   the first graded answer was right / wrong
--   attempts_with_revisions               attempts that hold at least one revised answer
--   ledger_labels                         ledger rows per independence label, and by source
create or replace function public.league_revision_report() returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
declare r jsonb;
begin
  perform quizbox_league.require_ledger_on();
  if not quizbox_league.is_admin() then raise exception 'LG_NOT_AUTHORISED' using errcode = '42501'; end if;
  select jsonb_build_object(
    'capture', jsonb_build_object('on_now', coalesce(quizbox_core.flag('flags.league_response_revisions'), false),
                                  'windows', (select count(*) from quizbox_league.revision_capture_windows),
                                  'first_started_at', (select min(started_at) from quizbox_league.revision_capture_windows),
                                  'failures', (select count(*) from quizbox_league.ledger_live_failures where source = 'REVISION')),
    'revised', jsonb_build_object('responses_revised', (select count(*) from quizbox_league.response_revisions),
                                  'revisions', (select coalesce(sum(revisions), 0) from quizbox_league.response_revisions),
                                  'max_revisions_one_answer', (select coalesce(max(revisions), 0) from quizbox_league.response_revisions),
                                  'first_right_then_changed', (select count(*) from quizbox_league.response_revisions where first_is_correct is true),
                                  'first_wrong_then_changed', (select count(*) from quizbox_league.response_revisions where first_is_correct is false),
                                  'attempts_with_revisions', (select count(distinct attempt_id) from quizbox_league.response_revisions)),
    'ledger_labels', jsonb_build_object(
        'all', coalesce((select jsonb_object_agg(independence, n) from (select independence, count(*) n from quizbox_league.evidence_ledger group by 1) z), '{}'::jsonb),
        'by_source', coalesce((select jsonb_object_agg(source, m) from (select source, jsonb_object_agg(independence, n) as m from (select source, independence, count(*) n from quizbox_league.evidence_ledger group by 1, 2) y group by source) z), '{}'::jsonb))
  ) into r;
  return r;
end $fn$;

revoke all on function public.league_revision_report() from public, anon, authenticated;
grant execute on function public.league_revision_report() to authenticated;


notify pgrst, 'reload schema';
