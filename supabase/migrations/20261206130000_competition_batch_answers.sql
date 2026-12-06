-- QuizBox competition answer batching.
-- Competition/assessment clients may send several answers in one request. Practice
-- keeps its separate immediate-feedback RPC. The function is idempotent per
-- (attempt_id, question_id): the newest answer in a batch wins, just as the
-- existing single-answer writer does.
begin;

create or replace function public.qb_save_responses_batch(
  p_attempt_id uuid,
  p_answers jsonb
) returns jsonb
language plpgsql
security definer
set search_path = 'public'
as $function$
declare
  v_attempt public.attempts;
  v_count integer;
  v_now timestamptz := clock_timestamp();
begin
  perform quizbox_private.enforce_budget('qb_save_responses_batch', 30, 60);
  if auth.uid() is null then raise exception 'QB_AUTHENTICATION_REQUIRED'; end if;
  if p_attempt_id is null or jsonb_typeof(p_answers) <> 'array' then raise exception 'QB_INVALID_BATCH'; end if;
  if jsonb_array_length(p_answers) > 100 then raise exception 'QB_BATCH_TOO_LARGE'; end if;

  select * into v_attempt from public.attempts where id = p_attempt_id for update;
  if not found then raise exception 'QB_ATTEMPT_NOT_FOUND'; end if;
  if v_attempt.student_user_id is distinct from auth.uid() then raise exception 'QB_ATTEMPT_OWNERSHIP_DENIED'; end if;
  if v_attempt.status <> 'in_progress' then raise exception 'QB_ATTEMPT_NOT_ACTIVE'; end if;
  if v_attempt.expires_at is not null and v_now >= v_attempt.expires_at then raise exception 'QB_ATTEMPT_TIME_EXPIRED'; end if;

  if exists (
    select 1
    from jsonb_to_recordset(p_answers) as x(question_id uuid, selected_answer text, selected_value jsonb, response_seconds integer)
    where x.question_id is null
       or not exists (
         select 1 from public.assessment_questions aq
         where aq.assessment_id = v_attempt.assessment_id and aq.question_id = x.question_id
       )
  ) then raise exception 'QB_QUESTION_NOT_IN_ATTEMPT'; end if;

  if exists (
    select x.question_id
    from jsonb_to_recordset(p_answers) as x(question_id uuid, selected_answer text, selected_value jsonb, response_seconds integer)
    group by x.question_id having count(*) > 1
  ) then raise exception 'QB_DUPLICATE_QUESTION'; end if;

  insert into public.responses (
    attempt_id, assignment_id, question_id, selected_answer, selected_value,
    response_seconds, answered_at, status
  )
  select p_attempt_id, v_attempt.assignment_id, x.question_id, x.selected_answer, x.selected_value,
         greatest(coalesce(x.response_seconds, 0), 0), v_now, 'saved'
  from jsonb_to_recordset(p_answers) as x(question_id uuid, selected_answer text, selected_value jsonb, response_seconds integer)
  on conflict (attempt_id, question_id) do update set
    selected_answer = excluded.selected_answer,
    selected_value = excluded.selected_value,
    response_seconds = excluded.response_seconds,
    answered_at = excluded.answered_at,
    correct_answer = null,
    is_correct = null,
    marks_awarded = 0,
    finalized_at = null,
    status = 'saved';

  get diagnostics v_count = row_count;
  update public.attempts
  set answered_count = (
        select count(*) from public.responses r
        where r.attempt_id = p_attempt_id
          and (nullif(trim(coalesce(r.selected_answer, '')), '') is not null or r.selected_value is not null)
      ),
      last_activity_at = v_now
  where id = p_attempt_id;

  return jsonb_build_object('status', 'PASS', 'attempt_id', p_attempt_id, 'saved_count', v_count, 'saved_at', v_now);
end;
$function$;

revoke all on function public.qb_save_responses_batch(uuid, jsonb) from public, anon;
grant execute on function public.qb_save_responses_batch(uuid, jsonb) to authenticated;
commit;
notify pgrst, 'reload schema';
