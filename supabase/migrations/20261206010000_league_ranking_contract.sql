-- QuizBox Academic League, Phase 05 slice R: ranking contract and tie semantics.
-- This is an administrator-only, read-only contract. It does not publish or recompute results.
begin;

insert into public.platform_settings(key, value, description, scope_type)
select 'flags.league_ranking_contract', 'false', 'Academic League: administrator ranking contract preview (needs stored results)', 'global'
where not exists (select 1 from public.platform_settings where key = 'flags.league_ranking_contract' and scope_type = 'global');

create or replace function public.league_results_ranking_contract(
  p_version uuid,
  p_period uuid,
  p_index text,
  p_baseline_period uuid default null
) returns jsonb
language plpgsql stable security definer set search_path = '' as $fn$
begin
  if not coalesce(quizbox_core.flag('flags.league_ranking_contract'), false)
     or not coalesce(quizbox_core.flag('flags.league_scoring_results'), false) then
    raise exception 'QB_FEATURE_DISABLED' using errcode = '55000';
  end if;
  perform quizbox_league.require_results_admin();
  if p_index is null or p_index <> all (array['QMI', 'QPI', 'QCI', 'QCOI', 'QGI']) then
    raise exception 'LG_INDEX_UNKNOWN' using errcode = '22023';
  end if;
  perform 1 from quizbox_league.results_scope(p_version, p_period, p_baseline_period);
  return jsonb_build_object(
    'contract_version', 'phase05-r1',
    'index', p_index,
    'score_precision_decimals', 2,
    'order', jsonb_build_array('VALUE_DESC', 'TOTAL_COUNTED_SECONDS_ASC', 'COMPLETED_AT_ASC'),
    'ties', jsonb_build_object('rank', 'SHARED', 'next_rank', 'ROW_COUNT_AFTER_TIE'),
    'time_tiebreak', 'ADMIN_PREVIEW_ONLY',
    'accommodation_guard', 'REFUSED_UNTIL_OD13',
    'publication', 'NOT_PUBLISHED',
    'policy_version_id', p_version,
    'period_id', p_period,
    'baseline_period_id', p_baseline_period
  );
end $fn$;

revoke all on function public.league_results_ranking_contract(uuid, uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.league_results_ranking_contract(uuid, uuid, text, uuid) to authenticated;
commit;
notify pgrst, 'reload schema';
