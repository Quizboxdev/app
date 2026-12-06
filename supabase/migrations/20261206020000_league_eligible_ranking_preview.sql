-- QuizBox Academic League, Phase 05 slice S: eligible individual ranking preview.
-- Administrator-only, counts-first and non-public. It reads stored official results only.
begin;

insert into public.platform_settings(key, value, description, scope_type)
select 'flags.league_eligible_ranking_preview', 'false', 'Academic League: administrator eligible ranking preview (needs ranking contract and stored results)', 'global'
where not exists (select 1 from public.platform_settings where key = 'flags.league_eligible_ranking_preview' and scope_type = 'global');

create or replace function public.league_results_eligible_preview(
  p_version uuid, p_period uuid, p_index text, p_level_code text, p_limit integer default 50
) returns jsonb
language plpgsql stable security definer set search_path = '' as $fn$
declare per record; v record; pol record; n integer := greatest(1, least(coalesce(p_limit, 50), 100));
begin
  if not coalesce(quizbox_core.flag('flags.league_eligible_ranking_preview'), false) or not coalesce(quizbox_core.flag('flags.league_ranking_contract'), false) or not coalesce(quizbox_core.flag('flags.league_scoring_results'), false) then raise exception 'QB_FEATURE_DISABLED' using errcode = '55000'; end if;
  perform quizbox_league.require_results_admin();
  if p_index is null or p_index <> all (array['QMI', 'QPI', 'QCI', 'QCOI']) then raise exception 'LG_INDEX_UNKNOWN' using errcode = '22023'; end if;
  select * into per from quizbox_league.academic_periods where id=p_period; if per.id is null then raise exception 'LG_PERIOD_NOT_FOUND' using errcode='22023'; end if;
  select * into v from quizbox_league.scoring_policy_versions where id=p_version and status='APPROVED'; if v.id is null then raise exception 'LG_POLICY_VERSION_NOT_FOUND' using errcode='22023'; end if;
  select * into pol from quizbox_league.scoring_policies where id=v.policy_id; if pol.id is null then raise exception 'LG_POLICY_NOT_FOUND' using errcode='22023'; end if;
  if pol.market_id <> per.market_id then raise exception 'LG_PERIOD_MARKET' using errcode='22023'; end if;
  return jsonb_build_object('market_id',per.market_id,'period_id',per.id,'policy_version_id',p_version,'index',p_index,'level_code',p_level_code,'eligible_count', (select count(*) from quizbox_league.index_results r join quizbox_league.learner_enrolments e on e.learner_user_id=r.learner_user_id and e.market_id=per.market_id and e.level_code=p_level_code and e.verification='VERIFIED' and e.valid_from < per.ends_on and (e.valid_to is null or e.valid_to > per.starts_on) where r.policy_version_id=p_version and r.period_id=p_period and r.index_code=p_index and r.status='OFFICIAL' and r.value is not null and r.revision_no=(select max(x.revision_no) from quizbox_league.index_results x where x.policy_version_id=r.policy_version_id and x.period_id=r.period_id and x.index_code=r.index_code and x.learner_user_id=r.learner_user_id)), 'rows', coalesce((select jsonb_agg(jsonb_build_object('rank',rank,'learner_user_id',learner_user_id,'value',value,'total_seconds',total_seconds,'completed_at',completed_at,'shared',shared,'revision_no',revision_no) order by rank,learner_user_id) from (select r.*,rank() over(order by r.value desc,r.total_seconds asc nulls last,r.completed_at asc nulls last) rank,count(*) over(partition by r.value,r.total_seconds,r.completed_at)>1 shared,row_number() over(order by r.value desc,r.total_seconds asc nulls last,r.completed_at asc nulls last,r.learner_user_id) position from quizbox_league.index_results r join quizbox_league.learner_enrolments e on e.learner_user_id=r.learner_user_id and e.market_id=per.market_id and e.level_code=p_level_code and e.verification='VERIFIED' and e.valid_from < per.ends_on and (e.valid_to is null or e.valid_to > per.starts_on) where r.policy_version_id=p_version and r.period_id=p_period and r.index_code=p_index and r.status='OFFICIAL' and r.value is not null and r.revision_no=(select max(x.revision_no) from quizbox_league.index_results x where x.policy_version_id=r.policy_version_id and x.period_id=r.period_id and x.index_code=r.index_code and x.learner_user_id=r.learner_user_id)) z where position<=n),'[]'::jsonb),'display_identity','ADMIN_ONLY_ID','publication','NOT_PUBLISHED');
end $fn$;

revoke all on function public.league_results_eligible_preview(uuid,uuid,text,text,integer) from public, anon, authenticated;
grant execute on function public.league_results_eligible_preview(uuid,uuid,text,text,integer) to authenticated;
commit;
notify pgrst, 'reload schema';
