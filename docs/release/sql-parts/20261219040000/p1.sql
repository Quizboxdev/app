-- QuizBox Academic League: the facts printed on a badge certificate.
--
-- public.league_badge_certificate gives them to the learner, or a guardian with progress permission, for a badge that still stands.
-- It is the only League reader that returns the learner's name, and only to those two. The certificate carries a QR code to the
-- public check page, which answers only while sharing is turned on for that badge ('shared' says whether it is).
-- Ships OFF behind flags.league_certificates_v1.
begin;

do $chk$
begin
  if to_regprocedure('quizbox_league.badge_shared(uuid)') is null then raise exception 'LG_SOURCE_SHAPE: apply 20261217010000_league_badge_verification.sql first'; end if;
end $chk$;

insert into public.platform_settings(key, value, description, scope_type)
select 'flags.league_certificates_v1', 'false', 'Academic League: learners download a certificate for a badge', 'global'
where not exists (select 1 from public.platform_settings where key = 'flags.league_certificates_v1' and scope_type = 'global');

create or replace function public.league_badge_certificate(p_award uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
declare a quizbox_league.badge_awards; out jsonb;
begin
  if not coalesce(quizbox_core.flag('flags.league_certificates_v1'), false) then raise exception 'QB_FEATURE_DISABLED' using errcode = '55000'; end if;
  select * into a from quizbox_league.badge_awards where id = p_award;
  -- Someone else's badge, an unknown one and a withdrawn one all answer the same.
  if a.id is null or auth.uid() is null or a.verification_status <> 'FINALIZED'
     or (auth.uid() <> a.recipient_user_id and not quizbox_league.consented_guardian(auth.uid(), a.recipient_user_id)) then
    raise exception 'LG_BADGE_NOT_FOUND' using errcode = 'P0002';
  end if;
  select jsonb_build_object('name', pr.full_name, 'badge', d.label, 'material', a.material, 'scope', d.scope, 'category', a.achievement_category, 'rank', a.exact_rank,
           'group_size', a.eligible_cohort, 'level_code', a.level_code, 'market', m.name, 'academic_year', p.academic_year, 'term', p.term,
           'credential_id', a.credential_id, 'awarded_on', a.awarded_at::date, 'shared', quizbox_league.badge_shared(a.id))
    into out
    from quizbox_league.badge_awards x
    join quizbox_league.badge_definitions d on d.id = a.definition_id
    join public.profiles pr on pr.id = a.recipient_user_id
    join public.markets m on m.id = a.market_id
    left join quizbox_league.academic_periods p on p.id = a.award_period_id
    left join public.student_profiles sp on sp.user_id = a.recipient_user_id
    left join public.learner_consent lc on lc.user_id = a.recipient_user_id
   where x.id = a.id and sp.erased_at is null and coalesce(lc.status::text, 'not_required') <> 'withdrawn';
  if out is null then raise exception 'LG_BADGE_NOT_FOUND' using errcode = 'P0002'; end if;
  return out;
end $fn$;

revoke all on function public.league_badge_certificate(uuid) from public, anon, authenticated;
grant execute on function public.league_badge_certificate(uuid) to authenticated;

commit;
notify pgrst, 'reload schema';
