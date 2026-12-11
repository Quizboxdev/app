import type { QaFixture } from "../fixture-server";
import { DAY, baseTables, profileRow, shellRpc, uid } from "./common";
import { withGuideShell } from "./guidecommon";

// Parent screens for the user guides, with the Family workspace switched on.
export function buildGuidefamilyFixture(): QaFixture {
  const USER = uid(301), KOFI = uid(302), ADWOA = uid(303);
  const profile = { ...profileRow(USER, "TEACHER", "Efua Boateng"), role: "SPONSOR" };
  const iso = (offset: number) => new Date(Date.now() + offset * DAY).toISOString();
  const child = (id: string, n: number, full_name: string, grade_code: string) => ({
    student_id: id, relationship_id: uid(310 + n), relationship_type: "parent", status: "active" as const,
    permissions: { assign: true, view_progress: true, buy_coins: true, buy_subscription: true }, full_name, grade_code, school_name: "Adum Model School", label: null,
  });
  const base: QaFixture = {
    role: "guidefamily", user: { id: USER, email: profile.email }, routes: [],
    tables: { ...baseTables(), profiles: [profile], sponsor_profiles: [{ id: uid(321), user_id: USER, sponsor_type: "INDIVIDUAL", organization_name: "Efua Boateng", contact_name: "Efua Boateng", verification_status: "UNVERIFIED", status: "active" }], platform_settings: [{ scope_type: "global", key: "flags.family_workspace", value: true }] },
    rpc: {
      ...shellRpc({ role: "teacher" }),
      qb_my_roles: () => ({ roles: ["sponsor"], institutions: [], context: { active_role: "sponsor", active_institution_id: null, last_app: "sponsor" }, onboarding_completed: true }),
      qb_family_open: () => ({ id: uid(320), name: "Boateng family" }),
      qb_family_children: () => [child(KOFI, 1, "Kofi Boateng", "B7"), child(ADWOA, 2, "Adwoa Boateng", "B5")],
      qb_family_pending_requests: () => [],
      qb_family_guardian_requests: () => [],
      qb_family_class: ({ p_grade_code }: any) => ({ class_id: uid(330), grade_code: p_grade_code, curriculum_id: uid(500), learners: [{ user_id: uid(331), name: "Kofi Boateng" }] }),
      qb_family_assignments: () => [{ assignment_id: uid(340), title: "Fractions practice", grade_code: "B7", due_at: iso(3), published_at: iso(-1), question_count: 10, mode: "PRACTICE", children: [{ student_id: KOFI, name: "Kofi Boateng", status: "done", percentage: 80 }] }],
      qb_family_wallets: () => [{ student_id: KOFI, name: "Kofi Boateng", coins: 20, plan: null, valid_until: null, can_buy_coins: true, can_buy_subscription: true }, { student_id: ADWOA, name: "Adwoa Boateng", coins: 0, plan: null, valid_until: null, can_buy_coins: true, can_buy_subscription: true }],
      qb_family_orders: () => [], qb_teacher_topics: () => [], qb_subscription_catalog: () => [],
      qb_family_progress: () => [{ student_id: KOFI, name: "Kofi Boateng", grade_code: "B7", completed: 6, average: 74, outstanding: 1, last_activity: iso(-1) }, { student_id: ADWOA, name: "Adwoa Boateng", grade_code: "B5", completed: 3, average: 68, outstanding: 0, last_activity: iso(-2) }],
      qb_family_library: () => [], qb_family_challenges: () => [],
      qb_guardian_children: () => [],
    },
  };
  return withGuideShell(base, "guidefamily", ["/family", "/family/assign", "/family/wallet", "/parent"], "Efua Boateng");
}
