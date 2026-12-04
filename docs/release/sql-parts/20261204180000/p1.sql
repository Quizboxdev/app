-- QuizBox Academic League, Phase 02 (slice E): question families and a repetition report (fifth part of migration M4 in docs/academic-league/MIGRATION_REGISTER.md).
-- The plan (section 7 and 8.3, Phase 02 test "repeated question families do not inflate ranked evidence") needs to know when two answers are to the same question or to an equivalent one. The ledger already holds the question
-- (question_id, no foreign key, so evidence outlives content changes). This migration adds, with NO change to any existing table, function, trigger, policy or grant, and NO write of any kind:
--   * quizbox_league.evidence_with_family   a private view: every ledger row with its question family key. It is the ONE place the rule "what is an equivalent question" is written down. Later phases read the family from it.
--   * public.league_ledger_family_report()  administrators: counts only. How much of the evidence is the same question again, or an equivalent question again, by the same learner.
-- THE RULE, for now: a question's family is its duplicate_group_id (the question bank's own grouping of copies and near copies); a question with no group is its own family. The family is read when asked, not copied into the ledger,
-- so a duplicate found later is counted from then on and the append-only ledger is never touched. Limits, stated plainly:
--   * the bank groups copies per market and per tenant (20261009100000), so two markets' copies of the same text are NOT one family here; that is the intended scope, not a gap;
--   * duplicate_group_id finds identical and near-identical wording only. Questions that test the same skill in different words are different families. Semantic equivalence is not attempted;
--   * evidence whose question is missing (challenge questions that are not linked to the bank, or a deleted question) has no family and is counted separately, never merged.
-- This slice MEASURES. It does not decide how repeated evidence is credited (first answer, best answer, a cap per family, a weight): that is a scoring-policy decision for Phase 03 (migration M5) and the owner (OD-15 in the register),
-- and the report exists so that decision can be made on real numbers.
-- Rollback: supabase/rollback/league_question_families.sql (drops the view and the function; nothing else changes).
begin;

do $chk$
declare missing text;
begin
  select string_agg(t.tbl || '.' || t.col, ', ') into missing
    from (values ('questions', 'id'), ('questions', 'duplicate_group_id')) t(tbl, col)
   where not exists (select 1 from information_schema.columns c where c.table_schema = 'public' and c.table_name = t.tbl and c.column_name = t.col);
  if missing is not null then raise exception 'LG_SOURCE_SHAPE: the live tables lack: %', missing; end if;
  if to_regclass('quizbox_league.evidence_ledger') is null then raise exception 'LG_SOURCE_SHAPE: apply 20261204140000_league_evidence_ledger.sql first'; end if;
end $chk$;

-- Every ledger row with the family of its question. family_key is null when the row has no question or its question no longer exists.
create or replace view quizbox_league.evidence_with_family as
select l.id as ledger_id, l.learner_user_id, l.source, l.occurred_at, l.question_id,
       (case when q.id is null then null else coalesce(nullif(btrim(q.duplicate_group_id), ''), 'q:' || q.id::text) end) as family_key
  from quizbox_league.evidence_ledger l
  left join public.questions q on q.id = l.question_id;

revoke all on quizbox_league.evidence_with_family from public, anon, authenticated;

-- Counts only, no learner or question identifiers.
--   overall.rows                         every evidence row
--   overall.rows_without_question        no question on the row (not linked to the bank)
--   overall.rows_question_missing        a question id that is no longer in the bank
--   overall.rows_with_family             rows that can be placed in a family
--   overall.distinct_questions / distinct_families   among those rows
--   overall.families_merging_questions   families that hold more than one distinct question in the evidence
--   overall.repeat_rows                  rows beyond the first by the same learner in the same family (all kinds of repeat)
--   overall.repeat_rows_same_question    of those, the learner answered the very same question again
--   overall.repeat_rows_equivalent_only  of those, a different question of the same family
--   overall.learners_with_repeats, overall.max_times_answered   how many learners repeat, and the most times one learner answered one family
--   times_answered                       how many (learner, family) pairs were answered once, twice, 3 to 5 times, 6 or more times
--   by_source                            rows, rows without a question, rows with a missing question, rows with a family, distinct questions and families, per source
-- Repeats are counted across sources on purpose: a learner who meets a question in an assignment and again in practice has repeated it.
create or replace function public.league_ledger_family_report() returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
declare r jsonb;
begin
  perform quizbox_league.require_ledger_on();
  if not quizbox_league.is_admin() then raise exception 'LG_NOT_AUTHORISED' using errcode = '42501'; end if;
  with e as (select * from quizbox_league.evidence_with_family),
  f as (select * from e where family_key is not null),
  lf as (select learner_user_id, family_key, count(*) as n from f group by 1, 2),
  lq as (select learner_user_id, question_id, count(*) as n from f group by 1, 2),
  fam as (select family_key, count(distinct question_id) as nq from f group by 1),
  tot as (
    select (select count(*) from e) as rows_all,
           (select count(*) from e where question_id is null) as rows_without_question,
           (select count(*) from e where question_id is not null and family_key is null) as rows_question_missing,
           (select count(*) from f) as rows_with_family,
           (select count(distinct question_id) from f) as distinct_questions,
           (select count(*) from fam) as distinct_families,
           (select count(*) from fam where nq > 1) as families_merging_questions,
           (select count(*) from f) - (select count(*) from lf) as repeat_rows,
           (select count(*) from f) - (select count(*) from lq) as repeat_rows_same_question,
           (select count(distinct learner_user_id) from lf where n > 1) as learners_with_repeats,
           (select coalesce(max(n), 0) from lf) as max_times_answered
  ), src as (
    select source, count(*) as "rows", count(*) filter (where question_id is null) as rows_without_question,
           count(*) filter (where question_id is not null and family_key is null) as rows_question_missing,
           count(*) filter (where family_key is not null) as rows_with_family,
           count(distinct question_id) filter (where family_key is not null) as distinct_questions,
           count(distinct family_key) as distinct_families
      from e group by source
  )
  select jsonb_build_object(
    'overall', jsonb_build_object('rows', t.rows_all, 'rows_without_question', t.rows_without_question, 'rows_question_missing', t.rows_question_missing, 'rows_with_family', t.rows_with_family,
        'distinct_questions', t.distinct_questions, 'distinct_families', t.distinct_families, 'families_merging_questions', t.families_merging_questions,
        'repeat_rows', t.repeat_rows, 'repeat_rows_same_question', t.repeat_rows_same_question, 'repeat_rows_equivalent_only', t.repeat_rows - t.repeat_rows_same_question,
        'learners_with_repeats', t.learners_with_repeats, 'max_times_answered', t.max_times_answered),
    'times_answered', jsonb_build_object('1', (select count(*) from lf where n = 1), '2', (select count(*) from lf where n = 2),
        '3_to_5', (select count(*) from lf where n between 3 and 5), '6_or_more', (select count(*) from lf where n >= 6)),
    'by_source', coalesce((select jsonb_object_agg(s.source, to_jsonb(s) - 'source') from src s), '{}'::jsonb)) into r from tot t;
  return r;
end $fn$;

revoke all on function public.league_ledger_family_report() from public, anon, authenticated;
grant execute on function public.league_ledger_family_report() to authenticated;

commit;
notify pgrst, 'reload schema';
