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
