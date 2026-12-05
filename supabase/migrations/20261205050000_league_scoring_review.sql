-- QuizBox Academic League, Phase 03 (slice M): the administrator's scoring dry run, counts only (part of migration M7 in docs/academic-league/MIGRATION_REGISTER.md; the defaults are decision OD-28).
-- Adds, with NO change to any existing table, view, trigger, policy or grant, NO new table, NO write of any kind and NOTHING SEEDED but one flag:
--   * public.league_scoring_dry_run   administrators: for a policy version (any status, a draft included) and a period, says what working the indices out WOULD do, as counts only:
--                                     how many learners come out official or provisional for each index and which subject holds them back, how many counted answers have no stored time,
--                                     what the stored-results call would insert, revise or leave alone, what QGI would do for a baseline, and whether the question bank can fill the blueprint.
-- Ships OFF behind flags.league_scoring_review. It also needs every flag slices A to L need, including flags.league_scoring_results. Flag off: the function refuses with QB_FEATURE_DISABLED.
-- THE RULES (the same text is in docs/academic-league/ALGORITHM_GUIDE.md, section 11.10).
--   1. The call is STABLE: it writes nothing, not even an audit row, and the same inputs give the same counts. A test proves that nothing changed.
--   2. Counts only. No learner id, no learner's figure and no ranking is returned, so a dry run can be shown to an administrator who must not see individual results, and it publishes nothing.
--   3. It uses the same functions as the stored-results call (slice K index documents and fingerprints), so what it predicts is what the stored-results call does. A test compares the two.
--   4. A draft or retired version may be tried; its "would store" answer then says VERSION_NOT_APPROVED, because the stored-results call refuses any version that is not approved.
--   5. p_limit looks at a fixed sample of learners (ordered by a hash of the learner id, so the same sample every time) to keep the cost of a first look small; the result says how many learners there are and how many were looked at.
-- Limits, stated plainly: tests use stand-in tables; the cost of a whole market is unmeasured (it does the work of the stored-results call for every learner, so use p_limit on Preview first); nothing here is shown to a learner.
-- Rollback: supabase/rollback/league_scoring_review.sql (drops the function and the flag; nothing else was added).
begin;

do $chk$
begin
  if to_regprocedure('quizbox_league.require_results_admin()') is null or to_regprocedure('quizbox_league.results_scope(uuid,uuid,uuid)') is null
     or to_regprocedure('quizbox_league.index_doc(jsonb,uuid,uuid,uuid,text)') is null or to_regprocedure('quizbox_league.mastery_blueprint_json(jsonb)') is null then
    raise exception 'LG_SOURCE_SHAPE: apply 20261205040000_league_scoring_results.sql first';
  end if;
end $chk$;

insert into public.platform_settings(key, value, description)
select v.key, v.value::jsonb, v.description from (values
  ('flags.league_scoring_review', 'false', 'Academic League: the administrator scoring dry run, counts only (needs the hierarchy, ledger, scoring policy, eligibility, mastery, indices and stored results flags)')) v(key, value, description)
where not exists (select 1 from public.platform_settings p where p.key = v.key and p.scope_type = 'global');

create or replace function quizbox_league.require_review_admin() returns void language plpgsql stable security definer set search_path = '' as $fn$
begin
  perform quizbox_league.require_results_on();
  if not coalesce(quizbox_core.flag('flags.league_scoring_review'), false) then raise exception 'QB_FEATURE_DISABLED' using errcode = '55000'; end if;
  if not quizbox_league.is_admin() then raise exception 'LG_NOT_AUTHORISED' using errcode = '42501'; end if;
end $fn$;

-- What working a period out would do, as counts only. p_baseline_period given: QGI between the baseline and the period; otherwise QMI, QPI, QCI and QCOI.
create or replace function public.league_scoring_dry_run(p_version uuid, p_period uuid, p_baseline_period uuid default null, p_limit integer default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $fn$
declare v quizbox_league.scoring_policy_versions; pol quizbox_league.scoring_policies; sc record; merged jsonb; probs jsonb; content jsonb; learners uuid[]; total integer; l uuid; idx text; idxs text[]; doc jsonb; fp text;
        approved boolean; last quizbox_league.index_results; stored boolean; w text; rows jsonb := '[]'::jsonb; base uuid := coalesce(p_baseline_period, '00000000-0000-0000-0000-000000000000'::uuid);
        ct integer; un integer; blueprint jsonb; out_idx jsonb; out_store jsonb;
begin
  perform quizbox_league.require_review_admin();
  if p_limit is not null and p_limit < 1 then raise exception 'LG_ARGUMENT_INVALID' using errcode = '22023'; end if;
  select * into sc from quizbox_league.results_scope(p_version, p_period, p_baseline_period); v := sc.v; pol := sc.pol;
  approved := v.status = 'APPROVED';
  merged := quizbox_league.policy_defaults() || v.parameters; probs := quizbox_league.policy_shape_problems(merged);
  if jsonb_array_length(probs) > 0 then
    return jsonb_build_object('version_id', p_version, 'version_status', v.status, 'writes_nothing', true, 'problems', probs);
  end if;
  content := quizbox_league.policy_content_check(merged) -> 'problems';
  idxs := case when p_baseline_period is null then array['QMI', 'QPI', 'QCI', 'QCOI'] else array['QGI'] end;
  select count(distinct x.learner_user_id)::integer into total from quizbox_league.evidence_ledger x where x.market_id = pol.market_id and x.period_id = p_period;
  learners := array(select y.learner_user_id from (select distinct x.learner_user_id from quizbox_league.evidence_ledger x where x.market_id = pol.market_id and x.period_id = p_period) y
                     order by md5(y.learner_user_id::text), y.learner_user_id limit coalesce(p_limit, 2147483647));
  foreach l in array learners loop
    foreach idx in array idxs loop
      ct := null; un := null;
      if idx = 'QGI' then
        doc := quizbox_league.index_growth_doc(merged, pol.market_id, p_baseline_period, p_period, l);
        stored := doc ->> 'status' = 'OFFICIAL';
        fp := md5(quizbox_league.index_fingerprint(merged, pol.market_id, p_baseline_period, l, 'QMI') || '#' || quizbox_league.index_fingerprint(merged, pol.market_id, p_period, l, 'QMI'));
      else
        doc := quizbox_league.index_doc(merged, pol.market_id, p_period, l, idx);
        stored := true;
        fp := quizbox_league.index_fingerprint(merged, pol.market_id, p_period, l, idx);
        select coalesce(sum((s ->> 'counted_questions')::integer), 0)::integer, coalesce(sum((s ->> 'counted_questions')::integer - coalesce((s #>> '{time,timed_answers}')::integer, 0)), 0)::integer
          into ct, un from jsonb_array_elements(doc -> 'subjects') s;
        if idx = 'QCOI' then un := null; end if;
      end if;
      w := null;
      if approved then
        if not stored then w := 'not_stored';
        else
          select * into last from quizbox_league.index_results r
           where r.policy_version_id = p_version and r.index_code = idx and r.learner_user_id = l and r.period_id = p_period and coalesce(r.baseline_period_id, '00000000-0000-0000-0000-000000000000'::uuid) = base
           order by r.revision_no desc limit 1;
          if not found then w := 'new';
          elsif last.input_fingerprint = fp and last.status = doc ->> 'status' and last.value is not distinct from (doc ->> 'value')::numeric then w := 'same';
          else w := 'revised';
          end if;
        end if;
      end if;
      rows := rows || jsonb_build_object('i', idx, 's', doc ->> 'status', 'r', doc ->> 'reason', 'm', coalesce(doc -> 'missing_subjects', '[]'::jsonb), 'c', ct, 'u', un,
                 'e', (doc #>> '{evidence,eligible}')::integer, 'n', (doc #>> '{evidence,not_eligible}')::integer, 'w', w);
    end loop;
  end loop;

  with r as (select x.* from jsonb_to_recordset(rows) as x(i text, s text, r text, m jsonb, c integer, u integer, e integer, n integer, w text))
  select coalesce(jsonb_object_agg(g.i, g.j), '{}'::jsonb) into out_idx from (
    select q.i, jsonb_strip_nulls(jsonb_build_object(
      'learners', count(*), 'official', count(*) filter (where q.s = 'OFFICIAL'), 'provisional', count(*) filter (where q.s = 'PROVISIONAL'), 'refused', count(*) filter (where q.s = 'REFUSED'),
      'counted_answers', case when q.i <> 'QGI' then sum(q.c) end, 'untimed_answers', case when q.i not in ('QGI', 'QCOI') then sum(q.u) end,
      'learners_with_untimed_answers', case when q.i not in ('QGI', 'QCOI') then count(*) filter (where q.u > 0) end,
      'eligible_rows', case when q.i <> 'QGI' then sum(q.e) end, 'not_eligible_rows', case when q.i <> 'QGI' then sum(q.n) end,
      'missing_subject_counts', case when q.i not in ('QGI', 'QCOI') then (select coalesce(jsonb_object_agg(ms.sid, ms.n), '{}'::jsonb)
                                    from (select e.value as sid, count(*) as n from r r2, jsonb_array_elements_text(r2.m) e where r2.i = q.i group by e.value) ms) end,
      'reason_counts', case when q.i = 'QGI' then (select coalesce(jsonb_object_agg(rs.reason, rs.n), '{}'::jsonb)
                                    from (select r3.r as reason, count(*) as n from r r3 where r3.i = 'QGI' and r3.r is not null group by r3.r) rs) end)) as j
      from r q group by q.i) g;
  if approved then
    with r as (select x.* from jsonb_to_recordset(rows) as x(w text))
    select jsonb_build_object('available', true, 'new', count(*) filter (where r.w = 'new'), 'revised', count(*) filter (where r.w = 'revised'), 'unchanged', count(*) filter (where r.w = 'same'),
             'not_stored', count(*) filter (where r.w = 'not_stored'), 'needs_reason', count(*) filter (where r.w = 'revised') > 0) into out_store from r;
  else
    out_store := jsonb_build_object('available', false, 'reason', 'VERSION_NOT_APPROVED');
  end if;
  blueprint := quizbox_league.mastery_blueprint_json(merged);
  return jsonb_build_object('version_id', p_version, 'version_no', v.version_no, 'version_status', v.status, 'content_hash', v.content_hash, 'period_id', p_period, 'baseline_period_id', p_baseline_period,
    'writes_nothing', true, 'problems', '[]'::jsonb, 'content_problems', content, 'learners_total', total, 'learners_checked', coalesce(array_length(learners, 1), 0), 'sampled', p_limit is not null and p_limit < total,
    'indices', out_idx, 'would_store', out_store,
    'blueprint', coalesce((select jsonb_agg(jsonb_build_object('subject_node_id', b ->> 'subject_node_id', 'title', b ->> 'title', 'weight', b -> 'weight', 'topics', b -> 'topics',
                            'required_questions', b -> 'required_questions', 'reachable_questions', b -> 'reachable_questions', 'can_reach_threshold', b -> 'can_reach_threshold') order by ord)
                          from jsonb_array_elements(blueprint -> 'subjects') with ordinality as t(b, ord)), '[]'::jsonb));
end $fn$;

-- ---------------------------------------------------------------------------------------------------------------------------------- permissions
revoke all on function quizbox_league.require_review_admin() from public, anon, authenticated;
revoke all on function public.league_scoring_dry_run(uuid, uuid, uuid, integer) from public, anon, authenticated;
grant execute on function public.league_scoring_dry_run(uuid, uuid, uuid, integer) to authenticated;

commit;
notify pgrst, 'reload schema';
