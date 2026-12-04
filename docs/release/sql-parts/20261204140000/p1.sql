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
