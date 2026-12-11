-- Undo 20261219020000_league_subject_badges. Run the honours rollback first. Badges already issued stay.
begin;
create or replace function public.league_results_compute_batch(p_version uuid, p_period uuid, p_after uuid default null, p_reason text default null, p_limit integer default 20)
returns jsonb language plpgsql volatile security definer set search_path = '' as $fn$
declare v_market uuid; l uuid; got jsonb; v_done integer := 0; v_ins integer := 0; v_same integer := 0; v_last uuid; n integer := greatest(1, least(coalesce(p_limit, 20), 100));
begin
  perform quizbox_league.require_results_console_admin();
  select p.market_id into v_market from quizbox_league.scoring_policy_versions v join quizbox_league.scoring_policies p on p.id = v.policy_id where v.id = p_version;
  if v_market is null then raise exception 'LG_POLICY_VERSION_NOT_FOUND' using errcode = 'P0002'; end if;
  for l in select distinct x.learner_user_id from quizbox_league.evidence_ledger x
            where x.market_id = v_market and x.period_id = p_period and (p_after is null or x.learner_user_id > p_after) order by 1 limit n loop
    got := public.league_results_compute(p_version, p_period, null, l, p_reason);
    v_done := v_done + 1; v_ins := v_ins + (got ->> 'inserted')::integer; v_same := v_same + (got ->> 'unchanged')::integer; v_last := l;
  end loop;
  return jsonb_build_object('learners', v_done, 'inserted', v_ins, 'unchanged', v_same, 'next', case when v_done = n then v_last end);
end $fn$;
revoke all on function public.league_results_compute_batch(uuid, uuid, uuid, text, integer) from public, anon, authenticated;
grant execute on function public.league_results_compute_batch(uuid, uuid, uuid, text, integer) to authenticated;
drop function if exists public.league_subject_badge_issue(uuid, uuid, text, uuid, text);
drop function if exists public.league_subject_badge_preview(uuid, uuid, text, uuid);
drop function if exists public.league_subject_badge_options();
drop function if exists quizbox_league.subject_run(uuid, uuid, text, uuid);
drop function if exists quizbox_league.subject_pool(uuid, uuid, text, uuid);
drop function if exists quizbox_league.require_subject_badges_admin();
drop function if exists quizbox_league.subject_results_store(uuid, uuid, uuid);
drop table if exists quizbox_league.subject_results;
delete from public.platform_settings where key = 'flags.league_subject_badges_v1' and scope_type = 'global';
commit;
notify pgrst, 'reload schema';
