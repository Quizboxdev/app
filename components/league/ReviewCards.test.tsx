import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => ({ default: ({ children, href, className }: { children: React.ReactNode; href: string; className?: string }) => <a href={href} className={className}>{children}</a> }));
vi.mock("@/lib/supabase/client", () => ({ getSupabaseBrowserClient: () => ({}) }));

import { DryRunCard, MethodologyView } from "./ReviewCards";
import AdminLeagueScoringPage from "@/app/(app)/admin/league/scoring/page";
import type { DryRun } from "@/lib/api/league";
import { methodology } from "@/lib/league/methodology";

const noop = () => undefined;
const html = (el: React.ReactElement) => renderToStaticMarkup(el);
const periods = [{ id: "p1", academic_year: "2026/2027", term: 1, starts_on: "2026-09-01", ends_on: "2026-12-15" }];
const MATH = "00000000-0000-0000-0000-000000009300";
const run = (over: Partial<DryRun> = {}): DryRun => ({
  version_id: "v", version_no: 2, version_status: "APPROVED", writes_nothing: true, problems: [], learners_total: 120, learners_checked: 120, sampled: false,
  indices: { QMI: { learners: 120, official: 80, provisional: 40, refused: 0, counted_answers: 900, untimed_answers: 0, learners_with_untimed_answers: 0, eligible_rows: 950, not_eligible_rows: 50, missing_subject_counts: { [MATH]: 40 } } },
  would_store: { available: true, new: 100, revised: 0, unchanged: 20, not_stored: 0, needs_reason: false },
  blueprint: [{ subject_node_id: MATH, title: "Mathematics", weight: 100, topics: 4, required_questions: 8, reachable_questions: 8, can_reach_threshold: true }], ...over,
});

describe("the methodology view", () => {
  it("shows the title, the facts and every section with its heading, paragraphs and items", () => {
    const h = html(<MethodologyView doc={methodology({ parameters: { sample_cap: 8 }, subjects: [{ title: "Mathematics", weight: 100, topics: 4, quotaPerTopic: 2, remainder: 0 }], version: { versionNo: 1, status: "APPROVED", effectiveFrom: "2026-09-01", contentHash: "abc" } })} />);
    expect(h).toContain("How the Academic League scores"); expect(h).toContain("Version 1, approved"); expect(h).toContain("8 questions in each subject");
    for (const t of ["What the League measures", "Which answers count", "The sample and the blueprint", "How subject mastery is worked out", "The other indices", "Time and ties", "Records and corrections", "What is not settled"]) expect(h, t).toContain(t);
    expect(h).toContain("Mathematics: 100% of the score"); expect(h).toContain("no stored time counts as zero seconds");
  });
});

describe("the dry run card", () => {
  it("asks for a term, an optional earlier term and an optional number of learners, and offers nothing when there is no term", () => {
    const h = html(<DryRunCard periods={periods} busy={false} result={undefined} onRun={noop} />);
    expect(h).toContain("2026/2027, term 1"); expect(h).toContain("Earlier term (growth only)"); expect(h).toContain("Look at only this many learners"); expect(h).toContain("Run dry run"); expect(h).not.toContain("Dry run result");
    expect(html(<DryRunCard periods={[]} busy={false} result={undefined} onRun={noop} />)).toContain("Add a term on the setup page first");
    expect(html(<DryRunCard periods={periods} busy result={undefined} onRun={noop} />)).toMatch(/<button[^>]*disabled=""[^>]*>Run dry run/);
  });

  it("shows counts per index, what holds learners back by subject name, and that nothing was written", () => {
    const h = html(<DryRunCard periods={periods} busy={false} result={run()} onRun={noop} />);
    expect(h).toContain("Nothing was written"); expect(h).toContain("Mastery (QMI)"); expect(h).toContain("<td>80</td>"); expect(h).toContain("Mathematics (40)");
    expect(h).toContain("<strong>100</strong> new"); expect(h).toContain("<strong>20</strong> unchanged"); expect(h).toContain("Can the bank fill it?");
    expect(h).not.toContain("have no stored time"); expect(h).not.toContain("a sample");
  });

  it("says plainly when the counts are a sample, when answers have no time, and when a revision needs a reason", () => {
    const sampled = run({ sampled: true, learners_checked: 20, indices: { QMI: { learners: 20, official: 10, provisional: 10, refused: 0, counted_answers: 150, untimed_answers: 33 } }, would_store: { available: true, new: 0, revised: 4, unchanged: 16, not_stored: 0, needs_reason: true } });
    const h = html(<DryRunCard periods={periods} busy={false} result={sampled} onRun={noop} />);
    expect(h).toContain("Looked at 20 of 120 learners"); expect(h).toContain("so these counts are a sample"); expect(h).toContain("33 counted answers have no stored time"); expect(h).toContain("Revising needs a reason");
  });

  it("says why growth is held back, in words, and shows no 'not stored' figure for a draft", () => {
    const g = run({ version_status: "DRAFT", would_store: { available: false, reason: "VERSION_NOT_APPROVED" }, indices: { QGI: { learners: 5, official: 1, provisional: 2, refused: 2, reason_counts: { BASELINE_NOT_OFFICIAL: 2, LEVEL_NOT_COMPARABLE: 2 } } } });
    const h = html(<DryRunCard periods={periods} busy={false} result={g} onRun={noop} />);
    expect(h).toContain("Growth (QGI)"); expect(h).toContain("the earlier term has no official mastery yet (2)"); expect(h).toContain("the learner changed or mixed levels (2)");
    expect(h).toContain("only an approved version can produce them"); expect(h).not.toMatch(/\bBASELINE_NOT_OFFICIAL\b/);
  });

  it("explains a version that cannot be worked out, with no database code, and shows what still has to be fixed", () => {
    const bad = html(<DryRunCard periods={periods} busy={false} result={{ version_id: "v", version_status: "DRAFT", writes_nothing: true, problems: [{ code: "SAMPLE_CAP_RANGE" }, { code: "SOMETHING_NEW" }] }} onRun={noop} />);
    expect(bad).toContain("cannot be worked out as it stands"); expect(bad).toContain("The sample size must be a whole number from 1 to 100"); expect(bad).toContain("A setting needs attention (SOMETHING_NEW)");
    const todo = html(<DryRunCard periods={periods} busy={false} result={run({ content_problems: [{ code: "WEIGHTS_NOT_100" }] })} onRun={noop} />);
    expect(todo).toContain("Still to fix before this version can be approved"); expect(todo).toContain("The subject weights must add up to 100");
  });

  it("says so when no learner has evidence, and when the bank cannot fill a subject", () => {
    const empty = html(<DryRunCard periods={periods} busy={false} result={run({ learners_total: 0, learners_checked: 0, indices: {}, blueprint: [{ subject_node_id: MATH, title: "Science", weight: 100, topics: 2, required_questions: 8, reachable_questions: 0, can_reach_threshold: false }] })} onRun={noop} />);
    expect(empty).toContain("No learner has evidence in this term"); expect(empty).toMatch(/<td><strong>No<\/strong><\/td>/);
  });
});

describe("the scoring page", () => {
  it("loads first, with nothing shown about scoring until the markets are known", () => {
    const h = html(<AdminLeagueScoringPage />);
    expect(h).toContain("Academic League scoring"); expect(h).toContain("Loading"); expect(h).not.toContain("Scoring dry run");
  });
});
