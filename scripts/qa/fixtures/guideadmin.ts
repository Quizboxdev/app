import type { QaFixture } from "../fixture-server";
import { FEATURE_SWITCHES } from "../../../lib/admin/feature-switches";
import { buildAdminFixture } from "./admin";
import { DAY, uid } from "./common";
import { withGuideShell } from "./guidecommon";

// Platform administrator screens for the user guides. Every switch is installed and off, as on a fresh database.
export function buildGuideadminFixture(): QaFixture {
  const base = buildAdminFixture();
  const iso = (offset: number) => new Date(Date.now() + offset * DAY).toISOString();
  const guide = (n: number, slug: string, title: string, audiences: string[], state: "published" | "draft") =>
    ({ id: uid(970 + n), slug, title, category: "getting-started", audiences, state, sort_order: n * 10, views: 40 - n * 7, helpful_yes: 6, helpful_no: 1, updated_at: iso(-n) });
  const week = (n: number) => iso(-n * 7).slice(0, 10);
  const full: QaFixture = {
    ...base,
    tables: { ...base.tables, platform_settings: FEATURE_SWITCHES.map((s) => ({ scope_type: "global", key: s.key, value: false })), question_load_batches: [], question_batch_approvals: [] },
    rpc: {
      ...base.rpc,
      qb_sme_context: () => ({ reviewer: false, content_admin: true, super_admin: true, finance_admin: true }),
      qb_admin_dashboard: () => ({
        generated_at: iso(0), days: 30,
        users: { total: 1284, new_7d: 61, new_prev_7d: 48, by_role: { STUDENT: 1010, TEACHER: 190, SCHOOL_ADMIN: 62, SPONSOR: 22 }, signups: [3, 2, 1, 0].map((n) => ({ week: week(n), added: 40 + (3 - n) * 7 })) },
        learning: { attempts_7d: 930, attempts_prev_7d: 810, attempts_total: 15400, daily: [3, 2, 1, 0].map((n) => ({ week: week(n), started: 800 + (3 - n) * 40, submitted: 700 + (3 - n) * 30 })) },
        content: { live: 5120, in_review: 280, by_class: [{ grade: "B7", live: 1800, in_review: 90 }, { grade: "B8", live: 1700, in_review: 110 }, { grade: "B9", live: 1620, in_review: 80 }], batches_waiting: 2 },
        queues: { support_open: 3, support_waiting_for_user: 1, support_new_7d: 4 },
        markets: { ACTIVE: 1, CONFIGURING: 1 }, schools: { listed: 420, waiting: 5 },
      }),
      qb_admin_access_overview: () => ({ free_limit: 3, learners: 1010, subscribed_now: 0, subscriptions: [] }),
      qb_market_setup: () => [],
      qb_subscription_catalog: () => [],
      qb_admin_payments: () => [],
      qb_help_admin_list: () => [guide(1, "getting-started-learner", "Getting started as a learner", ["student"], "published"), guide(2, "create-a-class", "Create a class and send the code", ["teacher"], "published"), guide(3, "set-up-your-school", "Set up your school", ["school"], "draft")],
    },
  };
  return withGuideShell(full, "guideadmin", ["/admin", "/admin/features", "/admin/question-loading", "/admin/question-batches", "/admin/access", "/admin/help"], "Kojo Admin");
}
