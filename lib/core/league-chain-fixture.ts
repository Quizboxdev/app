import { id } from "./interschool-fixture";

// Shared Academic League test database: the real League migrations (hierarchy to publication) over STAND-IN public.* tables and quizbox_core helpers with only the columns read.
export const CHAIN = [
  "20261204100000_league_hierarchy_foundation", "20261204110000_league_enrolment_backfill", "20261204120000_league_enrolment_sync", "20261204140000_league_evidence_ledger",
  "20261204150000_league_ledger_adapters", "20261204160000_league_ledger_live_challenge", "20261204170000_league_ledger_live_attempts", "20261204180000_league_question_families",
  "20261204190000_league_response_revisions", "20261204200000_league_ledger_unanswered", "20261204220000_league_question_ttf", "20261204230000_league_scoring_policy",
  "20261205010000_league_scoring_eligibility", "20261205020000_league_subject_mastery", "20261205030000_league_scoring_indices", "20261205040000_league_scoring_results",
  "20261206010000_league_ranking_contract", "20261208010000_league_badge_design", "20261208020000_league_badge_registry", "20261208030000_league_publication_foundation",
].map((n) => `supabase/migrations/${n}.sql`);

export const GH = id(1001), SCHOOL = id(201);
export const ADMIN = id(1), ADMIN2 = id(2), GUARDIAN = id(21), UNCONSENTED = id(22), SPONSOR = id(23), STRANGER = id(24);
export const L = (n: number) => id(500 + n);
export const AMA = L(1), KOFI = L(2);
export const CLOSED = id(401), OPEN_TERM = id(402), POLICY = id(601), VERSION = id(602);

export const base = `
  create role anon; create role authenticated; create role service_role; create schema auth;
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
  grant usage on schema auth, public to anon, authenticated, service_role; grant execute on function auth.uid() to anon, authenticated, service_role;
  create table public.profiles(id uuid primary key, role text, status text, full_name text, primary_market_id uuid, default_market_id uuid);
  create table public.markets(id uuid primary key, name text, active boolean default true);
  create table public.user_market_memberships(user_id uuid, market_id uuid, active boolean default true);
  create table public.academic_levels(code text primary key, sequence_no integer, is_active boolean default true);
  create table public.institutions(id uuid primary key, name text, region text, district text, status text default 'active', verified_at timestamptz);
  create table public.institution_memberships(institution_id uuid, user_id uuid, role text, status text);
  create table public.classes(id uuid primary key, institution_id uuid, grade_code text);
  create table public.school_directory(id uuid primary key, institution_id uuid);
  create table public.student_profiles(id uuid primary key default gen_random_uuid(), user_id uuid unique, institution_id uuid, school_directory_id uuid, grade text, grade_code text, status text default 'active',
    archived_at timestamptz, erased_at timestamptz, is_minor boolean default false, created_at timestamptz default now());
  create table public.learner_consent(user_id uuid primary key, status text);
  create table public.class_memberships(class_id uuid, student_user_id uuid, status text default 'active', joined_at timestamptz default now());
  create table public.student_level_history(student_id uuid, to_level text, promotion_status text default 'promoted', promoted_at timestamptz default now());
  create table public.account_relationships(source_user_id uuid, target_user_id uuid, relationship_type text, status text, can_view_progress boolean, consent_status text, valid_from timestamptz default now() - interval '1 day', valid_until timestamptz);
  create table public.audit_logs(id uuid primary key default gen_random_uuid(), actor_user_id uuid, action text, entity_type text, entity_id uuid, status text, details jsonb, created_at timestamptz default now());
  create table public.platform_settings(key text not null, value jsonb not null, description text, scope_type text not null default 'global', scope_id uuid);
  create schema quizbox_core;
  create function quizbox_core.audit(p_action text,p_entity_type text,p_entity uuid,p_details jsonb default '{}') returns void language sql security definer set search_path='' as $$
    insert into public.audit_logs(actor_user_id,action,entity_type,entity_id,status,details) values(auth.uid(),p_action,p_entity_type,p_entity,'pass',coalesce(p_details,'{}')) $$;
  create function quizbox_core.setting(p_key text,p_scope_type text default 'global',p_scope uuid default null) returns jsonb language sql stable security definer set search_path='' as $$
    select coalesce((select value from public.platform_settings where key=p_key and scope_type=p_scope_type and scope_id is not distinct from p_scope), (select value from public.platform_settings where key=p_key and scope_type='global')) $$;
  create function quizbox_core.flag(p_key text,p_scope_type text default 'global',p_scope uuid default null) returns boolean language sql stable security definer set search_path='' as $$ select coalesce(quizbox_core.setting(p_key,p_scope_type,p_scope)='true'::jsonb,false) $$;
  create function quizbox_core.relationship_allows(p_source uuid,p_target uuid,p_perm text) returns boolean language sql stable security definer set search_path='' as $$
    select p_perm = 'can_view_progress' and exists(select 1 from public.account_relationships r where r.source_user_id=p_source and r.target_user_id=p_target and r.status='active'
      and r.valid_from<=now() and (r.valid_until is null or r.valid_until>now()) and r.consent_status in ('granted','not_required') and r.can_view_progress) $$;
  create function public.qb_challenge_admin() returns boolean language sql stable security definer set search_path='' as $$ select exists(select 1 from public.profiles p where p.id=auth.uid() and p.role in ('admin','owner') and p.status='active') $$;

  create type public.attempt_status as enum ('in_progress','submitted','expired');
  create table public.questions(id uuid primary key, curriculum_node_id uuid, duplicate_group_id text, status text default 'active', validation_status text default 'approved');
  create table public.question_versions(id uuid primary key, question_id uuid, version_no integer);
  create table public.assessments(id uuid primary key, reference_type text, competition_snapshot_id uuid);
  create table public.assessment_questions(id uuid primary key default gen_random_uuid(), assessment_id uuid, question_id uuid, marks_snapshot numeric default 1, question_version_snapshot integer);
  create table public.assignments(id uuid primary key, assessment_id uuid, mode text default 'ASSESSMENT');
  create table public.assignment_question_versions(id uuid primary key default gen_random_uuid(), assignment_id uuid, question_id uuid, question_version integer, marks numeric default 1);
  create table public.attempts(id uuid primary key, assessment_id uuid, assignment_id uuid, allocation_id uuid, scheduled_assignment_id uuid, student_user_id uuid, status public.attempt_status default 'in_progress', submitted_at timestamptz, score numeric, started_at timestamptz default now());
  create table public.curriculum_nodes(id uuid primary key, parent_id uuid, node_type text, title text);
  create table public.responses(id uuid primary key, attempt_id uuid, assignment_id uuid, question_id uuid, selected_answer text, selected_value jsonb, is_correct boolean, marks_awarded numeric default 0,
    response_seconds integer default 0, answered_at timestamptz default now(), unique (attempt_id, question_id));
  create table public.challenge_questions(id uuid primary key, source_question_id uuid);
  create table public.challenge_attempts(id uuid primary key, user_id uuid, submitted_at timestamptz, score integer, expired boolean default false);
  create table public.challenge_responses(attempt_id uuid, question_id uuid, chosen_index smallint, is_correct boolean not null);
  create function public.qb_submit_attempt(p_attempt uuid) returns jsonb language plpgsql security definer set search_path = '' as $f$ begin return jsonb_build_object('ok', true); end $f$;
  create function public.qb_complete_attempt(p_attempt uuid) returns jsonb language plpgsql security definer set search_path = '' as $f$ begin return public.qb_submit_attempt(p_attempt); end $f$;
  grant execute on function public.qb_complete_attempt(uuid) to authenticated;

  insert into public.markets(id,name) values ('${GH}','Ghana');
  insert into public.academic_levels values ('B7',7,true),('B8',8,true),('B9',9,true);
  insert into public.institutions(id,name,region,district,verified_at) values ('${SCHOOL}','School A','Greater Accra','Ablekuma',now());
  insert into public.profiles(id, role, status, full_name) values ('${ADMIN}','admin','active','Admin One'),('${ADMIN2}','admin','active','Admin Two'),('${GUARDIAN}','user','active','Grace Guardian'),
    ('${UNCONSENTED}','user','active','Una Consent'),('${SPONSOR}','user','active','Sam Sponsor'),('${STRANGER}','user','active','Stan Stranger');
  insert into public.profiles(id, role, status, full_name) select ('00000000-0000-4000-8000-' || lpad((500 + n)::text, 12, '0'))::uuid, 'user', 'active', 'Learner' || n || ' Mensah' from generate_series(1, 11) n;
  insert into public.student_profiles(user_id) select id from public.profiles where full_name like 'Learner%';
  insert into public.account_relationships(source_user_id,target_user_id,relationship_type,status,can_view_progress,consent_status) values
    ('${GUARDIAN}','${AMA}','guardian','active',true,'granted'), ('${UNCONSENTED}','${AMA}','guardian','active',true,'pending'), ('${SPONSOR}','${AMA}','sponsor','active',true,'granted');
`;
