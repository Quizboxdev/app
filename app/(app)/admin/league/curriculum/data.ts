import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { hasAuthCookie } from "@/lib/auth/guard";
import { isPlatformStaff, type MyRoles } from "@/lib/core/roles";

export const ROUTE = "/admin/league/curriculum";
export const FLAG = "flags.league_curriculum_console";
export const NODE_TYPES = [
  ["subject", "Subject"], ["strand", "Strand"], ["sub_strand", "Sub-strand"],
  ["topic", "Topic"], ["subtopic", "Subtopic"], ["content_standard", "Content standard"],
  ["learning_indicator", "Learning indicator"], ["learning_objective", "Learning objective"],
] as const;

export function cleanId(value: unknown): string | null {
  return typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value.trim())
    ? value.trim() : null;
}

export function cleanNodeType(value: unknown) {
  return NODE_TYPES.find(([key]) => key === value)?.[0] ?? "topic";
}

export function cleanDate(value: unknown): string | null {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value ? value : null;
}

export async function curriculumConsoleClient() {
  const jar = await cookies();
  const all = jar.getAll();
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key || !hasAuthCookie(all.map(({ name }) => name))) return null;
  const client = createServerClient(url, key, { cookies: { getAll: () => all, setAll: () => {} } });
  const { data: auth, error: authError } = await client.auth.getUser();
  if (authError || !auth.user) return null;
  const [{ data: identity, error: roleError }, { data: setting, error: flagError }] = await Promise.all([
    client.rpc("qb_my_roles"),
    client.from("platform_settings").select("value").eq("scope_type", "global").eq("key", FLAG).maybeSingle(),
  ]);
  const roles = (identity as MyRoles | null)?.roles;
  return !roleError && !flagError && Array.isArray(roles) && isPlatformStaff(roles) && setting?.value === true
    ? client : null;
}

export type CountsReport = {
  problems: { code: string }[];
  learners_total: number;
  learners_looked_at: number;
  deficiencies: number;
  gaps_in_evidence: number;
  nodes_total: number;
  nodes_listed: number;
  nodes: Array<{ node_id: string; title: string; with_deficiency: number; with_gap_in_evidence: number; bank_questions: number }>;
};

export type ThresholdsReport = {
  source: "DEFAULTS" | "VERSION";
  version_no: number | null;
  effective_from: string | null;
  parameters: {
    min_distinct_questions: number;
    min_distinct_days: number;
    independent_share_pct: number;
    verified_accuracy_pct: number;
    deficiency_accuracy_pct: number;
  };
};

export type CurriculumNode = { node_id: string; title: string; node_type: string };
type Stats = { answers: number; eligible: number; in_sample: number; eligible_accuracy_pct: number | null; in_sample_accuracy_pct: number | null };
export type DrillReport = {
  problems: { code: string }[];
  children: Array<CurriculumNode & { total: Stats }>;
  node: (CurriculumNode & { path: CurriculumNode[] }) | null;
  total: Stats;
  rows: Array<{ ledger_id: string; occurred_at: string; outcome: string; place: string; counted: boolean; shared: boolean }>;
};
type Evidence = { state: "INSUFFICIENT_EVIDENCE" | "DEVELOPING" | "VERIFIED"; distinct_questions: number; distinct_days: number };
type SufficiencyNode = CurriculumNode & {
  evidence: Evidence;
  coverage: { indicators: number; verified: number; developing: number; insufficient_evidence: number };
};
export type SufficiencyReport = {
  problems: { code: string }[];
  node: SufficiencyNode | null;
  children: SufficiencyNode[];
};
export type LearnerReport = { learner: string; drill: DrillReport; sufficiency: SufficiencyReport } | { notice: string };
