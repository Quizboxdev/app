create or replace function quizbox_league.policy_extension_problems(p jsonb) returns jsonb language plpgsql stable set search_path = '' as $fn$
declare out jsonb := '[]'::jsonb; e jsonb; ok boolean; k text; seen text[] := '{}'; t text; raw text; d date; n integer;
begin
  -- counted_evidence: a non-empty list of {source, quality}; quality UNKNOWN can never be counted
  if jsonb_typeof(p -> 'counted_evidence') is distinct from 'array' then out := out || jsonb_build_object('code', 'COUNTED_EVIDENCE_NOT_A_LIST', 'field', 'counted_evidence');
  elsif jsonb_array_length(p -> 'counted_evidence') = 0 then out := out || jsonb_build_object('code', 'COUNTED_EVIDENCE_EMPTY', 'field', 'counted_evidence');
  else
    for e in select x.value from jsonb_array_elements(p -> 'counted_evidence') x loop
      ok := jsonb_typeof(e) = 'object';
      if ok then ok := (select count(*) from jsonb_object_keys(e)) = 2 and jsonb_typeof(e -> 'source') = 'string' and jsonb_typeof(e -> 'quality') = 'string'; end if;
      if ok then ok := (e ->> 'source') = any (array['PRACTICE', 'ASSIGNMENT', 'CHALLENGE', 'SPONSOR', 'INTERSCHOOL', 'MOCK']) and (e ->> 'quality') = any (array['CONTROLLED', 'SELF_PACED', 'COMPETITION']); end if;
      if not ok then out := out || jsonb_build_object('code', 'COUNTED_EVIDENCE_ITEM', 'field', 'counted_evidence');
      else
        k := (e ->> 'source') || '/' || (e ->> 'quality');
        if k = any (seen) then out := out || jsonb_build_object('code', 'COUNTED_EVIDENCE_DUPLICATE', 'field', 'counted_evidence'); end if;
        seen := seen || k;
      end if;
    end loop;
  end if;
  -- unknown_independence_before: nothing, or a real calendar date (YYYY-MM-DD)
  t := jsonb_typeof(p -> 'unknown_independence_before');
  if t is not null and t <> 'null' then
    raw := p ->> 'unknown_independence_before';
    ok := t = 'string' and raw ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$';
    if ok then
      begin d := raw::date; ok := d::text = raw; exception when others then ok := false; end;
    end if;
    if not ok then out := out || jsonb_build_object('code', 'UNKNOWN_INDEPENDENCE_DATE', 'field', 'unknown_independence_before'); end if;
  end if;
  -- accepted_enrolment_verification: a non-empty list of distinct values of VERIFIED, SELF_DECLARED, RECONSTRUCTED
  if jsonb_typeof(p -> 'accepted_enrolment_verification') is distinct from 'array' then out := out || jsonb_build_object('code', 'ENROLMENT_VERIFICATION_NOT_A_LIST', 'field', 'accepted_enrolment_verification');
  else
    n := jsonb_array_length(p -> 'accepted_enrolment_verification');
    if n = 0 then out := out || jsonb_build_object('code', 'ENROLMENT_VERIFICATION_EMPTY', 'field', 'accepted_enrolment_verification');
    elsif exists (select 1 from jsonb_array_elements(p -> 'accepted_enrolment_verification') x where jsonb_typeof(x.value) <> 'string' or not ((x.value #>> '{}') = any (array['VERIFIED', 'SELF_DECLARED', 'RECONSTRUCTED']))) then
      out := out || jsonb_build_object('code', 'ENROLMENT_VERIFICATION_VALUE', 'field', 'accepted_enrolment_verification');
    elsif (select count(distinct x.value) from jsonb_array_elements(p -> 'accepted_enrolment_verification') x) <> n then
      out := out || jsonb_build_object('code', 'ENROLMENT_VERIFICATION_DUPLICATE', 'field', 'accepted_enrolment_verification');
    end if;
  end if;
  -- repeat_rule: only the first eligible answer of a family counts
  if p -> 'repeat_rule' is distinct from to_jsonb('FIRST_ELIGIBLE'::text) then out := out || jsonb_build_object('code', 'REPEAT_RULE', 'field', 'repeat_rule'); end if;
  -- slice K: the evidence of the practice and competition indices
  out := out || quizbox_league.evidence_list_problems(p, 'practice_evidence', 'PRACTICE_EVIDENCE') || quizbox_league.evidence_list_problems(p, 'competition_evidence', 'COMPETITION_EVIDENCE');
  return out;
end $fn$;

-- ---------------------------------------------------------------------------------------------------------------------------------- one index of one learner
-- The parameters of an index: QPI counts the practice evidence and QCI the competition evidence in place of counted_evidence; QMI and QCOI use the parameters as they are (defaults merged in).
create or replace function quizbox_league.index_params(p_params jsonb, p_index text) returns jsonb language sql stable set search_path = '' as $fn$
  select case p_index
           when 'QPI' then m.p || jsonb_build_object('counted_evidence', m.p -> 'practice_evidence')
           when 'QCI' then m.p || jsonb_build_object('counted_evidence', m.p -> 'competition_evidence')
           else m.p end
    from (select quizbox_league.policy_defaults() || coalesce(p_params, '{}'::jsonb) as p) m
$fn$;

-- QMI, QPI, QCI or QCOI of one learner in one period. p_params must already be valid. The document is a function of the evidence and the parameters only (no clock), so the same inputs always give the same document.
create or replace function quizbox_league.index_doc(p_params jsonb, p_market uuid, p_period uuid, p_learner uuid, p_index text) returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
declare merged jsonb; m jsonb; dec integer; sw numeric; ok boolean; v numeric;
begin
  if p_index is null or p_index <> all (array['QMI', 'QPI', 'QCI', 'QCOI']) then raise exception 'LG_INDEX_UNKNOWN' using errcode = '22023'; end if;
  merged := quizbox_league.index_params(p_params, p_index);
  m := quizbox_league.mastery_json(merged, p_market, p_period, p_learner);
  if jsonb_array_length(m -> 'problems') > 0 then return jsonb_build_object('index', p_index, 'problems', m -> 'problems'); end if;
  if p_index <> 'QCOI' then
    return jsonb_build_object('index', p_index, 'problems', '[]'::jsonb, 'status', m #>> '{qmi,status}', 'value', m #> '{qmi,value}', 'weights_sum', m #> '{qmi,weights_sum}',
      'missing_subjects', m #> '{qmi,missing_subjects}', 'total_seconds', m #> '{qmi,total_seconds}', 'completed_at', m #> '{qmi,completed_at}', 'subjects', m -> 'subjects', 'evidence', m -> 'evidence');
  end if;
  dec := (merged ->> 'score_decimals')::integer;
  select coalesce(sum((x ->> 'weight')::numeric), 0), coalesce(bool_and((x ->> 'required_questions')::integer > 0), false) into sw, ok from jsonb_array_elements(m -> 'subjects') x;
  ok := ok and sw = 100;
  if ok then select round(sum((x ->> 'weight')::numeric * (x ->> 'coverage_pct')::numeric) / 100, dec) into v from jsonb_array_elements(m -> 'subjects') x; end if;
  return jsonb_build_object('index', 'QCOI', 'problems', '[]'::jsonb, 'status', case when ok then 'OFFICIAL' else 'PROVISIONAL' end, 'value', v, 'weights_sum', sw,
    'missing_subjects', '[]'::jsonb, 'total_seconds', null, 'completed_at', null, 'subjects', m -> 'subjects', 'evidence', m -> 'evidence');
end $fn$;

-- A hash of the inputs one index of one learner rests on: the sample rows (ledger id, marks, clamped seconds) and the quota of every required topic, and the decimals. Not the policy itself: slice L keeps the policy hash beside it.
create or replace function quizbox_league.index_fingerprint(p_params jsonb, p_market uuid, p_period uuid, p_learner uuid, p_index text) returns text language plpgsql stable security definer set search_path = '' as $fn$
declare merged jsonb := quizbox_league.index_params(p_params, case when p_index = 'QCOI' then 'QMI' else p_index end);
begin
  return md5(
    coalesce((select string_agg(s.ledger_id::text || ':' || s.marks_awarded::text || '/' || s.marks_available::text || ':' || coalesce(s.seconds::text, '-'), '|' order by s.ledger_id)
                from quizbox_league.mastery_sample(merged, p_market, p_period, p_learner) s where s.in_sample), '')
    || '#' || coalesce((select string_agg(t.topic_node_id::text || ':' || t.quota::text, '|' order by t.topic_node_id)
                          from (select distinct x.topic_node_id, x.quota from quizbox_league.mastery_structure(merged) x where x.topic_node_id is not null) t), '')
    || '#' || (merged ->> 'score_decimals'));
end $fn$;
