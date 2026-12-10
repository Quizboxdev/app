-- QuizBox Academic League, Phase 11 (migration M9 in docs/academic-league/MIGRATION_REGISTER.md): integrity and disputes. The defaults are decision OD-32.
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
begin;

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

-- ---------------------------------------------------------------------------------------------------------------------------------- append-only guards
-- Nothing is edited. A delete is allowed in one case only: the cascade, when the learner's account (or the parent record) is already gone.
create or replace function quizbox_league.integrity_guard() returns trigger language plpgsql set search_path = '' as $fn$
declare o jsonb;
begin
  if tg_op = 'DELETE' then
    o := to_jsonb(old);
    if tg_table_name = 'integrity_hold_releases' then
      if not exists (select 1 from quizbox_league.integrity_holds h where h.id = (o ->> 'hold_id')::uuid) then return old; end if;
    elsif tg_table_name = 'dispute_decisions' then
      if not exists (select 1 from quizbox_league.disputes d where d.id = (o ->> 'dispute_id')::uuid) then return old; end if;
    elsif o ->> 'learner_user_id' is not null and not exists (select 1 from public.profiles p where p.id = (o ->> 'learner_user_id')::uuid) then
      return old;
    end if;
  end if;
  raise exception 'LG_INTEGRITY_IMMUTABLE' using errcode = '55000';
end $fn$;

do $$ declare t text; begin
  foreach t in array array['result_flag_events', 'integrity_holds', 'integrity_hold_releases', 'disputes', 'dispute_decisions', 'integrity_audit'] loop
    execute format('drop trigger if exists %I on quizbox_league.%I', t || '_guard', t);
    execute format('create trigger %I before update or delete on quizbox_league.%I for each row execute function quizbox_league.integrity_guard()', t || '_guard', t);
    execute format('drop trigger if exists %I on quizbox_league.%I', t || '_truncate_guard', t);
    execute format('create trigger %I before truncate on quizbox_league.%I for each statement execute function quizbox_league.integrity_guard()', t || '_truncate_guard', t);
  end loop;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------------------- helpers
create or replace function quizbox_league.integrity_enabled() returns boolean language sql stable security definer set search_path = '' as $fn$
  select coalesce(quizbox_core.flag('flags.league_integrity_v1'), false) and quizbox_league.ledger_enabled()
$fn$;

create or replace function quizbox_league.require_integrity_on() returns void language plpgsql stable security definer set search_path = '' as $fn$
begin
  if not quizbox_league.integrity_enabled() then raise exception 'QB_FEATURE_DISABLED' using errcode = '55000'; end if;
  if auth.uid() is null or not exists (select 1 from public.profiles p where p.id = auth.uid() and lower(p.status::text) = 'active') then raise exception 'LG_NOT_AUTHORISED' using errcode = '42501'; end if;
end $fn$;

create or replace function quizbox_league.require_integrity_admin() returns void language plpgsql stable security definer set search_path = '' as $fn$
begin
  perform quizbox_league.require_integrity_on();
  if not quizbox_league.is_admin() then raise exception 'LG_NOT_AUTHORISED' using errcode = '42501'; end if;
end $fn$;

-- A GUARDIAN link only (a sponsor or school link that may view progress does not count): active, in its dates, consented and allowed to view progress.
create or replace function quizbox_league.consented_guardian(p_guardian uuid, p_learner uuid) returns boolean language sql stable security definer set search_path = '' as $fn$
  select exists (select 1 from public.account_relationships r
                  where r.source_user_id = p_guardian and r.target_user_id = p_learner and r.relationship_type = 'guardian' and r.status = 'active' and r.can_view_progress
                    and r.consent_status in ('granted', 'not_required') and r.valid_from <= now() and (r.valid_until is null or r.valid_until > now()))
$fn$;

create or replace function quizbox_league.integrity_record(p_action text, p_learner uuid, p_ref_type text, p_ref uuid, p_details jsonb default '{}'::jsonb) returns void
language sql security definer set search_path = '' as $fn$
  insert into quizbox_league.integrity_audit(actor_user_id, action, learner_user_id, ref_type, ref_id, details)
  values (auth.uid(), p_action, p_learner, p_ref_type, p_ref, coalesce(p_details, '{}'::jsonb))
$fn$;

-- Is there an active hold on this learner that covers this term and index? A null argument means "not known", and an unknown term or index is covered by any hold.
create or replace function quizbox_league.held(p_learner uuid, p_period uuid, p_index text) returns boolean language sql stable security definer set search_path = '' as $fn$
  select exists (select 1 from quizbox_league.integrity_holds h
                  where h.learner_user_id = p_learner
                    and (h.period_id is null or p_period is null or h.period_id = p_period)
                    and (h.index_code is null or p_index is null or h.index_code = p_index)
                    and not exists (select 1 from quizbox_league.integrity_hold_releases r where r.hold_id = h.id))
$fn$;

create or replace function quizbox_league.dispute_status(p_dispute uuid) returns text language sql stable security definer set search_path = '' as $fn$
  select coalesce((select d.outcome from quizbox_league.dispute_decisions d where d.dispute_id = p_dispute order by d.seq desc limit 1), 'OPEN')
$fn$;

create or replace function quizbox_league.period_label(p_period uuid) returns jsonb language sql stable security definer set search_path = '' as $fn$
  select jsonb_build_object('academic_year', p.academic_year, 'term', p.term) from quizbox_league.academic_periods p where p.id = p_period
$fn$;

-- What a person may recognise about the thing in question: a name, never a figure and never a review reason.
create or replace function quizbox_league.dispute_subject(p_type text, p_award uuid, p_index text, p_period uuid) returns jsonb language sql stable security definer set search_path = '' as $fn$
  select case when p_type = 'RESULT' then jsonb_build_object('index', p_index, 'label', null, 'period', quizbox_league.period_label(p_period))
    else (select jsonb_build_object('index', null, 'label', d.label, 'period', quizbox_league.period_label(a.award_period_id))
            from quizbox_league.badge_awards a join quizbox_league.badge_definitions d on d.id = a.definition_id where a.id = p_award) end
$fn$;

-- The stored results a learner may ask about: the latest OFFICIAL revision of a term that has ended, or of a figure that is on a published leaderboard.
create or replace function quizbox_league.disputable_results(p_learner uuid) returns setof quizbox_league.index_results language sql stable security definer set search_path = '' as $fn$
  select r.* from quizbox_league.index_results r
   where r.learner_user_id = p_learner and r.status = 'OFFICIAL'
     and r.revision_no = (select max(x.revision_no) from quizbox_league.index_results x
           where x.policy_version_id = r.policy_version_id and x.index_code = r.index_code and x.learner_user_id = r.learner_user_id and x.period_id = r.period_id
             and x.baseline_period_id is not distinct from r.baseline_period_id)
     and (exists (select 1 from quizbox_league.academic_periods p where p.id = r.period_id and p.ends_on <= current_date)
          or exists (select 1 from quizbox_league.public_leaderboard_rows w join quizbox_league.public_leaderboard_snapshots s on s.id = w.snapshot_id
                      where w.learner_user_id = p_learner and s.status = 'PUBLISHED' and s.policy_version_id = r.policy_version_id and s.period_id = r.period_id and s.index_code = r.index_code))
$fn$;

-- ---------------------------------------------------------------------------------------------------------------------------------- hold enforcement and the trail of existing decisions
create or replace function quizbox_league.hold_badge_check() returns trigger language plpgsql security definer set search_path = '' as $fn$
begin
  if quizbox_league.integrity_enabled() and quizbox_league.held(new.recipient_user_id, new.award_period_id, null) then raise exception 'LG_HELD' using errcode = '55000'; end if;
  return new;
end $fn$;
drop trigger if exists badge_awards_hold_check on quizbox_league.badge_awards;
create trigger badge_awards_hold_check before insert on quizbox_league.badge_awards for each row execute function quizbox_league.hold_badge_check();

create or replace function quizbox_league.hold_publication_check() returns trigger language plpgsql security definer set search_path = '' as $fn$
declare n integer;
begin
  if not quizbox_league.integrity_enabled() or new.status is not distinct from old.status then return new; end if;
  if new.status in ('APPROVED', 'PUBLISHED') then
    select count(*) into n from quizbox_league.public_leaderboard_rows w where w.snapshot_id = new.id and quizbox_league.held(w.learner_user_id, new.period_id, new.index_code);
    if n > 0 then raise exception 'LG_HELD' using errcode = '55000', detail = format('held rows: %s', n); end if;
  end if;
  if new.status in ('APPROVED', 'PUBLISHED', 'RETIRED') then
    perform quizbox_league.integrity_record('PUBLICATION_' || new.status, null, 'publication_snapshot', new.id, jsonb_build_object('period_id', new.period_id, 'index', new.index_code, 'level_code', new.level_code));
  end if;
  return new;
end $fn$;
drop trigger if exists public_leaderboard_snapshots_hold_check on quizbox_league.public_leaderboard_snapshots;
create trigger public_leaderboard_snapshots_hold_check before update of status on quizbox_league.public_leaderboard_snapshots for each row execute function quizbox_league.hold_publication_check();

create or replace function quizbox_league.watch_ledger_status() returns trigger language plpgsql security definer set search_path = '' as $fn$
begin
  if quizbox_league.integrity_enabled() then
    perform quizbox_league.integrity_record('EVIDENCE_STATUS', (select l.learner_user_id from quizbox_league.evidence_ledger l where l.id = new.ledger_id), 'evidence', new.ledger_id,
      jsonb_build_object('integrity_status', new.integrity_status, 'eligibility', new.eligibility, 'reason', new.reason));
  end if;
  return null;
end $fn$;
drop trigger if exists evidence_status_events_trail on quizbox_league.evidence_status_events;
create trigger evidence_status_events_trail after insert on quizbox_league.evidence_status_events for each row execute function quizbox_league.watch_ledger_status();

create or replace function quizbox_league.watch_badge_event() returns trigger language plpgsql security definer set search_path = '' as $fn$
begin
  if quizbox_league.integrity_enabled() then
    perform quizbox_league.integrity_record('BADGE_' || new.event_type, (select a.recipient_user_id from quizbox_league.badge_awards a where a.id = new.award_id), 'badge_award', new.award_id, new.details);
  end if;
  return null;
end $fn$;
drop trigger if exists badge_award_events_trail on quizbox_league.badge_award_events;
create trigger badge_award_events_trail after insert on quizbox_league.badge_award_events for each row execute function quizbox_league.watch_badge_event();

-- ---------------------------------------------------------------------------------------------------------------------------------- administrator reads
-- What waits for a person: ledger rows whose latest status is FLAGGED, results whose latest flag event is FLAGGED, holds not released and review requests not decided. Oldest first.
create or replace function public.league_integrity_queue(p_limit integer default 100) returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
declare ev jsonb; res jsonb; holds jsonb; disp jsonb; n_ev integer; n_res integer; n_holds integer; n_disp integer;
begin
  perform quizbox_league.require_integrity_admin();
  if p_limit is null or p_limit < 1 or p_limit > 500 then raise exception 'LG_LIMIT_INVALID' using errcode = '22023'; end if;

  with latest as (select distinct on (s.ledger_id) s.* from quizbox_league.evidence_status_events s order by s.ledger_id, s.seq desc),
  f as (select s.seq, s.reason, s.set_at, s.eligibility, l.id, l.learner_user_id, l.source, l.occurred_at, l.outcome from latest s join quizbox_league.evidence_ledger l on l.id = s.ledger_id where s.integrity_status = 'FLAGGED')
  select (select count(*) from f), coalesce(jsonb_agg(jsonb_build_object('ledger_id', x.id, 'learner_user_id', x.learner_user_id, 'learner_name', p.full_name, 'source', x.source, 'occurred_at', x.occurred_at,
           'outcome', x.outcome, 'eligibility', x.eligibility, 'reason', x.reason, 'flagged_at', x.set_at) order by x.seq), '[]'::jsonb)
    into n_ev, ev from (select * from f order by f.seq limit p_limit) x left join public.profiles p on p.id = x.learner_user_id;

  with latest as (select distinct on (e.learner_user_id, e.policy_version_id, e.index_code, e.period_id, e.baseline_period_id) e.* from quizbox_league.result_flag_events e
                   order by e.learner_user_id, e.policy_version_id, e.index_code, e.period_id, e.baseline_period_id, e.seq desc),
  f as (select * from latest where status = 'FLAGGED')
  select (select count(*) from f), coalesce(jsonb_agg(jsonb_build_object('result_id', x.result_id, 'learner_user_id', x.learner_user_id, 'learner_name', p.full_name, 'index', x.index_code,
           'period', quizbox_league.period_label(x.period_id), 'reason', x.reason, 'flagged_at', x.set_at) order by x.seq), '[]'::jsonb)
    into n_res, res from (select * from f order by f.seq limit p_limit) x left join public.profiles p on p.id = x.learner_user_id;

  with f as (select h.* from quizbox_league.integrity_holds h where not exists (select 1 from quizbox_league.integrity_hold_releases r where r.hold_id = h.id))
  select (select count(*) from f), coalesce(jsonb_agg(jsonb_build_object('hold_id', x.id, 'kind', x.kind, 'learner_user_id', x.learner_user_id, 'learner_name', p.full_name, 'index', x.index_code,
           'period', quizbox_league.period_label(x.period_id), 'result_id', x.result_id, 'award_id', x.award_id, 'reason', x.reason, 'placed_at', x.placed_at) order by x.placed_at, x.id), '[]'::jsonb)
    into n_holds, holds from (select * from f order by f.placed_at, f.id limit p_limit) x left join public.profiles p on p.id = x.learner_user_id;

  with f as (select d.* from quizbox_league.disputes d where quizbox_league.dispute_status(d.id) = 'OPEN')
  select (select count(*) from f), coalesce(jsonb_agg(jsonb_build_object('dispute_id', x.id, 'learner_user_id', x.learner_user_id, 'learner_name', p.full_name, 'opened_as', x.opened_as,
           'target_type', x.target_type, 'subject', quizbox_league.dispute_subject(x.target_type, x.award_id, x.index_code, x.period_id), 'opened_at', x.opened_at) order by x.opened_at, x.id), '[]'::jsonb)
    into n_disp, disp from (select * from f order by f.opened_at, f.id limit p_limit) x left join public.profiles p on p.id = x.learner_user_id;

  return jsonb_build_object('counts', jsonb_build_object('evidence', n_ev, 'results', n_res, 'holds', n_holds, 'disputes', n_disp), 'evidence', ev, 'results', res, 'holds', holds, 'disputes', disp);
end $fn$;

-- One review request with the evidence an administrator needs to decide it, and every decision made on it.
create or replace function public.league_integrity_dispute(p_dispute uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
declare d quizbox_league.disputes; facts jsonb;
begin
  perform quizbox_league.require_integrity_admin();
  select * into d from quizbox_league.disputes where id = p_dispute;
  if not found then raise exception 'LG_DISPUTE_NOT_FOUND' using errcode = 'P0002'; end if;
  if d.target_type = 'RESULT' then
    select jsonb_build_object('result_id', r.id, 'status', r.status, 'value', r.value, 'total_seconds', r.total_seconds, 'revision_no', r.revision_no, 'computed_at', r.computed_at, 'policy_version_id', r.policy_version_id,
             'latest_revision_no', (select max(x.revision_no) from quizbox_league.index_results x where x.policy_version_id = r.policy_version_id and x.index_code = r.index_code and x.learner_user_id = r.learner_user_id
                                      and x.period_id = r.period_id and x.baseline_period_id is not distinct from r.baseline_period_id))
      into facts from quizbox_league.index_results r where r.id = d.result_id;
  else
    select jsonb_build_object('award_id', a.id, 'credential_id', a.credential_id, 'material', a.material, 'rank', a.exact_rank, 'eligible_cohort', a.eligible_cohort, 'verification_status', a.verification_status,
             'revocation_reason', a.revocation_reason, 'awarded_at', a.awarded_at) into facts from quizbox_league.badge_awards a where a.id = d.award_id;
  end if;
  return jsonb_build_object('dispute_id', d.id, 'learner_user_id', d.learner_user_id, 'learner_name', (select p.full_name from public.profiles p where p.id = d.learner_user_id), 'opened_as', d.opened_as,
    'opened_at', d.opened_at, 'statement', d.statement, 'target_type', d.target_type, 'subject', quizbox_league.dispute_subject(d.target_type, d.award_id, d.index_code, d.period_id),
    'status', quizbox_league.dispute_status(d.id), 'facts', facts,
    'active_holds', (select count(*) from quizbox_league.integrity_holds h where h.learner_user_id = d.learner_user_id and not exists (select 1 from quizbox_league.integrity_hold_releases r where r.hold_id = h.id)),
    'decisions', coalesce((select jsonb_agg(jsonb_build_object('outcome', x.outcome, 'reason', x.reason, 'learner_message', x.learner_message, 'decided_by', x.decided_by, 'decided_at', x.decided_at) order by x.seq)
                             from quizbox_league.dispute_decisions x where x.dispute_id = d.id), '[]'::jsonb));
end $fn$;

create or replace function public.league_integrity_trail(p_learner uuid default null, p_limit integer default 100) returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
begin
  perform quizbox_league.require_integrity_admin();
  if p_limit is null or p_limit < 1 or p_limit > 500 then raise exception 'LG_LIMIT_INVALID' using errcode = '22023'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('seq', x.seq, 'at', x.at, 'actor_user_id', x.actor_user_id, 'action', x.action, 'learner_user_id', x.learner_user_id, 'ref_type', x.ref_type, 'ref_id', x.ref_id,
           'details', x.details) order by x.seq desc)
    from (select * from quizbox_league.integrity_audit a where p_learner is null or a.learner_user_id = p_learner order by a.seq desc limit p_limit) x), '[]'::jsonb);
end $fn$;

-- ---------------------------------------------------------------------------------------------------------------------------------- administrator decisions
-- A flag marks a stored result for a person to look at. It changes no figure and blocks nothing: a hold blocks.
create or replace function public.league_integrity_flag_result(p_result uuid, p_status text, p_reason text) returns jsonb language plpgsql security definer set search_path = '' as $fn$
declare r quizbox_league.index_results; v_status text := upper(btrim(coalesce(p_status, '')));
begin
  perform quizbox_league.require_integrity_admin();
  if v_status not in ('FLAGGED', 'CLEARED', 'CONFIRMED') then raise exception 'LG_DECISION_INVALID' using errcode = '22023'; end if;
  if length(btrim(coalesce(p_reason, ''))) not between 10 and 500 then raise exception 'LG_REASON_REQUIRED' using errcode = '22023'; end if;
  select * into r from quizbox_league.index_results where id = p_result;
  if not found then raise exception 'LG_RESULT_NOT_FOUND' using errcode = 'P0002'; end if;
  if v_status <> 'FLAGGED' and not exists (select 1 from quizbox_league.result_flag_events e where e.learner_user_id = r.learner_user_id and e.policy_version_id = r.policy_version_id
       and e.index_code = r.index_code and e.period_id = r.period_id and e.baseline_period_id is not distinct from r.baseline_period_id) then
    raise exception 'LG_DECISION_INVALID' using errcode = '22023';
  end if;
  insert into quizbox_league.result_flag_events(learner_user_id, result_id, policy_version_id, index_code, period_id, baseline_period_id, status, reason, set_by)
    values (r.learner_user_id, r.id, r.policy_version_id, r.index_code, r.period_id, r.baseline_period_id, v_status, btrim(p_reason), auth.uid());
  perform quizbox_league.integrity_record('RESULT_' || v_status, r.learner_user_id, 'index_result', r.id, jsonb_build_object('reason', btrim(p_reason)));
  perform quizbox_core.audit('league.integrity_flag_result', 'league_index_result', r.id, jsonb_build_object('status', v_status));
  return jsonb_build_object('result_id', r.id, 'status', v_status);
end $fn$;

-- Kind LEARNER (p_ref is the learner: every term and index), RESULT (p_ref is a stored result: its term and index) or BADGE (p_ref is an award: its term).
create or replace function public.league_integrity_hold_place(p_kind text, p_ref uuid, p_reason text) returns jsonb language plpgsql security definer set search_path = '' as $fn$
declare v_kind text := upper(btrim(coalesce(p_kind, ''))); lrn uuid; per uuid; idx text; rid uuid; aid uuid; h quizbox_league.integrity_holds;
begin
  perform quizbox_league.require_integrity_admin();
  if v_kind not in ('LEARNER', 'RESULT', 'BADGE') or p_ref is null then raise exception 'LG_ARGUMENT_REQUIRED' using errcode = '22023'; end if;
  if length(btrim(coalesce(p_reason, ''))) not between 10 and 500 then raise exception 'LG_REASON_REQUIRED' using errcode = '22023'; end if;
  if v_kind = 'LEARNER' then
    select p.id into lrn from public.profiles p where p.id = p_ref;
    if lrn is null then raise exception 'LG_LEARNER_NOT_FOUND' using errcode = 'P0002'; end if;
  elsif v_kind = 'RESULT' then
    select r.learner_user_id, r.period_id, r.index_code, r.id into lrn, per, idx, rid from quizbox_league.index_results r where r.id = p_ref;
    if lrn is null then raise exception 'LG_RESULT_NOT_FOUND' using errcode = 'P0002'; end if;
  else
    select a.recipient_user_id, a.award_period_id, a.id into lrn, per, aid from quizbox_league.badge_awards a where a.id = p_ref;
    if lrn is null then raise exception 'LG_BADGE_NOT_FOUND' using errcode = 'P0002'; end if;
  end if;
  perform pg_advisory_xact_lock(hashtextextended('league_integrity:' || lrn::text, 0));
  if exists (select 1 from quizbox_league.integrity_holds x where x.learner_user_id = lrn and x.period_id is not distinct from per and x.index_code is not distinct from idx
       and not exists (select 1 from quizbox_league.integrity_hold_releases r where r.hold_id = x.id)) then
    raise exception 'LG_HOLD_EXISTS' using errcode = '55000';
  end if;
  insert into quizbox_league.integrity_holds(learner_user_id, kind, period_id, index_code, result_id, award_id, reason, placed_by)
    values (lrn, v_kind, per, idx, rid, aid, btrim(p_reason), auth.uid()) returning * into h;
  perform quizbox_league.integrity_record('HOLD_PLACED', lrn, 'hold', h.id, jsonb_build_object('kind', v_kind, 'period_id', per, 'index', idx, 'reason', h.reason));
  perform quizbox_core.audit('league.integrity_hold_placed', 'league_integrity_hold', h.id, jsonb_build_object('kind', v_kind));
  return jsonb_build_object('hold_id', h.id, 'kind', h.kind, 'learner_user_id', h.learner_user_id, 'period_id', h.period_id, 'index', h.index_code);
end $fn$;

create or replace function public.league_integrity_hold_release(p_hold uuid, p_reason text) returns jsonb language plpgsql security definer set search_path = '' as $fn$
declare h quizbox_league.integrity_holds;
begin
  perform quizbox_league.require_integrity_admin();
  if length(btrim(coalesce(p_reason, ''))) not between 10 and 500 then raise exception 'LG_REASON_REQUIRED' using errcode = '22023'; end if;
  select * into h from quizbox_league.integrity_holds where id = p_hold;
  if not found then raise exception 'LG_HOLD_NOT_FOUND' using errcode = 'P0002'; end if;
  if exists (select 1 from quizbox_league.integrity_hold_releases r where r.hold_id = h.id) then raise exception 'LG_HOLD_RELEASED' using errcode = '55000'; end if;
  insert into quizbox_league.integrity_hold_releases(hold_id, reason, released_by) values (h.id, btrim(p_reason), auth.uid());
  perform quizbox_league.integrity_record('HOLD_RELEASED', h.learner_user_id, 'hold', h.id, jsonb_build_object('reason', btrim(p_reason)));
  perform quizbox_core.audit('league.integrity_hold_released', 'league_integrity_hold', h.id, '{}'::jsonb);
  return jsonb_build_object('hold_id', h.id, 'released', true);
end $fn$;

-- Records a decision and nothing else: it changes no result, badge or hold. A correction is made with the existing tools (recompute with a reason, revoke, release).
create or replace function public.league_integrity_dispute_decide(p_dispute uuid, p_outcome text, p_reason text, p_message text default null) returns jsonb language plpgsql security definer set search_path = '' as $fn$
declare d quizbox_league.disputes; v_outcome text := upper(btrim(coalesce(p_outcome, ''))); v_message text := nullif(btrim(coalesce(p_message, '')), '');
begin
  perform quizbox_league.require_integrity_admin();
  if v_outcome not in ('UPHELD', 'REJECTED') then raise exception 'LG_DECISION_INVALID' using errcode = '22023'; end if;
  if length(btrim(coalesce(p_reason, ''))) not between 10 and 500 then raise exception 'LG_REASON_REQUIRED' using errcode = '22023'; end if;
  if v_message is not null and length(v_message) not between 3 and 500 then raise exception 'LG_MESSAGE_INVALID' using errcode = '22023'; end if;
  select * into d from quizbox_league.disputes where id = p_dispute;
  if not found then raise exception 'LG_DISPUTE_NOT_FOUND' using errcode = 'P0002'; end if;
  if auth.uid() = d.learner_user_id or auth.uid() = d.opened_by or quizbox_league.consented_guardian(auth.uid(), d.learner_user_id) then raise exception 'LG_SELF_DECISION' using errcode = '42501'; end if;
  insert into quizbox_league.dispute_decisions(dispute_id, outcome, reason, learner_message, decided_by) values (d.id, v_outcome, btrim(p_reason), v_message, auth.uid());
  perform quizbox_league.integrity_record('DISPUTE_' || v_outcome, d.learner_user_id, 'dispute', d.id, jsonb_build_object('reason', btrim(p_reason), 'learner_message', v_message));
  perform quizbox_core.audit('league.integrity_dispute_decided', 'league_dispute', d.id, jsonb_build_object('outcome', v_outcome));
  return jsonb_build_object('dispute_id', d.id, 'status', v_outcome);
end $fn$;

-- ---------------------------------------------------------------------------------------------------------------------------------- the learner and the consented guardian
-- What can be asked about. Anyone who is not the learner or a consented guardian gets authorized = false and nothing else.
create or replace function public.league_review_targets(p_learner uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
begin
  perform quizbox_league.require_integrity_on();
  if p_learner is null then raise exception 'LG_ARGUMENT_REQUIRED' using errcode = '22023'; end if;
  if auth.uid() <> p_learner and not quizbox_league.consented_guardian(auth.uid(), p_learner) then return jsonb_build_object('authorized', false, 'targets', '[]'::jsonb); end if;
  return jsonb_build_object('authorized', true, 'targets',
    coalesce((select jsonb_agg(jsonb_build_object('target_type', 'RESULT', 'target_id', r.id, 'subject', quizbox_league.dispute_subject('RESULT', null, r.index_code, r.period_id)) order by r.computed_at desc, r.id)
                from quizbox_league.disputable_results(p_learner) r), '[]'::jsonb)
    || coalesce((select jsonb_agg(jsonb_build_object('target_type', 'BADGE', 'target_id', a.id, 'subject', quizbox_league.dispute_subject('BADGE', a.id, null, null)) order by a.awarded_at desc, a.id)
                from quizbox_league.badge_awards a where a.recipient_user_id = p_learner), '[]'::jsonb));
end $fn$;

-- The requests about a learner and where each stands. Never the internal reason, the administrator, a flag or a hold.
create or replace function public.league_review_status(p_learner uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
begin
  perform quizbox_league.require_integrity_on();
  if p_learner is null then raise exception 'LG_ARGUMENT_REQUIRED' using errcode = '22023'; end if;
  if auth.uid() <> p_learner and not quizbox_league.consented_guardian(auth.uid(), p_learner) then return jsonb_build_object('authorized', false, 'requests', '[]'::jsonb); end if;
  return jsonb_build_object('authorized', true, 'requests', coalesce((
    select jsonb_agg(jsonb_build_object('dispute_id', x.id, 'target_type', x.target_type, 'subject', quizbox_league.dispute_subject(x.target_type, x.award_id, x.index_code, x.period_id),
             'opened_as', x.opened_as, 'opened_at', x.opened_at, 'statement', x.statement, 'status', quizbox_league.dispute_status(x.id),
             'message', c.learner_message, 'decided_at', c.decided_at) order by x.opened_at desc, x.id)
      from (select * from quizbox_league.disputes d where d.learner_user_id = p_learner order by d.opened_at desc, d.id limit 100) x
      left join lateral (select learner_message, decided_at from quizbox_league.dispute_decisions z where z.dispute_id = x.id order by z.seq desc limit 1) c on true), '[]'::jsonb));
end $fn$;

-- One open request per result (whatever its revision) or badge, and at most five open per learner. There is no deadline for asking.
create or replace function public.league_review_open(p_learner uuid, p_target_type text, p_target uuid, p_statement text) returns jsonb language plpgsql security definer set search_path = '' as $fn$
declare v_type text := upper(btrim(coalesce(p_target_type, ''))); v_as text; r quizbox_league.index_results; a quizbox_league.badge_awards; d quizbox_league.disputes;
begin
  perform quizbox_league.require_integrity_on();
  if p_learner is null or p_target is null or v_type not in ('RESULT', 'BADGE') then raise exception 'LG_ARGUMENT_REQUIRED' using errcode = '22023'; end if;
  if auth.uid() = p_learner then v_as := 'LEARNER';
  elsif quizbox_league.consented_guardian(auth.uid(), p_learner) then v_as := 'GUARDIAN';
  else raise exception 'LG_NOT_AUTHORISED' using errcode = '42501'; end if;
  if length(btrim(coalesce(p_statement, ''))) not between 10 and 1000 then raise exception 'LG_STATEMENT_INVALID' using errcode = '22023'; end if;
  if v_type = 'RESULT' then
    select * into r from quizbox_league.disputable_results(p_learner) x where x.id = p_target;
    if not found then raise exception 'LG_DISPUTE_TARGET_NOT_FOUND' using errcode = 'P0002'; end if;
  else
    select * into a from quizbox_league.badge_awards x where x.id = p_target and x.recipient_user_id = p_learner;
    if not found then raise exception 'LG_DISPUTE_TARGET_NOT_FOUND' using errcode = 'P0002'; end if;
  end if;
  perform pg_advisory_xact_lock(hashtextextended('league_integrity:' || p_learner::text, 0));
  if exists (select 1 from quizbox_league.disputes x where x.learner_user_id = p_learner and x.target_type = v_type and quizbox_league.dispute_status(x.id) = 'OPEN'
       and case when v_type = 'BADGE' then x.award_id = a.id
                else x.policy_version_id = r.policy_version_id and x.index_code = r.index_code and x.period_id = r.period_id and x.baseline_period_id is not distinct from r.baseline_period_id end) then
    raise exception 'LG_DISPUTE_OPEN' using errcode = '55000';
  end if;
  if (select count(*) from quizbox_league.disputes x where x.learner_user_id = p_learner and quizbox_league.dispute_status(x.id) = 'OPEN') >= 5 then raise exception 'LG_DISPUTE_LIMIT' using errcode = '55000'; end if;
  insert into quizbox_league.disputes(learner_user_id, opened_by, opened_as, target_type, result_id, award_id, policy_version_id, index_code, period_id, baseline_period_id, statement)
    values (p_learner, auth.uid(), v_as, v_type, r.id, a.id, r.policy_version_id, r.index_code, r.period_id, r.baseline_period_id, btrim(p_statement)) returning * into d;
  perform quizbox_league.integrity_record('DISPUTE_OPENED', p_learner, 'dispute', d.id, jsonb_build_object('opened_as', v_as, 'target_type', v_type));
  return jsonb_build_object('dispute_id', d.id, 'status', 'OPEN');
end $fn$;

-- ---------------------------------------------------------------------------------------------------------------------------------- permissions (only the objects of this migration)
revoke all on function quizbox_league.integrity_guard(), quizbox_league.integrity_enabled(), quizbox_league.require_integrity_on(), quizbox_league.require_integrity_admin(),
  quizbox_league.consented_guardian(uuid, uuid), quizbox_league.integrity_record(text, uuid, text, uuid, jsonb), quizbox_league.held(uuid, uuid, text), quizbox_league.dispute_status(uuid),
  quizbox_league.period_label(uuid), quizbox_league.dispute_subject(text, uuid, text, uuid), quizbox_league.disputable_results(uuid),
  quizbox_league.hold_badge_check(), quizbox_league.hold_publication_check(), quizbox_league.watch_ledger_status(), quizbox_league.watch_badge_event() from public, anon, authenticated;
revoke all on function public.league_integrity_queue(integer), public.league_integrity_dispute(uuid), public.league_integrity_trail(uuid, integer), public.league_integrity_flag_result(uuid, text, text),
  public.league_integrity_hold_place(text, uuid, text), public.league_integrity_hold_release(uuid, text), public.league_integrity_dispute_decide(uuid, text, text, text),
  public.league_review_targets(uuid), public.league_review_status(uuid), public.league_review_open(uuid, text, uuid, text) from public, anon, authenticated;
grant execute on function public.league_integrity_queue(integer), public.league_integrity_dispute(uuid), public.league_integrity_trail(uuid, integer), public.league_integrity_flag_result(uuid, text, text),
  public.league_integrity_hold_place(text, uuid, text), public.league_integrity_hold_release(uuid, text), public.league_integrity_dispute_decide(uuid, text, text, text),
  public.league_review_targets(uuid), public.league_review_status(uuid), public.league_review_open(uuid, text, uuid, text) to authenticated;

commit;
notify pgrst, 'reload schema';
