-- QuizBox Academic League: the Hall of Fame and special achievements (plan sections 16.5 and 17).
--
-- Hall of Fame: finalised championship badges (ranks 1 to 3) of finished terms. A learner appears only if they may be listed in
-- public (the leaderboard rule: active, consent not withdrawn, and a recorded minor needs granted consent) and is not on an
-- integrity hold. A minor is shown by initials, an adult as first name and last initial. No identifier, school or class is returned.
--
-- Special achievements: six rare honours. Every rule ships as a DRAFT and awards nothing until an administrator approves it
-- (the plan forbids activating one before its rule is decided). Awards are worked out from stored results and badges only; there is
-- no way to buy or hand-pick one. Ships OFF behind flags.league_hall_of_fame_v1 and flags.league_special_awards_v1.
begin;

do $chk$
begin
  if to_regprocedure('quizbox_league.publicly_listable(uuid)') is null then raise exception 'LG_SOURCE_SHAPE: apply 20261215010000_league_publication_safeguards.sql first'; end if;
  if to_regprocedure('quizbox_league.held(uuid,uuid,text)') is null then raise exception 'LG_SOURCE_SHAPE: apply 20261212010000_league_integrity.sql first'; end if;
  if to_regclass('quizbox_league.subject_results') is null then raise exception 'LG_SOURCE_SHAPE: apply 20261219020000_league_subject_badges.sql first'; end if;
end $chk$;

insert into public.platform_settings(key, value, description, scope_type)
select v.key, 'false', v.description, 'global' from (values
  ('flags.league_hall_of_fame_v1', 'Academic League: the Hall of Fame of championship badge holders'),
  ('flags.league_special_awards_v1', 'Academic League: special achievements (each rule also needs approval)')) v(key, description)
where not exists (select 1 from public.platform_settings p where p.key = v.key and p.scope_type = 'global');

create or replace function public.league_hall_of_fame(p_limit integer default 60) returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
begin
  if not coalesce(quizbox_core.flag('flags.league_hall_of_fame_v1'), false) then raise exception 'QB_FEATURE_DISABLED' using errcode = '55000'; end if;
  if auth.uid() is null then raise exception 'LG_NOT_AUTHORISED' using errcode = '42501'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('academic_year', x.academic_year, 'term', x.term, 'who', x.who, 'level_code', x.level_code, 'badge', x.label, 'material', x.material,
             'scope', x.scope, 'category', x.category, 'rank', x.exact_rank, 'cohort', x.eligible_cohort) order by x.ends_on desc, x.exact_rank, x.scope_order desc, x.who)
      from (
        select p.academic_year, p.term, p.ends_on, a.level_code, d.label, a.material, d.scope, a.achievement_category as category, a.exact_rank, a.eligible_cohort,
               case d.scope when 'NATIONAL_OVERALL' then 5 when 'NATIONAL_SUBJECT' then 4 when 'REGION' then 3 when 'SCHOOL' then 2 else 1 end as scope_order,
               case when coalesce(sp.is_minor, false)
                    then coalesce(nullif((select string_agg(upper(left(w, 1)) || '.', ' ') from regexp_split_to_table(btrim(coalesce(pr.full_name, '')), '\s+') w where w <> ''), ''), 'Learner')
                    else quizbox_league.public_name(pr.full_name) end as who
          from quizbox_league.badge_awards a
          join quizbox_league.badge_definitions d on d.id = a.definition_id
          join quizbox_league.academic_periods p on p.id = a.award_period_id and p.ends_on <= current_date
          join public.profiles pr on pr.id = a.recipient_user_id
          join public.student_profiles sp on sp.user_id = a.recipient_user_id
         where a.verification_status = 'FINALIZED' and a.exact_rank <= 3 and quizbox_league.publicly_listable(a.recipient_user_id)
           and not quizbox_league.held(a.recipient_user_id, a.award_period_id, null)
         order by p.ends_on desc, a.exact_rank limit greatest(1, least(coalesce(p_limit, 60), 200))
      ) x), '[]'::jsonb);
end $fn$;

create table if not exists quizbox_league.special_definitions (
  code text primary key check (code ~ '^[A-Z_]+$'),
  label text not null,
  description text not null,
  threshold numeric not null check (threshold > 0),
  threshold_label text not null,
  status text not null default 'DRAFT' check (status in ('DRAFT', 'APPROVED', 'RETIRED')),
  decided_by uuid,
  decided_at timestamptz,
  decision_note text
);
insert into quizbox_league.special_definitions(code, label, description, threshold, threshold_label) values
  ('TRIPLE_CROWN', 'Triple Crown', 'First place at three or more different levels of competition in the same term.', 3, 'first places in one term'),
  ('TITLE_DEFENDER', 'Title Defender', 'Held the same first place for consecutive terms.', 2, 'terms in a row'),
  ('CURRICULUM_CONQUEROR', 'Curriculum Conqueror', 'Every required subject officially at or above the mark in one term.', 80, 'percent in every subject'),
  ('PERFECT_SCHOLAR', 'Perfect Scholar', 'An official overall mastery at the mark.', 100, 'percent overall mastery'),
  ('PHOENIX_SCHOLAR', 'Phoenix Scholar', 'Official growth of at least this many points between terms.', 20, 'points of growth'),
  ('Q_LEGEND', 'Q-Legend', 'This many first places across all terms.', 5, 'first places')
on conflict (code) do nothing;

create table if not exists quizbox_league.special_awards (
  id uuid primary key default gen_random_uuid(),
  code text not null references quizbox_league.special_definitions(code),
  learner_user_id uuid not null references public.profiles(id) on delete cascade,
  period_id uuid references quizbox_league.academic_periods(id),
  threshold numeric not null,
  awarded_at timestamptz not null default now(),
  awarded_by uuid
);
create unique index if not exists special_awards_once on quizbox_league.special_awards (code, learner_user_id, (coalesce(period_id, '00000000-0000-0000-0000-000000000000'::uuid)));

do $$ declare t text; begin
  foreach t in array array['special_definitions', 'special_awards'] loop
    execute format('alter table quizbox_league.%I enable row level security', t);
    execute format('revoke all on quizbox_league.%I from public, anon, authenticated', t);
  end loop;
end $$;

-- Who meets a rule. Only finished terms, FINALIZED badges and the latest revision of OFFICIAL stored results are read.
create or replace function quizbox_league.special_qualifiers(p_code text, p_threshold numeric) returns table (learner_user_id uuid, period_id uuid)
language sql stable security definer set search_path = '' as $fn$
  with titles as (
    select a.recipient_user_id as learner, a.award_period_id as period_id, d.scope, a.achievement_category as category, p.market_id,
           (select count(*) from quizbox_league.academic_periods o where o.market_id = p.market_id and o.starts_on <= p.starts_on) as seq
      from quizbox_league.badge_awards a
      join quizbox_league.badge_definitions d on d.id = a.definition_id
      join quizbox_league.academic_periods p on p.id = a.award_period_id and p.ends_on <= current_date
     where a.verification_status = 'FINALIZED' and a.exact_rank = 1
  ),
  latest as (
    select distinct on (r.learner_user_id, r.period_id, r.index_code) r.learner_user_id, r.period_id, r.index_code, r.status, r.value
      from quizbox_league.index_results r join quizbox_league.academic_periods p on p.id = r.period_id and p.ends_on <= current_date
     order by r.learner_user_id, r.period_id, r.index_code, r.revision_no desc
  ),
  subjects as (
    select distinct on (r.learner_user_id, r.period_id, r.subject_node_id) r.learner_user_id, r.period_id, r.policy_version_id, r.status, r.value
      from quizbox_league.subject_results r join quizbox_league.academic_periods p on p.id = r.period_id and p.ends_on <= current_date
     order by r.learner_user_id, r.period_id, r.subject_node_id, r.revision_no desc
  )
  select t.learner, t.period_id from titles t where p_code = 'TRIPLE_CROWN' group by 1, 2 having count(distinct t.scope) >= p_threshold
  union all
  select r.learner, null::uuid from (
    select t.learner, t.scope, t.category, t.market_id, t.seq - dense_rank() over (partition by t.learner, t.scope, t.category, t.market_id order by t.seq) as run
      from titles t where p_code = 'TITLE_DEFENDER') r
    group by r.learner, r.scope, r.category, r.market_id, r.run having count(*) >= p_threshold
  union all
  select s.learner_user_id, s.period_id from subjects s where p_code = 'CURRICULUM_CONQUEROR' group by 1, 2 having bool_and(s.status = 'OFFICIAL' and s.value >= p_threshold)
  union all
  select l.learner_user_id, l.period_id from latest l where p_code = 'PERFECT_SCHOLAR' and l.index_code = 'QMI' and l.status = 'OFFICIAL' and l.value >= p_threshold
  union all
  select l.learner_user_id, l.period_id from latest l where p_code = 'PHOENIX_SCHOLAR' and l.index_code = 'QGI' and l.status = 'OFFICIAL' and l.value >= p_threshold
  union all
  select t.learner, null::uuid from titles t where p_code = 'Q_LEGEND' group by 1 having count(*) >= p_threshold
$fn$;

-- Qualifiers who have not been given it yet, are active, and are not on hold.
create or replace function quizbox_league.special_pending(p_code text) returns table (learner_user_id uuid, period_id uuid)
language sql stable security definer set search_path = '' as $fn$
  select distinct q.learner_user_id, q.period_id
    from quizbox_league.special_definitions d
    cross join lateral quizbox_league.special_qualifiers(d.code, d.threshold) q
    join public.student_profiles sp on sp.user_id = q.learner_user_id and sp.status::text = 'active' and sp.erased_at is null
   where d.code = p_code
     and not quizbox_league.held(q.learner_user_id, q.period_id, null)
     and not exists (select 1 from quizbox_league.special_awards a where a.code = d.code and a.learner_user_id = q.learner_user_id and a.period_id is not distinct from q.period_id)
$fn$;

create or replace function quizbox_league.require_special_on() returns void language plpgsql stable security definer set search_path = '' as $fn$
begin
  if not coalesce(quizbox_core.flag('flags.league_special_awards_v1'), false) then raise exception 'QB_FEATURE_DISABLED' using errcode = '55000'; end if;
  if auth.uid() is null then raise exception 'LG_NOT_AUTHORISED' using errcode = '42501'; end if;
end $fn$;
create or replace function quizbox_league.require_special_admin() returns void language plpgsql stable security definer set search_path = '' as $fn$
begin
  perform quizbox_league.require_special_on();
  perform quizbox_league.require_badges_admin();
end $fn$;

create or replace function public.league_special_admin() returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
begin
  perform quizbox_league.require_special_admin();
  return (select jsonb_agg(jsonb_build_object('code', d.code, 'label', d.label, 'description', d.description, 'threshold', d.threshold, 'threshold_label', d.threshold_label, 'status', d.status,
            'awarded', (select count(*) from quizbox_league.special_awards a where a.code = d.code),
            'waiting', case when d.status = 'RETIRED' then 0 else (select count(*) from quizbox_league.special_pending(d.code)) end) order by d.code)
          from quizbox_league.special_definitions d);
end $fn$;

create or replace function public.league_special_decide(p_code text, p_status text, p_threshold numeric, p_note text) returns jsonb language plpgsql volatile security definer set search_path = '' as $fn$
declare d quizbox_league.special_definitions;
begin
  perform quizbox_league.require_special_admin();
  if p_status is null or p_status not in ('DRAFT', 'APPROVED', 'RETIRED') or p_threshold is null or p_threshold <= 0 then raise exception 'LG_ARGUMENT_REQUIRED' using errcode = '22023'; end if;
  if length(btrim(coalesce(p_note, ''))) < 10 or length(p_note) > 500 then raise exception 'LG_QUESTION_REASON_REQUIRED' using errcode = '22023'; end if;
  update quizbox_league.special_definitions set status = p_status, threshold = p_threshold, decided_by = auth.uid(), decided_at = now(), decision_note = btrim(p_note)
   where code = p_code returning * into d;
  if d.code is null then raise exception 'LG_SPECIAL_NOT_FOUND' using errcode = 'P0002'; end if;
  perform quizbox_core.audit('league.special_rule_decided', 'league_special_definition', null, jsonb_build_object('code', d.code, 'status', d.status, 'threshold', d.threshold, 'note', d.decision_note));
  return jsonb_build_object('code', d.code, 'status', d.status, 'threshold', d.threshold);
end $fn$;

create or replace function public.league_special_award(p_code text, p_expected integer) returns jsonb language plpgsql volatile security definer set search_path = '' as $fn$
declare d quizbox_league.special_definitions; v_n integer;
begin
  perform quizbox_league.require_special_admin();
  select * into d from quizbox_league.special_definitions where code = p_code for update;
  if d.code is null then raise exception 'LG_SPECIAL_NOT_FOUND' using errcode = 'P0002'; end if;
  if d.status <> 'APPROVED' then raise exception 'LG_SPECIAL_NOT_APPROVED' using errcode = '55000'; end if;
  select count(*)::integer into v_n from quizbox_league.special_pending(d.code);
  if v_n is distinct from p_expected then raise exception 'LG_BADGE_RUN_CHANGED' using errcode = '55000'; end if;
  insert into quizbox_league.special_awards(code, learner_user_id, period_id, threshold, awarded_by)
  select d.code, x.learner_user_id, x.period_id, d.threshold, auth.uid() from quizbox_league.special_pending(d.code) x;
  get diagnostics v_n = row_count;
  perform quizbox_core.audit('league.special_awarded', 'league_special_definition', null, jsonb_build_object('code', d.code, 'awarded', v_n));
  return jsonb_build_object('awarded', v_n);
end $fn$;

-- A learner's own special achievements, with the approved ones still to earn (shown locked). The learner or a consented guardian.
create or replace function public.league_special_mine(p_learner uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
begin
  perform quizbox_league.require_special_on();
  if p_learner is null or (auth.uid() <> p_learner and not quizbox_league.consented_guardian(auth.uid(), p_learner)) then raise exception 'LG_NOT_AUTHORISED' using errcode = '42501'; end if;
  return jsonb_build_object(
    'earned', coalesce((select jsonb_agg(jsonb_build_object('code', d.code, 'label', d.label, 'description', d.description, 'awarded_on', a.awarded_at::date,
                 'academic_year', p.academic_year, 'term', p.term) order by a.awarded_at desc, d.code)
               from quizbox_league.special_awards a join quizbox_league.special_definitions d on d.code = a.code
               left join quizbox_league.academic_periods p on p.id = a.period_id where a.learner_user_id = p_learner), '[]'::jsonb),
    'locked', coalesce((select jsonb_agg(jsonb_build_object('code', d.code, 'label', d.label, 'description', d.description) order by d.code)
               from quizbox_league.special_definitions d where d.status = 'APPROVED'
                and not exists (select 1 from quizbox_league.special_awards a where a.code = d.code and a.learner_user_id = p_learner)), '[]'::jsonb));
end $fn$;

revoke all on function quizbox_league.special_qualifiers(text, numeric), quizbox_league.special_pending(text), quizbox_league.require_special_on(), quizbox_league.require_special_admin() from public, anon, authenticated;
revoke all on function public.league_hall_of_fame(integer), public.league_special_admin(), public.league_special_decide(text, text, numeric, text), public.league_special_award(text, integer), public.league_special_mine(uuid) from public, anon, authenticated;
grant execute on function public.league_hall_of_fame(integer), public.league_special_admin(), public.league_special_decide(text, text, numeric, text), public.league_special_award(text, integer), public.league_special_mine(uuid) to authenticated;

commit;
notify pgrst, 'reload schema';
