-- QuizBox Academic League: working out results from the application, and withdrawing a faulty question.
--
-- league_results_compute stores the results that rankings, badges and leaderboards are built from, but nothing in the application calls it,
-- and one call for a whole market would outlast a request. So:
--   * public.league_results_runs        approved policy versions and terms that have evidence, and how far each has been worked out
--   * public.league_results_compute_batch  the existing computation for the next few learners; the screen repeats until done
--   * public.league_question_impact     what withdrawing a question would touch
--   * public.league_question_withdraw   marks that question's evidence EXCLUDED (the existing integrity status), which the eligibility
--                                       rules already refuse to count. Nothing is edited or deleted. Results then need working out again,
--                                       which stores new revisions with a reason. Nobody is credited with a different answer.
-- No scoring rule changes. Ships OFF behind flags.league_results_console_v1.
begin;

do $chk$
begin
  if to_regprocedure('public.league_results_compute(uuid,uuid,uuid,uuid,text)') is null then raise exception 'LG_SOURCE_SHAPE: apply 20261205040000_league_scoring_results.sql first'; end if;
end $chk$;

insert into public.platform_settings(key, value, description, scope_type)
select 'flags.league_results_console_v1', 'false', 'Academic League: work out stored results and withdraw faulty questions from the application (needs the scoring results switches)', 'global'
where not exists (select 1 from public.platform_settings where key = 'flags.league_results_console_v1' and scope_type = 'global');

create or replace function quizbox_league.require_results_console_admin() returns void language plpgsql stable security definer set search_path = '' as $fn$
begin
  if not coalesce(quizbox_core.flag('flags.league_results_console_v1'), false) then raise exception 'QB_FEATURE_DISABLED' using errcode = '55000'; end if;
  perform quizbox_league.require_results_admin();
end $fn$;

create or replace function public.league_results_runs() returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
begin
  perform quizbox_league.require_results_console_admin();
  return coalesce((
    select jsonb_agg(jsonb_build_object('version_id', x.version_id, 'period_id', x.period_id, 'market', x.market, 'policy', x.policy, 'version_no', x.version_no,
             'academic_year', x.academic_year, 'term', x.term, 'finished', x.finished, 'learners', x.learners,
             'learners_with_results', (select count(distinct r.learner_user_id) from quizbox_league.index_results r where r.policy_version_id = x.version_id and r.period_id = x.period_id and r.baseline_period_id is null),
             'last_worked_out', (select max(r.computed_at) from quizbox_league.index_results r where r.policy_version_id = x.version_id and r.period_id = x.period_id and r.baseline_period_id is null))
           order by x.ends_on desc, x.market, x.policy, x.version_no desc)
      from (
        select v.id as version_id, a.id as period_id, m.name as market, p.name as policy, v.version_no, a.academic_year, a.term, a.ends_on, a.ends_on <= current_date as finished, e.learners
          from quizbox_league.scoring_policy_versions v
          join quizbox_league.scoring_policies p on p.id = v.policy_id
          join quizbox_league.academic_periods a on a.market_id = p.market_id
          join public.markets m on m.id = p.market_id
          join lateral (select count(distinct l.learner_user_id) as learners from quizbox_league.evidence_ledger l where l.market_id = p.market_id and l.period_id = a.id) e on e.learners > 0
         where v.status = 'APPROVED'
      ) x), '[]'::jsonb);
end $fn$;

create or replace function public.league_results_compute_batch(p_version uuid, p_period uuid, p_after uuid default null, p_reason text default null, p_limit integer default 20)
returns jsonb language plpgsql volatile security definer set search_path = '' as $fn$
declare v_market uuid; l uuid; got jsonb; v_done integer := 0; v_ins integer := 0; v_same integer := 0; v_last uuid; n integer := greatest(1, least(coalesce(p_limit, 20), 100));
begin
  perform quizbox_league.require_results_console_admin();
  select p.market_id into v_market from quizbox_league.scoring_policy_versions v join quizbox_league.scoring_policies p on p.id = v.policy_id where v.id = p_version;
  if v_market is null then raise exception 'LG_POLICY_VERSION_NOT_FOUND' using errcode = 'P0002'; end if;
  for l in select distinct x.learner_user_id from quizbox_league.evidence_ledger x
            where x.market_id = v_market and x.period_id = p_period and (p_after is null or x.learner_user_id > p_after) order by 1 limit n loop
    got := public.league_results_compute(p_version, p_period, null, l, p_reason);
    v_done := v_done + 1; v_ins := v_ins + (got ->> 'inserted')::integer; v_same := v_same + (got ->> 'unchanged')::integer; v_last := l;
  end loop;
  return jsonb_build_object('learners', v_done, 'inserted', v_ins, 'unchanged', v_same, 'next', case when v_done = n then v_last end);
end $fn$;

create or replace function quizbox_league.question_impact(p_question uuid) returns jsonb language sql stable security definer set search_path = '' as $fn$
  with rows as (
    select l.id, l.learner_user_id, l.period_id,
           coalesce((select s.integrity_status from quizbox_league.evidence_status_events s where s.ledger_id = l.id order by s.seq desc limit 1), 'UNREVIEWED') as status
      from quizbox_league.evidence_ledger l where l.question_id = p_question
  ), open_rows as (select * from rows where status <> 'EXCLUDED')
  select jsonb_build_object(
    'answers', (select count(*) from rows), 'to_withdraw', (select count(*) from open_rows), 'learners', (select count(distinct learner_user_id) from open_rows),
    'terms', coalesce((select jsonb_agg(jsonb_build_object('period_id', t.period_id, 'academic_year', a.academic_year, 'term', a.term, 'answers', t.n) order by a.starts_on)
                         from (select period_id, count(*) as n from open_rows where period_id is not null group by period_id) t join quizbox_league.academic_periods a on a.id = t.period_id), '[]'::jsonb))
$fn$;

create or replace function public.league_question_impact(p_question uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
begin
  perform quizbox_league.require_results_console_admin();
  if p_question is null then raise exception 'LG_ARGUMENT_REQUIRED' using errcode = '22023'; end if;
  return quizbox_league.question_impact(p_question);
end $fn$;

create or replace function public.league_question_withdraw(p_question uuid, p_reason text, p_expected integer) returns jsonb language plpgsql volatile security definer set search_path = '' as $fn$
declare v_impact jsonb; v_n integer;
begin
  perform quizbox_league.require_results_console_admin();
  if p_question is null then raise exception 'LG_ARGUMENT_REQUIRED' using errcode = '22023'; end if;
  if length(btrim(coalesce(p_reason, ''))) < 10 or length(p_reason) > 500 then raise exception 'LG_QUESTION_REASON_REQUIRED' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended('question_withdraw:' || p_question::text, 0));
  v_impact := quizbox_league.question_impact(p_question);
  if (v_impact ->> 'to_withdraw')::integer is distinct from p_expected then raise exception 'LG_QUESTION_IMPACT_CHANGED' using errcode = '55000'; end if;
  insert into quizbox_league.evidence_status_events(ledger_id, integrity_status, eligibility, reason, set_by)
  select l.id, 'EXCLUDED', 'INELIGIBLE', btrim(p_reason), auth.uid() from quizbox_league.evidence_ledger l
   where l.question_id = p_question
     and coalesce((select s.integrity_status from quizbox_league.evidence_status_events s where s.ledger_id = l.id order by s.seq desc limit 1), 'UNREVIEWED') <> 'EXCLUDED';
  get diagnostics v_n = row_count;
  perform quizbox_core.audit('league.question_withdrawn', 'question', p_question, jsonb_build_object('answers', v_n, 'reason', btrim(p_reason)));
  return v_impact || jsonb_build_object('withdrawn', v_n);
end $fn$;

revoke all on function quizbox_league.require_results_console_admin(), quizbox_league.question_impact(uuid) from public, anon, authenticated;
revoke all on function public.league_results_runs(), public.league_results_compute_batch(uuid, uuid, uuid, text, integer), public.league_question_impact(uuid), public.league_question_withdraw(uuid, text, integer) from public, anon, authenticated;
grant execute on function public.league_results_runs(), public.league_results_compute_batch(uuid, uuid, uuid, text, integer), public.league_question_impact(uuid), public.league_question_withdraw(uuid, text, integer) to authenticated;

commit;
notify pgrst, 'reload schema';
