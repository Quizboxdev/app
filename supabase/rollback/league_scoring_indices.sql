-- Rollback of 20261205030000_league_scoring_indices.sql (Phase 03 slice K).
-- Drops the index functions and the flag and puts the three parameter hooks back as slice I left them (four parameters).
-- WARNING: after this, a policy version that carries practice_evidence or competition_evidence is no longer valid by the checks of slice H (UNKNOWN_KEY). Approved versions never change, so they stay as they are,
-- but a draft that holds them can no longer be dry-run or approved until the keys are removed. The migration only added these objects and nothing else read them, so nothing else changes. Roll back slice L first.
begin;
drop function if exists public.league_growth_preview(uuid, uuid, uuid, uuid);
drop function if exists public.league_growth_for(uuid, uuid, uuid, text, date);
drop function if exists public.league_indices_preview(uuid, uuid, uuid);
drop function if exists public.league_indices_for(uuid, uuid, text, date);
drop function if exists quizbox_league.index_growth_doc(jsonb, uuid, uuid, uuid, uuid);
drop function if exists quizbox_league.index_fingerprint(jsonb, uuid, uuid, uuid, text);
drop function if exists quizbox_league.index_doc(jsonb, uuid, uuid, uuid, text);
drop function if exists quizbox_league.index_params(jsonb, text);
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
drop function if exists quizbox_league.evidence_list_problems(jsonb, text, text);
drop function if exists quizbox_league.require_indices_admin();
drop function if exists quizbox_league.require_indices_on();
delete from public.platform_settings where key = 'flags.league_scoring_indices' and scope_type = 'global';
commit;
notify pgrst, 'reload schema';
