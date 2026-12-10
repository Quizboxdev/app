-- QuizBox Academic League, Phase 10: sharing a badge and checking a shared credential (plan section 17).
--
-- Nothing can be checked until sharing is turned on for that one award:
--   * by the learner, for their own award, unless they are recorded as a minor;
--   * by a guardian who has the learner's progress permission.
-- The public check says what the badge is, the term, the rank, the group size and whether it still stands. It never says whose it is:
-- no name, identifier, school, class or level. An unshared, unknown or withdrawn-consent credential answers exactly the same: not found.
-- Sharing choices are append-only. Ships OFF behind flags.league_badge_verification_v1.
begin;

do $chk$
begin
  if to_regprocedure('quizbox_league.consented_guardian(uuid,uuid)') is null then raise exception 'LG_SOURCE_SHAPE: apply 20261212010000_league_integrity.sql first'; end if;
end $chk$;

insert into public.platform_settings(key, value, description, scope_type)
select 'flags.league_badge_verification_v1', 'false', 'Academic League: share a badge and check a shared credential without signing in', 'global'
where not exists (select 1 from public.platform_settings where key = 'flags.league_badge_verification_v1' and scope_type = 'global');

create table if not exists quizbox_league.badge_share_events (
  id bigint generated always as identity primary key,
  award_id uuid not null references quizbox_league.badge_awards(id) on delete cascade,
  shared boolean not null,
  actor_user_id uuid not null,
  created_at timestamptz not null default now()
);
create index if not exists badge_share_events_award on quizbox_league.badge_share_events(award_id, id desc);
alter table quizbox_league.badge_share_events enable row level security;
revoke all on quizbox_league.badge_share_events from public, anon, authenticated;

create or replace function quizbox_league.require_badge_verification_on() returns void language plpgsql stable security definer set search_path = '' as $fn$
begin
  if not coalesce(quizbox_core.flag('flags.league_badge_verification_v1'), false) then raise exception 'QB_FEATURE_DISABLED' using errcode = '55000'; end if;
end $fn$;

create or replace function quizbox_league.badge_shared(p_award uuid) returns boolean language sql stable security definer set search_path = '' as $fn$
  select coalesce((select e.shared from quizbox_league.badge_share_events e where e.award_id = p_award order by e.id desc limit 1), false)
$fn$;

-- Who may turn sharing of this learner's awards ON.
create or replace function quizbox_league.may_share_badges(p_actor uuid, p_learner uuid) returns boolean language sql stable security definer set search_path = '' as $fn$
  select p_actor is not null and (
    quizbox_league.consented_guardian(p_actor, p_learner)
    or (p_actor = p_learner and not exists (select 1 from public.student_profiles sp where sp.user_id = p_learner and sp.is_minor)))
$fn$;

create or replace function public.league_badge_sharing(p_learner uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
begin
  perform quizbox_league.require_badge_verification_on();
  if auth.uid() is null or p_learner is null or (auth.uid() <> p_learner and not quizbox_league.consented_guardian(auth.uid(), p_learner)) then
    raise exception 'LG_NOT_AUTHORISED' using errcode = '42501';
  end if;
  return jsonb_build_object('may_share', quizbox_league.may_share_badges(auth.uid(), p_learner), 'awards', coalesce((
    select jsonb_agg(jsonb_build_object('award_id', a.id, 'credential_id', a.credential_id, 'badge', d.label, 'rank', a.exact_rank, 'status', a.verification_status,
             'shared', quizbox_league.badge_shared(a.id)) order by a.awarded_at desc, a.id)
      from quizbox_league.badge_awards a join quizbox_league.badge_definitions d on d.id = a.definition_id where a.recipient_user_id = p_learner), '[]'::jsonb));
end $fn$;

create or replace function public.league_badge_share(p_award uuid, p_shared boolean) returns jsonb language plpgsql volatile security definer set search_path = '' as $fn$
declare a quizbox_league.badge_awards;
begin
  perform quizbox_league.require_badge_verification_on();
  if p_award is null or p_shared is null then raise exception 'LG_ARGUMENT_REQUIRED' using errcode = '22023'; end if;
  select * into a from quizbox_league.badge_awards where id = p_award for update;
  -- Someone else's award and an unknown one answer the same.
  if a.id is null or auth.uid() is null or (auth.uid() <> a.recipient_user_id and not quizbox_league.consented_guardian(auth.uid(), a.recipient_user_id)) then
    raise exception 'LG_BADGE_NOT_FOUND' using errcode = 'P0002';
  end if;
  -- Turning sharing off is open to the learner too, whatever their age.
  if p_shared and not quizbox_league.may_share_badges(auth.uid(), a.recipient_user_id) then raise exception 'LG_BADGE_SHARE_NEEDS_GUARDIAN' using errcode = '42501'; end if;
  if p_shared and a.verification_status <> 'FINALIZED' then raise exception 'LG_BADGE_NOT_SHAREABLE' using errcode = '55000'; end if;
  if quizbox_league.badge_shared(a.id) <> p_shared then
    insert into quizbox_league.badge_share_events(award_id, shared, actor_user_id) values (a.id, p_shared, auth.uid());
  end if;
  return jsonb_build_object('award_id', a.id, 'shared', p_shared);
end $fn$;

create or replace function public.league_badge_verify(p_credential text) returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
declare out jsonb;
begin
  perform quizbox_league.require_badge_verification_on();
  select jsonb_build_object('found', true, 'credential_id', a.credential_id, 'badge', d.label, 'material', a.material, 'rank', a.exact_rank, 'group_size', a.eligible_cohort,
           'academic_year', p.academic_year, 'term', p.term, 'market', m.name, 'awarded_on', a.awarded_at::date,
           'status', case a.verification_status when 'FINALIZED' then 'VALID' when 'REVOKED' then 'REVOKED' else 'REPLACED' end)
    into out
    from quizbox_league.badge_awards a
    join quizbox_league.badge_definitions d on d.id = a.definition_id
    join public.markets m on m.id = a.market_id
    left join quizbox_league.academic_periods p on p.id = a.award_period_id
    left join public.student_profiles sp on sp.user_id = a.recipient_user_id
    left join public.learner_consent lc on lc.user_id = a.recipient_user_id
   where a.credential_id = upper(btrim(coalesce(p_credential, ''))) and quizbox_league.badge_shared(a.id)
     and sp.erased_at is null and coalesce(lc.status::text, 'not_required') <> 'withdrawn';
  return coalesce(out, jsonb_build_object('found', false));
end $fn$;

revoke all on function quizbox_league.require_badge_verification_on(), quizbox_league.badge_shared(uuid), quizbox_league.may_share_badges(uuid, uuid) from public, anon, authenticated;
revoke all on function public.league_badge_sharing(uuid), public.league_badge_share(uuid, boolean), public.league_badge_verify(text) from public, anon, authenticated;
grant execute on function public.league_badge_sharing(uuid), public.league_badge_share(uuid, boolean) to authenticated;
grant execute on function public.league_badge_verify(text) to anon, authenticated;

commit;
notify pgrst, 'reload schema';
