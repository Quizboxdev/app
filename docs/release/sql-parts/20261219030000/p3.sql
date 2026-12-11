-- A learner's own special achievements, with the approved ones still to earn (shown locked). The learner or a consented guardian.
create or replace function public.league_special_mine(p_learner uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
begin
  perform quizbox_league.require_special_on();
  if p_learner is null or (auth.uid() <> p_learner and not quizbox_league.consented_guardian(auth.uid(), p_learner)) then raise exception 'LG_NOT_AUTHORISED' using errcode = '42501'; end if;
  return jsonb_build_object(
    'earned', coalesce((select jsonb_agg(jsonb_build_object('code', d.code, 'label', d.label, 'description', d.description, 'awarded_on', a.awarded_at::date,
                 'academic_year', p.academic_year, 'term', p.term) order by a.awarded_at desc, d.code)
               from quizbox_league.special_awards a join quizbox_league.special_definitions d on d.code = a.code
               left join quizbox_league.academic_periods p on p.id = a.period_id where a.learner_user_id = p_learner), '[]'::jsonb),
    'locked', coalesce((select jsonb_agg(jsonb_build_object('code', d.code, 'label', d.label, 'description', d.description) order by d.code)
               from quizbox_league.special_definitions d where d.status = 'APPROVED'
                and not exists (select 1 from quizbox_league.special_awards a where a.code = d.code and a.learner_user_id = p_learner)), '[]'::jsonb));
end $fn$;

revoke all on function quizbox_league.special_qualifiers(text, numeric), quizbox_league.special_pending(text), quizbox_league.require_special_on(), quizbox_league.require_special_admin() from public, anon, authenticated;
revoke all on function public.league_hall_of_fame(integer), public.league_special_admin(), public.league_special_decide(text, text, numeric, text), public.league_special_award(text, integer), public.league_special_mine(uuid) from public, anon, authenticated;
grant execute on function public.league_hall_of_fame(integer), public.league_special_admin(), public.league_special_decide(text, text, numeric, text), public.league_special_award(text, integer), public.league_special_mine(uuid) to authenticated;


notify pgrst, 'reload schema';
