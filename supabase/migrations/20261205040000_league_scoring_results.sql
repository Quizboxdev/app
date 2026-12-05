-- QuizBox Academic League, Phase 03 (slice L): stored index results, revisions and the ranking keys (part of migration M6 in docs/academic-league/MIGRATION_REGISTER.md; the defaults are decision OD-27).
-- Adds, with NO change to any existing table, view, trigger, policy or grant, NO write to the ledger and NOTHING SEEDED but one flag:
--   * quizbox_league.index_results   ONE new private table, append-only: a result of one index for one learner in one period under one APPROVED policy version, with the policy's content hash, a hash of the inputs, the revision number and the ranking keys;
--   * public.league_results_compute  administrators: works the indices out for a period (or QGI for a baseline and a period) and stores them; the same inputs store nothing new, a changed input stores a NEW revision with a reason;
--   * public.league_results_read     administrators: the latest revision of each result, or every revision;
--   * public.league_results_order    administrators: the stored OFFICIAL results of one index in ranking order with ties shown;
--   * public.league_results_verify   administrators: recomputes every latest result and says whether it still comes out the same (the reprocessing test). Writes nothing.
-- Ships OFF behind flags.league_scoring_results. It also needs every flag slices A to K need, including flags.league_scoring_indices. Flag off: every function refuses with QB_FEATURE_DISABLED.
-- THE RULES (the same text is in docs/academic-league/ALGORITHM_GUIDE.md, section 11.9). A result is evidence of what the rules said on the day it was worked out, so:
--   1. Only an APPROVED policy version can produce a stored result, and every row names that version and its content hash (plan 8.6: a scoring policy identifier in every finalized record).
--   2. A row is never changed or deleted (a trigger refuses both; the only exception is the erasure of the learner's account, as for the ledger). A correction is a NEW revision, with a reason.
--   3. Working the same period out again with the same inputs and the same policy stores nothing (the fingerprint, the status and the value are the same; the explanatory document alone, such as a count of unrelated rows, is not a change). A different input or figure stores revision n + 1 and the administrator must say why.
--   4. The ranking keys are stored with the result: the value (higher first), the total counted time in seconds (lower first), and the date the counted set was completed (earlier first). The same blueprint for everyone means the same number of counted
--      questions, so the total orders exactly as the mean does. Equal on all three keys: a shared rank (tiebreak_order of the policy). QCOI and QGI carry no time and tie on value alone.
--   5. QGI is stored only when it has a figure (OFFICIAL). A refused or provisional growth is returned by the compute call, counted and not stored.
--   6. Only administrators read stored results. Nothing here is shown to a learner, ranked across a cohort or published: cohort rules, minimum sizes and publication are Phase 05.
-- Limits, stated plainly: tests use stand-in tables; computing a whole market is a loop over learners and its cost on real data is unmeasured; a result stored before a later bank change keeps the quota it was worked out with.
-- Rollback: supabase/rollback/league_scoring_results.sql (drops the functions, the table and the flag; the stored results go with the table, so export them first if they matter).
begin;

do $chk$
begin
  if to_regprocedure('quizbox_league.index_doc(jsonb,uuid,uuid,uuid,text)') is null or to_regprocedure('quizbox_league.index_growth_doc(jsonb,uuid,uuid,uuid,uuid)') is null
     or to_regprocedure('quizbox_league.index_fingerprint(jsonb,uuid,uuid,uuid,text)') is null or to_regprocedure('quizbox_league.require_indices_admin()') is null then
    raise exception 'LG_SOURCE_SHAPE: apply 20261205030000_league_scoring_indices.sql first';
  end if;
end $chk$;

insert into public.platform_settings(key, value, description)
select v.key, v.value::jsonb, v.description from (values
  ('flags.league_scoring_results', 'false', 'Academic League: stored index results with revisions and ranking keys (needs the hierarchy, ledger, scoring policy, eligibility, mastery and indices flags)')) v(key, value, description)
where not exists (select 1 from public.platform_settings p where p.key = v.key and p.scope_type = 'global');

create table if not exists quizbox_league.index_results (
  id uuid primary key default gen_random_uuid(),
  policy_version_id uuid not null references quizbox_league.scoring_policy_versions(id),
  content_hash text not null,
  index_code text not null check (index_code in ('QMI', 'QPI', 'QCI', 'QCOI', 'QGI')),
  market_id uuid not null references public.markets(id),
  learner_user_id uuid not null references public.profiles(id) on delete cascade,
  period_id uuid not null references quizbox_league.academic_periods(id),
  baseline_period_id uuid references quizbox_league.academic_periods(id),
  revision_no integer not null check (revision_no >= 1),
  status text not null check (status in ('OFFICIAL', 'PROVISIONAL')),
  value numeric,
  total_seconds integer check (total_seconds is null or total_seconds >= 0),
  completed_at timestamptz,
  document jsonb not null,
  input_fingerprint text not null,
  reason text check (reason is null or length(btrim(reason)) > 0),
  computed_by uuid,
  computed_at timestamptz not null default now(),
  check ((index_code = 'QGI') = (baseline_period_id is not null)),
  check (status = 'PROVISIONAL' or value is not null),
  check (index_code <> 'QGI' or status = 'OFFICIAL'),
  check ((revision_no = 1) = (reason is null))
);
create unique index if not exists index_results_revision on quizbox_league.index_results (policy_version_id, index_code, learner_user_id, period_id, coalesce(baseline_period_id, '00000000-0000-0000-0000-000000000000'::uuid), revision_no);
create index if not exists index_results_period on quizbox_league.index_results (policy_version_id, period_id, index_code);
alter table quizbox_league.index_results enable row level security;
revoke all on quizbox_league.index_results from public, anon, authenticated;

-- Nothing is edited. A delete is allowed in one case only: the learner's account (profile row) is already gone, which is the cascade (as for the ledger).
create or replace function quizbox_league.results_guard() returns trigger language plpgsql set search_path = '' as $fn$
begin
  if tg_op = 'DELETE' then
    if exists (select 1 from public.profiles p where p.id = old.learner_user_id) then raise exception 'LG_RESULT_IMMUTABLE' using errcode = '55000'; end if;
    return old;
  end if;
  raise exception 'LG_RESULT_IMMUTABLE' using errcode = '55000';
end $fn$;
drop trigger if exists index_results_guard on quizbox_league.index_results;
create trigger index_results_guard before update or delete on quizbox_league.index_results for each row execute function quizbox_league.results_guard();
create or replace function quizbox_league.results_truncate_guard() returns trigger language plpgsql set search_path = '' as $fn$
begin raise exception 'LG_RESULT_IMMUTABLE' using errcode = '55000'; end $fn$;
drop trigger if exists index_results_truncate_guard on quizbox_league.index_results;
create trigger index_results_truncate_guard before truncate on quizbox_league.index_results for each statement execute function quizbox_league.results_truncate_guard();

create or replace function quizbox_league.require_results_on() returns void language plpgsql stable security definer set search_path = '' as $fn$
begin
  perform quizbox_league.require_indices_on();
  if not coalesce(quizbox_core.flag('flags.league_scoring_results'), false) then raise exception 'QB_FEATURE_DISABLED' using errcode = '55000'; end if;
end $fn$;

create or replace function quizbox_league.require_results_admin() returns void language plpgsql stable security definer set search_path = '' as $fn$
begin
  perform quizbox_league.require_results_on();
  if not quizbox_league.is_admin() then raise exception 'LG_NOT_AUTHORISED' using errcode = '42501'; end if;
end $fn$;

-- The period, version and market checks every function below makes first. Returns the version and its policy through the two out parameters.
create or replace function quizbox_league.results_scope(p_version uuid, p_period uuid, p_baseline uuid, out v quizbox_league.scoring_policy_versions, out pol quizbox_league.scoring_policies)
language plpgsql stable security definer set search_path = '' as $fn$
declare per quizbox_league.academic_periods;
begin
  select * into v from quizbox_league.scoring_policy_versions where id = p_version;
  if not found then raise exception 'LG_POLICY_VERSION_NOT_FOUND' using errcode = 'P0002'; end if;
  select * into pol from quizbox_league.scoring_policies where id = v.policy_id;
  select * into per from quizbox_league.academic_periods where id = p_period;
  if not found then raise exception 'LG_PERIOD_NOT_FOUND' using errcode = 'P0002'; end if;
  if per.market_id <> pol.market_id then raise exception 'LG_PERIOD_MARKET' using errcode = '22023'; end if;
  if p_baseline is not null then
    select * into per from quizbox_league.academic_periods where id = p_baseline;
    if not found then raise exception 'LG_PERIOD_NOT_FOUND' using errcode = 'P0002'; end if;
    if per.market_id <> pol.market_id then raise exception 'LG_PERIOD_MARKET' using errcode = '22023'; end if;
  end if;
end $fn$;

-- ---------------------------------------------------------------------------------------------------------------------------------- compute and store
-- Works out QMI, QPI, QCI and QCOI of every learner with evidence in the period (or of one learner), or QGI between a baseline period and the period, and stores what changed.
-- Returns counts only. A changed result needs a reason; the first revision of a result needs none.
create or replace function public.league_results_compute(p_version uuid, p_period uuid, p_baseline_period uuid default null, p_learner uuid default null, p_reason text default null) returns jsonb
language plpgsql volatile security definer set search_path = '' as $fn$
declare v quizbox_league.scoring_policy_versions; pol quizbox_league.scoring_policies; sc record; merged jsonb; probs jsonb; learners uuid[]; l uuid; idx text; idxs text[]; doc jsonb; fp text; last quizbox_league.index_results;
        ins integer := 0; same integer := 0; not_stored integer := 0; by_index jsonb := '{}'::jsonb; stored boolean; base uuid := coalesce(p_baseline_period, '00000000-0000-0000-0000-000000000000'::uuid);
begin
  perform quizbox_league.require_results_admin();
  select * into sc from quizbox_league.results_scope(p_version, p_period, p_baseline_period); v := sc.v; pol := sc.pol;
  if v.status <> 'APPROVED' then raise exception 'LG_POLICY_NOT_APPROVED' using errcode = '55000'; end if;
  merged := quizbox_league.policy_defaults() || v.parameters; probs := quizbox_league.policy_shape_problems(merged);
  if jsonb_array_length(probs) > 0 then raise exception 'LG_POLICY_INVALID' using errcode = '22023'; end if;
  idxs := case when p_baseline_period is null then array['QMI', 'QPI', 'QCI', 'QCOI'] else array['QGI'] end;
  if p_learner is not null then learners := array[p_learner];
  else learners := array(select distinct x.learner_user_id from quizbox_league.evidence_ledger x where x.market_id = pol.market_id and x.period_id = p_period order by 1);
  end if;
  foreach l in array learners loop
    foreach idx in array idxs loop
      if idx = 'QGI' then
        doc := quizbox_league.index_growth_doc(merged, pol.market_id, p_baseline_period, p_period, l);
        stored := doc ->> 'status' = 'OFFICIAL';
        fp := md5(quizbox_league.index_fingerprint(merged, pol.market_id, p_baseline_period, l, 'QMI') || '#' || quizbox_league.index_fingerprint(merged, pol.market_id, p_period, l, 'QMI'));
      else
        doc := quizbox_league.index_doc(merged, pol.market_id, p_period, l, idx);
        stored := true;
        fp := quizbox_league.index_fingerprint(merged, pol.market_id, p_period, l, idx);
      end if;
      if not stored then not_stored := not_stored + 1; continue; end if;
      select * into last from quizbox_league.index_results r
       where r.policy_version_id = p_version and r.index_code = idx and r.learner_user_id = l and r.period_id = p_period and coalesce(r.baseline_period_id, '00000000-0000-0000-0000-000000000000'::uuid) = base
       order by r.revision_no desc limit 1;
      if found and last.input_fingerprint = fp and last.status = doc ->> 'status' and last.value is not distinct from (doc ->> 'value')::numeric then same := same + 1; continue; end if;
      if found and btrim(coalesce(p_reason, '')) = '' then raise exception 'LG_REASON_REQUIRED' using errcode = '22023'; end if;
      insert into quizbox_league.index_results(policy_version_id, content_hash, index_code, market_id, learner_user_id, period_id, baseline_period_id, revision_no, status, value, total_seconds, completed_at, document, input_fingerprint, reason, computed_by)
      values (p_version, v.content_hash, idx, pol.market_id, l, p_period, p_baseline_period, coalesce(last.revision_no, 0) + 1, doc ->> 'status', (doc ->> 'value')::numeric, (doc ->> 'total_seconds')::integer,
              nullif(doc ->> 'completed_at', '')::timestamptz, doc, fp, case when found then btrim(p_reason) end, auth.uid());
      ins := ins + 1;
      by_index := jsonb_set(by_index, array[idx], to_jsonb(coalesce((by_index ->> idx)::integer, 0) + 1));
    end loop;
  end loop;
  perform quizbox_core.audit('league_results_compute', 'scoring_policy_version', p_version, jsonb_build_object('period_id', p_period, 'baseline_period_id', p_baseline_period, 'learner', p_learner, 'inserted', ins, 'unchanged', same, 'not_stored', not_stored));
  return jsonb_build_object('version_id', p_version, 'content_hash', v.content_hash, 'period_id', p_period, 'baseline_period_id', p_baseline_period, 'learners', coalesce(array_length(learners, 1), 0), 'inserted', ins, 'unchanged', same, 'not_stored', not_stored, 'inserted_by_index', by_index);
end $fn$;

-- ---------------------------------------------------------------------------------------------------------------------------------- readers
-- Stored results of a version in a period: the latest revision of each (or every revision when p_history), for one learner or all, optionally one index. Oldest revision first within a result.
create or replace function public.league_results_read(p_version uuid, p_period uuid, p_learner uuid default null, p_index text default null, p_baseline_period uuid default null, p_history boolean default false) returns jsonb
language plpgsql stable security definer set search_path = '' as $fn$
begin
  perform quizbox_league.require_results_admin();
  perform 1 from quizbox_league.results_scope(p_version, p_period, p_baseline_period);
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', r.id, 'index', r.index_code, 'learner_user_id', r.learner_user_id, 'period_id', r.period_id, 'baseline_period_id', r.baseline_period_id, 'revision_no', r.revision_no,
             'status', r.status, 'value', r.value, 'total_seconds', r.total_seconds, 'completed_at', r.completed_at, 'policy_version_id', r.policy_version_id, 'content_hash', r.content_hash,
             'input_fingerprint', r.input_fingerprint, 'reason', r.reason, 'computed_at', r.computed_at, 'document', r.document) order by r.index_code, r.learner_user_id, r.revision_no)
      from quizbox_league.index_results r
     where r.policy_version_id = p_version and r.period_id = p_period and (p_learner is null or r.learner_user_id = p_learner) and (p_index is null or r.index_code = p_index)
       and coalesce(r.baseline_period_id, '00000000-0000-0000-0000-000000000000'::uuid) = coalesce(p_baseline_period, '00000000-0000-0000-0000-000000000000'::uuid)
       and (p_history or r.revision_no = (select max(r2.revision_no) from quizbox_league.index_results r2
              where r2.policy_version_id = r.policy_version_id and r2.index_code = r.index_code and r2.learner_user_id = r.learner_user_id and r2.period_id = r.period_id
                and coalesce(r2.baseline_period_id, '00000000-0000-0000-0000-000000000000'::uuid) = coalesce(r.baseline_period_id, '00000000-0000-0000-0000-000000000000'::uuid)))), '[]'::jsonb);
end $fn$;

-- The OFFICIAL stored results of one index in ranking order: value, higher first; then total counted time, lower first; then the date the counted set was completed, earlier first. Equal on all three is a shared rank.
-- Uses the latest revision of each learner. This is a view of the stored keys for administrators, not a published ranking (no cohort size rule, no publication: Phase 05).
create or replace function public.league_results_order(p_version uuid, p_period uuid, p_index text, p_baseline_period uuid default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $fn$
begin
  perform quizbox_league.require_results_admin();
  if p_index is null or p_index <> all (array['QMI', 'QPI', 'QCI', 'QCOI', 'QGI']) then raise exception 'LG_INDEX_UNKNOWN' using errcode = '22023'; end if;
  perform 1 from quizbox_league.results_scope(p_version, p_period, p_baseline_period);
  return coalesce((
    with latest as (
      select r.*, row_number() over (partition by r.learner_user_id order by r.revision_no desc) as rn
        from quizbox_league.index_results r
       where r.policy_version_id = p_version and r.period_id = p_period and r.index_code = p_index
         and coalesce(r.baseline_period_id, '00000000-0000-0000-0000-000000000000'::uuid) = coalesce(p_baseline_period, '00000000-0000-0000-0000-000000000000'::uuid)),
    o as (select l.* from latest l where l.rn = 1 and l.status = 'OFFICIAL' and l.value is not null),
    k as (select o.*, rank() over (order by o.value desc, o.total_seconds asc nulls last, o.completed_at asc nulls last) as pos,
                 count(*) over (partition by o.value, o.total_seconds, o.completed_at) as same_keys from o)
    select jsonb_agg(jsonb_build_object('rank', k.pos, 'learner_user_id', k.learner_user_id, 'value', k.value, 'total_seconds', k.total_seconds, 'completed_at', k.completed_at, 'shared', k.same_keys > 1, 'revision_no', k.revision_no)
                     order by k.pos, k.learner_user_id) from k), '[]'::jsonb);
end $fn$;

-- The reprocessing test: recomputes the latest stored result of every learner (or one) from the evidence and the version, and says whether it comes out exactly as stored. Writes nothing.
create or replace function public.league_results_verify(p_version uuid, p_period uuid, p_baseline_period uuid default null, p_learner uuid default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $fn$
declare v quizbox_league.scoring_policy_versions; pol quizbox_league.scoring_policies; sc record; merged jsonb; r record; doc jsonb; fp text; ok boolean; checked integer := 0; same integer := 0; differing jsonb := '[]'::jsonb;
begin
  perform quizbox_league.require_results_admin();
  select * into sc from quizbox_league.results_scope(p_version, p_period, p_baseline_period); v := sc.v; pol := sc.pol;
  merged := quizbox_league.policy_defaults() || v.parameters;
  for r in
    select x.* from quizbox_league.index_results x
     where x.policy_version_id = p_version and x.period_id = p_period and (p_learner is null or x.learner_user_id = p_learner)
       and coalesce(x.baseline_period_id, '00000000-0000-0000-0000-000000000000'::uuid) = coalesce(p_baseline_period, '00000000-0000-0000-0000-000000000000'::uuid)
       and x.revision_no = (select max(y.revision_no) from quizbox_league.index_results y where y.policy_version_id = x.policy_version_id and y.index_code = x.index_code and y.learner_user_id = x.learner_user_id
                              and y.period_id = x.period_id and coalesce(y.baseline_period_id, '00000000-0000-0000-0000-000000000000'::uuid) = coalesce(x.baseline_period_id, '00000000-0000-0000-0000-000000000000'::uuid))
     order by x.index_code, x.learner_user_id
  loop
    checked := checked + 1;
    if r.index_code = 'QGI' then
      doc := quizbox_league.index_growth_doc(merged, pol.market_id, r.baseline_period_id, r.period_id, r.learner_user_id);
      fp := md5(quizbox_league.index_fingerprint(merged, pol.market_id, r.baseline_period_id, r.learner_user_id, 'QMI') || '#' || quizbox_league.index_fingerprint(merged, pol.market_id, r.period_id, r.learner_user_id, 'QMI'));
    else
      doc := quizbox_league.index_doc(merged, pol.market_id, r.period_id, r.learner_user_id, r.index_code);
      fp := quizbox_league.index_fingerprint(merged, pol.market_id, r.period_id, r.learner_user_id, r.index_code);
    end if;
    ok := fp = r.input_fingerprint and v.content_hash = r.content_hash and r.status = doc ->> 'status' and r.value is not distinct from (doc ->> 'value')::numeric
          and r.total_seconds is not distinct from (doc ->> 'total_seconds')::integer and r.completed_at is not distinct from nullif(doc ->> 'completed_at', '')::timestamptz;
    if ok then same := same + 1;
    elsif jsonb_array_length(differing) < 50 then differing := differing || jsonb_build_object('index', r.index_code, 'learner_user_id', r.learner_user_id, 'revision_no', r.revision_no,
      'value_same', r.status = doc ->> 'status' and r.value is not distinct from (doc ->> 'value')::numeric, 'inputs_same', fp = r.input_fingerprint);
    end if;
  end loop;
  return jsonb_build_object('version_id', p_version, 'period_id', p_period, 'baseline_period_id', p_baseline_period, 'checked', checked, 'same', same, 'differ', checked - same, 'differing', differing);
end $fn$;

-- ---------------------------------------------------------------------------------------------------------------------------------- permissions
revoke all on function quizbox_league.results_guard(), quizbox_league.results_truncate_guard(), quizbox_league.require_results_on(), quizbox_league.require_results_admin(), quizbox_league.results_scope(uuid, uuid, uuid) from public, anon, authenticated;
revoke all on function public.league_results_compute(uuid, uuid, uuid, uuid, text), public.league_results_read(uuid, uuid, uuid, text, uuid, boolean), public.league_results_order(uuid, uuid, text, uuid), public.league_results_verify(uuid, uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.league_results_compute(uuid, uuid, uuid, uuid, text), public.league_results_read(uuid, uuid, uuid, text, uuid, boolean), public.league_results_order(uuid, uuid, text, uuid), public.league_results_verify(uuid, uuid, uuid, uuid) to authenticated;

commit;
notify pgrst, 'reload schema';
