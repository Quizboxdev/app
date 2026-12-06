import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { read } from "./interschool-fixture";

const MIGRATION = "supabase/migrations/20261206130000_competition_batch_answers.sql";
const ATTEMPT = "00000000-0000-0000-0000-000000000001";
const STUDENT = "00000000-0000-0000-0000-000000000002";
const OTHER = "00000000-0000-0000-0000-000000000003";
const ASSESSMENT = "00000000-0000-0000-0000-000000000004";
const ASSIGNMENT = "00000000-0000-0000-0000-000000000005";
const Q1 = "00000000-0000-0000-0000-000000000006";
const Q2 = "00000000-0000-0000-0000-000000000007";

let db: PGlite;
const as = async (user: string | null) => {
  await db.exec("reset role");
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [user ?? ""]);
  await db.exec(user ? "set role authenticated" : "set role anon");
};
const rpc = async <T = any>(sql: string, params: unknown[] = []) => (await db.query<T>(sql, params)).rows[0];

beforeAll(async () => {
  db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated; create schema auth;
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    create schema quizbox_private;
    create function quizbox_private.enforce_budget(p_operation text,p_limit integer,p_seconds integer) returns void language sql as $$ select; $$;
    create table public.attempts(id uuid primary key, assignment_id uuid, assessment_id uuid, student_user_id uuid, status text, expires_at timestamptz, answered_count integer default 0, last_activity_at timestamptz);
    create table public.assessment_questions(assessment_id uuid, question_id uuid, primary key(assessment_id, question_id));
    create table public.responses(id uuid primary key default gen_random_uuid(), attempt_id uuid, assignment_id uuid, question_id uuid, selected_answer text, selected_value jsonb, response_seconds integer not null default 0, answered_at timestamptz not null default now(), status text default 'saved', correct_answer text, is_correct boolean, marks_awarded numeric default 0, finalized_at timestamptz, unique(attempt_id, question_id));
    grant usage on schema public, auth, quizbox_private to anon, authenticated;
    grant execute on function auth.uid() to anon, authenticated;
    grant select on public.attempts, public.assessment_questions, public.responses to authenticated;
    insert into public.attempts values ('${ATTEMPT}','${ASSIGNMENT}','${ASSESSMENT}','${STUDENT}','in_progress',now()+interval '1 hour',0,null);
    insert into public.assessment_questions values ('${ASSESSMENT}','${Q1}'),('${ASSESSMENT}','${Q2}');
  `);
  await db.exec(read(MIGRATION));
});

afterAll(async () => { await db?.close(); });

describe("competition answer batching", () => {
  it("saves a batch and updates the attempt once", async () => {
    await as(STUDENT);
    const result = await rpc<any>("select public.qb_save_responses_batch($1,$2::jsonb) result", [ATTEMPT, JSON.stringify([
      { question_id: Q1, selected_answer: "A", response_seconds: 4 },
      { question_id: Q2, selected_answer: "C", response_seconds: 6 },
    ])]);
    expect(result.result.saved_count).toBe(2);
    expect((await rpc<any>("select count(*)::int n, max(answered_count)::int answered from public.responses r join public.attempts a on a.id=r.attempt_id"))).toMatchObject({ n: 2, answered: 2 });
  });

  it("is safe to retry and the newest answer wins", async () => {
    await as(STUDENT);
    await rpc("select public.qb_save_responses_batch($1,$2::jsonb)", [ATTEMPT, JSON.stringify([{ question_id: Q1, selected_answer: "B", response_seconds: 9 }])]);
    await rpc("select public.qb_save_responses_batch($1,$2::jsonb)", [ATTEMPT, JSON.stringify([{ question_id: Q1, selected_answer: "D", response_seconds: 11 }])]);
    expect((await rpc<any>("select selected_answer, response_seconds from public.responses where attempt_id=$1 and question_id=$2", [ATTEMPT, Q1]))).toEqual({ selected_answer: "D", response_seconds: 11 });
  });

  it("rejects duplicates, unknown questions and another learner", async () => {
    await as(STUDENT);
    await expect(db.query("select public.qb_save_responses_batch($1,$2::jsonb)", [ATTEMPT, JSON.stringify([{ question_id: Q1 }, { question_id: Q1 }])])).rejects.toThrow("QB_DUPLICATE_QUESTION");
    await expect(db.query("select public.qb_save_responses_batch($1,$2::jsonb)", [ATTEMPT, JSON.stringify([{ question_id: "00000000-0000-0000-0000-000000000099" }])])).rejects.toThrow("QB_QUESTION_NOT_IN_ATTEMPT");
    await as(OTHER);
    await expect(db.query("select public.qb_save_responses_batch($1,$2::jsonb)", [ATTEMPT, JSON.stringify([{ question_id: Q1 }])])).rejects.toThrow("QB_ATTEMPT_OWNERSHIP_DENIED");
  });
});
