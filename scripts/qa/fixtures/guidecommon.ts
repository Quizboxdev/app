import type { QaFixture } from "../fixture-server";
import { uid } from "./common";

// Answers for the calls every signed-in screen makes, so guide screenshots show no error banners. All data is made up.
export function withGuideShell(base: QaFixture, role: string, routes: QaFixture["routes"], name: string): QaFixture {
  const ghana = {
    country_code: "GH", country: "Ghana", market_id: uid(41), market: "Ghana", available: true, locale: "en-GH",
    education_levels: [{ code: "JHS", name: "Junior High School" }], grades: [{ code: "B7", name: "B7" }], subjects: [{ code: "MATH", name: "Mathematics" }],
  };
  const account = {
    role: role === "guidestudent" ? "STUDENT" : "TEACHER", full_name: name, email: base.user.email, country: "Ghana", school_name: "Adum Model School", onboarded: true,
    primary_market: { id: uid(41), name: "Ghana", locale: "en-GH", timezone: "Africa/Accra", currency: "GHS" }, active_market: { id: uid(41), name: "Ghana" },
    authorized_markets: [{ id: uid(41), name: "Ghana", primary: true }],
    student: role === "guidestudent" ? { grade_code: "B7", education_level: "JHS", subjects: ["MATH", "SCI"] } : null,
    teacher: role === "guidestudent" ? null : { subjects: ["MATH"], grade_codes: ["B7"], education_levels: ["JHS"] },
    pending_market_change: null,
  };
  const topic = (n: number, title: string, available: number, strand: string) => ({ id: uid(n), title, available, strand });
  return {
    ...base, role, routes,
    tables: { wallets: [], qpoint_balances: [], assignments: [], class_memberships: [], ...base.tables },
    rpc: {
      qb_my_staff_access: () => ({ enabled: false, workflows: [] }),
      qb_social_channels: () => [],
      qb_draft_list: () => [], qb_draft_get: () => null, qb_draft_save: () => null,
      qb_policy_pending: () => [],
      qb_my_access: () => ({}),
      qb_my_account: () => account,
      qb_signup_markets: () => [ghana],
      qb_profile_edit_status: () => ({ eligible: role === "guidestudent", reason: null, limit: 2, window_months: 6, used: 0, remaining: 2, next_edit_at: null, last_edit_at: null }),
      challenge_featured: () => [], challenge_library_stats: () => ({ documents: 0, by_type: {} }),
      qb_family_my_sets: () => [], qb_family_my_challenges: () => [], qb_family_my_requests: () => [],
      qb_family_applications_pending: () => [],
      qb_my_reviewer_application: () => ({ status: "none" }),
      qb_managed_learner_list: () => [],
      qb_student_class_cards: () => [],
      qb_practice_menu: () => ({ grade: "B7", subjects: [
        { id: uid(503), name: "Mathematics", subject_code: "MATH", available: 120, topics: [topic(511, "Fractions", 60, "Number"), topic(515, "Ratios and proportion", 40, "Number"), topic(516, "Algebraic expressions", 20, "Algebra")] },
        { id: uid(504), name: "Integrated Science", subject_code: "SCI", available: 80, topics: [topic(521, "Materials", 80, "Diversity of matter")] },
      ] }),
      ...base.rpc,
    },
  };
}
