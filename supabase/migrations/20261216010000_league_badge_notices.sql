-- QuizBox Academic League, Phase 10: a notice to the learner when a badge is issued (plan section 18.2).
--
-- One notice per award, written from the registry's ISSUED event, so issuing the same ranking again says nothing again.
-- Learners are never shown a live rank, so nothing is sent about rank movement, and nothing about a badge being revoked.
-- Ships OFF behind flags.league_badge_notices_v1; the trophy cabinet switch must also be on, since the notice links there.
-- A notice that cannot be written never stops a badge being issued.
begin;

do $chk$
begin
  if to_regclass('quizbox_league.badge_award_events') is null then raise exception 'LG_SOURCE_SHAPE: apply 20261208020000_league_badge_registry.sql first'; end if;
end $chk$;

insert into public.platform_settings(key, value, description, scope_type)
select 'flags.league_badge_notices_v1', 'false', 'Academic League: tell a learner when a badge is issued (needs the trophy cabinet switch)', 'global'
where not exists (select 1 from public.platform_settings where key = 'flags.league_badge_notices_v1' and scope_type = 'global');

create or replace function quizbox_league.badge_notice() returns trigger language plpgsql security definer set search_path = '' as $fn$
declare a quizbox_league.badge_awards; v_label text; v_first boolean;
begin
  if new.event_type <> 'ISSUED' or not coalesce(quizbox_core.flag('flags.league_badge_notices_v1'), false)
     or not coalesce(quizbox_core.flag('flags.league_trophy_cabinet_v1'), false) then return new; end if;
  begin
    select * into a from quizbox_league.badge_awards where id = new.award_id;
    select label into v_label from quizbox_league.badge_definitions where id = a.definition_id;
    v_first := not exists (select 1 from quizbox_league.badge_awards o where o.recipient_user_id = a.recipient_user_id and o.id <> a.id);
    insert into public.notifications(recipient_user_id, recipient_profile_id, recipient_email, recipient_role, type, title, message, link, entity_type, entity_id)
    select p.id, p.id, p.email, p.role, 'league_badge',
           case when v_first then 'Your first Q-Badge' else 'You earned a Q-Badge' end,
           left(v_label || ': you were ranked ' || a.exact_rank || ' of ' || a.eligible_cohort || '. It is in your trophy cabinet.', 400),
           '/student/trophies', 'league_badge_award', a.id
      from public.profiles p where p.id = a.recipient_user_id;
  exception when others then
    raise warning 'LG_BADGE_NOTICE_NOT_SENT %', sqlstate;
  end;
  return new;
end $fn$;

revoke all on function quizbox_league.badge_notice() from public, anon, authenticated;
drop trigger if exists badge_award_events_notice on quizbox_league.badge_award_events;
create trigger badge_award_events_notice after insert on quizbox_league.badge_award_events for each row execute function quizbox_league.badge_notice();

commit;
notify pgrst, 'reload schema';
