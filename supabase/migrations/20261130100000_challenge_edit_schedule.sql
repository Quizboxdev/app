begin;
-- Allow creators to set or extend the opening date/time (starts_at) of a challenge when:
--   1. It is still a DRAFT, OR
--   2. It has not opened yet (starts_at > now()), OR
--   3. No player has started an attempt yet, OR
--   4. It is PAUSED and the new opening time is in the future.
-- Also expose attempt_count in challenge_creator_get so the editor knows when opening time is locked.

create or replace function public.challenge_update(p_id uuid, p_patch jsonb) returns jsonb language plpgsql security definer set search_path = '' as $fn$
declare
  c public.challenge_campaigns;
  k text;
  v_start timestamptz;
  v_end timestamptz;
  v_has_attempts boolean;
begin
  c := public.qb_challenge_owned(p_id);
  for k in select jsonb_object_keys(p_patch) loop
    if k not in ('title','summary','category','visibility','question_count','time_limit_seconds','max_attempts','starts_at','ends_at','reward_text','access_code') then
      raise exception 'FIELD_NOT_EDITABLE' using errcode = '22023';
    end if;
  end loop;
  if c.status in ('COMPLETED','ARCHIVED') then raise exception 'CHALLENGE_ENDED' using errcode = '55000'; end if;
  if c.status <> 'DRAFT' and p_patch ?| array['category','visibility','question_count','time_limit_seconds','max_attempts','access_code'] then
    raise exception 'ONLY_DRAFT_EDITABLE' using errcode = '55000';
  end if;

  v_start := case when p_patch ? 'starts_at' then nullif(p_patch->>'starts_at', '')::timestamptz else c.starts_at end;
  v_end := case when p_patch ? 'ends_at' then nullif(p_patch->>'ends_at', '')::timestamptz else c.ends_at end;
  v_has_attempts := exists(select 1 from public.challenge_attempts a where a.campaign_id = p_id);

  if c.status <> 'DRAFT'
     and p_patch ? 'starts_at'
     and v_start is distinct from c.starts_at
     and (c.starts_at is null or c.starts_at <= now())
     and v_has_attempts
     and not (c.status = 'PAUSED' and v_start is not null and v_start > now())
  then
    raise exception 'ALREADY_OPENED' using errcode = '55000';
  end if;

  if v_start is not null and v_end is not null and v_end <= v_start then
    raise exception 'INVALID_DATES' using errcode = '22023';
  end if;
  if c.status in ('LIVE','PAUSED') and p_patch ? 'ends_at' and v_end is not null and v_end <= now() then
    raise exception 'ENDS_IN_THE_PAST' using errcode = '22023';
  end if;

  update public.challenge_campaigns set
    title = coalesce(nullif(btrim(p_patch->>'title'), ''), title),
    summary = coalesce(p_patch->>'summary', summary),
    category = coalesce(p_patch->>'category', category),
    visibility = coalesce(p_patch->>'visibility', visibility),
    question_count = coalesce((p_patch->>'question_count')::int, question_count),
    time_limit_seconds = coalesce((p_patch->>'time_limit_seconds')::int, time_limit_seconds),
    max_attempts = coalesce((p_patch->>'max_attempts')::int, max_attempts),
    starts_at = case when p_patch ? 'starts_at' then v_start else starts_at end,
    ends_at = case when p_patch ? 'ends_at' then v_end else ends_at end,
    reward_text = case when p_patch ? 'reward_text' then nullif(btrim(p_patch->>'reward_text'), '') else reward_text end,
    access_code = case when p_patch ? 'access_code' then nullif(btrim(p_patch->>'access_code'), '') else access_code end,
    updated_at = now()
  where id = p_id;

  perform public.qb_challenge_audit('challenge_updated', p_id, jsonb_build_object(
    'status', c.status,
    'fields', (select jsonb_agg(f) from jsonb_object_keys(p_patch) f),
    'title_from', c.title,
    'starts_at_from', c.starts_at,
    'starts_at_to', v_start,
    'ends_at_from', c.ends_at,
    'ends_at_to', v_end
  ));
  return jsonb_build_object('ok', true);
end $fn$;

create or replace function public.challenge_creator_get(p_id uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
declare c public.challenge_campaigns;
begin
  c := public.qb_challenge_owned(p_id);
  return jsonb_build_object(
    'campaign', to_jsonb(c),
    'student_limited', public.qb_owner_is_student(c.owner_id),
    'attempt_count', (select count(*)::int from public.challenge_attempts a where a.campaign_id = p_id),
    'stages', coalesce((select jsonb_agg(to_jsonb(s) - 'campaign_id' order by s.stage_no) from public.challenge_stages s where s.campaign_id = p_id), '[]'::jsonb),
    'prizes', coalesce((select jsonb_agg(to_jsonb(p) - 'campaign_id' order by p.rank_from) from public.challenge_prizes p where p.campaign_id = p_id), '[]'::jsonb),
    'questions', coalesce((select jsonb_agg(jsonb_build_object('id', q.id, 'position', q.position, 'question_text', q.question_text, 'options', q.options, 'correct_index', q.correct_index,
        'explanation', q.explanation, 'stage_no', q.stage_no, 'source_chunk_id', q.source_chunk_id, 'source_quote', q.source_quote, 'source_question_id', q.source_question_id) order by q.position)
        from public.challenge_questions q where q.campaign_id = p_id), '[]'::jsonb)
  );
end $fn$;

revoke all on function public.challenge_update(uuid, jsonb), public.challenge_creator_get(uuid) from public, anon, authenticated;
grant execute on function public.challenge_update(uuid, jsonb), public.challenge_creator_get(uuid) to authenticated;

commit;
notify pgrst, 'reload schema';
