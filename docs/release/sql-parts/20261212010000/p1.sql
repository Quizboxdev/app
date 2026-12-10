-- QuizBox Academic League, Phase 11 (migration M9 in docs/academic-league/MIGRATION_REGISTER.md): integrity and disputes. The defaults are decision OD-31.
-- Adds, in the private schema quizbox_league (no browser can read a table), all append-only:
--   * result_flag_events     the review history of a stored result (FLAGGED, CLEARED, CONFIRMED); the latest event is its current state;
--   * integrity_holds, integrity_hold_releases   a hold on a learner (all terms, or the term and index of one result or badge) and, separately, its release;
--   * disputes, dispute_decisions                a learner's or consented guardian's request for a review, and every decision on it;
--   * integrity_audit        the trail of every decision, written by this migration's functions and by watch triggers on the existing decision tables.
-- Public functions: league_integrity_queue, _dispute, _trail, _flag_result, _hold_place, _hold_release, _dispute_decide (administrators), league_review_targets, league_review_status and league_review_open (learner and consented guardian).
-- It REPLACES no existing function and changes no column, policy or grant. Ledger rows are still flagged and decided ONLY through league_ledger_set_status, and badges revoked ONLY through league_badge_revoke.
-- It adds triggers to four existing tables, each doing NOTHING while flags.league_integrity_v1 is off:
--   * badge_awards                   refuses the issue of a badge to a held learner (LG_HELD);
--   * public_leaderboard_snapshots   refuses APPROVED or PUBLISHED for a snapshot that has a row of a held learner (LG_HELD), and records approve, publish and retire in the trail;
--   * evidence_status_events, badge_award_events   copy each decision into the trail.
-- A hold does not take back what is already issued or published, does not stop a result being worked out or corrected, and is not enforced while the flag is off.
-- Ships OFF behind flags.league_integrity_v1, which also needs flags.league_hierarchy and flags.league_evidence_ledger.
-- Rollback: supabase/rollback/league_integrity.sql (drops the triggers, functions, tables and flag; holds, disputes and the trail go with the tables, so export them first).


do $chk$
begin
  if to_regclass('quizbox_league.evidence_status_events') is null or to_regclass('quizbox_league.index_results') is null or to_regclass('quizbox_league.badge_award_events') is null
     or to_regclass('quizbox_league.public_leaderboard_rows') is null then
    raise exception 'LG_SOURCE_SHAPE: apply the evidence ledger, stored results, badge registry and publication migrations first';
  end if;
end $chk$;

insert into public.platform_settings(key, value, description, scope_type)
select 'flags.league_integrity_v1', 'false', 'Academic League: integrity review queue, holds, review requests and their trail (needs the hierarchy and evidence ledger flags)', 'global'
where not exists (select 1 from public.platform_settings where key = 'flags.league_integrity_v1' and scope_type = 'global');

-- ---------------------------------------------------------------------------------------------------------------------------------- tables
-- result_id, award_id and the *_by columns are plain values: history must never block an account, a result or an award from being managed.
create table if not exists quizbox_league.result_flag_events (
  seq bigint generated always as identity primary key,
  learner_user_id uuid not null references public.profiles(id) on delete cascade,
  result_id uuid not null,
  policy_version_id uuid not null,
  index_code text not null,
  period_id uuid not null,
  baseline_period_id uuid,
  status text not null check (status in ('FLAGGED', 'CLEARED', 'CONFIRMED')),
  reason text not null check (length(btrim(reason)) between 10 and 500),
  set_by uuid not null,
  set_at timestamptz not null default now()
);
create index if not exists result_flag_events_result on quizbox_league.result_flag_events (learner_user_id, period_id, index_code, seq desc);

create table if not exists quizbox_league.integrity_holds (
  id uuid primary key default gen_random_uuid(),
  learner_user_id uuid not null references public.profiles(id) on delete cascade,
  kind text not null check (kind in ('LEARNER', 'RESULT', 'BADGE')),
  period_id uuid,            -- null: every term
  index_code text,           -- null: every index
  result_id uuid,
  award_id uuid,
  reason text not null check (length(btrim(reason)) between 10 and 500),
  placed_by uuid not null,
  placed_at timestamptz not null default now(),
  check ((kind = 'RESULT') = (result_id is not null)),
  check ((kind = 'BADGE') = (award_id is not null))
);
create index if not exists integrity_holds_learner on quizbox_league.integrity_holds (learner_user_id);

create table if not exists quizbox_league.integrity_hold_releases (
  hold_id uuid primary key references quizbox_league.integrity_holds(id) on delete cascade,
  reason text not null check (length(btrim(reason)) between 10 and 500),
  released_by uuid not null,
  released_at timestamptz not null default now()
);

create table if not exists quizbox_league.disputes (
  id uuid primary key default gen_random_uuid(),
  learner_user_id uuid not null references public.profiles(id) on delete cascade,
  opened_by uuid not null,
  opened_as text not null check (opened_as in ('LEARNER', 'GUARDIAN')),
  target_type text not null check (target_type in ('RESULT', 'BADGE')),
  result_id uuid,
  award_id uuid,
  policy_version_id uuid,
  index_code text,
  period_id uuid,
  baseline_period_id uuid,
  statement text not null check (length(btrim(statement)) between 10 and 1000),
  opened_at timestamptz not null default now(),
  check ((target_type = 'RESULT') = (result_id is not null)),
  check ((target_type = 'BADGE') = (award_id is not null))
);
create index if not exists disputes_learner on quizbox_league.disputes (learner_user_id, opened_at desc);

-- A decision is never edited: changing one's mind is a new row, and the latest row is the outcome. reason is for administrators; learner_message is the only text shown to the learner.
create table if not exists quizbox_league.dispute_decisions (
  seq bigint generated always as identity primary key,
  dispute_id uuid not null references quizbox_league.disputes(id) on delete cascade,
  outcome text not null check (outcome in ('UPHELD', 'REJECTED')),
  reason text not null check (length(btrim(reason)) between 10 and 500),
  learner_message text check (learner_message is null or length(btrim(learner_message)) between 3 and 500),
  decided_by uuid not null,
  decided_at timestamptz not null default now()
);
create index if not exists dispute_decisions_dispute on quizbox_league.dispute_decisions (dispute_id, seq desc);

create table if not exists quizbox_league.integrity_audit (
  seq bigint generated always as identity primary key,
  at timestamptz not null default now(),
  actor_user_id uuid,
  action text not null,
  learner_user_id uuid references public.profiles(id) on delete cascade,
  ref_type text not null,
  ref_id uuid not null,
  details jsonb not null default '{}'::jsonb
);
create index if not exists integrity_audit_learner on quizbox_league.integrity_audit (learner_user_id, seq desc);

do $$ declare t text; begin
  foreach t in array array['result_flag_events', 'integrity_holds', 'integrity_hold_releases', 'disputes', 'dispute_decisions', 'integrity_audit'] loop
    execute format('alter table quizbox_league.%I enable row level security', t);
    execute format('revoke all on quizbox_league.%I from public, anon, authenticated', t);
  end loop;
end $$;
