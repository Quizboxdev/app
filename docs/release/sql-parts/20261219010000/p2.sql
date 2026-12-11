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


notify pgrst, 'reload schema';
