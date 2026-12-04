create trigger evidence_ledger_truncate_guard before truncate on quizbox_league.evidence_ledger for each statement execute function quizbox_league.ledger_truncate_guard();
drop trigger if exists evidence_status_events_truncate_guard on quizbox_league.evidence_status_events;
create trigger evidence_status_events_truncate_guard before truncate on quizbox_league.evidence_status_events for each statement execute function quizbox_league.ledger_truncate_guard();

-- ---------------------------------------------------------------------------------------------------------------------------------- helpers
create or replace function quizbox_league.ledger_enabled() returns boolean language sql stable security definer set search_path = '' as $fn$
  select coalesce(quizbox_core.flag('flags.league_evidence_ledger'), false) and coalesce(quizbox_core.flag('flags.league_hierarchy'), false)
$fn$;

create or replace function quizbox_league.require_ledger_on() returns void language plpgsql stable security definer set search_path = '' as $fn$
begin
  if not quizbox_league.ledger_enabled() then raise exception 'QB_FEATURE_DISABLED' using errcode = '55000'; end if;
  if auth.uid() is null or not exists (select 1 from public.profiles p where p.id = auth.uid() and lower(p.status::text) = 'active') then raise exception 'LG_NOT_AUTHORISED' using errcode = '42501'; end if;
end $fn$;

-- The current status of a ledger row: its latest status event, or UNREVIEWED and PENDING when it has none.
create or replace function quizbox_league.ledger_status(p_ledger uuid) returns jsonb language sql stable security definer set search_path = '' as $fn$
  select coalesce((select jsonb_build_object('integrity_status', s.integrity_status, 'eligibility', s.eligibility, 'reason', s.reason, 'set_at', s.set_at)
                     from quizbox_league.evidence_status_events s where s.ledger_id = p_ledger order by s.seq desc limit 1),
                  jsonb_build_object('integrity_status', 'UNREVIEWED', 'eligibility', 'PENDING', 'reason', null, 'set_at', null))
$fn$;

-- ---------------------------------------------------------------------------------------------------------------------------------- the writer
-- The only way evidence is written. Internal: it is not granted to any browser role, and an adapter (Phase 02 slice B) calls it from its own definer function.
-- Idempotent: the same (source, source_ref) a second time writes nothing and returns the existing row with created = false. If the repeat carries DIFFERENT facts it is refused (LG_LEDGER_CONFLICT),
-- because a retry must never change history. The enrolment snapshot is taken here, on the evidence date (UTC), never accepted from the caller.
create or replace function quizbox_league.ledger_append(
  p_learner uuid, p_source text, p_source_ref text, p_occurred_at timestamptz, p_outcome text, p_marks_awarded numeric, p_marks_available numeric,
  p_question uuid default null, p_question_version uuid default null, p_node uuid default null, p_response_seconds integer default null,
  p_independence text default 'UNKNOWN', p_quality text default 'UNKNOWN') returns jsonb language plpgsql security definer set search_path = '' as $fn$
declare d date; enr quizbox_league.learner_enrolments; per uuid; row_ quizbox_league.evidence_ledger; made boolean := true;
begin
  if not quizbox_league.ledger_enabled() then return null; end if;
  if p_occurred_at is null then raise exception 'LG_LEDGER_INVALID' using errcode = '22023'; end if;
  d := (p_occurred_at at time zone 'UTC')::date;
  select * into enr from quizbox_league.learner_enrolments e where e.learner_user_id = p_learner and e.valid_from <= d and d < coalesce(e.valid_to, 'infinity'::date);
  if found then
    select p.id into per from quizbox_league.academic_periods p where p.market_id = enr.market_id and p.starts_on <= d and d < p.ends_on limit 1;
  end if;
  insert into quizbox_league.evidence_ledger(learner_user_id, source, source_ref, occurred_at, question_id, question_version_id, curriculum_node_id, outcome, marks_awarded, marks_available,
      response_seconds, independence, evidence_quality, enrolment_id, market_id, institution_id, class_id, level_code, enrolment_verification, period_id)
    values (p_learner, p_source, p_source_ref, p_occurred_at, p_question, p_question_version, p_node, p_outcome, p_marks_awarded, p_marks_available,
      p_response_seconds, p_independence, p_quality, enr.id, enr.market_id, enr.institution_id, enr.class_id, enr.level_code, enr.verification, per)
    on conflict (source, source_ref) do nothing
    returning * into row_;
  if not found then
    made := false;
    select * into row_ from quizbox_league.evidence_ledger l where l.source = p_source and l.source_ref = p_source_ref;
    if row_.learner_user_id is distinct from p_learner or row_.occurred_at is distinct from p_occurred_at or row_.outcome is distinct from p_outcome
       or row_.marks_awarded is distinct from p_marks_awarded or row_.marks_available is distinct from p_marks_available or row_.question_id is distinct from p_question
       or row_.question_version_id is distinct from p_question_version or row_.independence is distinct from p_independence or row_.evidence_quality is distinct from p_quality then
      raise exception 'LG_LEDGER_CONFLICT' using errcode = '23505';
    end if;
  end if;
  return jsonb_build_object('id', row_.id, 'created', made, 'has_snapshot', row_.enrolment_id is not null);
end $fn$;

-- ---------------------------------------------------------------------------------------------------------------------------------- administrator functions
-- Records a review decision as a new event. Never edits the evidence row. The reason is kept and the action is audited.
create or replace function public.league_ledger_set_status(p_ledger uuid, p_integrity text, p_eligibility text, p_reason text) returns jsonb language plpgsql security definer set search_path = '' as $fn$
declare s quizbox_league.evidence_status_events;
begin
  perform quizbox_league.require_ledger_on();
  if not quizbox_league.is_admin() then raise exception 'LG_NOT_AUTHORISED' using errcode = '42501'; end if;
  if not exists (select 1 from quizbox_league.evidence_ledger where id = p_ledger) then raise exception 'LG_LEDGER_NOT_FOUND' using errcode = 'P0002'; end if;
  insert into quizbox_league.evidence_status_events(ledger_id, integrity_status, eligibility, reason, set_by) values (p_ledger, p_integrity, p_eligibility, p_reason, auth.uid()) returning * into s;
  perform quizbox_core.audit('league.ledger_set_status', 'league_evidence', p_ledger, jsonb_build_object('integrity_status', p_integrity, 'eligibility', p_eligibility));
  return jsonb_build_object('ledger_id', p_ledger, 'integrity_status', s.integrity_status, 'eligibility', s.eligibility, 'set_at', s.set_at);
end $fn$;
