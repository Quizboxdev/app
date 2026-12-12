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
