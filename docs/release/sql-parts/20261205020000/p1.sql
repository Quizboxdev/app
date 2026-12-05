-- QuizBox Academic League, Phase 03 (slice J): the counted sample, subject mastery and the QuizBox Mastery Index, QMI (migration M6 in docs/academic-league/MIGRATION_REGISTER.md; the formula is 5A of PHASE_03_SCOPE.md, decisions OD-19, OD-20 and OD-25).
-- Adds, with NO change to any existing table, view, trigger, policy or grant, NO write to the ledger and NOTHING SEEDED but one flag:
--   * quizbox_league.mastery_nodes / mastery_structure   the system-generated blueprint (OD-19): which topics each required subject has, the quota of each topic, and how many questions the bank has for it;
--   * quizbox_league.mastery_sample                      every ledger row in scope with where it ended up: in the sample, over the topic's quota, outside the required topics, or not eligible (slice I);
--   * quizbox_league.mastery_subject_rows                per learner and subject: counted questions, accuracy, coverage, status, mastery, time; and the learner's QMI on every row;
--   * public.league_mastery_for        a learner's subject mastery and QMI for a period under the policy that applies (the learner, an administrator, or a guardian with consent);
--   * public.league_mastery_preview    administrators: the same for ANY version, a draft included, for one learner;
--   * public.league_mastery_blueprint  administrators: the topics, quotas and bank capacity of a version, and whether the bank can ever fill them;
--   * public.league_mastery_report     administrators: counts only, per subject and for QMI, for a version and an optional period.
-- Ships OFF behind flags.league_scoring_mastery. It also needs the hierarchy, ledger, scoring policy and eligibility flags. Flag off: every function refuses with QB_FEATURE_DISABLED. It scores nobody in public: nothing is stored, ranked or shown.
-- THE RULES (the same text is in docs/academic-league/ALGORITHM_GUIDE.md, section 11.2D):
--   1. Candidates. The rows slice I says count (eligibility_rows), so integrity, source, independence, enrolment, level and the first-answer-per-family rule are already applied. UNANSWERED rows are graded 0 and stay (OD-17).
--   2. Topics. A required subject's topics are the nodes of type topic below it at any depth (the rule slice H uses to guard n). A topic belongs to the NEAREST required subject above it. A ledger row belongs to the nearest topic at or above its
--      curriculum node. A row whose node is missing, outside the required subjects or above topic level is NOT_IN_A_REQUIRED_TOPIC and is never in a sample.
--   3. Quota. With n topics and sample_cap c: q = floor(c / n) and r = c - n*q. The r topics with the MOST available questions in the bank (distinct families of active, approved or validated questions, ties by topic id) get q + 1, the rest q.
--      The quota depends on the bank, never on the learner, so every learner of a subject faces the same blueprint. More topics than c gives some topics 0 (approval refuses that).
--   4. Sample. Per topic, the most recent counted rows (latest first) up to the topic's quota. The sample of a subject is at most c questions.
--   5. Two numbers always together. Accuracy A = marks awarded / marks available over the sample, times 100, at score_decimals. Coverage V = sample size / sum of quotas, times 100.
--   6. Subject mastery is A, only when V reaches coverage_threshold_pct (default 100): status OFFICIAL. Below that the subject is PROVISIONAL: A is still shown with its counts, and mastery is null. Missing evidence is never a zero.
--   7. QMI = sum over the required subjects of (weight x subject mastery) / 100, using the subject masteries as shown (rounded), then rounded to score_decimals. It is OFFICIAL only when every required subject is OFFICIAL and the weights add to 100; otherwise
--      PROVISIONAL, value null, with the subjects that are missing. Subject weights are percentages.
--   8. Time. For each sample row the server-measured gap (slice G1) is clamped again to the policy's time_floor_seconds and time_cap_seconds from the stored raw gap, so the time is a function of (evidence, policy). Rows with no time (unanswered, challenge
--      answers) are left out of the figures and disclosed (timed_answers). Total seconds and the completion date (the latest sample row) are given for the ranking keys of slice L. Time never changes a score.
-- Limits, stated plainly: tests use stand-in tables, so the real curriculum tree, the real bank and real evidence are NOT exercised; the quota depends on the bank at the time of evaluation (stored results, slice L, will record it); the topics are every topic
-- below the subject, not a per-level list (none exists yet); a subject whose bank cannot fill a topic's quota can never be OFFICIAL (the blueprint reader says so); topic figures are shown with their counts and never ranked on their own.
-- Rollback: supabase/rollback/league_subject_mastery.sql (drops the functions and the flag).


do $chk$
declare missing text;
begin
  if to_regprocedure('quizbox_league.eligibility_rows(jsonb,uuid,uuid,uuid)') is null or to_regprocedure('quizbox_league.require_eligibility_on()') is null then raise exception 'LG_SOURCE_SHAPE: apply 20261205010000_league_scoring_eligibility.sql first'; end if;
  if to_regclass('quizbox_league.question_ttf') is null then raise exception 'LG_SOURCE_SHAPE: apply 20261204220000_league_question_ttf.sql first'; end if;
  select string_agg(t.tbl || '.' || t.col, ', ') into missing
    from (values ('curriculum_nodes', 'id'), ('curriculum_nodes', 'parent_id'), ('curriculum_nodes', 'node_type'), ('curriculum_nodes', 'title'),
                 ('questions', 'id'), ('questions', 'curriculum_node_id'), ('questions', 'duplicate_group_id'), ('questions', 'status'), ('questions', 'validation_status')) t(tbl, col)
   where not exists (select 1 from information_schema.columns c where c.table_schema = 'public' and c.table_name = t.tbl and c.column_name = t.col);
  if missing is not null then raise exception 'LG_SOURCE_SHAPE: the live tables lack: %', missing; end if;
end $chk$;

insert into public.platform_settings(key, value, description)
select v.key, v.value::jsonb, v.description from (values
  ('flags.league_scoring_mastery', 'false', 'Academic League: counted sample, subject mastery and the QuizBox Mastery Index (needs the hierarchy, ledger, scoring policy and eligibility flags)')) v(key, value, description)
where not exists (select 1 from public.platform_settings p where p.key = v.key and p.scope_type = 'global');

create or replace function quizbox_league.require_mastery_on() returns void language plpgsql stable security definer set search_path = '' as $fn$
begin
  perform quizbox_league.require_eligibility_on();
  if not coalesce(quizbox_core.flag('flags.league_scoring_mastery'), false) then raise exception 'QB_FEATURE_DISABLED' using errcode = '55000'; end if;
end $fn$;

create or replace function quizbox_league.require_mastery_admin() returns void language plpgsql stable security definer set search_path = '' as $fn$
begin
  perform quizbox_league.require_mastery_on();
  if not quizbox_league.is_admin() then raise exception 'LG_NOT_AUTHORISED' using errcode = '42501'; end if;
end $fn$;
