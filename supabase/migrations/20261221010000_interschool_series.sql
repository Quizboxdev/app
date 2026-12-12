-- QuizBox inter-school weekly series: repeat a competition on a schedule (docs/interschool/WEEKLY_SERIES.md).
-- A series names one existing competition as its template. Each new week is a copy of the template with every date moved forward by the same amount, created as a DRAFT.
-- It copies through public.interschool_duplicate, so every rule of that function (who may manage the template, what is reset) still applies, and nothing is published, approved or funded by this migration.
-- A copy always starts unfunded and unapproved: a sponsored week needs its own paid invoice and approval before it can be published.
-- Ships OFF behind flags.interschool_series (and flags.interschool). Additive and idempotent. Rollback: supabase/rollback/interschool_series.sql
begin;

insert into public.platform_settings(key, value, description)
select 'flags.interschool_series', 'false'::jsonb, 'Inter-school weekly series: create the next week of a repeating competition from a template'
where not exists (select 1 from public.platform_settings p where p.key = 'flags.interschool_series' and p.scope_type = 'global');

create table if not exists quizbox_interschool.series (
  id uuid primary key default gen_random_uuid(),
  title text not null check (length(btrim(title)) between 3 and 110),
  owner_user_id uuid not null references public.profiles(id),
  template_competition_id uuid not null references quizbox_interschool.competitions(id) on delete restrict,
  cadence_days integer not null default 7 check (cadence_days between 1 and 31),
  status text not null default 'ACTIVE' check (status in ('ACTIVE', 'PAUSED', 'ENDED')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists is_series_owner on quizbox_interschool.series(owner_user_id);

-- One row per week. The template itself is week one. (series_id, starts_at) is unique, so asking for the same week twice returns the first copy.
create table if not exists quizbox_interschool.series_instances (
  id uuid primary key default gen_random_uuid(),
  series_id uuid not null references quizbox_interschool.series(id) on delete cascade,
  competition_id uuid not null unique references quizbox_interschool.competitions(id) on delete cascade,
  starts_at timestamptz not null,
  created_at timestamptz not null default now(),
  unique (series_id, starts_at)
);

alter table quizbox_interschool.series enable row level security;
alter table quizbox_interschool.series_instances enable row level security;
revoke all on quizbox_interschool.series, quizbox_interschool.series_instances from public, anon, authenticated;

create or replace function quizbox_interschool.require_series() returns void language plpgsql stable security definer set search_path = '' as $fn$
begin
  perform quizbox_interschool.require_on();
  if not coalesce(quizbox_core.flag('flags.interschool_series'), false) then raise exception 'QB_FEATURE_DISABLED' using errcode = '55000'; end if;
end $fn$;

-- The owner of a series or a QuizBox administrator.
create or replace function quizbox_interschool.series_managed(p_id uuid, p_lock boolean default false) returns quizbox_interschool.series language plpgsql security definer set search_path = '' as $fn$
declare s quizbox_interschool.series;
begin
  perform quizbox_interschool.require_series();
  if p_lock then select * into s from quizbox_interschool.series where id = p_id for update;
  else select * into s from quizbox_interschool.series where id = p_id; end if;
  if s.id is null or not (quizbox_interschool.is_admin() or s.owner_user_id = auth.uid()) then raise exception 'IS_NOT_AUTHORISED' using errcode = '42501'; end if;
  return s;
end $fn$;

create or replace function public.interschool_series_create(p_title text, p_template uuid, p_cadence_days integer default 7) returns jsonb language plpgsql security definer set search_path = '' as $fn$
declare c quizbox_interschool.competitions; s quizbox_interschool.series;
begin
  perform quizbox_interschool.require_series();
  if length(btrim(coalesce(p_title, ''))) not between 3 and 110 then raise exception 'IS_TITLE_REQUIRED' using errcode = '22023'; end if;
  if p_cadence_days is null or p_cadence_days not between 1 and 31 then raise exception 'IS_SERIES_CADENCE_INVALID' using errcode = '22023'; end if;
  c := quizbox_interschool.managed(p_template);
  if c.registration_opens_at is null or c.registration_closes_at is null or c.opens_at is null or c.ends_at is null
     or not exists (select 1 from quizbox_interschool.divisions d join quizbox_interschool.rounds r on r.division_id = d.id where d.competition_id = c.id) then
    raise exception 'IS_SERIES_TEMPLATE_NOT_READY' using errcode = '55000';
  end if;
  if exists (select 1 from quizbox_interschool.series_instances i where i.competition_id = c.id) then raise exception 'IS_SERIES_TEMPLATE_IN_USE' using errcode = '55000'; end if;
  insert into quizbox_interschool.series(title, owner_user_id, template_competition_id, cadence_days) values (btrim(p_title), auth.uid(), c.id, p_cadence_days) returning * into s;
  insert into quizbox_interschool.series_instances(series_id, competition_id, starts_at) values (s.id, c.id, c.registration_opens_at);
  perform quizbox_interschool.audit('series_created', c.id, jsonb_build_object('series', s.id, 'cadence_days', s.cadence_days));
  return jsonb_build_object('ok', true, 'id', s.id, 'next_starts_at', c.registration_opens_at + s.cadence_days * interval '1 day');
end $fn$;

-- Creates the copy of the template that starts registration at p_starts_at (every date moves by the same amount). It is a draft: publishing, approval and funding stay separate steps.
create or replace function public.interschool_series_create_instance(p_series uuid, p_starts_at timestamptz) returns jsonb language plpgsql security definer set search_path = '' as $fn$
declare s quizbox_interschool.series; t quizbox_interschool.competitions; existing quizbox_interschool.competitions; delta interval; new_id uuid; new_title text; new_slug text;
begin
  s := quizbox_interschool.series_managed(p_series, true);
  if s.status <> 'ACTIVE' then raise exception 'IS_SERIES_NOT_ACTIVE' using errcode = '55000'; end if;
  if p_starts_at is null then raise exception 'IS_SERIES_START_REQUIRED' using errcode = '22023'; end if;
  select c.* into existing from quizbox_interschool.series_instances i join quizbox_interschool.competitions c on c.id = i.competition_id where i.series_id = s.id and i.starts_at = p_starts_at;
  if existing.id is not null then return jsonb_build_object('ok', true, 'existing', true, 'id', existing.id, 'slug', existing.slug, 'status', existing.status); end if;
  -- unpublished weeks pile up only if somebody keeps asking; eight is more than any plan needs
  if (select count(*) from quizbox_interschool.series_instances i join quizbox_interschool.competitions c on c.id = i.competition_id
       where i.series_id = s.id and c.status in ('DRAFT', 'PENDING_APPROVAL')) >= 8 then raise exception 'IS_SERIES_TOO_MANY_DRAFTS' using errcode = '53400'; end if;
  select * into t from quizbox_interschool.competitions where id = s.template_competition_id;
  delta := p_starts_at - t.registration_opens_at;
  -- interschool_duplicate refuses unless the caller may manage the template
  new_id := (public.interschool_duplicate(t.id) ->> 'id')::uuid;
  new_title := left(s.title, 110) || ' - ' || to_char(p_starts_at at time zone 'UTC', 'DD Mon YYYY');
  new_slug := quizbox_interschool.slugify(new_title);
  update quizbox_interschool.competitions set title = new_title, slug = new_slug,
    registration_opens_at = t.registration_opens_at + delta, registration_closes_at = t.registration_closes_at + delta, opens_at = t.opens_at + delta, ends_at = t.ends_at + delta, updated_at = now()
   where id = new_id;
  update quizbox_interschool.rounds r set opens_at = r.opens_at + delta, closes_at = r.closes_at + delta
    from quizbox_interschool.divisions d where d.id = r.division_id and d.competition_id = new_id;
  insert into quizbox_interschool.series_instances(series_id, competition_id, starts_at) values (s.id, new_id, p_starts_at);
  perform quizbox_interschool.audit('series_instance_created', new_id, jsonb_build_object('series', s.id, 'starts_at', p_starts_at));
  return jsonb_build_object('ok', true, 'existing', false, 'id', new_id, 'slug', new_slug, 'status', 'DRAFT');
end $fn$;

create or replace function public.interschool_series_set_status(p_series uuid, p_status text) returns jsonb language plpgsql security definer set search_path = '' as $fn$
declare s quizbox_interschool.series; v text := upper(coalesce(p_status, ''));
begin
  s := quizbox_interschool.series_managed(p_series, true);
  if v not in ('ACTIVE', 'PAUSED', 'ENDED') or s.status = 'ENDED' or s.status = v then raise exception 'IS_INVALID_TRANSITION' using errcode = '55000'; end if;
  update quizbox_interschool.series set status = v, updated_at = now() where id = s.id;
  perform quizbox_interschool.audit('series_' || lower(v), s.template_competition_id, jsonb_build_object('series', s.id));
  return jsonb_build_object('ok', true, 'status', v);
end $fn$;

-- The caller's series (all series for an administrator) with their weeks and the start of the next one.
create or replace function public.interschool_series_list() returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
begin
  perform quizbox_interschool.require_series();
  return coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'title', s.title, 'status', s.status, 'cadence_days', s.cadence_days, 'template_competition_id', s.template_competition_id,
      'next_starts_at', (select max(i.starts_at) from quizbox_interschool.series_instances i where i.series_id = s.id) + s.cadence_days * interval '1 day',
      'weeks', coalesce((select jsonb_agg(jsonb_build_object('competition_id', c.id, 'slug', c.slug, 'title', c.title, 'status', c.status, 'starts_at', i.starts_at) order by i.starts_at)
                           from quizbox_interschool.series_instances i join quizbox_interschool.competitions c on c.id = i.competition_id where i.series_id = s.id), '[]'::jsonb)) order by s.created_at desc)
    from quizbox_interschool.series s where quizbox_interschool.is_admin() or s.owner_user_id = auth.uid()), '[]'::jsonb);
end $fn$;

revoke all on function quizbox_interschool.require_series(), quizbox_interschool.series_managed(uuid, boolean) from public, anon, authenticated;
revoke all on function public.interschool_series_create(text, uuid, integer), public.interschool_series_create_instance(uuid, timestamptz), public.interschool_series_set_status(uuid, text), public.interschool_series_list() from public, anon, authenticated;
grant execute on function public.interschool_series_create(text, uuid, integer), public.interschool_series_create_instance(uuid, timestamptz), public.interschool_series_set_status(uuid, text), public.interschool_series_list() to authenticated;

commit;
notify pgrst, 'reload schema';
