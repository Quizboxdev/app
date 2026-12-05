create or replace function public.league_policy_approve(p_version uuid, p_note text default null) returns jsonb language plpgsql security definer set search_path = '' as $fn$
declare v quizbox_league.scoring_policy_versions; pol quizbox_league.scoring_policies; chk jsonb; problems jsonb; today date := (now() at time zone 'UTC')::date; later date; h text;
begin
  perform quizbox_league.require_policy_admin();
  select * into v from quizbox_league.scoring_policy_versions where id = p_version;
  if not found then raise exception 'LG_POLICY_VERSION_NOT_FOUND' using errcode = 'P0002'; end if;
  select * into pol from quizbox_league.scoring_policies where id = v.policy_id for update;                                        -- one decision at a time per policy
  select * into v from quizbox_league.scoring_policy_versions where id = p_version for update;
  if v.status <> 'DRAFT' then raise exception 'LG_POLICY_NOT_DRAFT: this version is already %', v.status using errcode = '55000'; end if;
  if pol.retired_on is not null then raise exception 'LG_POLICY_RETIRED' using errcode = '55000'; end if;
  if auth.uid() = any (v.contributors) then raise exception 'LG_SELF_APPROVAL: a different administrator must approve a version you drafted or edited' using errcode = '42501'; end if;
  problems := quizbox_league.policy_shape_problems(v.parameters);
  chk := quizbox_league.policy_content_check(v.parameters);
  problems := problems || (chk -> 'problems');
  if jsonb_array_length(problems) > 0 then raise exception 'LG_POLICY_INVALID: %', problems::text using errcode = '22023'; end if;
  if v.effective_from < today then raise exception 'LG_EFFECTIVE_DATE_IN_PAST: % is before today (UTC)', v.effective_from using errcode = '22023'; end if;
  select max(x.effective_from) into later from quizbox_league.scoring_policy_versions x where x.policy_id = v.policy_id and x.status = 'APPROVED';
  if later is not null and v.effective_from <= later then raise exception 'LG_EFFECTIVE_DATE_NOT_AFTER_APPROVED: % must be after %', v.effective_from, later using errcode = '22023'; end if;
  h := quizbox_league.policy_fingerprint(v.parameters, v.effective_from);
  update quizbox_league.scoring_policy_versions set status = 'APPROVED', decided_by = auth.uid(), decided_at = now(), decision_note = nullif(btrim(coalesce(p_note, '')), ''), content_hash = h, updated_at = now()
   where id = p_version returning * into v;
  perform quizbox_league.policy_event(v.policy_id, v.id, 'APPROVED', p_note, jsonb_build_object('version_no', v.version_no, 'effective_from', v.effective_from, 'content_hash', h));
  perform quizbox_core.audit('league.policy_approve', 'league_scoring_policy', v.policy_id, jsonb_build_object('version_id', v.id, 'version_no', v.version_no, 'effective_from', v.effective_from, 'content_hash', h));
  return quizbox_league.policy_version_json(v, true);
end $fn$;

create or replace function public.league_policy_reject(p_version uuid, p_reason text) returns jsonb language plpgsql security definer set search_path = '' as $fn$
declare v quizbox_league.scoring_policy_versions;
begin
  perform quizbox_league.require_policy_admin();
  if p_reason is null or length(btrim(p_reason)) < 3 then raise exception 'LG_REASON_REQUIRED' using errcode = '22023'; end if;
  select * into v from quizbox_league.scoring_policy_versions where id = p_version for update;
  if not found then raise exception 'LG_POLICY_VERSION_NOT_FOUND' using errcode = 'P0002'; end if;
  if v.status <> 'DRAFT' then raise exception 'LG_POLICY_NOT_DRAFT: this version is already %', v.status using errcode = '55000'; end if;
  update quizbox_league.scoring_policy_versions set status = 'REJECTED', decided_by = auth.uid(), decided_at = now(), decision_note = btrim(p_reason), updated_at = now() where id = p_version returning * into v;
  perform quizbox_league.policy_event(v.policy_id, v.id, 'REJECTED', p_reason, jsonb_build_object('version_no', v.version_no));
  perform quizbox_core.audit('league.policy_reject', 'league_scoring_policy', v.policy_id, jsonb_build_object('version_id', v.id, 'version_no', v.version_no));
  return quizbox_league.policy_version_json(v, true);
end $fn$;

-- Retire a policy from a date (not before today): from then on no version of it applies. The history and every approved version stay. Done once.
create or replace function public.league_policy_retire(p_policy uuid, p_on date, p_reason text) returns jsonb language plpgsql security definer set search_path = '' as $fn$
declare pol quizbox_league.scoring_policies; today date := (now() at time zone 'UTC')::date;
begin
  perform quizbox_league.require_policy_admin();
  if p_reason is null or length(btrim(p_reason)) < 3 then raise exception 'LG_REASON_REQUIRED' using errcode = '22023'; end if;
  if p_on is null or p_on < today then raise exception 'LG_RETIRE_DATE_INVALID' using errcode = '22023'; end if;
  select * into pol from quizbox_league.scoring_policies where id = p_policy for update;
  if not found then raise exception 'LG_POLICY_NOT_FOUND' using errcode = 'P0002'; end if;
  if pol.retired_on is not null then raise exception 'LG_POLICY_RETIRED' using errcode = '55000'; end if;
  update quizbox_league.scoring_policies set retired_on = p_on, retired_by = auth.uid() where id = p_policy returning * into pol;
  perform quizbox_league.policy_event(p_policy, null, 'RETIRED', p_reason, jsonb_build_object('retired_on', p_on));
  perform quizbox_core.audit('league.policy_retire', 'league_scoring_policy', p_policy, jsonb_build_object('retired_on', p_on));
  return jsonb_build_object('policy_id', pol.id, 'retired_on', pol.retired_on);
end $fn$;

-- ---------------------------------------------------------------------------------------------------------------------------------- readers
-- The policy that applies on a date (today by default): any market member may read it, because anyone contesting a ranking must be able to see the rule. Approved versions only; null when none applies.
-- Who drafted and approved it, and the decision note, are shown to administrators only.
create or replace function public.league_policy_active(p_market uuid, p_code text, p_on date default null) returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
declare v quizbox_league.scoring_policy_versions; d date := coalesce(p_on, (now() at time zone 'UTC')::date);
begin
  perform quizbox_league.require_policy_on();
  if not quizbox_league.market_ok(p_market) then raise exception 'LG_MARKET_FORBIDDEN' using errcode = '42501'; end if;
  v := quizbox_league.policy_active_version(p_market, p_code, d);
  if v.id is null then return null; end if;
  return quizbox_league.policy_version_json(v, quizbox_league.is_admin()) || jsonb_build_object('code', p_code, 'applies_on', d);
end $fn$;

-- The policies of a market with their versions. Administrators see drafts and rejected versions and who acted; market members see approved versions only.
create or replace function public.league_policy_list(p_market uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
declare adm boolean;
begin
  perform quizbox_league.require_policy_on();
  if not quizbox_league.market_ok(p_market) then raise exception 'LG_MARKET_FORBIDDEN' using errcode = '42501'; end if;
  adm := quizbox_league.is_admin();
  return coalesce((select jsonb_agg(jsonb_build_object('policy_id', pol.id, 'code', pol.code, 'name', pol.name, 'retired_on', pol.retired_on,
           'versions', coalesce((select jsonb_agg(quizbox_league.policy_version_json(v, adm) order by v.version_no) from quizbox_league.scoring_policy_versions v
                                  where v.policy_id = pol.id and (adm or v.status = 'APPROVED')), '[]'::jsonb)) order by pol.code)
                     from quizbox_league.scoring_policies pol where pol.market_id = p_market), '[]'::jsonb);
end $fn$;

-- The history of a policy (administrators only).
create or replace function public.league_policy_events(p_policy uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
begin
  perform quizbox_league.require_policy_admin();
  return coalesce((select jsonb_agg(jsonb_build_object('seq', e.seq, 'event', e.event, 'version_id', e.version_id, 'actor_user_id', e.actor_user_id, 'note', e.note, 'details', e.details, 'at', e.at) order by e.seq)
                     from quizbox_league.scoring_policy_events e where e.policy_id = p_policy), '[]'::jsonb);
end $fn$;
