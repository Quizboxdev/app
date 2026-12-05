-- A new draft version of a policy. Parameters you leave out take the defaults of schema version 1 (level_codes and required_subjects have none: they are required before approval).
create or replace function public.league_policy_draft(p_policy uuid, p_parameters jsonb, p_effective_from date, p_note text default null) returns jsonb language plpgsql security definer set search_path = '' as $fn$
declare pol quizbox_league.scoring_policies; v quizbox_league.scoring_policy_versions; merged jsonb; prob jsonb; nxt int;
begin
  perform quizbox_league.require_policy_admin();
  select * into pol from quizbox_league.scoring_policies where id = p_policy for update;
  if not found then raise exception 'LG_POLICY_NOT_FOUND' using errcode = 'P0002'; end if;
  if pol.retired_on is not null then raise exception 'LG_POLICY_RETIRED' using errcode = '55000'; end if;
  if p_effective_from is null then raise exception 'LG_EFFECTIVE_DATE_REQUIRED' using errcode = '22023'; end if;
  if exists (select 1 from quizbox_league.scoring_policy_versions x where x.policy_id = p_policy and x.status = 'DRAFT') then raise exception 'LG_POLICY_DRAFT_OPEN' using errcode = '55000'; end if;
  merged := quizbox_league.policy_defaults() || coalesce(case when jsonb_typeof(p_parameters) = 'object' then p_parameters end, '{}'::jsonb);
  prob := quizbox_league.policy_shape_problems(merged);
  if jsonb_array_length(prob) > 0 then raise exception 'LG_POLICY_SHAPE: %', prob::text using errcode = '22023'; end if;
  select coalesce(max(version_no), 0) + 1 into nxt from quizbox_league.scoring_policy_versions where policy_id = p_policy;
  insert into quizbox_league.scoring_policy_versions(policy_id, version_no, parameters, effective_from, drafted_by, contributors) values (p_policy, nxt, merged, p_effective_from, auth.uid(), array[auth.uid()]) returning * into v;
  perform quizbox_league.policy_event(p_policy, v.id, 'DRAFTED', p_note, jsonb_build_object('version_no', nxt, 'effective_from', p_effective_from));
  perform quizbox_core.audit('league.policy_draft', 'league_scoring_policy', p_policy, jsonb_build_object('version_id', v.id, 'version_no', nxt, 'effective_from', p_effective_from));
  return quizbox_league.policy_version_json(v, true);
end $fn$;

-- Edit a DRAFT. The editor joins the contributors, so the editor cannot approve it either. Parameters you pass replace the draft's parameters (merged over the defaults); the date is kept when null.
create or replace function public.league_policy_revise(p_version uuid, p_parameters jsonb, p_effective_from date default null, p_note text default null) returns jsonb language plpgsql security definer set search_path = '' as $fn$
declare v quizbox_league.scoring_policy_versions; merged jsonb; prob jsonb;
begin
  perform quizbox_league.require_policy_admin();
  select * into v from quizbox_league.scoring_policy_versions where id = p_version for update;
  if not found then raise exception 'LG_POLICY_VERSION_NOT_FOUND' using errcode = 'P0002'; end if;
  if v.status <> 'DRAFT' then raise exception 'LG_POLICY_IMMUTABLE: a % version cannot change', v.status using errcode = '55000'; end if;
  merged := quizbox_league.policy_defaults() || coalesce(case when jsonb_typeof(p_parameters) = 'object' then p_parameters end, '{}'::jsonb);
  prob := quizbox_league.policy_shape_problems(merged);
  if jsonb_array_length(prob) > 0 then raise exception 'LG_POLICY_SHAPE: %', prob::text using errcode = '22023'; end if;
  update quizbox_league.scoring_policy_versions set parameters = merged, effective_from = coalesce(p_effective_from, effective_from), updated_at = now(),
         contributors = case when auth.uid() = any (contributors) then contributors else contributors || auth.uid() end
   where id = p_version returning * into v;
  perform quizbox_league.policy_event(v.policy_id, v.id, 'EDITED', p_note, jsonb_build_object('version_no', v.version_no, 'effective_from', v.effective_from));
  perform quizbox_core.audit('league.policy_revise', 'league_scoring_policy', v.policy_id, jsonb_build_object('version_id', v.id, 'version_no', v.version_no));
  return quizbox_league.policy_version_json(v, true);
end $fn$;

-- The dry run: everything approval would check, and what it would replace, WITHOUT writing anything (no row, no event, no audit entry). Works on a version in any status.
create or replace function public.league_policy_dry_run(p_version uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
declare v quizbox_league.scoring_policy_versions; chk jsonb; shape jsonb; problems jsonb; sup quizbox_league.scoring_policy_versions; today date := (now() at time zone 'UTC')::date; later date;
begin
  perform quizbox_league.require_policy_admin();
  select * into v from quizbox_league.scoring_policy_versions where id = p_version;
  if not found then raise exception 'LG_POLICY_VERSION_NOT_FOUND' using errcode = 'P0002'; end if;
  shape := quizbox_league.policy_shape_problems(v.parameters);
  chk := quizbox_league.policy_content_check(v.parameters);
  problems := shape || (chk -> 'problems');
  select max(x.effective_from) into later from quizbox_league.scoring_policy_versions x where x.policy_id = v.policy_id and x.status = 'APPROVED' and x.id <> v.id;
  if v.status = 'DRAFT' then
    if v.effective_from < today then problems := problems || jsonb_build_object('code', 'EFFECTIVE_DATE_IN_PAST', 'field', 'effective_from', 'today', today); end if;
    if later is not null and v.effective_from <= later then problems := problems || jsonb_build_object('code', 'EFFECTIVE_DATE_NOT_AFTER_APPROVED', 'field', 'effective_from', 'latest_approved', later); end if;
  end if;
  select x.* into sup from quizbox_league.scoring_policy_versions x where x.policy_id = v.policy_id and x.status = 'APPROVED' and x.id <> v.id and x.effective_from < v.effective_from order by x.effective_from desc limit 1;
  return jsonb_build_object('version_id', v.id, 'policy_id', v.policy_id, 'version_no', v.version_no, 'status', v.status, 'effective_from', v.effective_from,
    'problems', problems, 'subjects', chk -> 'subjects', 'weights_sum', chk -> 'weights_sum',
    'sample_cap', v.parameters -> 'sample_cap',
    'would_supersede', case when sup.id is null then null else jsonb_build_object('version_id', sup.id, 'version_no', sup.version_no, 'effective_from', sup.effective_from) end,
    'fingerprint_if_approved', quizbox_league.policy_fingerprint(v.parameters, v.effective_from),
    'caller_may_approve', (v.status = 'DRAFT' and not (auth.uid() = any (v.contributors))),
    'approvable', (v.status = 'DRAFT' and jsonb_array_length(problems) = 0 and not (auth.uid() = any (v.contributors))));
end $fn$;
