-- Rollback of 20261204220000_league_question_ttf.sql (Phase 03 slice G1).
-- Puts the slice D live writer back exactly as it was (no derivation of times), then drops the readers, the derivation, the table and the flag.
-- The stored times are DERIVED data: applying the migration again and running league_ttf_backfill(true) works them out again from the ledger. Nothing in the ledger or in the live app changes.
begin;
create or replace function quizbox_league.ledger_attempt_live() returns trigger language plpgsql security definer set search_path = '' as $fn$
declare t record;
begin
  begin
    if coalesce(quizbox_core.flag('flags.league_ledger_live_attempts'), false) and quizbox_league.ledger_enabled() then
      for t in select x.* from quizbox_league.ledger_attempt_rows(new.id) x where x.skip_reason is null order by x.source_ref loop
        perform quizbox_league.ledger_append(t.learner_user_id, t.source, t.source_ref, t.occurred_at, t.outcome, t.marks_awarded, t.marks_available, t.question_id, t.question_version_id,
                                             t.curriculum_node_id, t.response_seconds, t.independence, t.evidence_quality);
      end loop;
    end if;
  exception when others then
    begin
      insert into quizbox_league.ledger_live_failures(source, source_ref, sqlstate, message) values ('ATTEMPT', new.id::text, sqlstate, left(sqlerrm, 300));
    exception when others then
      null;
    end;
  end;
  return null;
end $fn$;
drop function if exists public.league_question_time_stats(integer, integer);
drop function if exists public.league_time_for(uuid, date, date);
drop function if exists public.league_time_status();
drop function if exists public.league_ttf_backfill(boolean, integer);
drop function if exists quizbox_league.time_figures(uuid, date, date);
drop function if exists quizbox_league.ttf_derive_attempt(uuid);
drop trigger if exists question_ttf_guard on quizbox_league.question_ttf;
drop table if exists quizbox_league.question_ttf;
drop function if exists quizbox_league.ttf_guard();
drop function if exists quizbox_league.require_time_on();
delete from public.platform_settings where key = 'flags.league_time_to_finish' and scope_type = 'global';
commit;
notify pgrst, 'reload schema';
