create or replace function public.league_badge_revoke(p_award uuid, p_reason text) returns jsonb language plpgsql security definer set search_path = '' as $fn$
declare a quizbox_league.badge_awards;
begin
  perform quizbox_league.require_badges_admin();
  if p_award is null or length(btrim(coalesce(p_reason, ''))) < 10 then raise exception 'LG_BADGE_REVOCATION_REASON_REQUIRED' using errcode = '22023'; end if;
  select * into a from quizbox_league.badge_awards where id = p_award for update;
  if a.id is null then raise exception 'LG_BADGE_NOT_FOUND' using errcode = 'P0002'; end if;
  if a.verification_status = 'REVOKED' then return jsonb_build_object('id', a.id, 'credential_id', a.credential_id, 'verification_status', a.verification_status, 'idempotent', true); end if;
  update quizbox_league.badge_awards set verification_status = 'REVOKED', revoked_at = now(), revoked_by = auth.uid(), revocation_reason = btrim(p_reason) where id = a.id returning * into a;
  insert into quizbox_league.badge_award_events(award_id, event_type, details, actor_user_id) values (a.id, 'REVOKED', jsonb_build_object('reason', a.revocation_reason), auth.uid());
  perform quizbox_core.audit('league.badge_revoked', 'league_badge_award', a.id, jsonb_build_object('credential_id', a.credential_id, 'reason', a.revocation_reason));
  return jsonb_build_object('id', a.id, 'credential_id', a.credential_id, 'verification_status', a.verification_status, 'idempotent', false);
end $fn$;

revoke all on function quizbox_league.badge_event_guard(), quizbox_league.require_badges_admin() from public, anon, authenticated;
revoke all on function public.league_badge_qualify_preview(text, integer, integer, text, text), public.league_badge_issue(uuid, text, integer, integer, text, text, uuid, text, text, uuid, uuid, uuid, uuid, uuid, text, text), public.league_badge_awards_read(uuid, text, integer), public.league_badge_revoke(uuid, text) from public, anon, authenticated;
grant execute on function public.league_badge_qualify_preview(text, integer, integer, text, text), public.league_badge_issue(uuid, text, integer, integer, text, text, uuid, text, text, uuid, uuid, uuid, uuid, uuid, text, text), public.league_badge_awards_read(uuid, text, integer), public.league_badge_revoke(uuid, text) to authenticated;


notify pgrst, 'reload schema';
