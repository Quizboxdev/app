-- Academic League Phase 10, slice H: the learner's next milestones and locked or achievable badges (read only).
-- For one learner it says which approved badge definitions are earned, achievable or locked, and what to aim for next.
-- It reads the badge registry (the learner's own FINALIZED awards), the stored official results of finished terms (quizbox_league.index_results),
-- the enrolment ledger and, only while flags.league_curriculum_remediation is on, the learner's open remediation topics. It computes no rank and writes nothing.
-- It uses the eligibility rule of the ranking preview (11.2N: an OFFICIAL result with a VERIFIED enrolment overlapping the period) without ranking anyone:
-- the live ordering is administrator-only and unpublished, so the only ranks returned are the learner's own finalized badge ranks.
-- Readers: the learner, an administrator, or a guardian whose consented link allows viewing progress (quizbox_league.sees_all, as the cabinet and passport).
-- Not returned: any cohort count of other learners, any live or preview rank, revoked or superseded awards, accuracy or thresholds of a topic, other learners.
-- Closed until the owner enables flags.league_milestones_v1 (which also needs the hierarchy, badge registry and stored-results flags).
-- Rollback: supabase/rollback/league_milestones.sql
begin;

insert into public.platform_settings(key, value, description)
select 'flags.league_milestones_v1', 'false'::jsonb,
       'Academic League: next milestones and locked or achievable badges for a learner (needs the hierarchy, badge registry and stored-results flags)'
where not exists (select 1 from public.platform_settings where key = 'flags.league_milestones_v1' and scope_type = 'global');

create or replace function quizbox_league.require_milestones_on() returns void
language plpgsql stable security definer set search_path = '' as $fn$
begin
  if not coalesce(quizbox_core.flag('flags.league_milestones_v1'), false)
     or not coalesce(quizbox_core.flag('flags.league_hierarchy'), false)
     or not coalesce(quizbox_core.flag('flags.league_badge_issuance'), false)
     or not coalesce(quizbox_core.flag('flags.league_scoring_results'), false) then
    raise exception 'QB_FEATURE_DISABLED' using errcode = '55000';
  end if;
end $fn$;

-- The rules (ALGORITHM_GUIDE.md section 11.2T):
--   Badge state, per APPROVED definition: EARNED (a FINALIZED award of it at the learner's current level), else LOCKED with a reason, else ACHIEVABLE.
--   Reasons, first that applies: NOT_OFFERED_YET (national subject: no subject ranking exists), NEEDS_VERIFIED_ENROLMENT, NEEDS_CLASS, NEEDS_REGION.
--   Milestones, in this order: first official ranking, first finalized badge, the next rank band of each open badge (class, school, region, national),
--   up to three open remediation topics, then the personal best to beat. "next" is the first of the list.
create or replace function public.league_milestones(p_learner uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $fn$
declare
  enrol_found boolean := false; enrol_verified boolean := false; enrol_class uuid; enrol_level text; has_region boolean := false;
  has_ranking boolean; has_award boolean; badges jsonb; ladder jsonb; topics jsonb := '[]'::jsonb; best jsonb; list jsonb;
begin
  perform quizbox_league.require_milestones_on();
  if p_learner is null then raise exception 'LG_ARGUMENT_REQUIRED' using errcode = '22023'; end if;
  if not quizbox_league.sees_all(p_learner) then
    return jsonb_build_object('authorized', false, 'badges', '[]'::jsonb, 'milestones', '[]'::jsonb, 'next', null, 'counts', null);
  end if;

  select true, e.verification = 'VERIFIED', e.class_id, e.level_code,
         exists (select 1 from quizbox_league.institution_geo g where g.institution_id = e.institution_id and g.market_id = e.market_id and g.region_id is not null)
    into enrol_found, enrol_verified, enrol_class, enrol_level, has_region
  from quizbox_league.learner_enrolments e where e.learner_user_id = p_learner and e.valid_to is null;
  enrol_found := coalesce(enrol_found, false); enrol_verified := coalesce(enrol_verified, false); has_region := coalesce(has_region, false);

  has_award := exists (select 1 from quizbox_league.badge_awards a where a.recipient_user_id = p_learner and a.verification_status = 'FINALIZED');

  -- Of all stored QMI rows of a finished term the most recently worked out one is current (as in the passport, 11.2Q); it counts when OFFICIAL and a VERIFIED enrolment overlapped the term.
  with latest as (
    select distinct on (r.period_id) r.period_id, r.status, r.value
    from quizbox_league.index_results r where r.learner_user_id = p_learner and r.index_code = 'QMI'
    order by r.period_id, r.computed_at desc, r.revision_no desc, r.id
  ), official as (
    select l.value, p.academic_year, p.term, p.starts_on, e.level_code
    from latest l
    join quizbox_league.academic_periods p on p.id = l.period_id and p.ends_on < current_date
    join quizbox_league.learner_enrolments e on e.learner_user_id = p_learner and e.market_id = p.market_id and e.verification = 'VERIFIED'
      and e.valid_from < p.ends_on and (e.valid_to is null or e.valid_to > p.starts_on)
    where l.status = 'OFFICIAL' and l.value is not null
  )
  select exists (select 1 from official),
         (select jsonb_build_object('code', 'PERSONAL_BEST', 'value', o.value, 'period', jsonb_build_object('academic_year', o.academic_year, 'term', o.term))
            from official o where o.level_code = enrol_level and o.value < 100 order by o.value desc, o.starts_on desc limit 1)
    into has_ranking, best;

  with defs as (
    select d.id, d.definition_key, d.label, d.scope, d.material, d.minimum_cohort, d.maximum_rank,
           case d.scope when 'CLASS' then 1 when 'SCHOOL' then 2 when 'REGION' then 3 when 'NATIONAL_SUBJECT' then 4 else 5 end as position,
           (select min(a.exact_rank) from quizbox_league.badge_awards a
             where a.recipient_user_id = p_learner and a.definition_id = d.id and a.verification_status = 'FINALIZED' and (not enrol_found or a.level_code = enrol_level)) as best_rank,
           case when d.scope = 'NATIONAL_SUBJECT' then 'NOT_OFFERED_YET'
                when not enrol_verified then 'NEEDS_VERIFIED_ENROLMENT'
                when d.scope = 'CLASS' and enrol_class is null then 'NEEDS_CLASS'
                when d.scope = 'REGION' and not has_region then 'NEEDS_REGION'
           end as blocked
    from quizbox_league.badge_definitions d where d.status = 'APPROVED'
  ), shown as (
    select defs.*, case when best_rank is not null then 'EARNED' when blocked is not null then 'LOCKED' else 'ACHIEVABLE' end as state from defs
  ), steps as (
    -- The next band above the best finalized rank: enter the Top 40, then the colour bands at 30, 20 and 10, then the championship places 3 and 1.
    select s.position, s.definition_key, s.label, s.scope, s.material, s.minimum_cohort, s.best_rank,
           case when s.best_rank is null then 'ENTER_TOP_40' when s.best_rank > 30 then 'UNLOCK_YELLOW' when s.best_rank > 20 then 'UNLOCK_GREEN'
                when s.best_rank > 10 then 'UNLOCK_BLUE' when s.best_rank > 3 then 'REACH_TOP_3' else 'REACH_FIRST' end as code,
           case when s.best_rank is null then least(40, s.maximum_rank) when s.best_rank > 30 then 30 when s.best_rank > 20 then 20
                when s.best_rank > 10 then 10 when s.best_rank > 3 then 3 else 1 end as target_rank
    from shown s where s.blocked is null and (s.best_rank is null or s.best_rank > 1)
  )
  select
    coalesce((select jsonb_agg(jsonb_build_object('definition_key', s.definition_key, 'label', s.label, 'scope', s.scope, 'material', s.material,
      'state', s.state, 'reason', case when s.state = 'LOCKED' then s.blocked end, 'best_rank', s.best_rank, 'minimum_cohort', s.minimum_cohort, 'maximum_rank', s.maximum_rank)
      order by s.position, s.definition_key) from shown s), '[]'::jsonb),
    coalesce((select jsonb_agg(jsonb_build_object('code', t.code, 'definition_key', t.definition_key, 'label', t.label, 'scope', t.scope, 'material', t.material,
      'target_rank', t.target_rank, 'best_rank', t.best_rank, 'minimum_cohort', t.minimum_cohort) order by t.position, t.definition_key) from steps t), '[]'::jsonb)
    into badges, ladder;

  -- A verified deficiency is a topic whose latest recorded remediation status is still open. Read only while remediation is switched on.
  if coalesce(quizbox_core.flag('flags.league_curriculum_remediation'), false) then
    with latest as (
      select distinct on (ev.node_id) ev.node_id, ev.status, ev.id
      from quizbox_league.curriculum_remediation_events ev where ev.learner_user_id = p_learner
      order by ev.node_id, ev.id desc
    )
    select coalesce(jsonb_agg(jsonb_build_object('code', 'IMPROVE_TOPIC', 'topic', x.title) order by x.id desc), '[]'::jsonb) into topics
    from (select l.id, n.title from latest l join public.curriculum_nodes n on n.id = l.node_id where l.status <> 'RESOLVED' order by l.id desc limit 3) x;
  end if;

  list := case when has_ranking then '[]'::jsonb else jsonb_build_array(jsonb_build_object('code', 'FIRST_OFFICIAL_RANKING')) end
       || case when has_award then '[]'::jsonb else jsonb_build_array(jsonb_build_object('code', 'FIRST_BADGE')) end
       || ladder || topics
       || case when best is null then '[]'::jsonb else jsonb_build_array(best) end;

  return jsonb_build_object(
    'authorized', true,
    'learner_user_id', p_learner,
    'level_code', enrol_level,
    'counts', jsonb_build_object(
      'earned', (select count(*) from jsonb_array_elements(badges) b where b ->> 'state' = 'EARNED'),
      'achievable', (select count(*) from jsonb_array_elements(badges) b where b ->> 'state' = 'ACHIEVABLE'),
      'locked', (select count(*) from jsonb_array_elements(badges) b where b ->> 'state' = 'LOCKED')),
    'badges', badges,
    'milestones', list,
    'next', list -> 0);
end $fn$;

revoke all on function quizbox_league.require_milestones_on() from public, anon, authenticated;
revoke all on function public.league_milestones(uuid) from public, anon, authenticated;
grant execute on function public.league_milestones(uuid) to authenticated;

commit;
notify pgrst, 'reload schema';
