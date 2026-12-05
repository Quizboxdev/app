-- QuizBox Academic League, Phase 03 (slice K): the practice, competitive, coverage and growth indices (part of migration M6 in docs/academic-league/MIGRATION_REGISTER.md; the defaults are decision OD-26).
-- Adds, with NO change to any existing table, view, trigger, policy or grant, NO write to the ledger and NOTHING SEEDED but one flag:
--   * two more parameters of a scoring policy (practice_evidence, competition_evidence), added through the three extension hooks of slice H, so the other parameters and their checks stay exactly as slice I left them;
--   * quizbox_league.index_doc(parameters, market, period, learner, index)   one learner's QMI, QPI, QCI or QCOI in a period, from the counted sample of slice J;
--   * quizbox_league.index_growth_doc(parameters, market, baseline period, current period, learner)   QGI, or the reason it is refused;
--   * quizbox_league.index_fingerprint(...)   a hash of exactly the inputs a result rests on (slice L stores it);
--   * public.league_indices_for / league_indices_preview   the four indices of a learner in a period (the learner, an administrator, or a guardian with consent / administrators, any version);
--   * public.league_growth_for / league_growth_preview     QGI between two periods under one policy version.
-- Ships OFF behind flags.league_scoring_indices. It also needs flags.league_hierarchy, flags.league_evidence_ledger, flags.league_scoring_policy, flags.league_scoring_eligibility and flags.league_scoring_mastery. Flag off: every function refuses with QB_FEATURE_DISABLED.
-- THE RULES (the same text is in docs/academic-league/ALGORITHM_GUIDE.md, section 11.2E). Every index is reported on its own and is NEVER merged into another (plan 8, QMI is the default academic measure):
--   1. QMI   the subject mastery and overall index of slice J, from the evidence of counted_evidence (assignments, mock exams and sponsor competitions by default).
--   2. QPI   the same formula over the evidence of practice_evidence (default PRACTICE with SELF_PACED): the same blueprint, the same first-answer-per-family rule, the same coverage threshold. It is a practice index, never an academic ranking measure.
--   3. QCI   the same formula over the evidence of competition_evidence (default SPONSOR, CHALLENGE and INTERSCHOOL, all COMPETITION). Competition evidence reaches QMI only through counted_evidence, where a policy may list it.
--   4. QCOI  the breadth of the curriculum genuinely assessed: for each required subject the coverage V of slice J (counted questions against the topic quotas, as a percentage), and overall the weights times those figures, over 100. It uses the QMI evidence and never the exposure to questions.
--   5. QGI   growth in percentage points = the QMI of the current period minus the QMI of the baseline period, under ONE policy version, only when both QMIs are OFFICIAL and the learner's counted answers are at the same single level in both periods.
--            Refused (no figure) for the same period, a baseline that does not come first, a level that differs or is mixed, or evidence missing in a period: a different grade, curriculum or set of conditions is never compared (plan 8.5).
-- Limits, stated plainly: tests use stand-in tables; the four evidence lists are policy parameters, not curriculum judgement; QPI and QCI inherit every limit of slice J (the quota follows the bank at evaluation time); QGI has no linking method across grades, so growth across a change of level is refused rather than estimated.
-- Rollback: supabase/rollback/league_scoring_indices.sql (puts the three hooks back as slice I left them, drops the functions and the flag).


do $chk$
begin
  if to_regprocedure('quizbox_league.mastery_json(jsonb,uuid,uuid,uuid)') is null or to_regprocedure('quizbox_league.mastery_subject_rows(jsonb,uuid,uuid,uuid)') is null
     or to_regprocedure('quizbox_league.require_mastery_on()') is null then raise exception 'LG_SOURCE_SHAPE: apply 20261205020000_league_subject_mastery.sql first'; end if;
  if to_regprocedure('quizbox_league.eligibility_rows(jsonb,uuid,uuid,uuid)') is null then raise exception 'LG_SOURCE_SHAPE: apply 20261205010000_league_scoring_eligibility.sql first'; end if;
end $chk$;

insert into public.platform_settings(key, value, description)
select v.key, v.value::jsonb, v.description from (values
  ('flags.league_scoring_indices', 'false', 'Academic League: the practice, competitive, coverage and growth indices (needs the hierarchy, ledger, scoring policy, eligibility and mastery flags)')) v(key, value, description)
where not exists (select 1 from public.platform_settings p where p.key = v.key and p.scope_type = 'global');

create or replace function quizbox_league.require_indices_on() returns void language plpgsql stable security definer set search_path = '' as $fn$
begin
  perform quizbox_league.require_mastery_on();
  if not coalesce(quizbox_core.flag('flags.league_scoring_indices'), false) then raise exception 'QB_FEATURE_DISABLED' using errcode = '55000'; end if;
end $fn$;

create or replace function quizbox_league.require_indices_admin() returns void language plpgsql stable security definer set search_path = '' as $fn$
begin
  perform quizbox_league.require_indices_on();
  if not quizbox_league.is_admin() then raise exception 'LG_NOT_AUTHORISED' using errcode = '42501'; end if;
end $fn$;

-- ---------------------------------------------------------------------------------------------------------------------------------- the two parameters (through the hooks of slice H)
-- A list of {source, quality} pairs, checked the way counted_evidence is: a non-empty list, each item a valid pair, no pair twice. c is the prefix of the problem codes.
create or replace function quizbox_league.evidence_list_problems(p jsonb, k text, c text) returns jsonb language plpgsql stable set search_path = '' as $fn$
declare out jsonb := '[]'::jsonb; e jsonb; ok boolean; seen text[] := '{}'; kk text;
begin
  if jsonb_typeof(p -> k) is distinct from 'array' then return jsonb_build_array(jsonb_build_object('code', c || '_NOT_A_LIST', 'field', k)); end if;
  if jsonb_array_length(p -> k) = 0 then return jsonb_build_array(jsonb_build_object('code', c || '_EMPTY', 'field', k)); end if;
  for e in select x.value from jsonb_array_elements(p -> k) x loop
    ok := jsonb_typeof(e) = 'object';
    if ok then ok := (select count(*) from jsonb_object_keys(e)) = 2 and jsonb_typeof(e -> 'source') = 'string' and jsonb_typeof(e -> 'quality') = 'string'; end if;
    if ok then ok := (e ->> 'source') = any (array['PRACTICE', 'ASSIGNMENT', 'CHALLENGE', 'SPONSOR', 'INTERSCHOOL', 'MOCK']) and (e ->> 'quality') = any (array['CONTROLLED', 'SELF_PACED', 'COMPETITION']); end if;
    if not ok then out := out || jsonb_build_object('code', c || '_ITEM', 'field', k);
    else
      kk := (e ->> 'source') || '/' || (e ->> 'quality');
      if kk = any (seen) then out := out || jsonb_build_object('code', c || '_DUPLICATE', 'field', k); end if;
      seen := seen || kk;
    end if;
  end loop;
  return out;
end $fn$;

-- ---------------------------------------------------------------------------------------------------------------------------------- the six parameters (the four of slice I, unchanged, and two more)
create or replace function quizbox_league.policy_extension_keys() returns text[] language sql immutable set search_path = '' as $fn$
  select array['counted_evidence', 'unknown_independence_before', 'accepted_enrolment_verification', 'repeat_rule', 'practice_evidence', 'competition_evidence']
$fn$;

create or replace function quizbox_league.policy_extension_defaults() returns jsonb language sql immutable set search_path = '' as $fn$
  select jsonb_build_object(
    'counted_evidence', jsonb_build_array(jsonb_build_object('source', 'ASSIGNMENT', 'quality', 'CONTROLLED'), jsonb_build_object('source', 'MOCK', 'quality', 'SELF_PACED'), jsonb_build_object('source', 'SPONSOR', 'quality', 'COMPETITION')),
    'unknown_independence_before', null,
    'accepted_enrolment_verification', jsonb_build_array('VERIFIED'),
    'repeat_rule', 'FIRST_ELIGIBLE',
    'practice_evidence', jsonb_build_array(jsonb_build_object('source', 'PRACTICE', 'quality', 'SELF_PACED')),
    'competition_evidence', jsonb_build_array(jsonb_build_object('source', 'SPONSOR', 'quality', 'COMPETITION'), jsonb_build_object('source', 'CHALLENGE', 'quality', 'COMPETITION'), jsonb_build_object('source', 'INTERSCHOOL', 'quality', 'COMPETITION')))
$fn$;
