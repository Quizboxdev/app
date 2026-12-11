create or replace function quizbox_league.special_notice() returns trigger language plpgsql security definer set search_path = '' as $fn$
begin
  begin
    perform quizbox_league.send_notice(new.learner_user_id, 'SPECIAL', new.code || ':' || coalesce(new.period_id::text, 'all'), 'A special achievement',
      'You earned ' || (select d.label from quizbox_league.special_definitions d where d.code = new.code) || '. It is in your trophy cabinet.', '/student/trophies');
  exception when others then raise warning 'LG_NOTICE_NOT_SENT %', sqlstate;
  end;
  return new;
end $fn$;

drop trigger if exists index_results_notice on quizbox_league.index_results;
create trigger index_results_notice after insert on quizbox_league.index_results for each row execute function quizbox_league.result_notice();
drop trigger if exists badge_award_events_colour_notice on quizbox_league.badge_award_events;
create trigger badge_award_events_colour_notice after insert on quizbox_league.badge_award_events for each row execute function quizbox_league.colour_notice();
drop trigger if exists curriculum_remediation_notice on quizbox_league.curriculum_remediation_events;
create trigger curriculum_remediation_notice after insert on quizbox_league.curriculum_remediation_events for each row execute function quizbox_league.improvement_notice();
drop trigger if exists special_awards_notice on quizbox_league.special_awards;
create trigger special_awards_notice after insert on quizbox_league.special_awards for each row execute function quizbox_league.special_notice();

create or replace function public.league_notice_preference() returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
begin
  if not coalesce(quizbox_core.flag('flags.league_notices_v2'), false) then raise exception 'QB_FEATURE_DISABLED' using errcode = '55000'; end if;
  if auth.uid() is null then raise exception 'LG_NOT_AUTHORISED' using errcode = '42501'; end if;
  return jsonb_build_object('enabled', coalesce((select n.enabled from quizbox_league.notice_preferences n where n.learner_user_id = auth.uid()), true));
end $fn$;

create or replace function public.league_notice_preference_set(p_enabled boolean) returns jsonb language plpgsql volatile security definer set search_path = '' as $fn$
begin
  if not coalesce(quizbox_core.flag('flags.league_notices_v2'), false) then raise exception 'QB_FEATURE_DISABLED' using errcode = '55000'; end if;
  if auth.uid() is null or p_enabled is null then raise exception 'LG_NOT_AUTHORISED' using errcode = '42501'; end if;
  insert into quizbox_league.notice_preferences(learner_user_id, enabled) values (auth.uid(), p_enabled)
  on conflict (learner_user_id) do update set enabled = excluded.enabled, updated_at = now();
  return jsonb_build_object('enabled', p_enabled);
end $fn$;

revoke all on function quizbox_league.send_notice(uuid, text, text, text, text, text), quizbox_league.result_notice(), quizbox_league.colour_notice(), quizbox_league.improvement_notice(), quizbox_league.special_notice() from public, anon, authenticated;
revoke all on function public.league_notice_preference(), public.league_notice_preference_set(boolean) from public, anon, authenticated;
grant execute on function public.league_notice_preference(), public.league_notice_preference_set(boolean) to authenticated;


notify pgrst, 'reload schema';
