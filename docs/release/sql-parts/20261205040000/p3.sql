-- The OFFICIAL stored results of one index in ranking order: value, higher first; then total counted time, lower first; then the date the counted set was completed, earlier first. Equal on all three is a shared rank.
-- Uses the latest revision of each learner. This is a view of the stored keys for administrators, not a published ranking (no cohort size rule, no publication: Phase 05).
create or replace function public.league_results_order(p_version uuid, p_period uuid, p_index text, p_baseline_period uuid default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $fn$
begin
  perform quizbox_league.require_results_admin();
  if p_index is null or p_index <> all (array['QMI', 'QPI', 'QCI', 'QCOI', 'QGI']) then raise exception 'LG_INDEX_UNKNOWN' using errcode = '22023'; end if;
  perform 1 from quizbox_league.results_scope(p_version, p_period, p_baseline_period);
  return coalesce((
    with latest as (
      select r.*, row_number() over (partition by r.learner_user_id order by r.revision_no desc) as rn
        from quizbox_league.index_results r
       where r.policy_version_id = p_version and r.period_id = p_period and r.index_code = p_index
         and coalesce(r.baseline_period_id, '00000000-0000-0000-0000-000000000000'::uuid) = coalesce(p_baseline_period, '00000000-0000-0000-0000-000000000000'::uuid)),
    o as (select l.* from latest l where l.rn = 1 and l.status = 'OFFICIAL' and l.value is not null),
    k as (select o.*, rank() over (order by o.value desc, o.total_seconds asc nulls last, o.completed_at asc nulls last) as pos,
                 count(*) over (partition by o.value, o.total_seconds, o.completed_at) as same_keys from o)
    select jsonb_agg(jsonb_build_object('rank', k.pos, 'learner_user_id', k.learner_user_id, 'value', k.value, 'total_seconds', k.total_seconds, 'completed_at', k.completed_at, 'shared', k.same_keys > 1, 'revision_no', k.revision_no)
                     order by k.pos, k.learner_user_id) from k), '[]'::jsonb);
end $fn$;

-- The reprocessing test: recomputes the latest stored result of every learner (or one) from the evidence and the version, and says whether it comes out exactly as stored. Writes nothing.
create or replace function public.league_results_verify(p_version uuid, p_period uuid, p_baseline_period uuid default null, p_learner uuid default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $fn$
declare v quizbox_league.scoring_policy_versions; pol quizbox_league.scoring_policies; sc record; merged jsonb; r record; doc jsonb; fp text; ok boolean; checked integer := 0; same integer := 0; differing jsonb := '[]'::jsonb;
begin
  perform quizbox_league.require_results_admin();
  select * into sc from quizbox_league.results_scope(p_version, p_period, p_baseline_period); v := sc.v; pol := sc.pol;
  merged := quizbox_league.policy_defaults() || v.parameters;
  for r in
    select x.* from quizbox_league.index_results x
     where x.policy_version_id = p_version and x.period_id = p_period and (p_learner is null or x.learner_user_id = p_learner)
       and coalesce(x.baseline_period_id, '00000000-0000-0000-0000-000000000000'::uuid) = coalesce(p_baseline_period, '00000000-0000-0000-0000-000000000000'::uuid)
       and x.revision_no = (select max(y.revision_no) from quizbox_league.index_results y where y.policy_version_id = x.policy_version_id and y.index_code = x.index_code and y.learner_user_id = x.learner_user_id
                              and y.period_id = x.period_id and coalesce(y.baseline_period_id, '00000000-0000-0000-0000-000000000000'::uuid) = coalesce(x.baseline_period_id, '00000000-0000-0000-0000-000000000000'::uuid))
     order by x.index_code, x.learner_user_id
  loop
    checked := checked + 1;
    if r.index_code = 'QGI' then
      doc := quizbox_league.index_growth_doc(merged, pol.market_id, r.baseline_period_id, r.period_id, r.learner_user_id);
      fp := md5(quizbox_league.index_fingerprint(merged, pol.market_id, r.baseline_period_id, r.learner_user_id, 'QMI') || '#' || quizbox_league.index_fingerprint(merged, pol.market_id, r.period_id, r.learner_user_id, 'QMI'));
    else
      doc := quizbox_league.index_doc(merged, pol.market_id, r.period_id, r.learner_user_id, r.index_code);
      fp := quizbox_league.index_fingerprint(merged, pol.market_id, r.period_id, r.learner_user_id, r.index_code);
    end if;
    ok := fp = r.input_fingerprint and v.content_hash = r.content_hash and r.status = doc ->> 'status' and r.value is not distinct from (doc ->> 'value')::numeric
          and r.total_seconds is not distinct from (doc ->> 'total_seconds')::integer and r.completed_at is not distinct from nullif(doc ->> 'completed_at', '')::timestamptz;
    if ok then same := same + 1;
    elsif jsonb_array_length(differing) < 50 then differing := differing || jsonb_build_object('index', r.index_code, 'learner_user_id', r.learner_user_id, 'revision_no', r.revision_no,
      'value_same', r.status = doc ->> 'status' and r.value is not distinct from (doc ->> 'value')::numeric, 'inputs_same', fp = r.input_fingerprint);
    end if;
  end loop;
  return jsonb_build_object('version_id', p_version, 'period_id', p_period, 'baseline_period_id', p_baseline_period, 'checked', checked, 'same', same, 'differ', checked - same, 'differing', differing);
end $fn$;

-- ---------------------------------------------------------------------------------------------------------------------------------- permissions
revoke all on function quizbox_league.results_guard(), quizbox_league.results_truncate_guard(), quizbox_league.require_results_on(), quizbox_league.require_results_admin(), quizbox_league.results_scope(uuid, uuid, uuid) from public, anon, authenticated;
revoke all on function public.league_results_compute(uuid, uuid, uuid, uuid, text), public.league_results_read(uuid, uuid, uuid, text, uuid, boolean), public.league_results_order(uuid, uuid, text, uuid), public.league_results_verify(uuid, uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.league_results_compute(uuid, uuid, uuid, uuid, text), public.league_results_read(uuid, uuid, uuid, text, uuid, boolean), public.league_results_order(uuid, uuid, text, uuid), public.league_results_verify(uuid, uuid, uuid, uuid) to authenticated;


notify pgrst, 'reload schema';
