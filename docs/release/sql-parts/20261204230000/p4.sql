-- What approval needs on top of the shape: the policy must be complete and agree with the curriculum. Returns {problems: [{code, field, ...}], subjects: [...], weights_sum}.
-- subjects: for each required subject, its title, number of topics n, quota q = floor(cap / n) and remainder r = cap - n * q.
create or replace function quizbox_league.policy_content_check(p jsonb) returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
declare problems jsonb := '[]'::jsonb; subjects jsonb := '[]'::jsonb; e jsonb; cap int; n int; q int; ttl text; typ text; wsum numeric := 0; lv text;
begin
  cap := coalesce((p ->> 'sample_cap')::int, 50);
  if not (p ? 'level_codes') then problems := problems || jsonb_build_object('code', 'LEVEL_CODES_MISSING', 'field', 'level_codes');
  elsif jsonb_typeof(p -> 'level_codes') = 'array' then
    for lv in select jsonb_array_elements_text(p -> 'level_codes') loop
      if not exists (select 1 from public.academic_levels a where a.code = lv and coalesce(a.is_active, true)) then problems := problems || jsonb_build_object('code', 'LEVEL_UNKNOWN', 'field', 'level_codes', 'value', lv); end if;
    end loop;
  end if;
  if not (p ? 'required_subjects') then problems := problems || jsonb_build_object('code', 'SUBJECTS_MISSING', 'field', 'required_subjects');
  elsif jsonb_typeof(p -> 'required_subjects') = 'array' then
    for e in select x from jsonb_array_elements(p -> 'required_subjects') x loop
      continue when jsonb_typeof(e) <> 'object' or (e ->> 'subject_node_id') is null or (e ->> 'subject_node_id') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' or quizbox_league.policy_num(e, 'weight') is null;
      wsum := wsum + quizbox_league.policy_num(e, 'weight');
      select c.title, c.node_type::text into ttl, typ from public.curriculum_nodes c where c.id = (e ->> 'subject_node_id')::uuid;
      if not found then problems := problems || jsonb_build_object('code', 'SUBJECT_NOT_FOUND', 'field', 'required_subjects', 'subject_node_id', e ->> 'subject_node_id'); continue; end if;
      if lower(typ) <> 'subject' then problems := problems || jsonb_build_object('code', 'NODE_NOT_A_SUBJECT', 'field', 'required_subjects', 'subject_node_id', e ->> 'subject_node_id', 'node_type', typ); continue; end if;
      with recursive d(id) as (select c.id from public.curriculum_nodes c where c.parent_id = (e ->> 'subject_node_id')::uuid union select c.id from public.curriculum_nodes c join d on c.parent_id = d.id)
      select count(*) into n from public.curriculum_nodes c join d on d.id = c.id where lower(c.node_type::text) = 'topic';
      if n = 0 then problems := problems || jsonb_build_object('code', 'SUBJECT_HAS_NO_TOPICS', 'field', 'required_subjects', 'subject_node_id', e ->> 'subject_node_id');
      elsif n > cap then problems := problems || jsonb_build_object('code', 'SUBJECT_TOPICS_EXCEED_SAMPLE', 'field', 'required_subjects', 'subject_node_id', e ->> 'subject_node_id', 'topics', n, 'sample_cap', cap);
      end if;
      q := case when n > 0 then cap / n end;
      subjects := subjects || jsonb_build_object('subject_node_id', e ->> 'subject_node_id', 'title', ttl, 'weight', e -> 'weight', 'topics', n, 'quota_per_topic', q, 'remainder', case when n > 0 then cap - n * q end);
    end loop;
    if wsum <> 100 then problems := problems || jsonb_build_object('code', 'WEIGHTS_NOT_100', 'field', 'required_subjects', 'sum', wsum); end if;
  end if;
  return jsonb_build_object('problems', problems, 'subjects', subjects, 'weights_sum', wsum);
end $fn$;

-- The fingerprint a stored result will cite.
create or replace function quizbox_league.policy_fingerprint(p jsonb, p_effective date) returns text language sql immutable set search_path = '' as $fn$
  select encode(sha256(convert_to(p::text || '|' || p_effective::text, 'UTF8')), 'hex')
$fn$;

-- The version of a policy that applies on a date (null when none). Private: the readers and, later, the scoring functions use it.
create or replace function quizbox_league.policy_active_version(p_market uuid, p_code text, p_on date) returns quizbox_league.scoring_policy_versions language sql stable security definer set search_path = '' as $fn$
  select v.* from quizbox_league.scoring_policies pol join quizbox_league.scoring_policy_versions v on v.policy_id = pol.id
   where pol.market_id = p_market and pol.code = p_code and v.status = 'APPROVED' and v.effective_from <= p_on and (pol.retired_on is null or p_on < pol.retired_on)
   order by v.effective_from desc, v.version_no desc limit 1
$fn$;

create or replace function quizbox_league.policy_version_json(v quizbox_league.scoring_policy_versions, p_admin boolean) returns jsonb language sql stable security definer set search_path = '' as $fn$
  select jsonb_build_object('version_id', v.id, 'policy_id', v.policy_id, 'version_no', v.version_no, 'status', v.status, 'effective_from', v.effective_from, 'parameters', v.parameters, 'content_hash', v.content_hash,
                            'decided_at', v.decided_at)
         || case when p_admin then jsonb_build_object('drafted_by', v.drafted_by, 'contributors', to_jsonb(v.contributors), 'decided_by', v.decided_by, 'decision_note', v.decision_note) else '{}'::jsonb end
$fn$;

create or replace function quizbox_league.policy_event(p_policy uuid, p_version uuid, p_event text, p_note text, p_details jsonb default '{}') returns void language sql security definer set search_path = '' as $fn$
  insert into quizbox_league.scoring_policy_events(policy_id, version_id, event, actor_user_id, note, details) values (p_policy, p_version, p_event, auth.uid(), p_note, coalesce(p_details, '{}'::jsonb))
$fn$;

create or replace function quizbox_league.require_policy_admin() returns void language plpgsql stable security definer set search_path = '' as $fn$
begin
  perform quizbox_league.require_policy_on();
  if not quizbox_league.is_admin() then raise exception 'LG_NOT_AUTHORISED' using errcode = '42501'; end if;
end $fn$;

-- ---------------------------------------------------------------------------------------------------------------------------------- administrator functions
create or replace function public.league_policy_create(p_market uuid, p_code text, p_name text) returns jsonb language plpgsql security definer set search_path = '' as $fn$
declare pol quizbox_league.scoring_policies;
begin
  perform quizbox_league.require_policy_admin();
  if not exists (select 1 from public.markets where id = p_market) then raise exception 'LG_MARKET_NOT_FOUND' using errcode = 'P0002'; end if;
  if p_code is null or p_code !~ '^[a-z0-9][a-z0-9_-]{1,39}$' then raise exception 'LG_POLICY_CODE_INVALID' using errcode = '22023'; end if;
  if p_name is null or btrim(p_name) = '' then raise exception 'LG_NAME_REQUIRED' using errcode = '22023'; end if;
  insert into quizbox_league.scoring_policies(market_id, code, name, created_by) values (p_market, p_code, btrim(p_name), auth.uid()) returning * into pol;
  perform quizbox_league.policy_event(pol.id, null, 'CREATED', null, jsonb_build_object('code', pol.code));
  perform quizbox_core.audit('league.policy_create', 'league_scoring_policy', pol.id, jsonb_build_object('market_id', p_market, 'code', pol.code));
  return jsonb_build_object('policy_id', pol.id, 'market_id', pol.market_id, 'code', pol.code, 'name', pol.name);
end $fn$;
