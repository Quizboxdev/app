-- QuizBox Academic League, Phase 03 (slice M): the administrator's scoring dry run, counts only (part of migration M7 in docs/academic-league/MIGRATION_REGISTER.md; the defaults are decision OD-28).
-- Adds, with NO change to any existing table, view, trigger, policy or grant, NO new table, NO write of any kind and NOTHING SEEDED but one flag:
--   * public.league_scoring_dry_run   administrators: for a policy version (any status, a draft included) and a period, says what working the indices out WOULD do, as counts only:
--                                     how many learners come out official or provisional for each index and which subject holds them back, how many counted answers have no stored time,
--                                     what the stored-results call would insert, revise or leave alone, what QGI would do for a baseline, and whether the question bank can fill the blueprint.
-- Ships OFF behind flags.league_scoring_review. It also needs every flag slices A to L need, including flags.league_scoring_results. Flag off: the function refuses with QB_FEATURE_DISABLED.
-- THE RULES (the same text is in docs/academic-league/ALGORITHM_GUIDE.md, section 11.10).
--   1. The call is STABLE: it writes nothing, not even an audit row, and the same inputs give the same counts. A test proves that nothing changed.
--   2. Counts only. No learner id, no learner's figure and no ranking is returned, so a dry run can be shown to an administrator who must not see individual results, and it publishes nothing.
--   3. It uses the same functions as the stored-results call (slice K index documents and fingerprints), so what it predicts is what the stored-results call does. A test compares the two.
--   4. A draft or retired version may be tried; its "would store" answer then says VERSION_NOT_APPROVED, because the stored-results call refuses any version that is not approved.
--   5. p_limit looks at a fixed sample of learners (ordered by a hash of the learner id, so the same sample every time) to keep the cost of a first look small; the result says how many learners there are and how many were looked at.
-- Limits, stated plainly: tests use stand-in tables; the cost of a whole market is unmeasured (it does the work of the stored-results call for every learner, so use p_limit on Preview first); nothing here is shown to a learner.
-- Rollback: supabase/rollback/league_scoring_review.sql (drops the function and the flag; nothing else was added).


do $chk$
begin
  if to_regprocedure('quizbox_league.require_results_admin()') is null or to_regprocedure('quizbox_league.results_scope(uuid,uuid,uuid)') is null
     or to_regprocedure('quizbox_league.index_doc(jsonb,uuid,uuid,uuid,text)') is null or to_regprocedure('quizbox_league.mastery_blueprint_json(jsonb)') is null then
    raise exception 'LG_SOURCE_SHAPE: apply 20261205040000_league_scoring_results.sql first';
  end if;
end $chk$;

insert into public.platform_settings(key, value, description)
select v.key, v.value::jsonb, v.description from (values
  ('flags.league_scoring_review', 'false', 'Academic League: the administrator scoring dry run, counts only (needs the hierarchy, ledger, scoring policy, eligibility, mastery, indices and stored results flags)')) v(key, value, description)
where not exists (select 1 from public.platform_settings p where p.key = v.key and p.scope_type = 'global');

create or replace function quizbox_league.require_review_admin() returns void language plpgsql stable security definer set search_path = '' as $fn$
begin
  perform quizbox_league.require_results_on();
  if not coalesce(quizbox_core.flag('flags.league_scoring_review'), false) then raise exception 'QB_FEATURE_DISABLED' using errcode = '55000'; end if;
  if not quizbox_league.is_admin() then raise exception 'LG_NOT_AUTHORISED' using errcode = '42501'; end if;
end $fn$;
