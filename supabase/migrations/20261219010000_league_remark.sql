-- QuizBox Academic League: re-marking a question whose marked answer was wrong.
--
-- The evidence ledger is never edited. A correction is a new row in quizbox_league.answer_corrections, and the one place that
-- decides what counts (quizbox_league.eligibility_rows) now reads the latest correction of an answer in place of the original
-- marks. Everything built on it (mastery, indices, stored results, drill-down) follows. Results then need working out again, which
-- stores new revisions with a reason. Badges already issued are not changed by this.
--   * public.league_remark_preview   administrators: what a corrected answer would change
--   * public.league_remark_apply     administrators: records the corrections, only if the effect is still the one previewed
-- Only answers whose chosen option (A to D) is on record can be re-marked; the rest are counted and left alone.
-- The question bank itself is not changed here. Ships OFF behind flags.league_remark_v1.
begin;

do $chk$
begin
  if to_regprocedure('quizbox_league.eligibility_rows(jsonb,uuid,uuid,uuid)') is null then raise exception 'LG_SOURCE_SHAPE: apply 20261205010000_league_scoring_eligibility.sql first'; end if;
  if to_regprocedure('quizbox_league.require_results_admin()') is null then raise exception 'LG_SOURCE_SHAPE: apply 20261205040000_league_scoring_results.sql first'; end if;
end $chk$;

insert into public.platform_settings(key, value, description, scope_type)
select 'flags.league_remark_v1', 'false', 'Academic League: re-mark a question with a corrected answer (needs the scoring results switches)', 'global'
where not exists (select 1 from public.platform_settings where key = 'flags.league_remark_v1' and scope_type = 'global');

create table if not exists quizbox_league.answer_corrections (
  seq bigint generated always as identity primary key,
  ledger_id uuid not null references quizbox_league.evidence_ledger(id) on delete cascade,
  outcome text not null check (outcome in ('CORRECT', 'INCORRECT')),
  marks_awarded numeric not null check (marks_awarded >= 0),
  correct_answer text not null check (correct_answer in ('A', 'B', 'C', 'D')),
  reason text not null check (length(btrim(reason)) between 10 and 500),
  set_by uuid references public.profiles(id),
  set_at timestamptz not null default now()
);
create index if not exists answer_corrections_ledger on quizbox_league.answer_corrections (ledger_id, seq desc);
alter table quizbox_league.answer_corrections enable row level security;
revoke all on quizbox_league.answer_corrections from public, anon, authenticated;
drop trigger if exists answer_corrections_guard on quizbox_league.answer_corrections;
create trigger answer_corrections_guard before update or delete on quizbox_league.answer_corrections for each row execute function quizbox_league.status_event_guard();

-- The rule of slice I, unchanged, except that the latest correction of an answer stands in for its original outcome and marks.
create or replace function quizbox_league.eligibility_rows(p_params jsonb, p_market uuid, p_period uuid, p_learner uuid)
returns table (ledger_id uuid, learner_user_id uuid, source text, evidence_quality text, independence text, outcome text, occurred_at timestamptz, question_id uuid, curriculum_node_id uuid, family_key text, level_code text,
               period_id uuid, marks_awarded numeric, marks_available numeric, response_seconds integer, reason text, counted boolean)
language sql stable security definer set search_path = '' as $fn$
  with pr as (select quizbox_league.policy_defaults() || coalesce(p_params, '{}'::jsonb) as p),
  scope as (
    select l.id, l.learner_user_id, l.source, l.evidence_quality, l.independence, coalesce(cor.outcome, l.outcome) as outcome, l.occurred_at, l.question_id, l.curriculum_node_id, f.family_key, l.level_code, l.period_id,
           l.enrolment_verification, coalesce(cor.marks_awarded, l.marks_awarded) as marks_awarded, l.marks_available, l.response_seconds, st.integrity_status, st.eligibility
      from quizbox_league.evidence_ledger l
      join quizbox_league.evidence_with_family f on f.ledger_id = l.id
      left join lateral (select s.integrity_status, s.eligibility from quizbox_league.evidence_status_events s where s.ledger_id = l.id order by s.seq desc limit 1) st on true
      left join lateral (select c.outcome, c.marks_awarded from quizbox_league.answer_corrections c where c.ledger_id = l.id order by c.seq desc limit 1) cor on true
     where l.market_id = p_market and (p_period is null or l.period_id = p_period) and (p_learner is null or l.learner_user_id = p_learner)
  ),
  chk as (
    select s.*, case
        when s.integrity_status in ('FLAGGED', 'EXCLUDED') or s.eligibility = 'INELIGIBLE' then 'INTEGRITY_BLOCKED'
        when not exists (select 1 from jsonb_array_elements(pr.p -> 'counted_evidence') c where c ->> 'source' = s.source and c ->> 'quality' = s.evidence_quality) then 'SOURCE_NOT_COUNTED'
        when s.independence = 'ASSISTED' then 'ASSISTED_EVIDENCE'
        when s.independence = 'UNKNOWN' and not coalesce((s.occurred_at at time zone 'UTC')::date < nullif(pr.p ->> 'unknown_independence_before', '')::date, false) then 'INDEPENDENCE_UNKNOWN'
        when not coalesce((pr.p -> 'accepted_enrolment_verification') @> to_jsonb(s.enrolment_verification), false) then 'ENROLMENT_NOT_ACCEPTED'
        when not coalesce((pr.p -> 'level_codes') @> to_jsonb(s.level_code), false) then 'LEVEL_NOT_IN_POLICY'
        when s.family_key is null then 'NO_QUESTION_FAMILY'
      end as why
      from scope s cross join pr
  ),
  rk as (
    select c.id, row_number() over (partition by c.learner_user_id, c.family_key order by (c.outcome = 'UNANSWERED'), c.occurred_at, c.id) as rn
      from chk c where c.why is null
  )
  select c.id, c.learner_user_id, c.source, c.evidence_quality, c.independence, c.outcome, c.occurred_at, c.question_id, c.curriculum_node_id, c.family_key, c.level_code, c.period_id,
         c.marks_awarded, c.marks_available, c.response_seconds,
         coalesce(c.why, case when rk.rn > 1 then 'REPEAT_IN_FAMILY' end), (c.why is null and rk.rn = 1)
    from chk c left join rk on rk.id = c.id
$fn$;

create or replace function quizbox_league.require_remark_admin() returns void language plpgsql stable security definer set search_path = '' as $fn$
begin
  if not coalesce(quizbox_core.flag('flags.league_remark_v1'), false) then raise exception 'QB_FEATURE_DISABLED' using errcode = '55000'; end if;
  perform quizbox_league.require_results_admin();
end $fn$;

-- Every answer to the question that still stands, what it counts as now and what the corrected answer would make it.
create or replace function quizbox_league.remark_rows(p_question uuid, p_correct text)
returns table (ledger_id uuid, learner_user_id uuid, period_id uuid, markable boolean, unanswered boolean, now_outcome text, new_outcome text, new_marks numeric)
language sql stable security definer set search_path = '' as $fn$
  with base as (
    select l.id, l.learner_user_id, l.period_id, l.marks_available, coalesce(cor.outcome, l.outcome) as now_outcome,
           upper(btrim(coalesce(r.selected_answer, case when cr.chosen_index between 0 and 3 then chr(65 + cr.chosen_index) end))) as chosen
      from quizbox_league.evidence_ledger l
      left join public.responses r on l.source <> 'CHALLENGE'
        and r.id = case when l.source_ref ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then l.source_ref::uuid end
      left join public.challenge_responses cr on l.source = 'CHALLENGE'
        and cr.attempt_id = case when l.source_ref ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:' then left(l.source_ref, 36)::uuid end
        and cr.question_id::text = right(l.source_ref, 36)
      left join lateral (select c.outcome from quizbox_league.answer_corrections c where c.ledger_id = l.id order by c.seq desc limit 1) cor on true
     where l.question_id = p_question
       and coalesce((select s.integrity_status from quizbox_league.evidence_status_events s where s.ledger_id = l.id order by s.seq desc limit 1), 'UNREVIEWED') <> 'EXCLUDED'
  )
  select b.id, b.learner_user_id, b.period_id, coalesce(b.chosen in ('A', 'B', 'C', 'D'), false), b.now_outcome = 'UNANSWERED', b.now_outcome,
         case when b.chosen in ('A', 'B', 'C', 'D') then case when b.chosen = p_correct then 'CORRECT' else 'INCORRECT' end end,
         case when b.chosen = p_correct then b.marks_available else 0 end
    from base b
$fn$;

create or replace function quizbox_league.remark_impact(p_question uuid, p_correct text) returns jsonb language sql stable security definer set search_path = '' as $fn$
  with rows as (select * from quizbox_league.remark_rows(p_question, p_correct)),
  changes as (select * from rows where markable and new_outcome <> now_outcome)
  select jsonb_build_object(
    'answers', (select count(*) from rows),
    'to_change', (select count(*) from changes),
    'becoming_correct', (select count(*) from changes where new_outcome = 'CORRECT'),
    'becoming_incorrect', (select count(*) from changes where new_outcome = 'INCORRECT'),
    'learners', (select count(distinct learner_user_id) from changes),
    'cannot_remark', (select count(*) from rows where not markable and not unanswered),
    'unanswered', (select count(*) from rows where unanswered),
    'terms', coalesce((select jsonb_agg(jsonb_build_object('period_id', t.period_id, 'academic_year', a.academic_year, 'term', a.term, 'answers', t.n) order by a.starts_on)
                         from (select period_id, count(*) as n from changes where period_id is not null group by period_id) t
                         join quizbox_league.academic_periods a on a.id = t.period_id), '[]'::jsonb))
$fn$;

create or replace function public.league_remark_preview(p_question uuid, p_correct text) returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
begin
  perform quizbox_league.require_remark_admin();
  if p_question is null or coalesce(upper(btrim(p_correct)), '') not in ('A', 'B', 'C', 'D') then raise exception 'LG_ARGUMENT_REQUIRED' using errcode = '22023'; end if;
  return quizbox_league.remark_impact(p_question, upper(btrim(p_correct)));
end $fn$;

create or replace function public.league_remark_apply(p_question uuid, p_correct text, p_reason text, p_expected integer) returns jsonb
language plpgsql volatile security definer set search_path = '' as $fn$
declare v_correct text := upper(btrim(coalesce(p_correct, ''))); v_impact jsonb; v_n integer;
begin
  perform quizbox_league.require_remark_admin();
  if p_question is null or v_correct not in ('A', 'B', 'C', 'D') then raise exception 'LG_ARGUMENT_REQUIRED' using errcode = '22023'; end if;
  if length(btrim(coalesce(p_reason, ''))) < 10 or length(p_reason) > 500 then raise exception 'LG_QUESTION_REASON_REQUIRED' using errcode = '22023'; end if;
  -- The same lock as withdrawing a question, so the two never run over each other.
  perform pg_advisory_xact_lock(hashtextextended('question_withdraw:' || p_question::text, 0));
  v_impact := quizbox_league.remark_impact(p_question, v_correct);
  if (v_impact ->> 'to_change')::integer is distinct from p_expected then raise exception 'LG_QUESTION_IMPACT_CHANGED' using errcode = '55000'; end if;
  insert into quizbox_league.answer_corrections(ledger_id, outcome, marks_awarded, correct_answer, reason, set_by)
  select r.ledger_id, r.new_outcome, r.new_marks, v_correct, btrim(p_reason), auth.uid()
    from quizbox_league.remark_rows(p_question, v_correct) r where r.markable and r.new_outcome <> r.now_outcome;
  get diagnostics v_n = row_count;
  perform quizbox_core.audit('league.question_remarked', 'question', p_question, jsonb_build_object('answers', v_n, 'correct_answer', v_correct, 'reason', btrim(p_reason)));
  return v_impact || jsonb_build_object('changed', v_n);
end $fn$;

revoke all on function quizbox_league.eligibility_rows(jsonb, uuid, uuid, uuid), quizbox_league.require_remark_admin(), quizbox_league.remark_rows(uuid, text), quizbox_league.remark_impact(uuid, text) from public, anon, authenticated;
revoke all on function public.league_remark_preview(uuid, text), public.league_remark_apply(uuid, text, text, integer) from public, anon, authenticated;
grant execute on function public.league_remark_preview(uuid, text), public.league_remark_apply(uuid, text, text, integer) to authenticated;

commit;
notify pgrst, 'reload schema';
