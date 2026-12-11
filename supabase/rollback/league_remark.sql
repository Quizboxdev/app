-- Undo 20261219010000_league_remark. Every answer counts again as it was first marked; work the results out again afterwards.
-- The corrections themselves are dropped with their table, so export quizbox_league.answer_corrections first if it matters.
begin;
create or replace function quizbox_league.eligibility_rows(p_params jsonb, p_market uuid, p_period uuid, p_learner uuid)
returns table (ledger_id uuid, learner_user_id uuid, source text, evidence_quality text, independence text, outcome text, occurred_at timestamptz, question_id uuid, curriculum_node_id uuid, family_key text, level_code text,
               period_id uuid, marks_awarded numeric, marks_available numeric, response_seconds integer, reason text, counted boolean)
language sql stable security definer set search_path = '' as $fn$
  with pr as (select quizbox_league.policy_defaults() || coalesce(p_params, '{}'::jsonb) as p),
  scope as (
    select l.id, l.learner_user_id, l.source, l.evidence_quality, l.independence, l.outcome, l.occurred_at, l.question_id, l.curriculum_node_id, f.family_key, l.level_code, l.period_id,
           l.enrolment_verification, l.marks_awarded, l.marks_available, l.response_seconds, st.integrity_status, st.eligibility
      from quizbox_league.evidence_ledger l
      join quizbox_league.evidence_with_family f on f.ledger_id = l.id
      left join lateral (select s.integrity_status, s.eligibility from quizbox_league.evidence_status_events s where s.ledger_id = l.id order by s.seq desc limit 1) st on true
     where l.market_id = p_market and (p_period is null or l.period_id = p_period) and (p_learner is null or l.learner_user_id = p_learner)
  ),
  chk as (
    select s.*, case
        when s.integrity_status in ('FLAGGED', 'EXCLUDED') or s.eligibility = 'INELIGIBLE' then 'INTEGRITY_BLOCKED'
        when not exists (select 1 from jsonb_array_elements(pr.p -> 'counted_evidence') c where c ->> 'source' = s.source and c ->> 'quality' = s.evidence_quality) then 'SOURCE_NOT_COUNTED'
        when s.independence = 'ASSISTED' then 'ASSISTED_EVIDENCE'
        when s.independence = 'UNKNOWN' and not coalesce((s.occurred_at at time zone 'UTC')::date < nullif(pr.p ->> 'unknown_independence_before', '')::date, false) then 'INDEPENDENCE_UNKNOWN'
        when not coalesce((pr.p -> 'accepted_enrolment_verification') @> to_jsonb(s.enrolment_verification), false) then 'ENROLMENT_NOT_ACCEPTED'
        when not coalesce((pr.p -> 'level_codes') @> to_jsonb(s.level_code), false) then 'LEVEL_NOT_IN_POLICY'
        when s.family_key is null then 'NO_QUESTION_FAMILY'
      end as why
      from scope s cross join pr
  ),
  rk as (
    select c.id, row_number() over (partition by c.learner_user_id, c.family_key order by (c.outcome = 'UNANSWERED'), c.occurred_at, c.id) as rn
      from chk c where c.why is null
  )
  select c.id, c.learner_user_id, c.source, c.evidence_quality, c.independence, c.outcome, c.occurred_at, c.question_id, c.curriculum_node_id, c.family_key, c.level_code, c.period_id,
         c.marks_awarded, c.marks_available, c.response_seconds,
         coalesce(c.why, case when rk.rn > 1 then 'REPEAT_IN_FAMILY' end), (c.why is null and rk.rn = 1)
    from chk c left join rk on rk.id = c.id
$fn$;
revoke all on function quizbox_league.eligibility_rows(jsonb, uuid, uuid, uuid) from public, anon, authenticated;
drop function if exists public.league_remark_apply(uuid, text, text, integer);
drop function if exists public.league_remark_preview(uuid, text);
drop function if exists quizbox_league.remark_impact(uuid, text);
drop function if exists quizbox_league.remark_rows(uuid, text);
drop function if exists quizbox_league.require_remark_admin();
drop table if exists quizbox_league.answer_corrections;
delete from public.platform_settings where key = 'flags.league_remark_v1' and scope_type = 'global';
commit;
notify pgrst, 'reload schema';
