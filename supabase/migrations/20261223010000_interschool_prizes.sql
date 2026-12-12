-- QuizBox inter-school prize ledger (docs/interschool/WEEKLY_SERIES.md, slice 3).
-- This is a RECORD AND A CONTROL, not a payment system. It never moves money. It records what each winner is owed, who checked who they are, who approved it,
-- and the payment reference once a person has paid it outside QuizBox (for example mobile money). Winners come from the final round's results, never from typing.
--   * Prize rules say what each rank in each division wins (cash, airtime or goods) and are locked once winners are generated.
--   * Winners are generated only from a COMPLETED competition with no open disputes. A tie at a prized rank is refused, so a person decides it, not the code.
--   * A winner claims with a name and a Ghana phone number. The code flags a name that does not match their profile. An administrator then verifies, a DIFFERENT administrator approves,
--     and only then can a payment reference be recorded. A reference can be used once.
--   * Real-cash prizes need the setting interschool.cash_prizes_allowed = true, which the owner sets only after counsel confirms what Ghana's rules require
--     (docs/quizbox-transformation/06_MONETISATION_AND_REWARDS_POLICY.md section 6). Airtime and goods do not need it. A sponsored competition needs its invoice cleared before cash winners are generated.
--   * A prize won by a managed (under 13) learner is held until an administrator has checked with the guardian.
-- Winners' phone numbers stay in the private schema. Only the winner and administrators can read them.
-- Ships OFF behind flags.interschool_prizes (and flags.interschool). Additive and idempotent. Rollback: supabase/rollback/interschool_prizes.sql
begin;

insert into public.platform_settings(key, value, description)
select v.key, v.value::jsonb, v.description from (values
  ('flags.interschool_prizes', 'false', 'Inter-school prize ledger: prize rules, winners, identity check, second approver and payment reference'),
  ('interschool.cash_prizes_allowed', 'false', 'Owner decision: allow real-cash inter-school prizes. Leave false until counsel has confirmed what Ghana''s rules require')) v(key, value, description)
where not exists (select 1 from public.platform_settings p where p.key = v.key and p.scope_type = 'global');

create table if not exists quizbox_interschool.prize_rules (
  id uuid primary key default gen_random_uuid(),
  competition_id uuid not null references quizbox_interschool.competitions(id) on delete cascade,
  rank integer not null check (rank between 1 and 10),
  kind text not null check (kind in ('CASH', 'AIRTIME', 'GOODS')),
  amount_minor integer not null default 0 check (amount_minor between 0 and 1000000),
  description text not null default '' check (length(description) <= 200),
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  unique (competition_id, rank),
  check (kind = 'GOODS' or amount_minor > 0)
);

-- One row per prize actually won. The amount and wording are copied from the rule at the moment of generation, so a later change to a rule cannot change what was owed.
create table if not exists quizbox_interschool.prizes (
  id uuid primary key default gen_random_uuid(),
  competition_id uuid not null references quizbox_interschool.competitions(id) on delete restrict,
  division_id uuid not null references quizbox_interschool.divisions(id) on delete restrict,
  user_id uuid not null references public.profiles(id),
  candidate_id uuid references quizbox_interschool.candidates(id),
  rank integer not null check (rank between 1 and 10),
  kind text not null check (kind in ('CASH', 'AIRTIME', 'GOODS')),
  amount_minor integer not null check (amount_minor >= 0),
  description text not null default '',
  status text not null default 'AWAITING_CLAIM' check (status in ('AWAITING_CLAIM', 'CLAIMED', 'VERIFIED', 'APPROVED', 'PAID', 'HELD', 'VOID')),
  held_from text check (held_from is null or held_from in ('AWAITING_CLAIM', 'CLAIMED', 'VERIFIED', 'APPROVED')),
  hold_reason text,
  payee_name text,
  payee_phone text,
  name_match boolean,
  claimed_at timestamptz,
  verified_by uuid references public.profiles(id),
  verified_at timestamptz,
  verify_note text,
  approved_by uuid references public.profiles(id),
  approved_at timestamptz,
  paid_by uuid references public.profiles(id),
  paid_at timestamptz,
  payment_reference text,
  void_reason text,
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  unique (division_id, rank),
  check (approved_by is null or verified_by is null or approved_by <> verified_by),
  check ((status = 'PAID') = (paid_at is not null)),
  check (status <> 'HELD' or held_from is not null)
);
create index if not exists is_prizes_competition on quizbox_interschool.prizes(competition_id, status);
create index if not exists is_prizes_user on quizbox_interschool.prizes(user_id);
create unique index if not exists is_prizes_reference on quizbox_interschool.prizes(lower(payment_reference)) where payment_reference is not null;

-- Everything that happens to a prize, added and never edited.
create table if not exists quizbox_interschool.prize_events (
  id bigint generated always as identity primary key,
  prize_id uuid not null references quizbox_interschool.prizes(id) on delete cascade,
  action text not null,
  actor uuid references public.profiles(id),
  note text,
  at timestamptz not null default now()
);
create index if not exists is_prize_events_prize on quizbox_interschool.prize_events(prize_id);

alter table quizbox_interschool.prize_rules enable row level security;
alter table quizbox_interschool.prizes enable row level security;
alter table quizbox_interschool.prize_events enable row level security;
revoke all on quizbox_interschool.prize_rules, quizbox_interschool.prizes, quizbox_interschool.prize_events from public, anon, authenticated;

create or replace function quizbox_interschool.require_prizes() returns void language plpgsql stable security definer set search_path = '' as $fn$
begin
  perform quizbox_interschool.require_on();
  if not coalesce(quizbox_core.flag('flags.interschool_prizes'), false) then raise exception 'QB_FEATURE_DISABLED' using errcode = '55000'; end if;
end $fn$;

create or replace function quizbox_interschool.require_prize_admin() returns void language plpgsql stable security definer set search_path = '' as $fn$
begin
  perform quizbox_interschool.require_prizes();
  if not quizbox_interschool.is_admin() then raise exception 'IS_NOT_AUTHORISED' using errcode = '42501'; end if;
end $fn$;

create or replace function quizbox_interschool.cash_prizes_allowed() returns boolean language sql stable security definer set search_path = '' as $fn$
  select coalesce(quizbox_core.flag('interschool.cash_prizes_allowed'), false)
$fn$;

-- A Ghana mobile number as 0XXXXXXXXX, or null when it is not one.
create or replace function quizbox_interschool.norm_phone(p text) returns text language sql immutable set search_path = '' as $fn$
  select case when n ~ '^0[235][0-9]{8}$' then n end
    from (select case when t ~ '^\+?233' then '0' || regexp_replace(t, '^\+?233', '') else t end as n from (select regexp_replace(coalesce(p, ''), '[\s\-\(\)]', '', 'g') as t) a) b
$fn$;

-- Advisory only: every word of one name is in the other (so a middle name does not matter). The administrator's own check is the control.
create or replace function quizbox_interschool.names_match(a text, b text) returns boolean language sql immutable set search_path = '' as $fn$
  select cardinality(ta) > 0 and cardinality(tb) > 0 and (ta <@ tb or tb <@ ta)
    from (select array(select distinct x from unnest(string_to_array(regexp_replace(lower(coalesce(a, '')), '[^a-z]+', ' ', 'g'), ' ')) x where x <> '') as ta,
                 array(select distinct x from unnest(string_to_array(regexp_replace(lower(coalesce(b, '')), '[^a-z]+', ' ', 'g'), ' ')) x where x <> '') as tb) z
$fn$;

create or replace function quizbox_interschool.prize_event(p_prize uuid, p_action text, p_note text default null) returns void language sql security definer set search_path = '' as $fn$
  insert into quizbox_interschool.prize_events(prize_id, action, actor, note) values (p_prize, p_action, auth.uid(), p_note)
$fn$;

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

-- ───────────── the winner claims ─────────────
create or replace function public.interschool_prize_claim(p_prize uuid, p_name text, p_phone text) returns jsonb language plpgsql security definer set search_path = '' as $fn$
declare x quizbox_interschool.prizes; nm text := btrim(coalesce(p_name, '')); ph text := quizbox_interschool.norm_phone(p_phone); match boolean;
begin
  perform quizbox_interschool.require_prizes();
  select * into x from quizbox_interschool.prizes where id = p_prize for update;
  if x.id is null or x.user_id <> auth.uid() then raise exception 'IS_NOT_AUTHORISED' using errcode = '42501'; end if;
  if x.status not in ('AWAITING_CLAIM', 'CLAIMED') then raise exception 'IS_INVALID_TRANSITION' using errcode = '55000'; end if;
  if length(nm) not between 3 and 120 then raise exception 'IS_NAME_REQUIRED' using errcode = '22023'; end if;
  if ph is null then raise exception 'IS_PHONE_INVALID' using errcode = '22023'; end if;
  match := quizbox_interschool.names_match(nm, (select p.full_name from public.profiles p where p.id = x.user_id));
  update quizbox_interschool.prizes set status = 'CLAIMED', payee_name = nm, payee_phone = ph, name_match = match, claimed_at = now() where id = x.id;
  perform quizbox_interschool.prize_event(x.id, 'CLAIMED', case when match then null else 'name differs from the profile name' end);
  return jsonb_build_object('ok', true, 'status', 'CLAIMED', 'name_match', match);
end $fn$;

-- ───────────── administrators ─────────────
-- Step 1: an administrator has checked who the winner is (for example against school records or a call to the school) and says so in a note.
create or replace function public.interschool_prize_verify(p_prize uuid, p_note text) returns jsonb language plpgsql security definer set search_path = '' as $fn$
declare x quizbox_interschool.prizes; need integer;
begin
  perform quizbox_interschool.require_prize_admin();
  select * into x from quizbox_interschool.prizes where id = p_prize for update;
  if x.id is null then raise exception 'IS_NOT_FOUND' using errcode = 'P0002'; end if;
  if x.status <> 'CLAIMED' then raise exception 'IS_INVALID_TRANSITION' using errcode = '55000'; end if;
  need := case when x.name_match then 5 else 15 end;   -- a name that does not match the profile needs a fuller note
  if length(btrim(coalesce(p_note, ''))) < need then raise exception 'IS_REASON_REQUIRED' using errcode = '22023'; end if;
  update quizbox_interschool.prizes set status = 'VERIFIED', verified_by = auth.uid(), verified_at = now(), verify_note = btrim(p_note) where id = x.id;
  perform quizbox_interschool.prize_event(x.id, 'VERIFIED', btrim(p_note));
  perform quizbox_interschool.audit('prize_verified', x.competition_id, jsonb_build_object('prize', x.id));
  return jsonb_build_object('ok', true, 'status', 'VERIFIED');
end $fn$;

-- Step 2: a DIFFERENT administrator approves. Nobody approves a prize they verified.
create or replace function public.interschool_prize_approve(p_prize uuid) returns jsonb language plpgsql security definer set search_path = '' as $fn$
declare x quizbox_interschool.prizes;
begin
  perform quizbox_interschool.require_prize_admin();
  select * into x from quizbox_interschool.prizes where id = p_prize for update;
  if x.id is null then raise exception 'IS_NOT_FOUND' using errcode = 'P0002'; end if;
  if x.status <> 'VERIFIED' then raise exception 'IS_INVALID_TRANSITION' using errcode = '55000'; end if;
  if x.verified_by = auth.uid() then raise exception 'IS_SECOND_APPROVER_REQUIRED' using errcode = '42501'; end if;
  if x.kind = 'CASH' and not quizbox_interschool.cash_prizes_allowed() then raise exception 'IS_CASH_PRIZES_OFF' using errcode = '55000'; end if;
  update quizbox_interschool.prizes set status = 'APPROVED', approved_by = auth.uid(), approved_at = now() where id = x.id;
  perform quizbox_interschool.prize_event(x.id, 'APPROVED');
  perform quizbox_interschool.audit('prize_approved', x.competition_id, jsonb_build_object('prize', x.id));
  return jsonb_build_object('ok', true, 'status', 'APPROVED');
end $fn$;

-- Step 3: after a person has paid or delivered the prize outside QuizBox, record the reference. A reference can be used only once.
create or replace function public.interschool_prize_mark_paid(p_prize uuid, p_reference text) returns jsonb language plpgsql security definer set search_path = '' as $fn$
declare x quizbox_interschool.prizes; ref text := btrim(coalesce(p_reference, ''));
begin
  perform quizbox_interschool.require_prize_admin();
  select * into x from quizbox_interschool.prizes where id = p_prize for update;
  if x.id is null then raise exception 'IS_NOT_FOUND' using errcode = 'P0002'; end if;
  if x.status <> 'APPROVED' then raise exception 'IS_INVALID_TRANSITION' using errcode = '55000'; end if;
  if length(ref) not between 4 and 60 then raise exception 'IS_REFERENCE_INVALID' using errcode = '22023'; end if;
  if x.kind = 'CASH' and not quizbox_interschool.cash_prizes_allowed() then raise exception 'IS_CASH_PRIZES_OFF' using errcode = '55000'; end if;
  begin
    update quizbox_interschool.prizes set status = 'PAID', paid_by = auth.uid(), paid_at = now(), payment_reference = ref where id = x.id;
  exception when unique_violation then raise exception 'IS_REFERENCE_USED' using errcode = '23505';
  end;
  perform quizbox_interschool.prize_event(x.id, 'PAID', ref);
  perform quizbox_interschool.audit('prize_paid', x.competition_id, jsonb_build_object('prize', x.id));
  perform quizbox_interschool.notify(x.user_id, 'Your prize has been sent', 'Reference: ' || ref, '/interschool/prizes');
  return jsonb_build_object('ok', true, 'status', 'PAID');
end $fn$;

-- Puts a prize on hold (for example a doubt about who the winner is) or lifts the hold, returning it to where it was.
create or replace function public.interschool_prize_set_hold(p_prize uuid, p_hold boolean, p_note text) returns jsonb language plpgsql security definer set search_path = '' as $fn$
declare x quizbox_interschool.prizes;
begin
  perform quizbox_interschool.require_prize_admin();
  select * into x from quizbox_interschool.prizes where id = p_prize for update;
  if x.id is null then raise exception 'IS_NOT_FOUND' using errcode = 'P0002'; end if;
  if length(btrim(coalesce(p_note, ''))) < 5 then raise exception 'IS_REASON_REQUIRED' using errcode = '22023'; end if;
  if p_hold then
    if x.status not in ('AWAITING_CLAIM', 'CLAIMED', 'VERIFIED', 'APPROVED') then raise exception 'IS_INVALID_TRANSITION' using errcode = '55000'; end if;
    update quizbox_interschool.prizes set status = 'HELD', held_from = x.status, hold_reason = btrim(p_note) where id = x.id;
    perform quizbox_interschool.prize_event(x.id, 'HELD', btrim(p_note));
  else
    if x.status <> 'HELD' then raise exception 'IS_INVALID_TRANSITION' using errcode = '55000'; end if;
    update quizbox_interschool.prizes set status = x.held_from, held_from = null, hold_reason = null where id = x.id;
    perform quizbox_interschool.prize_event(x.id, 'RELEASED', btrim(p_note));
  end if;
  perform quizbox_interschool.audit(case when p_hold then 'prize_held' else 'prize_released' end, x.competition_id, jsonb_build_object('prize', x.id));
  return jsonb_build_object('ok', true, 'status', (select status from quizbox_interschool.prizes where id = x.id));
end $fn$;

-- Cancels a prize that was never paid. The rank is not issued again.
create or replace function public.interschool_prize_void(p_prize uuid, p_reason text) returns jsonb language plpgsql security definer set search_path = '' as $fn$
declare x quizbox_interschool.prizes;
begin
  perform quizbox_interschool.require_prize_admin();
  select * into x from quizbox_interschool.prizes where id = p_prize for update;
  if x.id is null then raise exception 'IS_NOT_FOUND' using errcode = 'P0002'; end if;
  if x.status in ('PAID', 'VOID') then raise exception 'IS_INVALID_TRANSITION' using errcode = '55000'; end if;
  if length(btrim(coalesce(p_reason, ''))) < 10 then raise exception 'IS_REASON_REQUIRED' using errcode = '22023'; end if;
  update quizbox_interschool.prizes set status = 'VOID', void_reason = btrim(p_reason) where id = x.id;
  perform quizbox_interschool.prize_event(x.id, 'VOID', btrim(p_reason));
  perform quizbox_interschool.audit('prize_void', x.competition_id, jsonb_build_object('prize', x.id));
  return jsonb_build_object('ok', true, 'status', 'VOID');
end $fn$;

-- ───────────── reading ─────────────
-- The signed-in learner's own prizes, with the details they gave.
create or replace function public.interschool_my_prizes() returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
begin
  perform quizbox_interschool.require_prizes();
  return coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'competition_id', c.id, 'competition', c.title, 'division', d.title, 'rank', x.rank, 'kind', x.kind, 'amount_minor', x.amount_minor, 'description', x.description,
      'status', x.status, 'hold_reason', x.hold_reason, 'payee_name', x.payee_name, 'payee_phone', x.payee_phone, 'payment_reference', x.payment_reference, 'paid_at', x.paid_at) order by x.created_at desc)
    from quizbox_interschool.prizes x join quizbox_interschool.competitions c on c.id = x.competition_id join quizbox_interschool.divisions d on d.id = x.division_id where x.user_id = auth.uid()), '[]'::jsonb);
end $fn$;

-- The prizes of one competition, for its organiser (names, ranks and status) and for administrators (also the payee details, checks and reference).
create or replace function public.interschool_prizes_for(p_competition uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
declare c quizbox_interschool.competitions; admin boolean;
begin
  perform quizbox_interschool.require_prizes();
  c := quizbox_interschool.managed(p_competition);
  admin := quizbox_interschool.is_admin();
  return coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'division', d.title, 'rank', x.rank, 'kind', x.kind, 'amount_minor', x.amount_minor, 'description', x.description, 'status', x.status, 'hold_reason', x.hold_reason,
      'winner', case when exists (select 1 from public.student_profiles s where s.user_id = x.user_id and s.managed_by is not null) then quizbox_interschool.short_name(x.user_id) else p.full_name end)
      || case when admin then jsonb_build_object('user_id', x.user_id, 'payee_name', x.payee_name, 'payee_phone', x.payee_phone, 'name_match', x.name_match, 'verified_by', x.verified_by, 'verify_note', x.verify_note,
           'approved_by', x.approved_by, 'paid_by', x.paid_by, 'paid_at', x.paid_at, 'payment_reference', x.payment_reference, 'void_reason', x.void_reason) else '{}'::jsonb end
      order by d.position, x.rank)
    from quizbox_interschool.prizes x join quizbox_interschool.divisions d on d.id = x.division_id join public.profiles p on p.id = x.user_id where x.competition_id = c.id), '[]'::jsonb);
end $fn$;

revoke all on function quizbox_interschool.require_prizes(), quizbox_interschool.require_prize_admin(), quizbox_interschool.cash_prizes_allowed(), quizbox_interschool.norm_phone(text),
  quizbox_interschool.names_match(text, text), quizbox_interschool.prize_event(uuid, text, text) from public, anon, authenticated;
revoke all on function public.interschool_prize_rules_set(uuid, jsonb), public.interschool_prize_rules_copy(uuid, uuid), public.interschool_prize_rules(uuid), public.interschool_prizes_generate(uuid),
  public.interschool_prize_claim(uuid, text, text), public.interschool_prize_verify(uuid, text), public.interschool_prize_approve(uuid), public.interschool_prize_mark_paid(uuid, text),
  public.interschool_prize_set_hold(uuid, boolean, text), public.interschool_prize_void(uuid, text), public.interschool_my_prizes(), public.interschool_prizes_for(uuid) from public, anon, authenticated;
grant execute on function public.interschool_prize_rules_set(uuid, jsonb), public.interschool_prize_rules_copy(uuid, uuid), public.interschool_prize_rules(uuid), public.interschool_prizes_generate(uuid),
  public.interschool_prize_claim(uuid, text, text), public.interschool_prize_verify(uuid, text), public.interschool_prize_approve(uuid), public.interschool_prize_mark_paid(uuid, text),
  public.interschool_prize_set_hold(uuid, boolean, text), public.interschool_prize_void(uuid, text), public.interschool_my_prizes(), public.interschool_prizes_for(uuid) to authenticated;

commit;
notify pgrst, 'reload schema';
