-- Who meets a rule. Only finished terms, FINALIZED badges and the latest revision of OFFICIAL stored results are read.
create or replace function quizbox_league.special_qualifiers(p_code text, p_threshold numeric) returns table (learner_user_id uuid, period_id uuid)
language sql stable security definer set search_path = '' as $fn$
  with titles as (
    select a.recipient_user_id as learner, a.award_period_id as period_id, d.scope, a.achievement_category as category, p.market_id,
           (select count(*) from quizbox_league.academic_periods o where o.market_id = p.market_id and o.starts_on <= p.starts_on) as seq
      from quizbox_league.badge_awards a
      join quizbox_league.badge_definitions d on d.id = a.definition_id
      join quizbox_league.academic_periods p on p.id = a.award_period_id and p.ends_on <= current_date
     where a.verification_status = 'FINALIZED' and a.exact_rank = 1
  ),
  latest as (
    select distinct on (r.learner_user_id, r.period_id, r.index_code) r.learner_user_id, r.period_id, r.index_code, r.status, r.value
      from quizbox_league.index_results r join quizbox_league.academic_periods p on p.id = r.period_id and p.ends_on <= current_date
     order by r.learner_user_id, r.period_id, r.index_code, r.revision_no desc
  ),
  subjects as (
    select distinct on (r.learner_user_id, r.period_id, r.subject_node_id) r.learner_user_id, r.period_id, r.policy_version_id, r.status, r.value
      from quizbox_league.subject_results r join quizbox_league.academic_periods p on p.id = r.period_id and p.ends_on <= current_date
     order by r.learner_user_id, r.period_id, r.subject_node_id, r.revision_no desc
  )
  select t.learner, t.period_id from titles t where p_code = 'TRIPLE_CROWN' group by 1, 2 having count(distinct t.scope) >= p_threshold
  union all
  select r.learner, null::uuid from (
    select t.learner, t.scope, t.category, t.market_id, t.seq - dense_rank() over (partition by t.learner, t.scope, t.category, t.market_id order by t.seq) as run
      from titles t where p_code = 'TITLE_DEFENDER') r
    group by r.learner, r.scope, r.category, r.market_id, r.run having count(*) >= p_threshold
  union all
  select s.learner_user_id, s.period_id from subjects s where p_code = 'CURRICULUM_CONQUEROR' group by 1, 2 having bool_and(s.status = 'OFFICIAL' and s.value >= p_threshold)
  union all
  select l.learner_user_id, l.period_id from latest l where p_code = 'PERFECT_SCHOLAR' and l.index_code = 'QMI' and l.status = 'OFFICIAL' and l.value >= p_threshold
  union all
  select l.learner_user_id, l.period_id from latest l where p_code = 'PHOENIX_SCHOLAR' and l.index_code = 'QGI' and l.status = 'OFFICIAL' and l.value >= p_threshold
  union all
  select t.learner, null::uuid from titles t where p_code = 'Q_LEGEND' group by 1 having count(*) >= p_threshold
$fn$;

-- Qualifiers who have not been given it yet, are active, and are not on hold.
create or replace function quizbox_league.special_pending(p_code text) returns table (learner_user_id uuid, period_id uuid)
language sql stable security definer set search_path = '' as $fn$
  select distinct q.learner_user_id, q.period_id
    from quizbox_league.special_definitions d
    cross join lateral quizbox_league.special_qualifiers(d.code, d.threshold) q
    join public.student_profiles sp on sp.user_id = q.learner_user_id and sp.status::text = 'active' and sp.erased_at is null
   where d.code = p_code
     and not quizbox_league.held(q.learner_user_id, q.period_id, null)
     and not exists (select 1 from quizbox_league.special_awards a where a.code = d.code and a.learner_user_id = q.learner_user_id and a.period_id is not distinct from q.period_id)
$fn$;

create or replace function quizbox_league.require_special_on() returns void language plpgsql stable security definer set search_path = '' as $fn$
begin
  if not coalesce(quizbox_core.flag('flags.league_special_awards_v1'), false) then raise exception 'QB_FEATURE_DISABLED' using errcode = '55000'; end if;
  if auth.uid() is null then raise exception 'LG_NOT_AUTHORISED' using errcode = '42501'; end if;
end $fn$;
create or replace function quizbox_league.require_special_admin() returns void language plpgsql stable security definer set search_path = '' as $fn$
begin
  perform quizbox_league.require_special_on();
  perform quizbox_league.require_badges_admin();
end $fn$;

create or replace function public.league_special_admin() returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
begin
  perform quizbox_league.require_special_admin();
  return (select jsonb_agg(jsonb_build_object('code', d.code, 'label', d.label, 'description', d.description, 'threshold', d.threshold, 'threshold_label', d.threshold_label, 'status', d.status,
            'awarded', (select count(*) from quizbox_league.special_awards a where a.code = d.code),
            'waiting', case when d.status = 'RETIRED' then 0 else (select count(*) from quizbox_league.special_pending(d.code)) end) order by d.code)
          from quizbox_league.special_definitions d);
end $fn$;

create or replace function public.league_special_decide(p_code text, p_status text, p_threshold numeric, p_note text) returns jsonb language plpgsql volatile security definer set search_path = '' as $fn$
declare d quizbox_league.special_definitions;
begin
  perform quizbox_league.require_special_admin();
  if p_status is null or p_status not in ('DRAFT', 'APPROVED', 'RETIRED') or p_threshold is null or p_threshold <= 0 then raise exception 'LG_ARGUMENT_REQUIRED' using errcode = '22023'; end if;
  if length(btrim(coalesce(p_note, ''))) < 10 or length(p_note) > 500 then raise exception 'LG_QUESTION_REASON_REQUIRED' using errcode = '22023'; end if;
  update quizbox_league.special_definitions set status = p_status, threshold = p_threshold, decided_by = auth.uid(), decided_at = now(), decision_note = btrim(p_note)
   where code = p_code returning * into d;
  if d.code is null then raise exception 'LG_SPECIAL_NOT_FOUND' using errcode = 'P0002'; end if;
  perform quizbox_core.audit('league.special_rule_decided', 'league_special_definition', null, jsonb_build_object('code', d.code, 'status', d.status, 'threshold', d.threshold, 'note', d.decision_note));
  return jsonb_build_object('code', d.code, 'status', d.status, 'threshold', d.threshold);
end $fn$;

create or replace function public.league_special_award(p_code text, p_expected integer) returns jsonb language plpgsql volatile security definer set search_path = '' as $fn$
declare d quizbox_league.special_definitions; v_n integer;
begin
  perform quizbox_league.require_special_admin();
  select * into d from quizbox_league.special_definitions where code = p_code for update;
  if d.code is null then raise exception 'LG_SPECIAL_NOT_FOUND' using errcode = 'P0002'; end if;
  if d.status <> 'APPROVED' then raise exception 'LG_SPECIAL_NOT_APPROVED' using errcode = '55000'; end if;
  select count(*)::integer into v_n from quizbox_league.special_pending(d.code);
  if v_n is distinct from p_expected then raise exception 'LG_BADGE_RUN_CHANGED' using errcode = '55000'; end if;
  insert into quizbox_league.special_awards(code, learner_user_id, period_id, threshold, awarded_by)
  select d.code, x.learner_user_id, x.period_id, d.threshold, auth.uid() from quizbox_league.special_pending(d.code) x;
  get diagnostics v_n = row_count;
  perform quizbox_core.audit('league.special_awarded', 'league_special_definition', null, jsonb_build_object('code', d.code, 'awarded', v_n));
  return jsonb_build_object('awarded', v_n);
end $fn$;
