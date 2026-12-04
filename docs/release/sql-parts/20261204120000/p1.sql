-- QuizBox Academic League, Phase 01 (slice C): keep learner enrolments in step with the existing flows.
-- Builds on 20261204100000 (hierarchy) and 20261204110000 (backfill). Nothing in the existing promotion, profile-edit, registration or class-join functions is edited.
-- Instead, deferred triggers on public.student_profiles and public.class_memberships ask one private function to bring the learner's CURRENT enrolment in line with what
-- those tables now say (the same rules as the backfill preview). The existing writers do not know it exists.
--   * Ships OFF behind its own flag, flags.league_enrolment_sync (also needs flags.league_hierarchy). Flag off: the trigger returns at once and nothing happens.
--   * It can never break the write it follows: any failure inside the sync is caught and recorded in the audit log as league.sync_failed, and the original write goes through.
--   * History is never rewritten: a change closes the current row and opens a new one (end reason TRANSFER, PROMOTION, CLASS_CHANGE, CORRECTION or WITHDRAWN).
--     A change takes effect today; if the current row itself started today (or later) it takes effect the day after that row started, because a row cannot be empty.
--   * Because the triggers are deferred to the end of the transaction, a learner registered and placed in a class in one transaction gets one row, not two.
--   * A learner the data cannot place (unknown level, unknown or conflicting market) is left as they are and shows up in league_reconcile_report.
-- Also fixes a hazard in slice A that wiring would expose: deleting a user account (the app does this to undo a half-created learner) was blocked by the enrolment foreign key.
--   Enrolments of a learner now go with the learner's account (on delete cascade), and the history guard allows that one case: the profile row is already gone.
--   Rows of a learner who still exists remain undeletable and uneditable, even by the database owner.
-- Adds one administrator function, league_sync_learner, to repair a single learner by hand. Rollback: supabase/rollback/league_enrolment_sync.sql


insert into public.platform_settings(key, value, description)
select v.key, v.value::jsonb, v.description from (values
  ('flags.league_enrolment_sync', 'false', 'Academic League: keep learner enrolments in step with class joins, level changes and school changes')) v(key, value, description)
where not exists (select 1 from public.platform_settings p where p.key = v.key and p.scope_type = 'global');

-- ---------------------------------------------------------------------------------------------------------------------------------- constraints and guard
do $$ declare c text; begin
  for c in select conname from pg_constraint where conrelid = 'quizbox_league.learner_enrolments'::regclass and contype = 'c'
              and (pg_get_constraintdef(oid) like '%''BACKFILL''%' or pg_get_constraintdef(oid) like '%''WITHDRAWN''%') loop
    execute format('alter table quizbox_league.learner_enrolments drop constraint %I', c);
  end loop;
  alter table quizbox_league.learner_enrolments add constraint learner_enrolments_source_check check (source in ('ADMIN', 'SCHOOL_STAFF', 'TRANSFER', 'PROMOTION', 'BACKFILL', 'SYNC'));
  alter table quizbox_league.learner_enrolments add constraint learner_enrolments_end_reason_check check (end_reason is null or end_reason in ('TRANSFER', 'PROMOTION', 'WITHDRAWN', 'CORRECTION', 'CLASS_CHANGE'));
end $$;

alter table quizbox_league.learner_enrolments drop constraint if exists learner_enrolments_learner_user_id_fkey;
alter table quizbox_league.learner_enrolments add constraint learner_enrolments_learner_user_id_fkey foreign key (learner_user_id) references public.profiles(id) on delete cascade;

create or replace function quizbox_league.enrolment_guard() returns trigger language plpgsql set search_path = '' as $fn$
begin
  if tg_op = 'DELETE' then
    -- Only when the learner's account itself has been removed (the cascade); never while the learner exists.
    if exists (select 1 from public.profiles p where p.id = old.learner_user_id) then raise exception 'LG_HISTORY_IMMUTABLE' using errcode = '55000'; end if;
    return old;
  end if;
  if tg_op = 'UPDATE' then
    if old.valid_to is not null then raise exception 'LG_HISTORY_IMMUTABLE' using errcode = '55000'; end if;
    if (to_jsonb(new) - 'valid_to' - 'end_reason' - 'ended_by' - 'ended_at') is distinct from (to_jsonb(old) - 'valid_to' - 'end_reason' - 'ended_by' - 'ended_at') then
      raise exception 'LG_HISTORY_IMMUTABLE' using errcode = '55000';
    end if;
  end if;
  if exists (select 1 from quizbox_league.learner_enrolments e
              where e.learner_user_id = new.learner_user_id and e.id <> new.id
                and e.valid_from < coalesce(new.valid_to, 'infinity'::date) and new.valid_from < coalesce(e.valid_to, 'infinity'::date)) then
    raise exception 'LG_ENROLMENT_OVERLAP' using errcode = '23P01';
  end if;
  return new;
end $fn$;
