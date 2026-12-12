-- ───────────── prize rules ─────────────
-- Replaces the rules of a competition: [{"rank":1,"kind":"CASH","amount_minor":20000,"description":"..."}]. Locked once winners exist.
create or replace function public.interschool_prize_rules_set(p_competition uuid, p_rules jsonb) returns jsonb language plpgsql security definer set search_path = '' as $fn$
declare c quizbox_interschool.competitions; r jsonb; rk integer; am integer; k text; seen integer[] := '{}'; n integer := 0;
begin
  perform quizbox_interschool.require_prizes();
  c := quizbox_interschool.managed(p_competition, true);
  if c.status in ('COMPLETED', 'CANCELLED') then raise exception 'IS_INVALID_TRANSITION' using errcode = '55000'; end if;
  if exists (select 1 from quizbox_interschool.prizes where competition_id = c.id) then raise exception 'IS_PRIZES_GENERATED' using errcode = '55000'; end if;
  if p_rules is null or jsonb_typeof(p_rules) <> 'array' or jsonb_array_length(p_rules) > 10 then raise exception 'IS_PRIZE_RULES_INVALID' using errcode = '22023'; end if;
  delete from quizbox_interschool.prize_rules where competition_id = c.id;
  for r in select value from jsonb_array_elements(p_rules) loop
    if jsonb_typeof(r) <> 'object' or coalesce(r ->> 'rank', '') !~ '^[0-9]{1,2}$' or coalesce(r ->> 'kind', '') not in ('CASH', 'AIRTIME', 'GOODS')
       or coalesce(r ->> 'amount_minor', '0') !~ '^[0-9]{1,7}$' or length(coalesce(r ->> 'description', '')) > 200 then
      raise exception 'IS_PRIZE_RULES_INVALID' using errcode = '22023';
    end if;
    rk := (r ->> 'rank')::integer; am := coalesce((r ->> 'amount_minor')::integer, 0); k := r ->> 'kind';
    if rk not between 1 and 10 or rk = any(seen) or am > 1000000 or (k <> 'GOODS' and am <= 0) then raise exception 'IS_PRIZE_RULES_INVALID' using errcode = '22023'; end if;
    if k = 'CASH' and not quizbox_interschool.cash_prizes_allowed() then raise exception 'IS_CASH_PRIZES_OFF' using errcode = '55000'; end if;
    seen := seen || rk;
    insert into quizbox_interschool.prize_rules(competition_id, rank, kind, amount_minor, description, created_by) values (c.id, rk, k, am, btrim(coalesce(r ->> 'description', '')), auth.uid());
    n := n + 1;
  end loop;
  perform quizbox_interschool.audit('prize_rules_set', c.id, jsonb_build_object('rules', n));
  return jsonb_build_object('ok', true, 'rules', n);
end $fn$;

-- Copies the rules of one competition onto another, for example from one week of a series to the next. The target must have no winners yet.
create or replace function public.interschool_prize_rules_copy(p_from uuid, p_to uuid) returns jsonb language plpgsql security definer set search_path = '' as $fn$
declare a quizbox_interschool.competitions; b quizbox_interschool.competitions; rules jsonb;
begin
  perform quizbox_interschool.require_prizes();
  a := quizbox_interschool.managed(p_from);
  b := quizbox_interschool.managed(p_to);
  select coalesce(jsonb_agg(jsonb_build_object('rank', r.rank, 'kind', r.kind, 'amount_minor', r.amount_minor, 'description', r.description) order by r.rank), '[]'::jsonb) into rules
    from quizbox_interschool.prize_rules r where r.competition_id = a.id;
  return public.interschool_prize_rules_set(b.id, rules);
end $fn$;

create or replace function public.interschool_prize_rules(p_competition uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
declare c quizbox_interschool.competitions;
begin
  perform quizbox_interschool.require_prizes();
  c := quizbox_interschool.managed(p_competition);
  return coalesce((select jsonb_agg(jsonb_build_object('rank', r.rank, 'kind', r.kind, 'amount_minor', r.amount_minor, 'description', r.description) order by r.rank)
                     from quizbox_interschool.prize_rules r where r.competition_id = c.id), '[]'::jsonb);
end $fn$;

-- ───────────── winners ─────────────
-- Creates one prize per rank per division from the final round's results. Safe to run again: a rank that already has a prize (even a voided one) is not issued twice.
create or replace function public.interschool_prizes_generate(p_competition uuid) returns jsonb language plpgsql security definer set search_path = '' as $fn$
declare c quizbox_interschool.competitions; d record; rule record; fr uuid; cnt integer; made integer := 0; winners uuid[] := '{}'; w uuid;
begin
  perform quizbox_interschool.require_prize_admin();
  c := quizbox_interschool.managed(p_competition, true);
  if c.status <> 'COMPLETED' then raise exception 'IS_PRIZE_RESULTS_NOT_FINAL' using errcode = '55000'; end if;
  if exists (select 1 from quizbox_interschool.disputes q where q.competition_id = c.id and q.status = 'OPEN') then raise exception 'IS_PRIZE_DISPUTES_OPEN' using errcode = '55000'; end if;
  if not exists (select 1 from quizbox_interschool.prize_rules where competition_id = c.id) then raise exception 'IS_NO_PRIZE_RULES' using errcode = '55000'; end if;
  if exists (select 1 from quizbox_interschool.prize_rules where competition_id = c.id and kind = 'CASH') then
    if not quizbox_interschool.cash_prizes_allowed() then raise exception 'IS_CASH_PRIZES_OFF' using errcode = '55000'; end if;
    if c.funding = 'SPONSORED' and c.funding_cleared_at is null then raise exception 'IS_FUNDING_REQUIRED' using errcode = '55000'; end if;
  end if;
  -- a tie at a prized rank is a person's decision (a play-off, a score correction after a dispute), so nothing is created until it is settled
  for d in select * from quizbox_interschool.divisions v where v.competition_id = c.id order by v.position loop
    select id into fr from quizbox_interschool.rounds r where r.division_id = d.id order by r.round_no desc limit 1;
    for rule in select * from quizbox_interschool.prize_rules where competition_id = c.id loop
      select count(*) into cnt from quizbox_interschool.round_results y where y.round_id = fr and not y.absent and y.rank = rule.rank;
      if cnt > 1 then raise exception 'IS_PRIZE_TIE' using errcode = '55000', detail = d.title || ' rank ' || rule.rank; end if;
    end loop;
  end loop;
  for d in select * from quizbox_interschool.divisions v where v.competition_id = c.id order by v.position loop
    select id into fr from quizbox_interschool.rounds r where r.division_id = d.id order by r.round_no desc limit 1;
    with ins as (
      insert into quizbox_interschool.prizes(competition_id, division_id, user_id, candidate_id, rank, kind, amount_minor, description, status, held_from, hold_reason, created_by)
      select c.id, d.id, cd.user_id, y.candidate_id, pr.rank, pr.kind, pr.amount_minor, pr.description,
             case when m.managed then 'HELD' else 'AWAITING_CLAIM' end, case when m.managed then 'AWAITING_CLAIM' end, case when m.managed then 'GUARDIAN_REQUIRED' end, auth.uid()
        from quizbox_interschool.prize_rules pr
        join quizbox_interschool.round_results y on y.round_id = fr and y.rank = pr.rank and not y.absent
        join quizbox_interschool.candidates cd on cd.id = y.candidate_id
        cross join lateral (select exists (select 1 from public.student_profiles s where s.user_id = cd.user_id and s.managed_by is not null) as managed) m
       where pr.competition_id = c.id
      on conflict (division_id, rank) do nothing
      returning id, user_id, status),
    ev as (insert into quizbox_interschool.prize_events(prize_id, action, actor, note) select id, 'GENERATED', auth.uid(), null from ins)
    select coalesce(array_agg(user_id) filter (where status = 'AWAITING_CLAIM'), '{}'), count(*) into winners, cnt from ins;
    made := made + cnt;
    foreach w in array winners loop
      perform quizbox_interschool.notify(w, 'You won a prize', c.title || ': open your prizes to claim it.', '/interschool/prizes');
    end loop;
  end loop;
  perform quizbox_interschool.audit('prizes_generated', c.id, jsonb_build_object('new', made));
  return jsonb_build_object('ok', true, 'created', made, 'total', (select count(*) from quizbox_interschool.prizes x where x.competition_id = c.id));
end $fn$;
