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
begin;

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

-- ---------------------------------------------------------------------------------------------------------------------------------- growth
-- QGI of one learner between two periods under one policy version. status: OFFICIAL (a figure), PROVISIONAL (a period has no official QMI yet) or REFUSED (a comparison that must not be made), always with the reason.
create or replace function quizbox_league.index_growth_doc(p_params jsonb, p_market uuid, p_baseline uuid, p_current uuid, p_learner uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
declare merged jsonb := quizbox_league.policy_defaults() || coalesce(p_params, '{}'::jsonb); probs jsonb; pb quizbox_league.academic_periods; pc quizbox_league.academic_periods; b jsonb; c jsonb; bl text[]; cl text[]; dec integer; reason text;
begin
  probs := quizbox_league.policy_shape_problems(merged);
  if jsonb_array_length(probs) > 0 then return jsonb_build_object('index', 'QGI', 'problems', probs); end if;
  dec := (merged ->> 'score_decimals')::integer;
  select * into pb from quizbox_league.academic_periods where id = p_baseline;
  select * into pc from quizbox_league.academic_periods where id = p_current;
  if p_baseline = p_current then reason := 'SAME_PERIOD';
  elsif pb.starts_on >= pc.starts_on then reason := 'BASELINE_NOT_FIRST';
  end if;
  if reason is not null then
    return jsonb_build_object('index', 'QGI', 'problems', '[]'::jsonb, 'status', 'REFUSED', 'reason', reason, 'value', null, 'unit', 'percentage points', 'baseline_period_id', p_baseline, 'current_period_id', p_current);
  end if;
  b := quizbox_league.index_doc(merged, p_market, p_baseline, p_learner, 'QMI');
  c := quizbox_league.index_doc(merged, p_market, p_current, p_learner, 'QMI');
  select array_agg(distinct e.level_code order by e.level_code) into bl from quizbox_league.eligibility_rows(merged, p_market, p_baseline, p_learner) e where e.counted;
  select array_agg(distinct e.level_code order by e.level_code) into cl from quizbox_league.eligibility_rows(merged, p_market, p_current, p_learner) e where e.counted;
  if bl is not null and cl is not null and (array_length(bl, 1) <> 1 or array_length(cl, 1) <> 1 or bl <> cl) then reason := 'LEVEL_NOT_COMPARABLE';
  elsif b ->> 'status' <> 'OFFICIAL' then reason := 'BASELINE_NOT_OFFICIAL';
  elsif c ->> 'status' <> 'OFFICIAL' then reason := 'CURRENT_NOT_OFFICIAL';
  end if;
  return jsonb_build_object('index', 'QGI', 'problems', '[]'::jsonb,
    'status', case when reason = 'LEVEL_NOT_COMPARABLE' then 'REFUSED' when reason is not null then 'PROVISIONAL' else 'OFFICIAL' end,
    'reason', reason, 'unit', 'percentage points',
    'value', case when reason is null then round((c ->> 'value')::numeric - (b ->> 'value')::numeric, dec) end,
    'baseline_period_id', p_baseline, 'current_period_id', p_current,
    'baseline', jsonb_build_object('status', b ->> 'status', 'value', b -> 'value', 'levels', coalesce(to_jsonb(bl), '[]'::jsonb), 'missing_subjects', b -> 'missing_subjects'),
    'current', jsonb_build_object('status', c ->> 'status', 'value', c -> 'value', 'levels', coalesce(to_jsonb(cl), '[]'::jsonb), 'missing_subjects', c -> 'missing_subjects'));
end $fn$;

-- ---------------------------------------------------------------------------------------------------------------------------------- readers
-- The four indices of a learner in a period, under the policy (by code) that applies on a date (today by default). The learner, an administrator, or a guardian with consent; anyone else, or no policy in force, gets null.
create or replace function public.league_indices_for(p_learner uuid, p_period uuid, p_code text, p_on date default null) returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
declare per quizbox_league.academic_periods; v quizbox_league.scoring_policy_versions; d date := coalesce(p_on, (now() at time zone 'UTC')::date); merged jsonb; probs jsonb;
begin
  perform quizbox_league.require_indices_on();
  if p_learner is null or p_period is null or p_code is null then raise exception 'LG_ARGUMENT_REQUIRED' using errcode = '22023'; end if;
  if not quizbox_league.sees_all(p_learner) then return null; end if;
  select * into per from quizbox_league.academic_periods where id = p_period;
  if not found then return null; end if;
  v := quizbox_league.policy_active_version(per.market_id, p_code, d);
  if v.id is null then return null; end if;
  merged := quizbox_league.policy_defaults() || v.parameters; probs := quizbox_league.policy_shape_problems(merged);
  return jsonb_build_object('policy_version_id', v.id, 'version_no', v.version_no, 'content_hash', v.content_hash, 'applies_on', d, 'period_id', p_period, 'learner_user_id', p_learner, 'problems', probs,
    'indices', case when jsonb_array_length(probs) > 0 then null else jsonb_build_object(
      'QMI', quizbox_league.index_doc(merged, per.market_id, p_period, p_learner, 'QMI'), 'QPI', quizbox_league.index_doc(merged, per.market_id, p_period, p_learner, 'QPI'),
      'QCI', quizbox_league.index_doc(merged, per.market_id, p_period, p_learner, 'QCI'), 'QCOI', quizbox_league.index_doc(merged, per.market_id, p_period, p_learner, 'QCOI')) end);
end $fn$;

-- Administrators: the same for any version, a draft included, for one learner. Also says what approval would still refuse (content_problems). Writes nothing.
create or replace function public.league_indices_preview(p_version uuid, p_learner uuid, p_period uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
declare v quizbox_league.scoring_policy_versions; pol quizbox_league.scoring_policies; per quizbox_league.academic_periods; merged jsonb; probs jsonb; content jsonb := null;
begin
  perform quizbox_league.require_indices_admin();
  if p_learner is null or p_period is null then raise exception 'LG_ARGUMENT_REQUIRED' using errcode = '22023'; end if;
  select * into v from quizbox_league.scoring_policy_versions where id = p_version;
  if not found then raise exception 'LG_POLICY_VERSION_NOT_FOUND' using errcode = 'P0002'; end if;
  select * into pol from quizbox_league.scoring_policies where id = v.policy_id;
  select * into per from quizbox_league.academic_periods where id = p_period;
  if not found then raise exception 'LG_PERIOD_NOT_FOUND' using errcode = 'P0002'; end if;
  if per.market_id <> pol.market_id then raise exception 'LG_PERIOD_MARKET' using errcode = '22023'; end if;
  merged := quizbox_league.policy_defaults() || v.parameters; probs := quizbox_league.policy_shape_problems(merged);
  if jsonb_array_length(probs) = 0 then content := quizbox_league.policy_content_check(merged) -> 'problems'; end if;
  return jsonb_build_object('version_id', v.id, 'version_no', v.version_no, 'status', v.status, 'period_id', p_period, 'learner_user_id', p_learner, 'problems', probs, 'content_problems', content,
    'indices', case when jsonb_array_length(probs) > 0 then null else jsonb_build_object(
      'QMI', quizbox_league.index_doc(merged, pol.market_id, p_period, p_learner, 'QMI'), 'QPI', quizbox_league.index_doc(merged, pol.market_id, p_period, p_learner, 'QPI'),
      'QCI', quizbox_league.index_doc(merged, pol.market_id, p_period, p_learner, 'QCI'), 'QCOI', quizbox_league.index_doc(merged, pol.market_id, p_period, p_learner, 'QCOI')) end);
end $fn$;

-- QGI of a learner between two periods, under the policy (by code) that applies on a date (today by default). The learner, an administrator, or a guardian with consent; anyone else, an unknown period, or no policy gets null.
create or replace function public.league_growth_for(p_learner uuid, p_baseline_period uuid, p_current_period uuid, p_code text, p_on date default null) returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
declare pb quizbox_league.academic_periods; pc quizbox_league.academic_periods; v quizbox_league.scoring_policy_versions; d date := coalesce(p_on, (now() at time zone 'UTC')::date);
begin
  perform quizbox_league.require_indices_on();
  if p_learner is null or p_baseline_period is null or p_current_period is null or p_code is null then raise exception 'LG_ARGUMENT_REQUIRED' using errcode = '22023'; end if;
  if not quizbox_league.sees_all(p_learner) then return null; end if;
  select * into pb from quizbox_league.academic_periods where id = p_baseline_period;
  if not found then return null; end if;
  select * into pc from quizbox_league.academic_periods where id = p_current_period;
  if not found then return null; end if;
  if pb.market_id <> pc.market_id then raise exception 'LG_PERIOD_MARKET' using errcode = '22023'; end if;
  v := quizbox_league.policy_active_version(pc.market_id, p_code, d);
  if v.id is null then return null; end if;
  return jsonb_build_object('policy_version_id', v.id, 'version_no', v.version_no, 'content_hash', v.content_hash, 'applies_on', d, 'learner_user_id', p_learner)
         || quizbox_league.index_growth_doc(v.parameters, pc.market_id, p_baseline_period, p_current_period, p_learner);
end $fn$;

-- Administrators: the same for any version, a draft included.
create or replace function public.league_growth_preview(p_version uuid, p_learner uuid, p_baseline_period uuid, p_current_period uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
declare v quizbox_league.scoring_policy_versions; pol quizbox_league.scoring_policies; pb quizbox_league.academic_periods; pc quizbox_league.academic_periods;
begin
  perform quizbox_league.require_indices_admin();
  if p_learner is null or p_baseline_period is null or p_current_period is null then raise exception 'LG_ARGUMENT_REQUIRED' using errcode = '22023'; end if;
  select * into v from quizbox_league.scoring_policy_versions where id = p_version;
  if not found then raise exception 'LG_POLICY_VERSION_NOT_FOUND' using errcode = 'P0002'; end if;
  select * into pol from quizbox_league.scoring_policies where id = v.policy_id;
  select * into pb from quizbox_league.academic_periods where id = p_baseline_period;
  if not found then raise exception 'LG_PERIOD_NOT_FOUND' using errcode = 'P0002'; end if;
  select * into pc from quizbox_league.academic_periods where id = p_current_period;
  if not found then raise exception 'LG_PERIOD_NOT_FOUND' using errcode = 'P0002'; end if;
  if pb.market_id <> pol.market_id or pc.market_id <> pol.market_id then raise exception 'LG_PERIOD_MARKET' using errcode = '22023'; end if;
  return jsonb_build_object('version_id', v.id, 'version_no', v.version_no, 'version_status', v.status, 'learner_user_id', p_learner)
         || quizbox_league.index_growth_doc(v.parameters, pol.market_id, p_baseline_period, p_current_period, p_learner);
end $fn$;

-- ---------------------------------------------------------------------------------------------------------------------------------- permissions
revoke all on function quizbox_league.require_indices_on(), quizbox_league.require_indices_admin(), quizbox_league.evidence_list_problems(jsonb, text, text), quizbox_league.index_params(jsonb, text),
  quizbox_league.index_doc(jsonb, uuid, uuid, uuid, text), quizbox_league.index_fingerprint(jsonb, uuid, uuid, uuid, text), quizbox_league.index_growth_doc(jsonb, uuid, uuid, uuid, uuid) from public, anon, authenticated;
revoke all on function public.league_indices_for(uuid, uuid, text, date), public.league_indices_preview(uuid, uuid, uuid), public.league_growth_for(uuid, uuid, uuid, text, date), public.league_growth_preview(uuid, uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.league_indices_for(uuid, uuid, text, date), public.league_indices_preview(uuid, uuid, uuid), public.league_growth_for(uuid, uuid, uuid, text, date), public.league_growth_preview(uuid, uuid, uuid, uuid) to authenticated;

commit;
notify pgrst, 'reload schema';
