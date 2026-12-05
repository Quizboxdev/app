-- QuizBox Academic League, Phase 03 (slice I): which evidence is allowed to count (part of migration M5 in docs/academic-league/MIGRATION_REGISTER.md; the rules decided as OD-07, OD-15, OD-16, OD-17 and OD-24).
-- Adds, with NO change to any existing table, view, trigger, policy or grant, NO write to the ledger and NOTHING SEEDED but one flag:
--   * four more parameters of a scoring policy (counted_evidence, unknown_independence_before, accepted_enrolment_verification, repeat_rule), added through the three extension hooks slice H left, so the shape checks of slice H are not copied;
--   * quizbox_league.eligibility_rows(parameters, market, period, learner)   the ONE place the rule "does this answer count" is written. It returns every ledger row in scope with a reason, or none when it counts;
--   * public.league_eligibility_for        what counts for a learner in a period under the policy that applies (the learner, an administrator, or a guardian with consent);
--   * public.league_eligibility_preview    administrators: the same for ANY version, including a draft, so the effect of a change is seen before it is approved;
--   * public.league_eligibility_report     administrators: counts only, per reason and per source, for a version and an optional period.
-- Ships OFF behind flags.league_scoring_eligibility. It also needs flags.league_hierarchy, flags.league_evidence_ledger and flags.league_scoring_policy. Flag off: every function refuses with QB_FEATURE_DISABLED. Nothing scores anyone yet.
-- THE RULES (the same text is in docs/academic-league/ALGORITHM_GUIDE.md, section 11.2C). A ledger row counts when, in this order, none of these stops it:
--   1. INTEGRITY_BLOCKED       its latest status event says FLAGGED or EXCLUDED, or eligibility INELIGIBLE. A row nobody reviewed (UNREVIEWED, PENDING) is NOT blocked: review is the exception, not the entry ticket (OD-24).
--   2. SOURCE_NOT_COUNTED      its (source, evidence_quality) is not listed in counted_evidence. Default (OD-07): ASSIGNMENT with CONTROLLED, MOCK with SELF_PACED, SPONSOR with COMPETITION. Practice, challenges and inter-school do not count by default.
--   3. ASSISTED_EVIDENCE       independence is ASSISTED. Never counts, whatever the policy says.
--   4. INDEPENDENCE_UNKNOWN    independence is UNKNOWN and the answer is not dated before unknown_independence_before (a date, default none). INDEPENDENT always passes (OD-16).
--   5. ENROLMENT_NOT_ACCEPTED  the enrolment snapshot on the answer's date is not in accepted_enrolment_verification (default VERIFIED only).
--   6. LEVEL_NOT_IN_POLICY     the snapshot's level is not one of the policy's level_codes.
--   7. NO_QUESTION_FAMILY      the answer has no question in the bank, so it cannot be told apart from a repeat.
--   8. REPEAT_IN_FAMILY        a repeat. Among the rows that passed 1 to 7, one learner's answers to one question family (slice E) count ONCE: the first answered one by time (an unanswered row only if the learner never answered
--                              that family, OD-17 keeps it as a 0 in the denominator) (OD-15, repeat_rule FIRST_ELIGIBLE). The repeat is judged inside the market and the period asked for.
-- Evidence with no enrolment on its date has no market and no period, so it is outside every policy and period (the ledger summary counts it). Limits, stated plainly: tests use stand-in tables; the family rule is the question bank's
-- duplicate groups (slice E), nothing semantic; and how many answers each learner has per subject and topic is slice J, not here.
-- Rollback: supabase/rollback/league_scoring_eligibility.sql (restores the three hooks to do nothing, drops the functions and the flag).


do $chk$
begin
  if to_regprocedure('quizbox_league.policy_extension_keys()') is null or to_regprocedure('quizbox_league.policy_extension_defaults()') is null or to_regprocedure('quizbox_league.policy_extension_problems(jsonb)') is null
     or to_regprocedure('quizbox_league.policy_active_version(uuid,text,date)') is null then raise exception 'LG_SOURCE_SHAPE: apply 20261204230000_league_scoring_policy.sql first'; end if;
  if to_regclass('quizbox_league.evidence_with_family') is null then raise exception 'LG_SOURCE_SHAPE: apply 20261204180000_league_question_families.sql first'; end if;
  if to_regclass('quizbox_league.evidence_status_events') is null or to_regprocedure('quizbox_league.require_ledger_on()') is null then raise exception 'LG_SOURCE_SHAPE: apply 20261204140000_league_evidence_ledger.sql first'; end if;
end $chk$;

insert into public.platform_settings(key, value, description)
select v.key, v.value::jsonb, v.description from (values
  ('flags.league_scoring_eligibility', 'false', 'Academic League: which evidence counts toward a ranking (needs the hierarchy, ledger and scoring policy flags)')) v(key, value, description)
where not exists (select 1 from public.platform_settings p where p.key = v.key and p.scope_type = 'global');

create or replace function quizbox_league.require_eligibility_on() returns void language plpgsql stable security definer set search_path = '' as $fn$
begin
  perform quizbox_league.require_policy_on();
  perform quizbox_league.require_ledger_on();
  if not coalesce(quizbox_core.flag('flags.league_scoring_eligibility'), false) then raise exception 'QB_FEATURE_DISABLED' using errcode = '55000'; end if;
end $fn$;

create or replace function quizbox_league.require_eligibility_admin() returns void language plpgsql stable security definer set search_path = '' as $fn$
begin
  perform quizbox_league.require_eligibility_on();
  if not quizbox_league.is_admin() then raise exception 'LG_NOT_AUTHORISED' using errcode = '42501'; end if;
end $fn$;

-- ---------------------------------------------------------------------------------------------------------------------------------- the four parameters (through the hooks of slice H)
create or replace function quizbox_league.policy_extension_keys() returns text[] language sql immutable set search_path = '' as $fn$
  select array['counted_evidence', 'unknown_independence_before', 'accepted_enrolment_verification', 'repeat_rule']
$fn$;

create or replace function quizbox_league.policy_extension_defaults() returns jsonb language sql immutable set search_path = '' as $fn$
  select jsonb_build_object(
    'counted_evidence', jsonb_build_array(jsonb_build_object('source', 'ASSIGNMENT', 'quality', 'CONTROLLED'), jsonb_build_object('source', 'MOCK', 'quality', 'SELF_PACED'), jsonb_build_object('source', 'SPONSOR', 'quality', 'COMPETITION')),
    'unknown_independence_before', null,
    'accepted_enrolment_verification', jsonb_build_array('VERIFIED'),
    'repeat_rule', 'FIRST_ELIGIBLE')
$fn$;
