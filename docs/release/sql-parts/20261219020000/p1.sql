-- QuizBox Academic League: national subject badges (Gold Q, ranked within one subject and academic level).
--
-- A stored index result holds no subject score, so subject results are now stored too:
--   * quizbox_league.subject_results   append-only, one revision per learner, subject, term and approved policy version
--   * public.league_results_compute_batch  stores them alongside the existing results when this switch is on
--   * public.league_subject_badge_options / _preview / _issue   administrators: issue the national subject badge from stored results
-- Ranking keys are the same as for every other badge: score, then total counted time, then completion date.
-- Rank and group size are worked out in the database, never accepted from the screen. Ships OFF behind flags.league_subject_badges_v1.


do $chk$
begin
  if to_regprocedure('public.league_results_compute_batch(uuid,uuid,uuid,text,integer)') is null then raise exception 'LG_SOURCE_SHAPE: apply 20261218010000_league_results_console.sql first'; end if;
  if to_regprocedure('quizbox_league.badge_run_pool(uuid,uuid,text,text)') is null then raise exception 'LG_SOURCE_SHAPE: apply 20261214010000_league_badge_issue_run.sql first'; end if;
end $chk$;

insert into public.platform_settings(key, value, description, scope_type)
select 'flags.league_subject_badges_v1', 'false', 'Academic League: store subject results and issue national subject badges (needs the results console and badge issuing switches)', 'global'
where not exists (select 1 from public.platform_settings where key = 'flags.league_subject_badges_v1' and scope_type = 'global');

create table if not exists quizbox_league.subject_results (
  id uuid primary key default gen_random_uuid(),
  policy_version_id uuid not null references quizbox_league.scoring_policy_versions(id),
  period_id uuid not null references quizbox_league.academic_periods(id),
  learner_user_id uuid not null references public.profiles(id) on delete cascade,
  subject_node_id uuid not null,
  subject_title text,
  revision_no integer not null check (revision_no >= 1),
  status text not null check (status in ('OFFICIAL', 'PROVISIONAL')),
  value numeric,
  total_seconds integer,
  completed_at timestamptz,
  computed_at timestamptz not null default now(),
  unique (policy_version_id, period_id, learner_user_id, subject_node_id, revision_no)
);
create index if not exists subject_results_run on quizbox_league.subject_results (policy_version_id, period_id, subject_node_id);
alter table quizbox_league.subject_results enable row level security;
revoke all on quizbox_league.subject_results from public, anon, authenticated;

create or replace function quizbox_league.subject_results_store(p_version uuid, p_period uuid, p_learner uuid) returns integer
language plpgsql volatile security definer set search_path = '' as $fn$
declare v_params jsonb; v_market uuid; v_n integer;
begin
  select v.parameters, p.market_id into v_params, v_market from quizbox_league.scoring_policy_versions v join quizbox_league.scoring_policies p on p.id = v.policy_id
   where v.id = p_version and v.status = 'APPROVED';
  if v_market is null then return 0; end if;
  insert into quizbox_league.subject_results(policy_version_id, period_id, learner_user_id, subject_node_id, subject_title, revision_no, status, value, total_seconds, completed_at)
  select p_version, p_period, p_learner, x.subject_node_id, x.subject_title, coalesce(l.revision_no, 0) + 1, x.status, x.mastery, x.total_seconds, x.completed_at
    from quizbox_league.mastery_subject_rows(v_params, v_market, p_period, p_learner) x
    left join lateral (select r.* from quizbox_league.subject_results r
                        where r.policy_version_id = p_version and r.period_id = p_period and r.learner_user_id = p_learner and r.subject_node_id = x.subject_node_id
                        order by r.revision_no desc limit 1) l on true
   where x.learner_user_id = p_learner
     and (l.id is null or l.status is distinct from x.status or l.value is distinct from x.mastery or l.total_seconds is distinct from x.total_seconds or l.completed_at is distinct from x.completed_at);
  get diagnostics v_n = row_count;
  return v_n;
end $fn$;

create or replace function public.league_results_compute_batch(p_version uuid, p_period uuid, p_after uuid default null, p_reason text default null, p_limit integer default 20)
returns jsonb language plpgsql volatile security definer set search_path = '' as $fn$
declare v_market uuid; l uuid; got jsonb; v_done integer := 0; v_ins integer := 0; v_same integer := 0; v_subjects integer := 0; v_last uuid; n integer := greatest(1, least(coalesce(p_limit, 20), 100));
        v_store boolean := coalesce(quizbox_core.flag('flags.league_subject_badges_v1'), false);
begin
  perform quizbox_league.require_results_console_admin();
  select p.market_id into v_market from quizbox_league.scoring_policy_versions v join quizbox_league.scoring_policies p on p.id = v.policy_id where v.id = p_version;
  if v_market is null then raise exception 'LG_POLICY_VERSION_NOT_FOUND' using errcode = 'P0002'; end if;
  for l in select distinct x.learner_user_id from quizbox_league.evidence_ledger x
            where x.market_id = v_market and x.period_id = p_period and (p_after is null or x.learner_user_id > p_after) order by 1 limit n loop
    got := public.league_results_compute(p_version, p_period, null, l, p_reason);
    if v_store then v_subjects := v_subjects + quizbox_league.subject_results_store(p_version, p_period, l); end if;
    v_done := v_done + 1; v_ins := v_ins + (got ->> 'inserted')::integer; v_same := v_same + (got ->> 'unchanged')::integer; v_last := l;
  end loop;
  return jsonb_build_object('learners', v_done, 'inserted', v_ins, 'unchanged', v_same, 'subject_results', v_subjects, 'next', case when v_done = n then v_last end);
end $fn$;

create or replace function quizbox_league.require_subject_badges_admin() returns void language plpgsql stable security definer set search_path = '' as $fn$
begin
  if not coalesce(quizbox_core.flag('flags.league_subject_badges_v1'), false) then raise exception 'QB_FEATURE_DISABLED' using errcode = '55000'; end if;
  perform quizbox_league.require_badge_issuing_admin();
end $fn$;

-- Verified, active learners of the level with an OFFICIAL latest result in the subject (the same people badge_run_pool accepts).
create or replace function quizbox_league.subject_pool(p_version uuid, p_period uuid, p_level_code text, p_subject uuid)
returns table (learner_user_id uuid, value numeric, total_seconds integer, completed_at timestamptz)
language sql stable security definer set search_path = '' as $fn$
  with per as (select * from quizbox_league.academic_periods a where a.id = p_period),
  enrolled as (
    select distinct e.learner_user_id
      from per join quizbox_league.learner_enrolments e on e.market_id = per.market_id and e.level_code = p_level_code and e.verification = 'VERIFIED'
        and e.valid_from < per.ends_on and (e.valid_to is null or e.valid_to > per.starts_on)
      join public.student_profiles sp on sp.user_id = e.learner_user_id and sp.status::text = 'active' and sp.erased_at is null
      left join public.learner_consent lc on lc.user_id = e.learner_user_id
     where coalesce(lc.status::text, 'not_required') <> 'withdrawn'
  ),
  latest as (
    select distinct on (r.learner_user_id) r.learner_user_id, r.status, r.value, r.total_seconds, r.completed_at
      from quizbox_league.subject_results r where r.policy_version_id = p_version and r.period_id = p_period and r.subject_node_id = p_subject
     order by r.learner_user_id, r.revision_no desc
  )
  select e.learner_user_id, l.value, l.total_seconds, l.completed_at
    from enrolled e join latest l on l.learner_user_id = e.learner_user_id and l.status = 'OFFICIAL' and l.value is not null
$fn$;
