-- QuizBox Academic League: the Hall of Fame and special achievements (plan sections 16.5 and 17).
--
-- Hall of Fame: finalised championship badges (ranks 1 to 3) of finished terms. A learner appears only if they may be listed in
-- public (the leaderboard rule: active, consent not withdrawn, and a recorded minor needs granted consent) and is not on an
-- integrity hold. A minor is shown by initials, an adult as first name and last initial. No identifier, school or class is returned.
--
-- Special achievements: six rare honours. Every rule ships as a DRAFT and awards nothing until an administrator approves it
-- (the plan forbids activating one before its rule is decided). Awards are worked out from stored results and badges only; there is
-- no way to buy or hand-pick one. Ships OFF behind flags.league_hall_of_fame_v1 and flags.league_special_awards_v1.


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
