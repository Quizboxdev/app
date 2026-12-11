// Arranges what the database already decided into the prototype's insights layout. It works out no score and no rank:
// the only thing it adds is the word for a mastery band, using the supplied design's bands.
import type { LeagueDashboard, PassportActivity, PassportMastery } from "@/lib/api/league";

export type Band = { label: string; ink: string; tint: string; fill: string };
const BANDS: Array<[number, Band]> = [
  [80, { label: "Strong", ink: "#0E5C38", tint: "#CDEBDA", fill: "#0E7C4A" }],
  [68, { label: "Proficient", ink: "#0B5F5B", tint: "#D3EFEC", fill: "#0B7A75" }],
  [54, { label: "Developing", ink: "#6B4600", tint: "#FCEBC0", fill: "#B77900" }],
  [40, { label: "Needs improvement", ink: "#8A2F05", tint: "#FADBC8", fill: "#D9560B" }],
  [0, { label: "Priority support", ink: "#8E1B12", tint: "#F8D0CC", fill: "#C23A2B" }],
];
const NO_EVIDENCE: Band = { label: "Not enough evidence", ink: "#4A5468", tint: "#E8ECF3", fill: "#8C97AC" };
export const PROFICIENT = 68;
export const bandFor = (value: number | null): Band => (value === null ? NO_EVIDENCE : BANDS.find(([min]) => value >= min)![1]);

const record = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const str = (v: unknown) => (typeof v === "string" && v.trim() ? v : null);
export const round = (v: number) => Math.round(v * 10) / 10;

export type InsightSubject = { title: string; mastery: number | null; official: boolean; accuracy: number | null; counted: number | null; required: number | null };
export type InsightModel = {
  qmi: { value: number | null; official: boolean };
  term: { answered: number | null; accuracy: number | null; unique: number | null; activeDays: number | null };
  subjects: InsightSubject[];
  focus: InsightSubject[];
  trend: Array<{ label: string; value: number }>;
  activity: Array<{ stream: string; answered: number; accuracy: number | null; days: number }>;
};

const STREAMS: Record<string, string> = { PRACTICE: "Practice", ASSIGNMENT: "Assignments", COMPETITION: "Competitions", MOCK: "Mock exams" };

export function insightModel(dashboard: LeagueDashboard, history: PassportMastery | null, activity: PassportActivity | null): InsightModel {
  const mastery = record(dashboard.mastery);
  const qmi = record(mastery.qmi);
  const overall = record(record(dashboard.metrics).overall);
  const subjects: InsightSubject[] = (Array.isArray(mastery.subjects) ? mastery.subjects : []).map((raw, i) => {
    const s = record(raw);
    const official = str(s.status) === "OFFICIAL";
    return { title: str(s.title) ?? str(s.subject) ?? `Subject ${i + 1}`, mastery: official ? num(s.mastery) : null, official, accuracy: num(s.accuracy_pct), counted: num(s.counted_questions) ?? num(s.counted), required: num(s.required_questions) };
  }).sort((a, b) => (b.mastery ?? -1) - (a.mastery ?? -1));
  // Needing attention: official subjects under the proficiency line, weakest first.
  const focus = subjects.filter((s) => s.mastery !== null && s.mastery < PROFICIENT).reverse();
  const term = (p: { academic_year: string; term: number }) => `${p.academic_year} T${p.term}`;
  const trend = (history?.authorized ? history.periods : [])
    .map((p) => ({ order: `${p.period.academic_year}-${p.period.term}`, label: term(p.period), value: p.qmi.value }))
    .sort((a, b) => a.order.localeCompare(b.order)).slice(-6).map(({ label, value }) => ({ label, value }));
  const shown = dashboard.period;
  const periods = activity?.authorized ? activity.periods : [];
  const current = periods.find((p) => p.period && shown && p.period.academic_year === shown.academic_year && p.period.term === shown.term);
  return {
    qmi: { value: str(qmi.status) === "OFFICIAL" ? num(qmi.value) : null, official: str(qmi.status) === "OFFICIAL" },
    term: { answered: num(overall.answered), accuracy: num(overall.accuracy_pct), unique: num(overall.unique_questions_answered), activeDays: num(overall.active_days) },
    subjects, focus, trend,
    activity: (current?.streams ?? []).map((s) => ({ stream: STREAMS[s.stream] ?? s.stream, answered: s.answered, accuracy: s.accuracy_pct, days: s.active_days })),
  };
}
