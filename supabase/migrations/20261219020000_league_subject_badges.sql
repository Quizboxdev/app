-- QuizBox Academic League: national subject badges (Gold Q, ranked within one subject and academic level).
--
-- A stored index result holds no subject score, so subject results are now stored too:
--   * quizbox_league.subject_results   append-only, one revision per learner, subject, term and approved policy version
--   * public.league_results_compute_batch  stores them alongside the existing results when this switch is on
--   * public.league_subject_badge_options / _preview / _issue   administrators: issue the national subject badge from stored results
-- Ranking keys are the same as for every other badge: score, then total counted time, then completion date.
-- Rank and group size are worked out in the database, never accepted from the screen. Ships OFF behind flags.league_subject_badges_v1.
begin;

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

create or replace function public.league_subject_badge_options() returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
begin
  perform quizbox_league.require_subject_badges_admin();
  return coalesce((
    select jsonb_agg(jsonb_build_object('version_id', x.version_id, 'period_id', x.period_id, 'level_code', x.level_code, 'subject_id', x.subject_id, 'subject', x.subject,
             'market', x.market, 'academic_year', x.academic_year, 'term', x.term, 'policy', x.policy, 'version_no', x.version_no)
           order by x.ends_on desc, x.market, x.level_code, x.subject)
      from (
        select distinct r.policy_version_id as version_id, r.period_id, e.level_code, r.subject_node_id as subject_id, coalesce(r.subject_title, 'Subject') as subject,
               m.name as market, a.academic_year, a.term, a.ends_on, p.name as policy, v.version_no
          from quizbox_league.subject_results r
          join quizbox_league.academic_periods a on a.id = r.period_id and a.ends_on <= current_date
          join quizbox_league.scoring_policy_versions v on v.id = r.policy_version_id and v.status = 'APPROVED'
          join quizbox_league.scoring_policies p on p.id = v.policy_id
          join public.markets m on m.id = a.market_id
          join quizbox_league.learner_enrolments e on e.learner_user_id = r.learner_user_id and e.market_id = a.market_id and e.verification = 'VERIFIED'
            and e.valid_from < a.ends_on and (e.valid_to is null or e.valid_to > a.starts_on)
         where r.status = 'OFFICIAL'
      ) x), '[]'::jsonb);
end $fn$;

create or replace function quizbox_league.subject_run(p_version uuid, p_period uuid, p_level_code text, p_subject uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
declare per quizbox_league.academic_periods; d quizbox_league.badge_definitions; v_ref text; v_cohort integer; v_rows jsonb; v_print text; v_title text;
begin
  per := quizbox_league.badge_run_period(p_version, p_period, 'QMI', p_level_code, 'NATIONAL_OVERALL');
  if p_subject is null then raise exception 'LG_ARGUMENT_REQUIRED' using errcode = '22023'; end if;
  select * into d from quizbox_league.badge_definitions where scope = 'NATIONAL_SUBJECT' and status = 'APPROVED' order by definition_key limit 1;
  if d.id is null then raise exception 'LG_BADGE_DEFINITION_NOT_FOUND' using errcode = 'P0002'; end if;
  select left(coalesce(nullif(btrim(r.subject_title), ''), 'Subject'), 80) into v_title from quizbox_league.subject_results r
   where r.policy_version_id = p_version and r.period_id = p_period and r.subject_node_id = p_subject limit 1;
  v_ref := concat_ws(':', 'subject-run', p_period, p_version, btrim(p_level_code), p_subject);
  select count(*)::integer into v_cohort from quizbox_league.subject_pool(p_version, p_period, btrim(p_level_code), p_subject);
  with ranked as (
    select s.*, rank() over w::integer as rank, count(*) over (partition by s.value, s.total_seconds, s.completed_at) > 1 as shared
      from quizbox_league.subject_pool(p_version, p_period, btrim(p_level_code), p_subject) s
    window w as (order by s.value desc, s.total_seconds asc nulls last, s.completed_at asc nulls last)
  )
  select coalesce(jsonb_agg(jsonb_build_object('learner_user_id', r.learner_user_id, 'name', p.full_name, 'rank', r.rank, 'shared', r.shared,
           'credential_id', a.credential_id, 'award_status', a.verification_status) order by r.rank, p.full_name, r.learner_user_id), '[]'::jsonb),
         md5(coalesce(string_agg(r.learner_user_id::text || ':' || r.rank, ',' order by r.learner_user_id), '') || '|' || v_cohort)
    into v_rows, v_print
    from ranked r join public.profiles p on p.id = r.learner_user_id
    left join quizbox_league.badge_awards a on a.recipient_user_id = r.learner_user_id and a.definition_id = d.id and a.ranking_snapshot_ref = v_ref
   where r.rank <= d.maximum_rank and v_cohort >= d.minimum_cohort;
  return jsonb_build_object('market_id', per.market_id, 'ref', v_ref, 'subject', coalesce(v_title, 'Subject'), 'definition_key', d.definition_key, 'badge', d.label, 'material', d.material,
    'cohort', v_cohort, 'minimum_cohort', d.minimum_cohort, 'maximum_rank', d.maximum_rank, 'fingerprint', v_print, 'rows', v_rows);
end $fn$;

create or replace function public.league_subject_badge_preview(p_version uuid, p_period uuid, p_level_code text, p_subject uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
declare run jsonb;
begin
  perform quizbox_league.require_subject_badges_admin();
  run := quizbox_league.subject_run(p_version, p_period, p_level_code, p_subject);
  return (run - 'market_id' - 'ref' - 'rows') || jsonb_build_object('rows', coalesce(
    (select jsonb_agg(x.row - 'learner_user_id' order by x.n) from jsonb_array_elements(run -> 'rows') with ordinality as x(row, n)), '[]'::jsonb));
end $fn$;

create or replace function public.league_subject_badge_issue(p_version uuid, p_period uuid, p_level_code text, p_subject uuid, p_fingerprint text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $fn$
declare run jsonb; r jsonb; got jsonb; v_issued integer := 0; v_already integer := 0; v_held integer := 0;
begin
  perform quizbox_league.require_subject_badges_admin();
  perform pg_advisory_xact_lock(hashtextextended(concat_ws(':', 'subject_run', p_period, p_version, p_level_code, p_subject), 0));
  run := quizbox_league.subject_run(p_version, p_period, p_level_code, p_subject);
  if (run ->> 'cohort')::integer < (run ->> 'minimum_cohort')::integer then raise exception 'LG_BADGE_COHORT_TOO_SMALL' using errcode = '55000'; end if;
  if p_fingerprint is distinct from run ->> 'fingerprint' then raise exception 'LG_BADGE_RUN_CHANGED' using errcode = '55000'; end if;
  for r in select x from jsonb_array_elements(run -> 'rows') x loop
    if r ->> 'credential_id' is not null then v_already := v_already + 1; continue; end if;
    begin
      got := public.league_badge_issue((r ->> 'learner_user_id')::uuid, run ->> 'definition_key', (r ->> 'rank')::integer, (run ->> 'cohort')::integer, 'FINALIZED', run ->> 'ref',
        (run ->> 'market_id')::uuid, btrim(p_level_code), run ->> 'subject', p_period, p_version, null, null, null, run ->> 'subject');
      if (got ->> 'idempotent')::boolean then v_already := v_already + 1; else v_issued := v_issued + 1; end if;
    exception when object_not_in_prerequisite_state then
      if sqlerrm <> 'LG_HELD' then raise; end if;
      v_held := v_held + 1;
    end;
  end loop;
  perform quizbox_core.audit('league.subject_badges_issued', 'league_academic_period', p_period,
    jsonb_build_object('ref', run ->> 'ref', 'cohort', run -> 'cohort', 'issued', v_issued, 'already', v_already, 'held', v_held));
  return jsonb_build_object('issued', v_issued, 'already', v_already, 'held', v_held);
end $fn$;

revoke all on function quizbox_league.subject_results_store(uuid, uuid, uuid), quizbox_league.require_subject_badges_admin(), quizbox_league.subject_pool(uuid, uuid, text, uuid), quizbox_league.subject_run(uuid, uuid, text, uuid) from public, anon, authenticated;
revoke all on function public.league_results_compute_batch(uuid, uuid, uuid, text, integer), public.league_subject_badge_options(), public.league_subject_badge_preview(uuid, uuid, text, uuid), public.league_subject_badge_issue(uuid, uuid, text, uuid, text) from public, anon, authenticated;
grant execute on function public.league_results_compute_batch(uuid, uuid, uuid, text, integer), public.league_subject_badge_options(), public.league_subject_badge_preview(uuid, uuid, text, uuid), public.league_subject_badge_issue(uuid, uuid, text, uuid, text) to authenticated;

commit;
notify pgrst, 'reload schema';
