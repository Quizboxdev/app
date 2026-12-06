-- QuizBox Academic League, Phase 04 (slice O): evidence sufficiency and coverage per curriculum node (the eighth part of migration M6 in docs/academic-league/MIGRATION_REGISTER.md; the defaults are decision OD-29, proposed in docs/academic-league/PHASE_04_SCOPE.md).
-- Adds, with NO change to any existing table, view, trigger, policy, function or grant, and NOTHING SEEDED but one flag:
--   * quizbox_league.curriculum_thresholds       one new private APPEND-ONLY table: versions of the thresholds that say when a node has enough evidence (kept apart from the scoring policy, so no stored result and no fingerprint can change).
--   * public.league_curriculum_thresholds_set    administrators: append a new version of the thresholds for a market, with a reason. Public.league_curriculum_thresholds_get reads the version that applies on a date (or the defaults).
--   * public.league_curriculum_sufficiency       administrators: for a policy version, a learner and a period, one level of the curriculum like the drill-down (slice N), each node with its STATE and the evidence behind it, and,
--                                                for a node, its COVERAGE: how many of the learning indicators below it are verified, developing or without enough evidence.
-- Ships OFF behind flags.league_curriculum_sufficiency. It also needs flags.league_curriculum_drilldown and every flag slice N needs. Flag off: the functions refuse with QB_FEATURE_DISABLED.
-- THE RULES (the same text is in docs/academic-league/ALGORITHM_GUIDE.md, section 11.2I).
--   1. A node's evidence is the ELIGIBLE answers (slice I: first answer of a question family only, no assisted answer) on the node and on every node below it. It is NOT limited to the QMI sample: an answer over a topic's quota still counts here.
--   2. State. INSUFFICIENT_EVIDENCE when there are fewer distinct questions than min_distinct_questions, or fewer distinct days than min_distinct_days, or no marks available. Otherwise VERIFIED when the accuracy (marks awarded over marks
--      available) reaches verified_accuracy_pct and the independent share of the answers reaches independent_share_pct; otherwise DEVELOPING. So ONE CORRECT ANSWER NEVER VERIFIES (the minimum number of questions cannot be set below 2), and a node with no evidence is INSUFFICIENT_EVIDENCE, never zero.
--   3. Defaults (OD-29, proposed): 3 questions, 2 days, 80 per cent, independent share 0 (not required), deficiency_accuracy_pct 50 (stored now, used by slice P). The numbers are the owner's to change: a new version is appended with a reason, never edited.
--   4. The thresholds are versioned per market: the version with the highest number among those whose effective_from is on or before the date applies; with none, the defaults apply and the answer says so. A version stores every parameter (the defaults merged in),
--      so a later change of the defaults moves nothing. Updates, deletes and truncates of the table are refused (LG_THRESHOLDS_IMMUTABLE).
--   5. Coverage counts the learning indicators at or below a node, each judged on its own evidence. With no indicator below a node the coverage says 0 indicators and the node still has its own state from its evidence.
--   6. Both reading calls are STABLE and write nothing. Only league_curriculum_thresholds_set writes (one row and one audit entry). Administrators only; nothing is shown to a learner, teacher or parent.
-- Limits, stated plainly: tests use stand-in tables; the real curriculum, bank and evidence are NOT exercised, and the numbers are proposals. No deficiency or recommendation is given yet: that is slice P.
-- Rollback: supabase/rollback/league_curriculum_sufficiency.sql (drops the functions, the table and the flag; the thresholds go with the table: copy them first).


do $chk$
begin
  if to_regprocedure('quizbox_league.require_drilldown_admin()') is null or to_regprocedure('quizbox_league.curriculum_tree(jsonb)') is null
     or to_regprocedure('quizbox_league.eligibility_rows(jsonb,uuid,uuid,uuid)') is null then
    raise exception 'LG_SOURCE_SHAPE: apply 20261205060000_league_curriculum_drilldown.sql first';
  end if;
end $chk$;

insert into public.platform_settings(key, value, description)
select v.key, v.value::jsonb, v.description from (values
  ('flags.league_curriculum_sufficiency', 'false', 'Academic League: evidence sufficiency and coverage per curriculum node, and the thresholds that define them (needs the curriculum drill-down flag and its chain)')) v(key, value, description)
where not exists (select 1 from public.platform_settings p where p.key = v.key and p.scope_type = 'global');

-- ---------------------------------------------------------------------------------------------------------------------------------- the thresholds
create table if not exists quizbox_league.curriculum_thresholds (
  id uuid primary key default gen_random_uuid(),
  market_id uuid not null references public.markets(id),
  version_no integer not null check (version_no >= 1),
  parameters jsonb not null,
  content_hash text not null,
  effective_from date not null,
  reason text not null check (length(btrim(reason)) >= 10),
  created_by uuid,
  created_at timestamptz not null default now(),
  unique (market_id, version_no)
);
alter table quizbox_league.curriculum_thresholds enable row level security;
revoke all on table quizbox_league.curriculum_thresholds from public, anon, authenticated;

create or replace function quizbox_league.curriculum_thresholds_guard() returns trigger language plpgsql set search_path = '' as $fn$
begin raise exception 'LG_THRESHOLDS_IMMUTABLE' using errcode = '55000'; end $fn$;
drop trigger if exists curriculum_thresholds_guard on quizbox_league.curriculum_thresholds;
create trigger curriculum_thresholds_guard before update or delete on quizbox_league.curriculum_thresholds for each row execute function quizbox_league.curriculum_thresholds_guard();
drop trigger if exists curriculum_thresholds_truncate_guard on quizbox_league.curriculum_thresholds;
create trigger curriculum_thresholds_truncate_guard before truncate on quizbox_league.curriculum_thresholds for each statement execute function quizbox_league.curriculum_thresholds_guard();

create or replace function quizbox_league.require_sufficiency_admin() returns void language plpgsql stable security definer set search_path = '' as $fn$
begin
  perform quizbox_league.require_drilldown_admin();
  if not coalesce(quizbox_core.flag('flags.league_curriculum_sufficiency'), false) then raise exception 'QB_FEATURE_DISABLED' using errcode = '55000'; end if;
end $fn$;

-- The defaults (OD-29, proposed). independent_share_pct 0 means the independent share is not required.
create or replace function quizbox_league.curriculum_threshold_defaults() returns jsonb language sql immutable set search_path = '' as $fn$
  select jsonb_build_object('schema_version', 1, 'min_distinct_questions', 3, 'min_distinct_days', 2, 'verified_accuracy_pct', 80, 'deficiency_accuracy_pct', 50, 'independent_share_pct', 0)
$fn$;
