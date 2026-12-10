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
