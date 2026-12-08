create or replace function public.league_publication_prepare(
  p_version uuid, p_period uuid, p_level_code text, p_category text default 'MASTERY', p_notes text default null
) returns jsonb language plpgsql volatile security definer set search_path = '' as $fn$
declare per record; ver record; pol record; idx text; sid uuid; eligible integer;
begin
  perform quizbox_league.require_public_leaderboard_admin();
  idx := quizbox_league.public_category_index(p_category);
  if p_level_code is null or btrim(p_level_code) = '' then raise exception 'LG_LEVEL_REQUIRED' using errcode = '22023'; end if;
  select * into per from quizbox_league.academic_periods where id = p_period;
  if per.id is null then raise exception 'LG_PERIOD_NOT_FOUND' using errcode = 'P0002'; end if;
  select * into ver from quizbox_league.scoring_policy_versions where id = p_version and status = 'APPROVED';
  if ver.id is null then raise exception 'LG_POLICY_VERSION_NOT_FOUND' using errcode = 'P0002'; end if;
  select * into pol from quizbox_league.scoring_policies where id = ver.policy_id;
  if pol.id is null or pol.market_id <> per.market_id then raise exception 'LG_PERIOD_MARKET' using errcode = '22023'; end if;

  with eligible as (
    select distinct on (e.learner_user_id) e.learner_user_id
      from quizbox_league.learner_enrolments e
      join public.student_profiles sp on sp.user_id = e.learner_user_id and sp.status::text = 'active' and coalesce(sp.erased_at, null) is null
      left join public.learner_consent lc on lc.user_id = e.learner_user_id
     where e.market_id = per.market_id and e.level_code = btrim(p_level_code) and e.verification = 'VERIFIED'
       and e.valid_from < per.ends_on and (e.valid_to is null or e.valid_to > per.starts_on)
       and (not coalesce(sp.is_minor, false) or coalesce(lc.status, 'not_required') = 'granted')
       and coalesce(lc.status, 'not_required') <> 'withdrawn'
       and exists (
         select 1 from quizbox_league.index_results r
          where r.policy_version_id = p_version and r.period_id = p_period and r.index_code = idx
            and r.learner_user_id = e.learner_user_id and r.status = 'OFFICIAL' and r.value is not null
            and r.revision_no = (select max(x.revision_no) from quizbox_league.index_results x where x.policy_version_id = r.policy_version_id and x.period_id = r.period_id and x.index_code = r.index_code and x.learner_user_id = r.learner_user_id)
       )
     order by e.learner_user_id, e.valid_from desc, e.id desc
  ) select count(*)::integer into eligible from eligible;
  if eligible < 10 then raise exception 'LG_PUBLIC_COHORT_TOO_SMALL' using errcode = '22023'; end if;

  insert into quizbox_league.public_leaderboard_snapshots(market_id, period_id, policy_version_id, index_code, level_code, category, eligible_count, notes, created_by)
  values (per.market_id, p_period, p_version, idx, btrim(p_level_code), upper(btrim(p_category)), eligible, nullif(btrim(p_notes), ''), auth.uid()) returning id into sid;

  with eligible as (
    select distinct on (e.learner_user_id) e.learner_user_id
      from quizbox_league.learner_enrolments e
      join public.student_profiles sp on sp.user_id = e.learner_user_id and sp.status::text = 'active' and sp.erased_at is null
      left join public.learner_consent lc on lc.user_id = e.learner_user_id
     where e.market_id = per.market_id and e.level_code = btrim(p_level_code) and e.verification = 'VERIFIED'
       and e.valid_from < per.ends_on and (e.valid_to is null or e.valid_to > per.starts_on)
       and (not coalesce(sp.is_minor, false) or coalesce(lc.status, 'not_required') = 'granted') and coalesce(lc.status, 'not_required') <> 'withdrawn'
     order by e.learner_user_id, e.valid_from desc, e.id desc
  ), latest as (
    select r.*, row_number() over (partition by r.learner_user_id order by r.revision_no desc) as revision
      from quizbox_league.index_results r where r.policy_version_id = p_version and r.period_id = p_period and r.index_code = idx and r.status = 'OFFICIAL' and r.value is not null
  ), ranked as (
    select e.learner_user_id, l.value, l.total_seconds, l.completed_at,
           rank() over (order by l.value desc, l.total_seconds asc nulls last, l.completed_at asc nulls last) as rank,
           count(*) over (partition by l.value, l.total_seconds, l.completed_at) > 1 as shared
      from eligible e join latest l on l.learner_user_id = e.learner_user_id and l.revision = 1
  ), previous as (
    select pr.learner_user_id, pr.rank
      from quizbox_league.public_leaderboard_snapshots ps
      join quizbox_league.public_leaderboard_rows pr on pr.snapshot_id = ps.id
     where ps.market_id = per.market_id and ps.period_id = p_period and ps.level_code = btrim(p_level_code) and ps.category = upper(btrim(p_category)) and ps.index_code = idx and ps.status = 'PUBLISHED'
       and ps.published_at = (select max(old.published_at) from quizbox_league.public_leaderboard_snapshots old where old.market_id = per.market_id and old.period_id = p_period and old.level_code = btrim(p_level_code) and old.category = upper(btrim(p_category)) and old.index_code = idx and old.status = 'PUBLISHED')
  )
  insert into quizbox_league.public_leaderboard_rows(snapshot_id, learner_user_id, rank, display_name, value, total_seconds, completed_at, shared, rank_movement)
  select sid, r.learner_user_id, r.rank,
         case when coalesce(sp.is_minor, false)
              then split_part(btrim(p.full_name), ' ', 1) || case when position(' ' in btrim(p.full_name)) > 0 then ' ' || upper(left(regexp_replace(btrim(p.full_name), '^.*\s', ''), 1)) || '.' else '' end
              else left(coalesce(nullif(btrim(p.full_name), ''), 'Learner'), 150) end,
         r.value, r.total_seconds, r.completed_at, r.shared, case when old.rank is null then null else old.rank - r.rank end
    from ranked r join public.profiles p on p.id = r.learner_user_id join public.student_profiles sp on sp.user_id = r.learner_user_id
    left join previous old on old.learner_user_id = r.learner_user_id
   where r.rank <= 40;
  return jsonb_build_object('snapshot_id', sid, 'status', 'DRAFT', 'category', upper(btrim(p_category)), 'index', idx, 'eligible_count', eligible, 'rows', (select count(*) from quizbox_league.public_leaderboard_rows where snapshot_id = sid));
end $fn$;

create or replace function public.league_publication_approve(p_snapshot uuid, p_notes text default null) returns jsonb language plpgsql volatile security definer set search_path = '' as $fn$
declare s record;
begin
  perform quizbox_league.require_public_leaderboard_admin();
  select * into s from quizbox_league.public_leaderboard_snapshots where id = p_snapshot for update;
  if s.id is null then raise exception 'LG_PUBLIC_SNAPSHOT_NOT_FOUND' using errcode = 'P0002'; end if;
  if s.status <> 'DRAFT' then raise exception 'LG_PUBLIC_SNAPSHOT_STATE' using errcode = '55000'; end if;
  update quizbox_league.public_leaderboard_snapshots set status = 'APPROVED', approved_by = auth.uid(), approved_at = now(), notes = coalesce(nullif(btrim(p_notes), ''), notes) where id = p_snapshot;
  return jsonb_build_object('snapshot_id', p_snapshot, 'status', 'APPROVED');
end $fn$;

create or replace function public.league_publication_publish(p_snapshot uuid) returns jsonb language plpgsql volatile security definer set search_path = '' as $fn$
declare s record;
begin
  perform quizbox_league.require_public_leaderboard_admin();
  select * into s from quizbox_league.public_leaderboard_snapshots where id = p_snapshot for update;
  if s.id is null then raise exception 'LG_PUBLIC_SNAPSHOT_NOT_FOUND' using errcode = 'P0002'; end if;
  if s.status <> 'APPROVED' then raise exception 'LG_PUBLIC_SNAPSHOT_NOT_APPROVED' using errcode = '55000'; end if;
  update quizbox_league.public_leaderboard_snapshots set status = 'RETIRED' where market_id = s.market_id and period_id = s.period_id and level_code = s.level_code and category = s.category and status = 'PUBLISHED';
  update quizbox_league.public_leaderboard_snapshots set status = 'PUBLISHED', published_at = now() where id = p_snapshot;
  return jsonb_build_object('snapshot_id', p_snapshot, 'status', 'PUBLISHED');
end $fn$;
