-- Trigger function. Runs at the end of the transaction that wrote the row. Never raises: a sync problem must not undo or block the existing write.
create or replace function quizbox_league.sync_trigger() returns trigger language plpgsql security definer set search_path = '' as $fn$
declare u uuid;
begin
  if not (quizbox_core.flag('flags.league_hierarchy') and quizbox_core.flag('flags.league_enrolment_sync')) then return null; end if;
  if tg_table_name = 'student_profiles' then u := case when tg_op = 'DELETE' then old.user_id else new.user_id end;
  else u := case when tg_op = 'DELETE' then old.student_user_id else new.student_user_id end; end if;
  if u is null then return null; end if;
  begin
    perform quizbox_league.sync_learner(u);
  exception when others then
    begin
      perform quizbox_core.audit('league.sync_failed', 'profiles', u, jsonb_build_object('sqlstate', sqlstate, 'message', left(sqlerrm, 200), 'table', tg_table_name, 'operation', tg_op));
    exception when others then null;
    end;
  end;
  return null;
end $fn$;

drop trigger if exists league_sync_student_profiles on public.student_profiles;
create constraint trigger league_sync_student_profiles after insert or update of grade, grade_code, institution_id, school_directory_id, status, archived_at, erased_at on public.student_profiles
  deferrable initially deferred for each row execute function quizbox_league.sync_trigger();
drop trigger if exists league_sync_class_memberships on public.class_memberships;
create constraint trigger league_sync_class_memberships after insert or update of class_id, status or delete on public.class_memberships
  deferrable initially deferred for each row execute function quizbox_league.sync_trigger();

-- Administrator repair for one learner. Returns the current enrolment, or null when there is none.
create or replace function public.league_sync_learner(p_learner uuid) returns jsonb language plpgsql security definer set search_path = '' as $fn$
declare e quizbox_league.learner_enrolments;
begin
  perform quizbox_league.require_on();
  if not quizbox_league.is_admin() then raise exception 'LG_NOT_AUTHORISED' using errcode = '42501'; end if;
  if not exists (select 1 from public.profiles where id = p_learner) then raise exception 'LG_LEARNER_NOT_FOUND' using errcode = 'P0002'; end if;
  perform quizbox_league.sync_learner(p_learner);
  select * into e from quizbox_league.learner_enrolments where learner_user_id = p_learner and valid_to is null;
  return case when e.id is null then null else quizbox_league.enrolment_json(e) end;
end $fn$;

-- ---------------------------------------------------------------------------------------------------------------------------------- permissions
revoke all on function quizbox_league.derive_cohort(uuid) from public, anon, authenticated;
revoke all on function quizbox_league.backfill_plan() from public, anon, authenticated;
revoke all on function quizbox_league.sync_learner(uuid) from public, anon, authenticated;
revoke all on function quizbox_league.sync_trigger() from public, anon, authenticated;
revoke all on function public.league_sync_learner(uuid) from public, anon, authenticated;
grant execute on function public.league_sync_learner(uuid) to authenticated;


notify pgrst, 'reload schema';
