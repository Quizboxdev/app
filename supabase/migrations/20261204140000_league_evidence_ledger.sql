-- QuizBox Academic League, Phase 02 (slice A): the evidence ledger foundation (migration M3 in docs/academic-league/MIGRATION_REGISTER.md).
-- Adds, in the private schema quizbox_league (no browser can read a table):
--   * evidence_ledger        one row per answered or unanswered question, written once and never changed or deleted (only the learner's account being removed deletes it, like enrolments);
--   * evidence_status_events the integrity and eligibility of a ledger row over time, also append-only: the latest event is the current status, none means UNREVIEWED and PENDING;
--   * quizbox_league.ledger_append()   the ONLY writer (internal, not callable by a browser): idempotent per (source, source_ref), takes the learner's enrolment snapshot on the evidence date itself;
--   * public.league_ledger_set_status, league_ledger_summary (administrators) and league_evidence_for (the learner, an administrator, or a guardian with consent).
-- It does NOT touch any existing table, function or policy, and NO adapter exists yet: nothing writes evidence until Phase 02 slice B.
-- Ships OFF behind flags.league_evidence_ledger (which also needs flags.league_hierarchy). With the flag off ledger_append writes nothing and returns null, and every public function refuses with QB_FEATURE_DISABLED.
-- Decisions kept open (docs/academic-league/PHASE_02_DESIGN_NOTES.md): which evidence counts for ranking (OD-07) and whether an unanswered question is evidence, so independence, evidence_quality and the status values are
-- stored facts and the ledger decides nothing about rankings. A correction is a new status event, never an edit.
-- No foreign key to a question or question version: evidence must outlive content changes, and a version is only a reference. History written before the ledger will carry no version and no snapshot.
-- Rollback: supabase/rollback/league_evidence_ledger.sql (run it BEFORE the Phase 01 rollbacks: dropping the quizbox_league schema would delete the ledger).
begin;

insert into public.platform_settings(key, value, description)
select v.key, v.value::jsonb, v.description from (values
  ('flags.league_evidence_ledger', 'false', 'Academic League: the append-only evidence ledger (needs flags.league_hierarchy)')) v(key, value, description)
where not exists (select 1 from public.platform_settings p where p.key = v.key and p.scope_type = 'global');

-- ---------------------------------------------------------------------------------------------------------------------------------- tables
create table if not exists quizbox_league.evidence_ledger (
  id uuid primary key default gen_random_uuid(),
  learner_user_id uuid not null references public.profiles(id) on delete cascade,
  source text not null check (source in ('PRACTICE', 'ASSIGNMENT', 'CHALLENGE', 'SPONSOR', 'INTERSCHOOL', 'MOCK')),
  source_ref text not null check (length(source_ref) between 1 and 200),
  occurred_at timestamptz not null,
  question_id uuid,
  question_version_id uuid,
  curriculum_node_id uuid,
  outcome text not null check (outcome in ('CORRECT', 'INCORRECT', 'UNANSWERED')),
  marks_awarded numeric not null check (marks_awarded >= 0),
  marks_available numeric not null check (marks_available >= 0),
  response_seconds integer check (response_seconds is null or response_seconds >= 0),
  -- Whether the learner worked alone. UNKNOWN is the honest value for everything written before the source records it (hint_used and attempt_number are constants today).
  independence text not null default 'UNKNOWN' check (independence in ('INDEPENDENT', 'ASSISTED', 'UNKNOWN')),
  -- The evidence-quality attribute of risk R-03. What each value is worth for ranking is a decision for OD-07, not made here.
  evidence_quality text not null default 'UNKNOWN' check (evidence_quality in ('CONTROLLED', 'SELF_PACED', 'COMPETITION', 'UNKNOWN')),
  -- Snapshot of the learner's enrolment on the evidence date, copied when the row is written. All null when the learner had no enrolment that day.
  -- Only enrolment_id is a foreign key (it cascades, and an enrolment is only ever deleted with the learner's account). The copied values are plain: they are history, and must never block a school, class or period from being managed.
  enrolment_id uuid references quizbox_league.learner_enrolments(id) on delete cascade,
  market_id uuid,
  institution_id uuid,
  class_id uuid,
  level_code text,
  enrolment_verification text check (enrolment_verification in ('VERIFIED', 'SELF_DECLARED', 'RECONSTRUCTED')),
  period_id uuid,
  created_at timestamptz not null default now(),
  unique (source, source_ref),
  check (marks_awarded <= marks_available),
  check (outcome <> 'CORRECT' or marks_awarded > 0 or marks_available = 0),
  check ((enrolment_id is null) = (level_code is null) and (enrolment_id is null) = (market_id is null))
);
create index if not exists evidence_ledger_learner on quizbox_league.evidence_ledger (learner_user_id, occurred_at);
create index if not exists evidence_ledger_cohort on quizbox_league.evidence_ledger (institution_id, level_code, occurred_at);
create index if not exists evidence_ledger_source on quizbox_league.evidence_ledger (source, occurred_at);

create table if not exists quizbox_league.evidence_status_events (
  seq bigint generated always as identity primary key,
  ledger_id uuid not null references quizbox_league.evidence_ledger(id) on delete cascade,
  integrity_status text not null check (integrity_status in ('UNREVIEWED', 'CLEAR', 'FLAGGED', 'EXCLUDED')),
  eligibility text not null check (eligibility in ('PENDING', 'ELIGIBLE', 'INELIGIBLE')),
  reason text not null check (length(btrim(reason)) between 3 and 500),
  set_by uuid references public.profiles(id),
  set_at timestamptz not null default now()
);
create index if not exists evidence_status_events_ledger on quizbox_league.evidence_status_events (ledger_id, seq desc);

do $$ declare t text; begin
  foreach t in array array['evidence_ledger', 'evidence_status_events'] loop
    execute format('alter table quizbox_league.%I enable row level security', t);
    execute format('revoke all on quizbox_league.%I from public, anon, authenticated', t);
  end loop;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------------------- guards
-- Nothing is edited. A delete is allowed in one case only: the learner's account (profile row) is already gone, which is the cascade.
create or replace function quizbox_league.ledger_guard() returns trigger language plpgsql set search_path = '' as $fn$
begin
  if tg_op = 'DELETE' then
    if exists (select 1 from public.profiles p where p.id = old.learner_user_id) then raise exception 'LG_LEDGER_IMMUTABLE' using errcode = '55000'; end if;
    return old;
  end if;
  raise exception 'LG_LEDGER_IMMUTABLE' using errcode = '55000';
end $fn$;
drop trigger if exists evidence_ledger_guard on quizbox_league.evidence_ledger;
create trigger evidence_ledger_guard before update or delete on quizbox_league.evidence_ledger for each row execute function quizbox_league.ledger_guard();

-- Status events can only be removed together with their ledger row (the ledger row is already gone when the cascade reaches them).
create or replace function quizbox_league.status_event_guard() returns trigger language plpgsql set search_path = '' as $fn$
begin
  if tg_op = 'DELETE' then
    if exists (select 1 from quizbox_league.evidence_ledger l where l.id = old.ledger_id) then raise exception 'LG_LEDGER_IMMUTABLE' using errcode = '55000'; end if;
    return old;
  end if;
  raise exception 'LG_LEDGER_IMMUTABLE' using errcode = '55000';
end $fn$;
drop trigger if exists evidence_status_events_guard on quizbox_league.evidence_status_events;
create trigger evidence_status_events_guard before update or delete on quizbox_league.evidence_status_events for each row execute function quizbox_league.status_event_guard();

-- Emptying either table in one statement is refused too (a row trigger does not see TRUNCATE).
create or replace function quizbox_league.ledger_truncate_guard() returns trigger language plpgsql set search_path = '' as $fn$
begin
  raise exception 'LG_LEDGER_IMMUTABLE' using errcode = '55000';
end $fn$;
drop trigger if exists evidence_ledger_truncate_guard on quizbox_league.evidence_ledger;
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

-- Counts only: how much evidence exists, from which sources, with how much of it carrying a snapshot, an independence value and a version. Used to reconcile before any adapter is trusted.
create or replace function public.league_ledger_summary(p_market uuid default null) returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
declare res jsonb;
begin
  perform quizbox_league.require_ledger_on();
  if not quizbox_league.is_admin() then raise exception 'LG_NOT_AUTHORISED' using errcode = '42501'; end if;
  with l as (
    select x.*, (quizbox_league.ledger_status(x.id)) as st
      from quizbox_league.evidence_ledger x where p_market is null or x.market_id = p_market
  )
  select jsonb_build_object(
    'rows', (select count(*) from l),
    'learners', (select count(distinct learner_user_id) from l),
    'first_at', (select min(occurred_at) from l), 'last_at', (select max(occurred_at) from l),
    'with_snapshot', (select count(*) from l where enrolment_id is not null),
    'without_snapshot', (select count(*) from l where enrolment_id is null),
    'with_question_version', (select count(*) from l where question_version_id is not null),
    'by_source', coalesce((select jsonb_object_agg(source, n) from (select source, count(*) n from l group by 1) s), '{}'::jsonb),
    'by_outcome', coalesce((select jsonb_object_agg(outcome, n) from (select outcome, count(*) n from l group by 1) s), '{}'::jsonb),
    'by_independence', coalesce((select jsonb_object_agg(independence, n) from (select independence, count(*) n from l group by 1) s), '{}'::jsonb),
    'by_quality', coalesce((select jsonb_object_agg(evidence_quality, n) from (select evidence_quality, count(*) n from l group by 1) s), '{}'::jsonb),
    'by_integrity', coalesce((select jsonb_object_agg(k, n) from (select st ->> 'integrity_status' k, count(*) n from l group by 1) s), '{}'::jsonb),
    'by_eligibility', coalesce((select jsonb_object_agg(k, n) from (select st ->> 'eligibility' k, count(*) n from l group by 1) s), '{}'::jsonb))
  into res;
  return res;
end $fn$;

-- ---------------------------------------------------------------------------------------------------------------------------------- learner read
-- A learner's own evidence, newest first. Visible to the learner, an administrator, or a guardian whose consented link allows viewing progress; anyone else gets an empty list.
-- School staff do not see individual evidence through this function.
create or replace function public.league_evidence_for(p_learner uuid, p_limit integer default 100) returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
begin
  perform quizbox_league.require_ledger_on();
  if p_limit is null or p_limit < 1 or p_limit > 500 then raise exception 'LG_LIMIT_INVALID' using errcode = '22023'; end if;
  if not quizbox_league.sees_all(p_learner) then return '[]'::jsonb; end if;
  return coalesce((select jsonb_agg(jsonb_build_object(
      'id', r.id, 'source', r.source, 'source_ref', r.source_ref, 'occurred_at', r.occurred_at, 'outcome', r.outcome, 'marks_awarded', r.marks_awarded, 'marks_available', r.marks_available,
      'question_id', r.question_id, 'question_version_id', r.question_version_id, 'curriculum_node_id', r.curriculum_node_id, 'response_seconds', r.response_seconds,
      'independence', r.independence, 'evidence_quality', r.evidence_quality, 'level_code', r.level_code, 'institution_id', r.institution_id, 'enrolment_verification', r.enrolment_verification,
      'status', quizbox_league.ledger_status(r.id)) order by r.occurred_at desc, r.id)
    from (select * from quizbox_league.evidence_ledger e where e.learner_user_id = p_learner order by e.occurred_at desc, e.id limit p_limit) r), '[]'::jsonb);
end $fn$;

-- ---------------------------------------------------------------------------------------------------------------------------------- permissions (only the objects of this migration)
revoke all on function quizbox_league.ledger_guard(), quizbox_league.status_event_guard(), quizbox_league.ledger_truncate_guard(), quizbox_league.ledger_enabled(), quizbox_league.require_ledger_on(), quizbox_league.ledger_status(uuid),
  quizbox_league.ledger_append(uuid, text, text, timestamptz, text, numeric, numeric, uuid, uuid, uuid, integer, text, text),
  public.league_ledger_set_status(uuid, text, text, text), public.league_ledger_summary(uuid), public.league_evidence_for(uuid, integer) from public, anon, authenticated;
grant execute on function public.league_ledger_set_status(uuid, text, text, text), public.league_ledger_summary(uuid), public.league_evidence_for(uuid, integer) to authenticated;

commit;
notify pgrst, 'reload schema';
