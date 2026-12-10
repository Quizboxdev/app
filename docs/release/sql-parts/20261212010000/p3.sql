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
