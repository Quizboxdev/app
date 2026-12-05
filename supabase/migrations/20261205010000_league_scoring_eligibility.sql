-- QuizBox Academic League, Phase 03 (slice I): which evidence is allowed to count (part of migration M5 in docs/academic-league/MIGRATION_REGISTER.md; the rules decided as OD-07, OD-15, OD-16, OD-17 and OD-24).
-- Adds, with NO change to any existing table, view, trigger, policy or grant, NO write to the ledger and NOTHING SEEDED but one flag:
--   * four more parameters of a scoring policy (counted_evidence, unknown_independence_before, accepted_enrolment_verification, repeat_rule), added through the three extension hooks slice H left, so the shape checks of slice H are not copied;
--   * quizbox_league.eligibility_rows(parameters, market, period, learner)   the ONE place the rule "does this answer count" is written. It returns every ledger row in scope with a reason, or none when it counts;
--   * public.league_eligibility_for        what counts for a learner in a period under the policy that applies (the learner, an administrator, or a guardian with consent);
--   * public.league_eligibility_preview    administrators: the same for ANY version, including a draft, so the effect of a change is seen before it is approved;
--   * public.league_eligibility_report     administrators: counts only, per reason and per source, for a version and an optional period.
-- Ships OFF behind flags.league_scoring_eligibility. It also needs flags.league_hierarchy, flags.league_evidence_ledger and flags.league_scoring_policy. Flag off: every function refuses with QB_FEATURE_DISABLED. Nothing scores anyone yet.
-- THE RULES (the same text is in docs/academic-league/ALGORITHM_GUIDE.md, section 11.2C). A ledger row counts when, in this order, none of these stops it:
--   1. INTEGRITY_BLOCKED       its latest status event says FLAGGED or EXCLUDED, or eligibility INELIGIBLE. A row nobody reviewed (UNREVIEWED, PENDING) is NOT blocked: review is the exception, not the entry ticket (OD-24).
--   2. SOURCE_NOT_COUNTED      its (source, evidence_quality) is not listed in counted_evidence. Default (OD-07): ASSIGNMENT with CONTROLLED, MOCK with SELF_PACED, SPONSOR with COMPETITION. Practice, challenges and inter-school do not count by default.
--   3. ASSISTED_EVIDENCE       independence is ASSISTED. Never counts, whatever the policy says.
--   4. INDEPENDENCE_UNKNOWN    independence is UNKNOWN and the answer is not dated before unknown_independence_before (a date, default none). INDEPENDENT always passes (OD-16).
--   5. ENROLMENT_NOT_ACCEPTED  the enrolment snapshot on the answer's date is not in accepted_enrolment_verification (default VERIFIED only).
--   6. LEVEL_NOT_IN_POLICY     the snapshot's level is not one of the policy's level_codes.
--   7. NO_QUESTION_FAMILY      the answer has no question in the bank, so it cannot be told apart from a repeat.
--   8. REPEAT_IN_FAMILY        a repeat. Among the rows that passed 1 to 7, one learner's answers to one question family (slice E) count ONCE: the first answered one by time (an unanswered row only if the learner never answered
--                              that family, OD-17 keeps it as a 0 in the denominator) (OD-15, repeat_rule FIRST_ELIGIBLE). The repeat is judged inside the market and the period asked for.
-- Evidence with no enrolment on its date has no market and no period, so it is outside every policy and period (the ledger summary counts it). Limits, stated plainly: tests use stand-in tables; the family rule is the question bank's
-- duplicate groups (slice E), nothing semantic; and how many answers each learner has per subject and topic is slice J, not here.
-- Rollback: supabase/rollback/league_scoring_eligibility.sql (restores the three hooks to do nothing, drops the functions and the flag).
begin;

do $chk$
begin
  if to_regprocedure('quizbox_league.policy_extension_keys()') is null or to_regprocedure('quizbox_league.policy_extension_defaults()') is null or to_regprocedure('quizbox_league.policy_extension_problems(jsonb)') is null
     or to_regprocedure('quizbox_league.policy_active_version(uuid,text,date)') is null then raise exception 'LG_SOURCE_SHAPE: apply 20261204230000_league_scoring_policy.sql first'; end if;
  if to_regclass('quizbox_league.evidence_with_family') is null then raise exception 'LG_SOURCE_SHAPE: apply 20261204180000_league_question_families.sql first'; end if;
  if to_regclass('quizbox_league.evidence_status_events') is null or to_regprocedure('quizbox_league.require_ledger_on()') is null then raise exception 'LG_SOURCE_SHAPE: apply 20261204140000_league_evidence_ledger.sql first'; end if;
end $chk$;

insert into public.platform_settings(key, value, description)
select v.key, v.value::jsonb, v.description from (values
  ('flags.league_scoring_eligibility', 'false', 'Academic League: which evidence counts toward a ranking (needs the hierarchy, ledger and scoring policy flags)')) v(key, value, description)
where not exists (select 1 from public.platform_settings p where p.key = v.key and p.scope_type = 'global');

create or replace function quizbox_league.require_eligibility_on() returns void language plpgsql stable security definer set search_path = '' as $fn$
begin
  perform quizbox_league.require_policy_on();
  perform quizbox_league.require_ledger_on();
  if not coalesce(quizbox_core.flag('flags.league_scoring_eligibility'), false) then raise exception 'QB_FEATURE_DISABLED' using errcode = '55000'; end if;
end $fn$;

create or replace function quizbox_league.require_eligibility_admin() returns void language plpgsql stable security definer set search_path = '' as $fn$
begin
  perform quizbox_league.require_eligibility_on();
  if not quizbox_league.is_admin() then raise exception 'LG_NOT_AUTHORISED' using errcode = '42501'; end if;
end $fn$;

-- ---------------------------------------------------------------------------------------------------------------------------------- the four parameters (through the hooks of slice H)
create or replace function quizbox_league.policy_extension_keys() returns text[] language sql immutable set search_path = '' as $fn$
  select array['counted_evidence', 'unknown_independence_before', 'accepted_enrolment_verification', 'repeat_rule']
$fn$;

create or replace function quizbox_league.policy_extension_defaults() returns jsonb language sql immutable set search_path = '' as $fn$
  select jsonb_build_object(
    'counted_evidence', jsonb_build_array(jsonb_build_object('source', 'ASSIGNMENT', 'quality', 'CONTROLLED'), jsonb_build_object('source', 'MOCK', 'quality', 'SELF_PACED'), jsonb_build_object('source', 'SPONSOR', 'quality', 'COMPETITION')),
    'unknown_independence_before', null,
    'accepted_enrolment_verification', jsonb_build_array('VERIFIED'),
    'repeat_rule', 'FIRST_ELIGIBLE')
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

-- The answer given to a person or an administrator: the parameters checked, then the summary over EVERY row in scope and the rows themselves (oldest first, at most p_limit).
create or replace function quizbox_league.eligibility_json(p_params jsonb, p_market uuid, p_period uuid, p_learner uuid, p_limit integer) returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
declare merged jsonb := quizbox_league.policy_defaults() || coalesce(p_params, '{}'::jsonb); probs jsonb;
begin
  probs := quizbox_league.policy_shape_problems(merged);
  if jsonb_array_length(probs) > 0 then return jsonb_build_object('problems', probs, 'summary', null, 'rows', '[]'::jsonb); end if;
  return (
    with r as (select * from quizbox_league.eligibility_rows(merged, p_market, p_period, p_learner))
    select jsonb_build_object('problems', '[]'::jsonb,
      'summary', jsonb_build_object('rows', (select count(*) from r), 'counted', (select count(*) from r where counted),
         'by_reason', coalesce((select jsonb_object_agg(k, n) from (select coalesce(r2.reason, 'COUNTED') as k, count(*) as n from r r2 group by 1) s), '{}'::jsonb)),
      'rows', coalesce((select jsonb_agg(jsonb_build_object('ledger_id', x.ledger_id, 'source', x.source, 'evidence_quality', x.evidence_quality, 'independence', x.independence, 'outcome', x.outcome,
           'occurred_at', x.occurred_at, 'question_id', x.question_id, 'family_key', x.family_key, 'level_code', x.level_code, 'marks_awarded', x.marks_awarded, 'marks_available', x.marks_available,
           'counted', x.counted, 'reason', x.reason) order by x.occurred_at, x.ledger_id)
         from (select * from r order by r.occurred_at, r.ledger_id limit p_limit) x), '[]'::jsonb)));
end $fn$;

-- ---------------------------------------------------------------------------------------------------------------------------------- readers
-- What counts for a learner in a period, under the policy (by code) that applies on a date (today by default). The learner, an administrator, or a guardian with consent; anyone else, or no policy in force, gets null.
create or replace function public.league_eligibility_for(p_learner uuid, p_period uuid, p_code text, p_on date default null, p_limit integer default 200) returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
declare per quizbox_league.academic_periods; v quizbox_league.scoring_policy_versions; d date := coalesce(p_on, (now() at time zone 'UTC')::date);
begin
  perform quizbox_league.require_eligibility_on();
  if p_limit is null or p_limit < 1 or p_limit > 500 then raise exception 'LG_LIMIT_INVALID' using errcode = '22023'; end if;
  if p_learner is null or p_period is null or p_code is null then raise exception 'LG_ARGUMENT_REQUIRED' using errcode = '22023'; end if;
  if not quizbox_league.sees_all(p_learner) then return null; end if;
  select * into per from quizbox_league.academic_periods where id = p_period;
  if not found then return null; end if;
  v := quizbox_league.policy_active_version(per.market_id, p_code, d);
  if v.id is null then return null; end if;
  return jsonb_build_object('policy_version_id', v.id, 'version_no', v.version_no, 'content_hash', v.content_hash, 'applies_on', d, 'learner_user_id', p_learner, 'period_id', p_period)
         || quizbox_league.eligibility_json(v.parameters, per.market_id, p_period, p_learner, p_limit);
end $fn$;

-- Administrators: the same for any version, a draft included, for one learner, so a change is seen on real evidence before it is approved. Writes nothing.
create or replace function public.league_eligibility_preview(p_version uuid, p_learner uuid, p_period uuid default null, p_limit integer default 200) returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
declare v quizbox_league.scoring_policy_versions; pol quizbox_league.scoring_policies; per quizbox_league.academic_periods;
begin
  perform quizbox_league.require_eligibility_admin();
  if p_limit is null or p_limit < 1 or p_limit > 500 then raise exception 'LG_LIMIT_INVALID' using errcode = '22023'; end if;
  if p_learner is null then raise exception 'LG_ARGUMENT_REQUIRED' using errcode = '22023'; end if;
  select * into v from quizbox_league.scoring_policy_versions where id = p_version;
  if not found then raise exception 'LG_POLICY_VERSION_NOT_FOUND' using errcode = 'P0002'; end if;
  select * into pol from quizbox_league.scoring_policies where id = v.policy_id;
  if p_period is not null then
    select * into per from quizbox_league.academic_periods where id = p_period;
    if not found then raise exception 'LG_PERIOD_NOT_FOUND' using errcode = 'P0002'; end if;
    if per.market_id <> pol.market_id then raise exception 'LG_PERIOD_MARKET' using errcode = '22023'; end if;
  end if;
  return jsonb_build_object('version_id', v.id, 'version_no', v.version_no, 'status', v.status, 'learner_user_id', p_learner, 'period_id', p_period)
         || quizbox_league.eligibility_json(v.parameters, pol.market_id, p_period, p_learner, p_limit);
end $fn$;

-- Administrators: counts only, for every learner of the policy's market (and one period when given). What a policy would count, and why the rest does not, before anyone is ranked on it.
create or replace function public.league_eligibility_report(p_version uuid, p_period uuid default null) returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
declare v quizbox_league.scoring_policy_versions; pol quizbox_league.scoring_policies; per quizbox_league.academic_periods; merged jsonb; probs jsonb;
begin
  perform quizbox_league.require_eligibility_admin();
  select * into v from quizbox_league.scoring_policy_versions where id = p_version;
  if not found then raise exception 'LG_POLICY_VERSION_NOT_FOUND' using errcode = 'P0002'; end if;
  select * into pol from quizbox_league.scoring_policies where id = v.policy_id;
  if p_period is not null then
    select * into per from quizbox_league.academic_periods where id = p_period;
    if not found then raise exception 'LG_PERIOD_NOT_FOUND' using errcode = 'P0002'; end if;
    if per.market_id <> pol.market_id then raise exception 'LG_PERIOD_MARKET' using errcode = '22023'; end if;
  end if;
  merged := quizbox_league.policy_defaults() || v.parameters;
  probs := quizbox_league.policy_shape_problems(merged);
  if jsonb_array_length(probs) > 0 then return jsonb_build_object('version_id', v.id, 'problems', probs); end if;
  return (
    with r as (select * from quizbox_league.eligibility_rows(merged, pol.market_id, p_period, null))
    select jsonb_build_object('version_id', v.id, 'version_no', v.version_no, 'status', v.status, 'period_id', p_period, 'problems', '[]'::jsonb,
      'rows', (select count(*) from r), 'counted', (select count(*) from r where counted),
      'learners', (select count(distinct learner_user_id) from r), 'learners_with_counted', (select count(distinct learner_user_id) from r where counted),
      'by_reason', coalesce((select jsonb_object_agg(k, n) from (select coalesce(r2.reason, 'COUNTED') as k, count(*) as n from r r2 group by 1) s), '{}'::jsonb),
      'by_source', coalesce((select jsonb_object_agg(s.source, jsonb_build_object('rows', s.n, 'counted', s.c)) from (select r3.source, count(*) as n, count(*) filter (where r3.counted) as c from r r3 group by 1) s), '{}'::jsonb)));
end $fn$;

-- ---------------------------------------------------------------------------------------------------------------------------------- permissions
revoke all on function quizbox_league.require_eligibility_on(), quizbox_league.require_eligibility_admin(), quizbox_league.policy_extension_keys(), quizbox_league.policy_extension_defaults(), quizbox_league.policy_extension_problems(jsonb),
  quizbox_league.eligibility_rows(jsonb, uuid, uuid, uuid), quizbox_league.eligibility_json(jsonb, uuid, uuid, uuid, integer) from public, anon, authenticated;
revoke all on function public.league_eligibility_for(uuid, uuid, text, date, integer), public.league_eligibility_preview(uuid, uuid, uuid, integer), public.league_eligibility_report(uuid, uuid) from public, anon, authenticated;
grant execute on function public.league_eligibility_for(uuid, uuid, text, date, integer), public.league_eligibility_preview(uuid, uuid, uuid, integer), public.league_eligibility_report(uuid, uuid) to authenticated;

commit;
notify pgrst, 'reload schema';
