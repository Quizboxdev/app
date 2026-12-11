-- QuizBox Academic League: the other achievement notices of plan section 18.2.
--
-- Sent only from things that have already been decided and stored: an official result, an issued badge, a resolved weakness and a
-- special achievement. Learners are never shown a live rank, so nothing is sent about rank movement, and nothing about a revocation.
--   * First official result, and a personal best in overall mastery against earlier terms
--   * A new best ring colour at a level of competition (Top 30, 20, 10, top three)
--   * The first badge at a higher level of competition
--   * A weakness resolved
--   * A special achievement
-- Each is sent once, at most five a day per learner, and the learner can turn them off. A notice that cannot be written never stops
-- the thing it is about. Ships OFF behind flags.league_notices_v2. (The badge notice of 20261216010000 is unchanged.)
begin;

do $chk$
begin
  if to_regclass('quizbox_league.special_awards') is null then raise exception 'LG_SOURCE_SHAPE: apply 20261219030000_league_honours.sql first'; end if;
  if to_regclass('quizbox_league.curriculum_remediation_events') is null then raise exception 'LG_SOURCE_SHAPE: apply 20261205090000_league_curriculum_remediation.sql first'; end if;
end $chk$;

insert into public.platform_settings(key, value, description, scope_type)
select 'flags.league_notices_v2', 'false', 'Academic League: notices about results, ring colours, resolved weaknesses and special achievements', 'global'
where not exists (select 1 from public.platform_settings where key = 'flags.league_notices_v2' and scope_type = 'global');

create table if not exists quizbox_league.notice_log (
  learner_user_id uuid not null references public.profiles(id) on delete cascade,
  kind text not null,
  dedupe_key text not null,
  sent_at timestamptz not null default now(),
  primary key (learner_user_id, kind, dedupe_key)
);
create table if not exists quizbox_league.notice_preferences (
  learner_user_id uuid primary key references public.profiles(id) on delete cascade,
  enabled boolean not null,
  updated_at timestamptz not null default now()
);
do $$ declare t text; begin
  foreach t in array array['notice_log', 'notice_preferences'] loop
    execute format('alter table quizbox_league.%I enable row level security', t);
    execute format('revoke all on quizbox_league.%I from public, anon, authenticated', t);
  end loop;
end $$;

create or replace function quizbox_league.send_notice(p_learner uuid, p_kind text, p_key text, p_title text, p_message text, p_link text) returns void
language plpgsql volatile security definer set search_path = '' as $fn$
begin
  if not coalesce(quizbox_core.flag('flags.league_notices_v2'), false) then return; end if;
  if not coalesce((select n.enabled from quizbox_league.notice_preferences n where n.learner_user_id = p_learner), true) then return; end if;
  if (select count(*) from quizbox_league.notice_log l where l.learner_user_id = p_learner and l.sent_at > now() - interval '1 day') >= 5 then return; end if;
  insert into quizbox_league.notice_log(learner_user_id, kind, dedupe_key) values (p_learner, p_kind, p_key) on conflict do nothing;
  if not found then return; end if;
  insert into public.notifications(recipient_user_id, recipient_profile_id, recipient_email, recipient_role, type, title, message, link, entity_type, entity_id)
  select p.id, p.id, p.email, p.role, 'league_' || lower(p_kind), left(p_title, 120), left(p_message, 400), p_link, 'league_notice', null
    from public.profiles p where p.id = p_learner;
end $fn$;

create or replace function quizbox_league.result_notice() returns trigger language plpgsql security definer set search_path = '' as $fn$
begin
  begin
    if new.status = 'OFFICIAL' and new.index_code = 'QMI' and new.value is not null then
      if not exists (select 1 from quizbox_league.index_results r where r.learner_user_id = new.learner_user_id and r.index_code = 'QMI' and r.status = 'OFFICIAL' and r.id <> new.id) then
        perform quizbox_league.send_notice(new.learner_user_id, 'FIRST_RESULT', 'first', 'Your first official result', 'You now have an official overall mastery. See what it is made of and what to work on next.', '/student/insights');
      elsif new.value > (select max(r.value) from quizbox_league.index_results r where r.learner_user_id = new.learner_user_id and r.index_code = 'QMI' and r.status = 'OFFICIAL' and r.period_id <> new.period_id) then
        perform quizbox_league.send_notice(new.learner_user_id, 'PERSONAL_BEST', new.period_id::text, 'A new personal best', 'Your overall mastery is higher than in any earlier term.', '/student/insights');
      end if;
    end if;
  exception when others then raise warning 'LG_NOTICE_NOT_SENT %', sqlstate;
  end;
  return new;
end $fn$;

create or replace function quizbox_league.colour_notice() returns trigger language plpgsql security definer set search_path = '' as $fn$
declare a quizbox_league.badge_awards; v_scope text; v_order integer; v_band integer; v_earlier_band integer; v_earlier_order integer; v_where text;
begin
  if new.event_type <> 'ISSUED' then return new; end if;
  begin
    select * into a from quizbox_league.badge_awards where id = new.award_id;
    select d.scope into v_scope from quizbox_league.badge_definitions d where d.id = a.definition_id;
    v_order := case v_scope when 'NATIONAL_OVERALL' then 5 when 'NATIONAL_SUBJECT' then 4 when 'REGION' then 3 when 'SCHOOL' then 2 else 1 end;
    v_where := case v_scope when 'NATIONAL_OVERALL' then 'the national overall ranking' when 'NATIONAL_SUBJECT' then 'a national subject ranking' when 'REGION' then 'your region' when 'SCHOOL' then 'your school' else 'your class' end;
    v_band := case when a.exact_rank <= 3 then 4 when a.exact_rank <= 10 then 3 when a.exact_rank <= 20 then 2 when a.exact_rank <= 30 then 1 else 0 end;
    select max(case when o.exact_rank <= 3 then 4 when o.exact_rank <= 10 then 3 when o.exact_rank <= 20 then 2 when o.exact_rank <= 30 then 1 else 0 end)
      into v_earlier_band
      from quizbox_league.badge_awards o join quizbox_league.badge_definitions d on d.id = o.definition_id
     where o.recipient_user_id = a.recipient_user_id and o.id <> a.id and d.scope = v_scope;
    select max(case d.scope when 'NATIONAL_OVERALL' then 5 when 'NATIONAL_SUBJECT' then 4 when 'REGION' then 3 when 'SCHOOL' then 2 else 1 end)
      into v_earlier_order
      from quizbox_league.badge_awards o join quizbox_league.badge_definitions d on d.id = o.definition_id
     where o.recipient_user_id = a.recipient_user_id and o.id <> a.id;
    if v_band > coalesce(v_earlier_band, 0) then
      perform quizbox_league.send_notice(a.recipient_user_id, 'RING_COLOUR', v_scope || ':' || v_band,
        case v_band when 4 then 'A championship place' when 3 then 'You entered the Top 10' when 2 then 'You unlocked green' else 'You unlocked yellow' end,
        'In ' || v_where || ' you were ranked ' || a.exact_rank || ' of ' || a.eligible_cohort || '.', '/student/trophies');
    end if;
    if v_earlier_order is not null and v_order > v_earlier_order then
      perform quizbox_league.send_notice(a.recipient_user_id, 'HIGHER_SCOPE', v_scope, 'You reached a higher level', 'You now hold a badge from ' || v_where || '.', '/student/trophies');
    end if;
  exception when others then raise warning 'LG_NOTICE_NOT_SENT %', sqlstate;
  end;
  return new;
end $fn$;

create or replace function quizbox_league.improvement_notice() returns trigger language plpgsql security definer set search_path = '' as $fn$
declare v_title text;
begin
  begin
    if new.status = 'RESOLVED' then
      select n.title into v_title from public.curriculum_nodes n where n.id = new.node_id;
      perform quizbox_league.send_notice(new.learner_user_id, 'IMPROVED', new.period_id::text || ':' || new.node_id::text, 'You closed a gap',
        'Your latest work shows ' || coalesce(v_title, 'a topic you were working on') || ' is no longer a weak area.', '/student/insights');
    end if;
  exception when others then raise warning 'LG_NOTICE_NOT_SENT %', sqlstate;
  end;
  return new;
end $fn$;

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

commit;
notify pgrst, 'reload schema';
