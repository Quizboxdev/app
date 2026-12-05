-- The period, version and market checks every function below makes first. Returns the version and its policy through the two out parameters.
create or replace function quizbox_league.results_scope(p_version uuid, p_period uuid, p_baseline uuid, out v quizbox_league.scoring_policy_versions, out pol quizbox_league.scoring_policies)
language plpgsql stable security definer set search_path = '' as $fn$
declare per quizbox_league.academic_periods;
begin
  select * into v from quizbox_league.scoring_policy_versions where id = p_version;
  if not found then raise exception 'LG_POLICY_VERSION_NOT_FOUND' using errcode = 'P0002'; end if;
  select * into pol from quizbox_league.scoring_policies where id = v.policy_id;
  select * into per from quizbox_league.academic_periods where id = p_period;
  if not found then raise exception 'LG_PERIOD_NOT_FOUND' using errcode = 'P0002'; end if;
  if per.market_id <> pol.market_id then raise exception 'LG_PERIOD_MARKET' using errcode = '22023'; end if;
  if p_baseline is not null then
    select * into per from quizbox_league.academic_periods where id = p_baseline;
    if not found then raise exception 'LG_PERIOD_NOT_FOUND' using errcode = 'P0002'; end if;
    if per.market_id <> pol.market_id then raise exception 'LG_PERIOD_MARKET' using errcode = '22023'; end if;
  end if;
end $fn$;

-- ---------------------------------------------------------------------------------------------------------------------------------- compute and store
-- Works out QMI, QPI, QCI and QCOI of every learner with evidence in the period (or of one learner), or QGI between a baseline period and the period, and stores what changed.
-- Returns counts only. A changed result needs a reason; the first revision of a result needs none.
create or replace function public.league_results_compute(p_version uuid, p_period uuid, p_baseline_period uuid default null, p_learner uuid default null, p_reason text default null) returns jsonb
language plpgsql volatile security definer set search_path = '' as $fn$
declare v quizbox_league.scoring_policy_versions; pol quizbox_league.scoring_policies; sc record; merged jsonb; probs jsonb; learners uuid[]; l uuid; idx text; idxs text[]; doc jsonb; fp text; last quizbox_league.index_results;
        ins integer := 0; same integer := 0; not_stored integer := 0; by_index jsonb := '{}'::jsonb; stored boolean; base uuid := coalesce(p_baseline_period, '00000000-0000-0000-0000-000000000000'::uuid);
begin
  perform quizbox_league.require_results_admin();
  select * into sc from quizbox_league.results_scope(p_version, p_period, p_baseline_period); v := sc.v; pol := sc.pol;
  if v.status <> 'APPROVED' then raise exception 'LG_POLICY_NOT_APPROVED' using errcode = '55000'; end if;
  merged := quizbox_league.policy_defaults() || v.parameters; probs := quizbox_league.policy_shape_problems(merged);
  if jsonb_array_length(probs) > 0 then raise exception 'LG_POLICY_INVALID' using errcode = '22023'; end if;
  idxs := case when p_baseline_period is null then array['QMI', 'QPI', 'QCI', 'QCOI'] else array['QGI'] end;
  if p_learner is not null then learners := array[p_learner];
  else learners := array(select distinct x.learner_user_id from quizbox_league.evidence_ledger x where x.market_id = pol.market_id and x.period_id = p_period order by 1);
  end if;
  foreach l in array learners loop
    foreach idx in array idxs loop
      if idx = 'QGI' then
        doc := quizbox_league.index_growth_doc(merged, pol.market_id, p_baseline_period, p_period, l);
        stored := doc ->> 'status' = 'OFFICIAL';
        fp := md5(quizbox_league.index_fingerprint(merged, pol.market_id, p_baseline_period, l, 'QMI') || '#' || quizbox_league.index_fingerprint(merged, pol.market_id, p_period, l, 'QMI'));
      else
        doc := quizbox_league.index_doc(merged, pol.market_id, p_period, l, idx);
        stored := true;
        fp := quizbox_league.index_fingerprint(merged, pol.market_id, p_period, l, idx);
      end if;
      if not stored then not_stored := not_stored + 1; continue; end if;
      select * into last from quizbox_league.index_results r
       where r.policy_version_id = p_version and r.index_code = idx and r.learner_user_id = l and r.period_id = p_period and coalesce(r.baseline_period_id, '00000000-0000-0000-0000-000000000000'::uuid) = base
       order by r.revision_no desc limit 1;
      if found and last.input_fingerprint = fp and last.status = doc ->> 'status' and last.value is not distinct from (doc ->> 'value')::numeric then same := same + 1; continue; end if;
      if found and btrim(coalesce(p_reason, '')) = '' then raise exception 'LG_REASON_REQUIRED' using errcode = '22023'; end if;
      insert into quizbox_league.index_results(policy_version_id, content_hash, index_code, market_id, learner_user_id, period_id, baseline_period_id, revision_no, status, value, total_seconds, completed_at, document, input_fingerprint, reason, computed_by)
      values (p_version, v.content_hash, idx, pol.market_id, l, p_period, p_baseline_period, coalesce(last.revision_no, 0) + 1, doc ->> 'status', (doc ->> 'value')::numeric, (doc ->> 'total_seconds')::integer,
              nullif(doc ->> 'completed_at', '')::timestamptz, doc, fp, case when found then btrim(p_reason) end, auth.uid());
      ins := ins + 1;
      by_index := jsonb_set(by_index, array[idx], to_jsonb(coalesce((by_index ->> idx)::integer, 0) + 1));
    end loop;
  end loop;
  perform quizbox_core.audit('league_results_compute', 'scoring_policy_version', p_version, jsonb_build_object('period_id', p_period, 'baseline_period_id', p_baseline_period, 'learner', p_learner, 'inserted', ins, 'unchanged', same, 'not_stored', not_stored));
  return jsonb_build_object('version_id', p_version, 'content_hash', v.content_hash, 'period_id', p_period, 'baseline_period_id', p_baseline_period, 'learners', coalesce(array_length(learners, 1), 0), 'inserted', ins, 'unchanged', same, 'not_stored', not_stored, 'inserted_by_index', by_index);
end $fn$;

-- ---------------------------------------------------------------------------------------------------------------------------------- readers
-- Stored results of a version in a period: the latest revision of each (or every revision when p_history), for one learner or all, optionally one index. Oldest revision first within a result.
create or replace function public.league_results_read(p_version uuid, p_period uuid, p_learner uuid default null, p_index text default null, p_baseline_period uuid default null, p_history boolean default false) returns jsonb
language plpgsql stable security definer set search_path = '' as $fn$
begin
  perform quizbox_league.require_results_admin();
  perform 1 from quizbox_league.results_scope(p_version, p_period, p_baseline_period);
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', r.id, 'index', r.index_code, 'learner_user_id', r.learner_user_id, 'period_id', r.period_id, 'baseline_period_id', r.baseline_period_id, 'revision_no', r.revision_no,
             'status', r.status, 'value', r.value, 'total_seconds', r.total_seconds, 'completed_at', r.completed_at, 'policy_version_id', r.policy_version_id, 'content_hash', r.content_hash,
             'input_fingerprint', r.input_fingerprint, 'reason', r.reason, 'computed_at', r.computed_at, 'document', r.document) order by r.index_code, r.learner_user_id, r.revision_no)
      from quizbox_league.index_results r
     where r.policy_version_id = p_version and r.period_id = p_period and (p_learner is null or r.learner_user_id = p_learner) and (p_index is null or r.index_code = p_index)
       and coalesce(r.baseline_period_id, '00000000-0000-0000-0000-000000000000'::uuid) = coalesce(p_baseline_period, '00000000-0000-0000-0000-000000000000'::uuid)
       and (p_history or r.revision_no = (select max(r2.revision_no) from quizbox_league.index_results r2
              where r2.policy_version_id = r.policy_version_id and r2.index_code = r.index_code and r2.learner_user_id = r.learner_user_id and r2.period_id = r.period_id
                and coalesce(r2.baseline_period_id, '00000000-0000-0000-0000-000000000000'::uuid) = coalesce(r.baseline_period_id, '00000000-0000-0000-0000-000000000000'::uuid)))), '[]'::jsonb);
end $fn$;
