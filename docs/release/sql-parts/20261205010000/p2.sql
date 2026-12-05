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
  return out;
end $fn$;

-- ---------------------------------------------------------------------------------------------------------------------------------- the rule
-- Every ledger row of the market (and, when given, the period and the learner), each with the reason it does not count, or null when it counts. p_params must already be valid (callers check the shape).
-- The parameters are read with the defaults merged in, so a version stored without the four new keys still means the defaults.
create or replace function quizbox_league.eligibility_rows(p_params jsonb, p_market uuid, p_period uuid, p_learner uuid)
returns table (ledger_id uuid, learner_user_id uuid, source text, evidence_quality text, independence text, outcome text, occurred_at timestamptz, question_id uuid, curriculum_node_id uuid, family_key text, level_code text,
               period_id uuid, marks_awarded numeric, marks_available numeric, response_seconds integer, reason text, counted boolean)
language sql stable security definer set search_path = '' as $fn$
  with pr as (select quizbox_league.policy_defaults() || coalesce(p_params, '{}'::jsonb) as p),
  scope as (
    select l.id, l.learner_user_id, l.source, l.evidence_quality, l.independence, l.outcome, l.occurred_at, l.question_id, l.curriculum_node_id, f.family_key, l.level_code, l.period_id,
           l.enrolment_verification, l.marks_awarded, l.marks_available, l.response_seconds, st.integrity_status, st.eligibility
      from quizbox_league.evidence_ledger l
      join quizbox_league.evidence_with_family f on f.ledger_id = l.id
      left join lateral (select s.integrity_status, s.eligibility from quizbox_league.evidence_status_events s where s.ledger_id = l.id order by s.seq desc limit 1) st on true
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
