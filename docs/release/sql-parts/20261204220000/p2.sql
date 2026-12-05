-- ---------------------------------------------------------------------------------------------------------------------------------- derivation
-- Works out and stores the times of one attempt's ledger rows that have none yet. Returns the number of rows written. Safe to call again: a stored row is never changed.
create or replace function quizbox_league.ttf_derive_attempt(p_attempt uuid) returns integer language plpgsql security definer set search_path = '' as $fn$
declare n integer; v_start timestamptz; v_floor constant integer := 1; v_cap constant integer := 300;
begin
  select a.started_at into v_start from public.attempts a where a.id = p_attempt;
  with led as (
    select l.id as ledger_id, l.outcome, l.occurred_at, l.source_ref, l.response_seconds
      from quizbox_league.evidence_with_attempt w
      join quizbox_league.evidence_ledger l on l.id = w.ledger_id
     where w.attempt_id = p_attempt
  ), ans as (
    select x.ledger_id, round(extract(epoch from (x.occurred_at - coalesce(lag(x.occurred_at) over (order by x.occurred_at, x.source_ref), v_start))))::integer as raw
      from led x where x.outcome <> 'UNANSWERED'
  )
  insert into quizbox_league.question_ttf(ledger_id, attempt_id, measured, seconds, raw_gap_seconds, client_seconds, floor_seconds, cap_seconds)
  select l.ledger_id, p_attempt, (case when a.raw is null then 'NONE' else 'SERVER_GAP' end),
         (case when a.raw is null then null else least(greatest(a.raw, v_floor), v_cap) end), a.raw, l.response_seconds, v_floor, v_cap
    from led l left join ans a on a.ledger_id = l.ledger_id
  on conflict (ledger_id) do nothing;
  get diagnostics n = row_count;
  return n;
end $fn$;

-- ---------------------------------------------------------------------------------------------------------------------------------- the live writer (slice D) with the derivation added in its own block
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
  -- The times of the answers, in a block of their own: whatever happens here, the ledger rows above and the submission stand.
  begin
    if coalesce(quizbox_core.flag('flags.league_time_to_finish'), false) and quizbox_league.ledger_enabled() then
      perform quizbox_league.ttf_derive_attempt(new.id);
    end if;
  exception when others then
    begin
      insert into quizbox_league.ledger_live_failures(source, source_ref, sqlstate, message) values ('TTF', new.id::text, sqlstate, left(sqlerrm, 300));
    exception when others then
      null;
    end;
  end;
  return null;
end $fn$;

-- ---------------------------------------------------------------------------------------------------------------------------------- administrator: backfill and status
-- Attempts that have ledger rows without a stored time. Preview (the default) counts; confirm = true derives up to p_limit attempts (1 to 1000) and says how many remain.
create or replace function public.league_ttf_backfill(p_confirm boolean default false, p_limit integer default 200) returns jsonb language plpgsql security definer set search_path = '' as $fn$
declare r jsonb; a uuid; done integer := 0; written integer := 0; w integer;
begin
  perform quizbox_league.require_time_on();
  if not quizbox_league.is_admin() then raise exception 'LG_NOT_AUTHORISED' using errcode = '42501'; end if;
  if p_limit is null or p_limit < 1 or p_limit > 1000 then raise exception 'LG_LIMIT_INVALID' using errcode = '22023'; end if;
  if coalesce(p_confirm, false) then
    for a in select z.attempt_id from (select distinct w2.attempt_id from quizbox_league.evidence_with_attempt w2
                                        where w2.attempt_id is not null and not exists (select 1 from quizbox_league.question_ttf t where t.ledger_id = w2.ledger_id)) z
             order by z.attempt_id limit p_limit loop
      w := quizbox_league.ttf_derive_attempt(a); written := written + w; done := done + 1;
    end loop;
  end if;
  select jsonb_build_object('applied', coalesce(p_confirm, false), 'attempts_done', done, 'rows_written', written,
           'attempts_pending', (select count(distinct w3.attempt_id) from quizbox_league.evidence_with_attempt w3 where w3.attempt_id is not null and not exists (select 1 from quizbox_league.question_ttf t where t.ledger_id = w3.ledger_id)),
           'rows_pending', (select count(*) from quizbox_league.evidence_with_attempt w4 where w4.attempt_id is not null and not exists (select 1 from quizbox_league.question_ttf t where t.ledger_id = w4.ledger_id))) into r;
  return r;
end $fn$;

-- Counts by how the time was measured, the seconds at the floor and at the cap, the server mean against the browser's mean (comparison only), and the derivation failures. No learner is named.
create or replace function public.league_time_status() returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
declare r jsonb;
begin
  perform quizbox_league.require_time_on();
  if not quizbox_league.is_admin() then raise exception 'LG_NOT_AUTHORISED' using errcode = '42501'; end if;
  select jsonb_build_object(
    'enabled_for_live', coalesce(quizbox_core.flag('flags.league_time_to_finish'), false),
    'rows', (select count(*) from quizbox_league.question_ttf),
    'by_measure', coalesce((select jsonb_object_agg(measured, n) from (select measured, count(*) n from quizbox_league.question_ttf group by 1) z), '{}'::jsonb),
    'at_floor', (select count(*) from quizbox_league.question_ttf where measured = 'SERVER_GAP' and seconds = floor_seconds),
    'at_cap', (select count(*) from quizbox_league.question_ttf where measured = 'SERVER_GAP' and seconds = cap_seconds),
    'server_mean_seconds', (select round(avg(seconds), 2) from quizbox_league.question_ttf where measured = 'SERVER_GAP'),
    'browser_mean_seconds', (select round(avg(client_seconds), 2) from quizbox_league.question_ttf where measured = 'SERVER_GAP'),
    'answered_rows_without_time', (select count(*) from quizbox_league.evidence_with_attempt w join quizbox_league.evidence_ledger l on l.id = w.ledger_id
                                    where w.attempt_id is not null and l.outcome <> 'UNANSWERED' and not exists (select 1 from quizbox_league.question_ttf t where t.ledger_id = l.id and t.measured = 'SERVER_GAP')),
    'failures_total', (select count(*) from quizbox_league.ledger_live_failures where source = 'TTF'),
    'last_failure_at', (select max(created_at) from quizbox_league.ledger_live_failures where source = 'TTF')) into r;
  return r;
end $fn$;
