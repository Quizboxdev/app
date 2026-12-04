-- QuizBox Academic League, Phase 02 (slice C): the live writer for challenge attempts (second part of migration M4 in docs/academic-league/MIGRATION_REGISTER.md).
-- When a learner SUBMITS a challenge attempt, its answers are written to the evidence ledger in the same moment, exactly as the slice B backfill would have written them.
-- This is the first change to an EXISTING table in the League programme: one AFTER UPDATE trigger on public.challenge_attempts. No existing function, column, policy or grant changes.
-- Ships OFF behind flags.league_ledger_live (which also needs flags.league_evidence_ledger and flags.league_hierarchy). With the flag off the trigger does nothing and the submission behaves exactly as before.
-- THE ONE RULE: A LEARNER'S SUBMISSION MUST NEVER FAIL OR SLOW DOWN BECAUSE OF THE LEDGER.
--   * the trigger runs only when an attempt goes from not submitted to submitted and is not expired (the single place challenge_submit writes it), after the answers are stored;
--   * everything it does sits in one exception block: any error is caught, the ledger rows for THAT attempt are rolled back together, and a row in quizbox_league.ledger_live_failures says what went wrong;
--   * if recording the failure also fails, that is swallowed too, and the submission still succeeds;
--   * an attempt the trigger missed is not lost: league_ledger_reconcile shows it as missing_from_ledger and league_ledger_backfill_apply writes it later.
-- What the trigger writes is defined once more here (ledger_challenge_rows, one attempt at a time) because the slice B reader scans every attempt; a test checks the two give identical rows for the same attempt.
-- Not built: the live writer for assignment attempts, and for any other source. Not applied anywhere.
-- Rollback: supabase/rollback/league_ledger_live_challenge.sql (drops the trigger, the functions, the failure log and the flag; evidence already written stays in the ledger).
begin;

insert into public.platform_settings(key, value, description)
select v.key, v.value::jsonb, v.description from (values
  ('flags.league_ledger_live', 'false', 'Academic League: write challenge answers to the evidence ledger when an attempt is submitted (needs flags.league_evidence_ledger)')) v(key, value, description)
where not exists (select 1 from public.platform_settings p where p.key = v.key and p.scope_type = 'global');

-- What went wrong when the live writer could not write. Private, no browser access. It holds identifiers and a short database message, never an answer or a name.
create table if not exists quizbox_league.ledger_live_failures (
  id bigint generated always as identity primary key,
  source text not null,
  source_ref text not null,
  sqlstate text,
  message text,
  created_at timestamptz not null default now()
);
alter table quizbox_league.ledger_live_failures enable row level security;
revoke all on quizbox_league.ledger_live_failures from public, anon, authenticated;

-- One attempt's answers as ledger facts. The same rules as the challenge branch of quizbox_league.ledger_source_rows() (slice B).
create or replace function quizbox_league.ledger_challenge_rows(p_attempt uuid)
returns table (learner_user_id uuid, source text, source_ref text, occurred_at timestamptz, outcome text, marks_awarded numeric, marks_available numeric, question_id uuid, question_version_id uuid,
               curriculum_node_id uuid, response_seconds integer, independence text, evidence_quality text, skip_reason text)
language plpgsql stable security definer set search_path = '' as $fn$
begin
  return query
  select ca.user_id, 'CHALLENGE'::text, (ca.id::text || ':' || cr.question_id::text), ca.submitted_at,
         (case when cr.is_correct then 'CORRECT' else 'INCORRECT' end)::text,
         (case when cr.is_correct then 1 else 0 end)::numeric, 1::numeric,
         cq.source_question_id, null::uuid, q.curriculum_node_id, null::integer,
         'UNKNOWN'::text, 'COMPETITION'::text,
         (case when cr.chosen_index is null then 'UNANSWERED' end)::text
    from public.challenge_responses cr
    join public.challenge_attempts ca on ca.id = cr.attempt_id and ca.id = p_attempt and ca.submitted_at is not null and not ca.expired
    join public.challenge_questions cq on cq.id = cr.question_id
    left join public.questions q on q.id = cq.source_question_id;
end $fn$;

-- The trigger function. It returns nothing the caller depends on (AFTER trigger) and never raises.
create or replace function quizbox_league.ledger_challenge_live() returns trigger language plpgsql security definer set search_path = '' as $fn$
declare t record;
begin
  begin
    if coalesce(quizbox_core.flag('flags.league_ledger_live'), false) and quizbox_league.ledger_enabled() then
      for t in select x.* from quizbox_league.ledger_challenge_rows(new.id) x where x.skip_reason is null order by x.source_ref loop
        perform quizbox_league.ledger_append(t.learner_user_id, t.source, t.source_ref, t.occurred_at, t.outcome, t.marks_awarded, t.marks_available, t.question_id, t.question_version_id,
                                             t.curriculum_node_id, t.response_seconds, t.independence, t.evidence_quality);
      end loop;
    end if;
  exception when others then
    begin
      insert into quizbox_league.ledger_live_failures(source, source_ref, sqlstate, message) values ('CHALLENGE', new.id::text, sqlstate, left(sqlerrm, 300));
    exception when others then
      null;
    end;
  end;
  return null;
end $fn$;

drop trigger if exists challenge_attempt_ledger on public.challenge_attempts;
create trigger challenge_attempt_ledger after update of submitted_at on public.challenge_attempts
  for each row when (old.submitted_at is null and new.submitted_at is not null and not new.expired) execute function quizbox_league.ledger_challenge_live();

-- For administrators: is the live writer on, and has it failed? Counts and the last 20 failures (identifiers and a database message), nothing about learners.
create or replace function public.league_ledger_live_status() returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
declare r jsonb;
begin
  perform quizbox_league.require_ledger_on();
  if not quizbox_league.is_admin() then raise exception 'LG_NOT_AUTHORISED' using errcode = '42501'; end if;
  select jsonb_build_object(
    'live_enabled', coalesce(quizbox_core.flag('flags.league_ledger_live'), false),
    'failures_total', (select count(*) from quizbox_league.ledger_live_failures),
    'failures_last_7_days', (select count(*) from quizbox_league.ledger_live_failures f where f.created_at > now() - interval '7 days'),
    'last_failure_at', (select max(created_at) from quizbox_league.ledger_live_failures),
    'recent', coalesce((select jsonb_agg(jsonb_build_object('source', x.source, 'source_ref', x.source_ref, 'sqlstate', x.sqlstate, 'message', x.message, 'at', x.created_at) order by x.id desc)
                          from (select * from quizbox_league.ledger_live_failures order by id desc limit 20) x), '[]'::jsonb)) into r;
  return r;
end $fn$;

revoke all on function quizbox_league.ledger_challenge_rows(uuid), quizbox_league.ledger_challenge_live(), public.league_ledger_live_status() from public, anon, authenticated;
grant execute on function public.league_ledger_live_status() to authenticated;

commit;
notify pgrst, 'reload schema';
