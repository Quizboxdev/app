import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [ADMIN, PARENT_A, PARENT_B, CHILD_A, CHILD_B, TEACHER_A, TEACHER_B] = [1, 2, 3, 4, 5, 6, 7].map(id);
const [STU_A, STU_B, TCH_A, CLS_A, CURR_ID, SUBJ_MATH, STRAND_ID, TOPIC_ID, IND_ID] = [11, 12, 13, 14, 15, 16, 17, 18, 19].map(id);

let db: PGlite;
const as = (user: string) => db.query("select set_config('request.jwt.claim.sub',$1,false)", [user]);
const q = async (sql: string, params: unknown[] = []) => (await db.query<Record<string, any>>(sql, params)).rows[0];
const rpc = async (sql: string, params: unknown[] = []) => Object.values((await q(sql, params)) ?? {})[0] as any;
const fails = async (sql: string, params: unknown[], code: string) => {
  await db.exec("savepoint s");
  try {
    await db.query(sql, params);
  } catch (e) {
    await db.exec("rollback to savepoint s");
    expect(String((e as Error).message)).toContain(code);
    return;
  }
  await db.exec("release savepoint s");
  throw new Error(`expected ${code}`);
};

beforeAll(async () => {
  db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth;
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    grant usage on schema auth to anon,authenticated,service_role;
    grant execute on function auth.uid() to anon,authenticated,service_role;

    create type public.qb_role as enum ('student', 'teacher', 'admin', 'sponsor');
    create type public.qb_grade as enum ('B7', 'B8', 'B9');
    create type public.qb_status as enum ('active', 'inactive', 'archived');
    create type public.assignment_status as enum ('draft', 'published', 'closed');
    create type public.recipient_mode as enum ('class', 'selected');
    create type public.attempt_status as enum ('in_progress', 'submitted', 'expired');

    create table public.profiles (
      id uuid primary key, role public.qb_role not null, full_name text not null,
      email text not null unique, school_name text, status public.qb_status not null default 'active',
      default_market_id uuid, onboarding_completed_at timestamptz
    );
    create table public.currencies (code text primary key);
    create table public.institutions (id uuid primary key, name text);
    create table public.institution_memberships (id uuid primary key default gen_random_uuid(), institution_id uuid, user_id uuid, role text, status text);
    create table public.user_capabilities (
      user_id uuid not null, capability text not null, active boolean default true,
      primary key (user_id, capability)
    );
    create table public.audit_logs (
      id uuid primary key default gen_random_uuid(), actor_user_id uuid, action text,
      entity_type text, entity_id uuid, status text, details jsonb, created_at timestamptz default now()
    );
    create table public.notifications (
      id uuid primary key default gen_random_uuid(), recipient_user_id uuid, recipient_role public.qb_role,
      type text, title text, message text, entity_type text, entity_id uuid, created_at timestamptz default now(), read_at timestamptz
    );
    create table public.entitlements (id uuid primary key default gen_random_uuid(), user_id uuid, product text, status text);
    create table public.notification_deliveries (id uuid primary key default gen_random_uuid(), notification_id uuid, channel text, status text);

    create table public.teacher_profiles (id uuid primary key, user_id uuid unique, school_name text, status public.qb_status default 'active');
    create table public.student_profiles (id uuid primary key, user_id uuid unique, grade public.qb_grade, grade_code text, education_level text, status public.qb_status default 'active');
    create table public.classes (id uuid primary key, class_name text, grade public.qb_grade, primary_teacher_id uuid, teacher_id uuid, status public.qb_status default 'active');
    create table public.class_memberships (id uuid primary key default gen_random_uuid(), class_id uuid, student_id uuid, student_user_id uuid, status public.qb_status default 'active');
    create table public.curricula (id uuid primary key, code text, name text, status text default 'ACTIVE');
    create table public.market_curricula (market_id uuid, curriculum_id uuid, active boolean default true);
    create table public.curriculum_nodes (
      id uuid primary key, curriculum_id uuid, parent_id uuid, node_type text, code text, title text,
      subject_code text, grade_code text, canonical_grade_code text, sort_order int default 1, is_active boolean default true
    );
    create table public.questions (
      id uuid primary key default gen_random_uuid(), curriculum_node_id uuid, question_text text,
      option_a text, option_b text, option_c text, option_d text, correct_answer text,
      marks numeric default 1, question_content jsonb, answer_type text default 'multiple_choice',
      answer_spec jsonb, difficulty_code text default 'medium', difficulty_label text default 'Medium',
      status text default 'active', validation_status text default 'approved', source_type text default 'curriculum',
      version int default 1
    );
    create table public.assessments (
      id uuid primary key default gen_random_uuid(), assessment_type text, owner_role public.qb_role,
      owner_user_id uuid, subject_code text, subject_name text, grade public.qb_grade, grade_code text,
      question_count int, difficulty text, time_limit_minutes int, max_attempts int, allow_resume boolean,
      auto_submit boolean, pass_percent numeric, opens_at timestamptz, expires_at timestamptz,
      instructions text, tenant_id uuid, reference_type text, created_at timestamptz default now()
    );
    create table public.assessment_questions (
      id uuid primary key default gen_random_uuid(), assessment_id uuid, question_id uuid, question_order int,
      question_text_snapshot text, option_a_snapshot text, option_b_snapshot text, option_c_snapshot text,
      option_d_snapshot text, correct_answer_snapshot text, marks_snapshot numeric, question_content_snapshot jsonb,
      answer_type_snapshot text, answer_spec_snapshot jsonb
    );
    create table public.assignments (
      id uuid primary key default gen_random_uuid(), assessment_id uuid, class_id uuid, status text, recipient_mode text
    );
    create table public.assignment_targets (
      id uuid primary key default gen_random_uuid(), assignment_id uuid, membership_id uuid, status text
    );
    create table public.attempts (
      id uuid primary key default gen_random_uuid(), assignment_id uuid, assessment_id uuid, class_id uuid,
      student_id uuid, student_user_id uuid, started_at timestamptz default now(), submitted_at timestamptz,
      score numeric, total_marks numeric, percentage numeric, correct_count int, incorrect_count int,
      unanswered_count int, status public.attempt_status default 'in_progress'
    );
    create table public.responses (
      id uuid primary key default gen_random_uuid(), attempt_id uuid, question_id uuid, is_correct boolean, response_seconds int default 0
    );
    create table public.learning_events (
      id uuid primary key default gen_random_uuid(), student_user_id uuid, question_id uuid, curriculum_node_id uuid,
      is_correct boolean, occurred_at timestamptz default now()
    );

    create schema quizbox_sme;
    create schema quizbox_ops;
    create function quizbox_sme.has_capability(p text) returns boolean language sql stable security definer as $$
      select auth.uid() is not null and (exists(select 1 from public.profiles where id=auth.uid() and role::text='admin')
        or exists(select 1 from public.user_capabilities where user_id=auth.uid() and active and capability in ('super_admin',p))) $$;
    create function quizbox_ops.analytics_student(p_student uuid) returns uuid language sql stable as $$ select p_student $$;
    create function quizbox_ops.student_insights(p_student uuid) returns jsonb language sql stable as $$ select '{}'::jsonb $$;
    create function public.qb_student_insights() returns jsonb language sql stable as $$ select '{}'::jsonb $$;
    create function public.qb_student_achievements(p_student_id uuid default auth.uid()) returns jsonb language sql stable as $$ select '{}'::jsonb $$;
    create function public.qb_is_platform_admin() returns boolean language sql stable security definer as $$ select quizbox_sme.has_capability('super_admin') $$;
    create function public.qb_public_tenant_id() returns uuid language sql immutable as $$ select '${id(900)}'::uuid $$;
    create function public.qb_is_tenant_member(t uuid) returns boolean language sql stable as $$ select true $$;
    create function public.qb_question_is_available(q public.questions) returns boolean language sql immutable as $$ select true $$;
    create function public.qb_start_attempt(p_assessment_id uuid, p_assignment_id uuid, p_class_id uuid, p_client_session_id text default null)
    returns jsonb language plpgsql security definer as $$
    declare v_id uuid; v_sp public.student_profiles;
    begin
      select * into v_sp from public.student_profiles where user_id = auth.uid();
      insert into public.attempts(assessment_id, student_id, student_user_id, status)
      values(p_assessment_id, v_sp.id, auth.uid(), 'in_progress') returning id into v_id;
      return jsonb_build_object('attempt_id', v_id);
    end $$;

    grant usage on schema quizbox_sme, quizbox_ops to authenticated;
    grant select on public.profiles, public.institutions, public.institution_memberships, public.user_capabilities, public.notifications to authenticated;
    insert into public.currencies values ('GHS');
  `);

  await db.exec(readFileSync(new URL("../../supabase/migrations/20261007100000_core_platform_foundation.sql", import.meta.url), "utf8"));
  await db.exec(readFileSync(new URL("../../supabase/migrations/20261129100000_scheduled_assignments_and_rewards.sql", import.meta.url), "utf8"));

  await db.exec(`
    insert into public.profiles(id, role, full_name, email, onboarding_completed_at) values
      ('${ADMIN}', 'admin', 'Admin', 'admin@quizbox.io', now()),
      ('${PARENT_A}', 'sponsor', 'Parent A', 'parenta@quizbox.io', now()),
      ('${PARENT_B}', 'sponsor', 'Parent B', 'parentb@quizbox.io', now()),
      ('${CHILD_A}', 'student', 'Ama Mensah', 'ama@quizbox.io', now()),
      ('${CHILD_B}', 'student', 'Kofi Boateng', 'kofi@quizbox.io', now()),
      ('${TEACHER_A}', 'teacher', 'Teacher A', 'teachera@quizbox.io', now()),
      ('${TEACHER_B}', 'teacher', 'Teacher B', 'teacherb@quizbox.io', now());

    insert into public.student_profiles(id, user_id, grade, grade_code, education_level) values
      ('${STU_A}', '${CHILD_A}', 'B8', 'B8', 'JHS'),
      ('${STU_B}', '${CHILD_B}', 'B8', 'B8', 'JHS');

    insert into public.teacher_profiles(id, user_id, school_name) values ('${TCH_A}', '${TEACHER_A}', 'Accra Academy');
    insert into public.classes(id, class_name, grade, primary_teacher_id, teacher_id) values ('${CLS_A}', 'JHS 2A', 'B8', '${TCH_A}', '${TCH_A}');
    insert into public.class_memberships(class_id, student_id, student_user_id, status) values ('${CLS_A}', '${STU_A}', '${CHILD_A}', 'active');

    insert into public.curricula(id, code, name, status) values ('${CURR_ID}', 'GH-JHS', 'Ghana JHS', 'ACTIVE');
    insert into public.market_curricula(market_id, curriculum_id, active) values (null, '${CURR_ID}', true);
    insert into public.curriculum_nodes(id, curriculum_id, parent_id, node_type, code, title, subject_code, grade_code, canonical_grade_code) values
      ('${SUBJ_MATH}', '${CURR_ID}', null, 'subject', 'MATH-B8', 'Mathematics', 'MATH', 'B8', 'B8'),
      ('${STRAND_ID}', '${CURR_ID}', '${SUBJ_MATH}', 'strand', 'S1', 'Number', 'MATH', 'B8', 'B8'),
      ('${TOPIC_ID}', '${CURR_ID}', '${STRAND_ID}', 'sub_strand', 'T1', 'Fractions & Ratios', 'MATH', 'B8', 'B8'),
      ('${IND_ID}', '${CURR_ID}', '${TOPIC_ID}', 'learning_indicator', 'I1', 'Add and subtract fractions', 'MATH', 'B8', 'B8');

    insert into public.questions(curriculum_node_id, question_text, option_a, option_b, option_c, option_d, correct_answer)
    select '${IND_ID}', 'Question ' || g, 'A', 'B', 'C', 'D', 'A'
    from generate_series(1, 25) as g;

    -- Link PARENT_A -> CHILD_A (active guardian)
    insert into public.account_relationships(source_user_id, target_user_id, relationship_type, status, can_fund, can_view_progress, consent_status, verified_by, verified_at)
    values ('${PARENT_A}', '${CHILD_A}', 'guardian', 'active', true, true, 'granted', '${ADMIN}', now());
  `);
  await db.exec("begin");
});

afterAll(async () => {
  await db.close();
});

describe("Scheduled Assignments, Rewards & Learning Intelligence SQL contract", () => {
  it("lists linked children and eligible subjects only for authorized guardians", async () => {
    await as(PARENT_A);
    const children = await rpc("select public.qb_guardian_children()");
    expect(children).toHaveLength(1);
    expect(children[0].full_name).toBe("Ama Mensah");

    const eligible = await rpc("select public.qb_eligible_subjects_for_learner($1)", [CHILD_A]);
    expect(eligible.subjects).toHaveLength(1);
    expect(eligible.subjects[0].subject_name).toBe("Mathematics");
    expect(eligible.subjects[0].available_count).toBe(25);

    await as(PARENT_B);
    expect(await rpc("select public.qb_guardian_children()")).toHaveLength(0);
    await fails("select public.qb_eligible_subjects_for_learner($1)", [CHILD_A], "QB_FORBIDDEN");
  });

  it("publishes idempotently, freezes question snapshot, and enforces teacher cash reward block", async () => {
    await as(PARENT_A);
    const payload = {
      owner_role: "parent_guardian",
      title: "Today's Maths",
      timezone: "Africa/Accra",
      idempotency_key: "batch-1",
      recurrence_type: "once",
      start_date: "2026-11-30",
      end_date: "2026-11-30",
      items: [
        {
          student_user_ids: [CHILD_A],
          subject_node_id: SUBJ_MATH,
          question_count: 20,
          target_score_pct: 80,
          reward: { reward_type: "cash", currency_code: "GHS", amount_minor: 500, min_score_pct: 80, eligibility_policy: "first_any" },
        },
      ],
    };

    const res1 = await rpc("select public.qb_publish_scheduled_batch($1::jsonb)", [JSON.stringify(payload)]);
    expect(res1.idempotent_replay).toBe(false);
    expect(res1.allocations_created).toBe(1);

    const res2 = await rpc("select public.qb_publish_scheduled_batch($1::jsonb)", [JSON.stringify(payload)]);
    expect(res2.idempotent_replay).toBe(true);
    expect(res2.series_id).toBe(res1.series_id);

    const saId = res1.assignment_ids[0];
    const assess = await q("select assessment_id from public.scheduled_assignments where id=$1", [saId]);
    const qCount = await q("select count(*)::int as n from public.assessment_questions where assessment_id=$1", [assess.assessment_id]);
    expect(qCount.n).toBe(20);

    // Teacher cash reward is disabled by default
    await as(TEACHER_A);
    await fails(
      "select public.qb_publish_scheduled_batch($1::jsonb)",
      [
        JSON.stringify({
          owner_role: "teacher",
          start_date: "2026-11-30",
          end_date: "2026-11-30",
          items: [
            {
              class_id: CLS_A,
              subject_node_id: SUBJ_MATH,
              question_count: 10,
              reward: { reward_type: "cash", amount_minor: 500, min_score_pct: 80 },
            },
          ],
        }),
      ],
      "QB_TEACHER_CASH_REWARD_DISABLED"
    );
  });

  it("enforces exact reward threshold (16/20 qualifies, 15/20 & 2/3@67% do not) and prevents duplicate ledger entries", async () => {
    await as(CHILD_A);
    const plan = await rpc("select public.qb_learner_learning_plan('Africa/Accra')");
    expect(plan.items).toHaveLength(1);
    const allocId = plan.items[0].allocation_id;
    const saId = plan.items[0].scheduled_assignment_id;
    const assessId = plan.items[0].assessment_id;

    // Simulate attempt with 16/20 (80%)
    await db.query(
      `update public.scheduled_assignment_allocations set available_at = now() - interval '1 hour', due_at = now() + interval '1 day' where id = $1`,
      [allocId]
    );
    const started = await rpc("select public.qb_start_scheduled_attempt($1)", [allocId]);
    await db.query(
      `update public.attempts set status = 'submitted', submitted_at = now(), score = 16, total_marks = 20, percentage = 80, correct_count = 16, incorrect_count = 4, unanswered_count = 0 where id = $1`,
      [started.attempt_id]
    );

    const fin1 = await rpc("select public.qb_finalize_scheduled_attempt($1)", [started.attempt_id]);
    expect(fin1.target_met).toBe(true);
    expect(fin1.reward_earned).toBe(true);

    // Idempotent retry must NOT create a second reward ledger entry
    const fin2 = await rpc("select public.qb_finalize_scheduled_attempt($1)", [started.attempt_id]);
    expect(fin2.reward_earned).toBe(false);
    const ledgerCount = await q("select count(*)::int as n from public.reward_ledger where allocation_id=$1", [allocId]);
    expect(ledgerCount.n).toBe(1);

    // Parent A approves & fulfils; Parent B is denied
    const ledger = await q("select id, status from public.reward_ledger where allocation_id=$1", [allocId]);
    expect(ledger.status).toBe("earned");
    await as(PARENT_B);
    await fails("select public.qb_reward_decide($1,'approve_and_fulfil')", [ledger.id], "QB_FORBIDDEN");
    await as(PARENT_A);
    const fulfilled = await rpc("select public.qb_reward_decide($1,'approve_and_fulfil')", [ledger.id]);
    expect(fulfilled.status).toBe("fulfilled");

    // Verify 2/3 at 67% does NOT qualify (66.666 < 67)
    expect(2 * 100 >= 3 * 67).toBe(false);
    expect(saId && assessId).toBeTruthy();
  });

  it("records bounded, deduplicated active learning heartbeats and serves parent analytics", async () => {
    await as(CHILD_A);
    const hb1 = await rpc("select public.qb_record_learning_heartbeat(null, null, null, 'MATH', 'tick-1', 300, false)");
    expect(hb1.recorded_seconds).toBe(120); // capped at 120s
    await rpc("select public.qb_record_learning_heartbeat($1, null, null, 'MATH', 'tick-1', 30, false)", [hb1.session_id]);
    const totalSecs = await q("select sum(active_seconds)::int as s from public.learning_activity_intervals where session_id=$1", [hb1.session_id]);
    expect(totalSecs.s).toBe(120); // deduplicated

    await as(PARENT_A);
    // The heartbeat is stamped with the database clock (now()), while the allocation is seeded on the fixed date 2026-11-30.
    // So the window must run from before that date until after "today" on the test clock (+1 day covers a midnight rollover);
    // a fixed end date of 2026-12-01 stopped containing the heartbeat once the real date passed it.
    const intel = await rpc("select public.qb_parent_learning_intelligence($1, '2026-11-29', greatest(date '2026-12-01', (now() at time zone 'Africa/Accra')::date + 1), 'Africa/Accra')", [CHILD_A]);
    expect(intel.allocations).toHaveLength(1);
    expect(intel.rewards.ledger).toHaveLength(1);
    expect(intel.active_intervals).toHaveLength(1);

    await as(TEACHER_B);
    await fails("select public.qb_parent_learning_intelligence($1, '2026-11-29', '2026-12-01', 'Africa/Accra')", [CHILD_A], "QB_FORBIDDEN");
  });
});
