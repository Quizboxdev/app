import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => ({ default: ({ children, href, className }: { children: React.ReactNode; href: string; className?: string }) => <a href={href} className={className}>{children}</a> }));
vi.mock("@/lib/supabase/client", () => ({ getSupabaseBrowserClient: () => ({}) }));

import ReviewRequestsScreen, { RequestList, ReviewView } from "./ReviewRequests";
import { DisputeCard, QueueCounts, QueueTables, TrailTable, type QueueActions } from "./IntegrityCards";
import StudentReviewPage from "@/app/(app)/student/review/page";
import ParentReviewPage from "@/app/(app)/parent/review/page";
import AdminLeagueIntegrityPage from "@/app/(app)/admin/league/integrity/page";
import { actionText, subjectText } from "@/lib/league/review";
import { leagueMessage } from "@/lib/league/text";
import type { IntegrityDispute, IntegrityQueue, ReviewRequests, ReviewTargets } from "@/lib/api/league";

const html = (el: React.ReactElement) => renderToStaticMarkup(el);
const nothing = () => {};
const period = { academic_year: "2025/2026", term: 1 };
const targets: ReviewTargets = { authorized: true, targets: [{ target_type: "RESULT", target_id: "r1", subject: { index: "QMI", label: null, period } }, { target_type: "BADGE", target_id: "b1", subject: { index: null, label: "Bronze Q-Badge", period: null } }] };
const requests: ReviewRequests = { authorized: true, requests: [{ dispute_id: "d1", target_type: "RESULT", subject: { index: "QMI", label: null, period }, opened_as: "GUARDIAN", opened_at: "2026-12-01T10:00:00Z", statement: "The figure looks too low.", status: "UPHELD", message: "We corrected it.", decided_at: "2026-12-03T10:00:00Z" }] };
const queue: IntegrityQueue = {
  counts: { evidence: 1, results: 1, holds: 1, disputes: 1 },
  evidence: [{ ledger_id: "e1", learner_user_id: "u1", learner_name: "Ama Mensah", source: "ASSIGNMENT", occurred_at: "2026-11-01T10:00:00Z", outcome: "CORRECT", eligibility: "PENDING", reason: "very fast", flagged_at: "2026-11-02T10:00:00Z" }],
  results: [{ result_id: "r1", learner_user_id: "u2", learner_name: null, index: "QCI", period, reason: "odd pattern", flagged_at: "2026-11-02T10:00:00Z" }],
  holds: [{ hold_id: "h1", kind: "LEARNER", learner_user_id: "u1", learner_name: "Ama Mensah", index: null, period: null, result_id: null, award_id: null, reason: "checking accounts", placed_at: "2026-11-02T10:00:00Z" }],
  disputes: [{ dispute_id: "d1", learner_user_id: "u1", learner_name: "Ama Mensah", opened_as: "LEARNER", target_type: "BADGE", subject: { index: null, label: "Bronze Q-Badge", period }, opened_at: "2026-11-02T10:00:00Z" }],
};
const dispute: IntegrityDispute = { ...queue.disputes[0], statement: "I should still have this badge.", status: "REJECTED", active_holds: 1, facts: { award_id: "a1", credential_id: "QB-1", rank: 2, revocation_reason: null }, decisions: [{ outcome: "REJECTED", reason: "checked the log twice", learner_message: null, decided_by: "x", decided_at: "2026-11-03T10:00:00Z" }] };
const actions: QueueActions = { onEvidence: nothing, onResult: nothing, onHold: nothing, onRelease: nothing, onOpen: nothing };

describe("asking for a review", () => {
  it("offers the learner's results and badges by name, and shows each request with its status and message", () => {
    const h = html(<ReviewView targets={targets} requests={requests} busy={false} onAsk={nothing} />);
    expect(h).toContain("Overall mastery · 2025/2026 · Term 1"); expect(h).toContain("Bronze Q-Badge · Not tied to a term");
    expect(h).toContain('data-review-status="UPHELD"'); expect(h).toContain("Agreed"); expect(h).toContain("We corrected it."); expect(h).toContain("by a parent or guardian");
    expect(h).toMatch(/minLength="10"/i); expect(h).not.toMatch(/internal|hold|flag/i);
  });
  it("says so when there is nothing to ask about or nothing asked", () => {
    expect(html(<ReviewView targets={{ authorized: true, targets: [] }} requests={{ authorized: true, requests: [] }} busy={false} onAsk={nothing} />)).toContain("nothing to ask about yet");
    expect(html(<RequestList requests={[]} />)).toContain("No review has been asked for");
  });
  it("shows no form and no data to someone who is not allowed", () => {
    const h = html(<ReviewView targets={{ authorized: false, targets: [] }} requests={{ authorized: false, requests: [] }} busy={false} onAsk={nothing} />);
    expect(h).toContain("not available to you"); expect(h).not.toContain("<form");
  });
  it("renders both pages before anything loads", () => {
    for (const page of [<StudentReviewPage key="s" />, <ParentReviewPage key="p" />]) expect(html(page)).toContain("Ask for a review");
    expect(html(<ReviewRequestsScreen mode="learner" />)).toContain("Loading");
  });
});

describe("the administrator queue", () => {
  it("shows counts, each kind of item and its actions", () => {
    const h = html(<><QueueCounts counts={queue.counts} /><QueueTables queue={queue} busy={false} actions={actions} /></>);
    for (const text of ["Review requests waiting", "Flagged answers", "Flagged results", "Active holds", "Ama Mensah", "very fast", "odd pattern", "Competition figure", "Everything", "Exclude", "Confirm concern", "Release"]) expect(h).toContain(text);
    expect(h).toContain("does not take back what is already issued or public");
  });
  it("shows a request with its facts, history and a decision form that keeps the internal reason apart from the message", () => {
    const h = html(<DisputeCard dispute={dispute} busy={false} onDecide={nothing} onHold={nothing} onClose={nothing} />);
    expect(h).toContain("I should still have this badge."); expect(h).toContain("QB-1"); expect(h).toContain("checked the log twice");
    expect(h).toContain("Reason (administrators only)"); expect(h).toContain("Message for the learner and guardian"); expect(h).toContain("changes no result, badge or hold");
    expect(h).not.toContain("Why revoked");
  });
  it("shows the trail in plain words and renders the page before it loads", () => {
    expect(html(<TrailTable trail={[{ seq: 1, at: "2026-11-02T10:00:00Z", actor_user_id: "x", action: "HOLD_PLACED", learner_user_id: "u1", ref_type: "hold", ref_id: "h1", details: { reason: "checking accounts" } }]} />)).toContain("Hold placed");
    expect(html(<TrailTable trail={[]} />)).toContain("Nothing recorded yet");
    expect(html(<AdminLeagueIntegrityPage />)).toContain("Integrity review");
  });
});

describe("words and switches", () => {
  it("writes subjects, actions and database refusals in plain words", () => {
    expect(subjectText("RESULT", null)).toBe("Result · Not tied to a term");
    expect(actionText("SOMETHING_NEW")).toBe("something new");
    expect(leagueMessage("error: LG_HELD")).toContain("hold is in place");
    expect(leagueMessage("error: LG_DISPUTE_OPEN")).toContain("already waiting");
  });
  it("keeps every way in behind the switch", () => {
    const read = (p: string) => readFileSync(p, "utf8");
    const shell = read("components/AppShell.tsx");
    expect(shell.match(/when\(reviewOn, \[\["\/(parent|student)\/review"/g)).toHaveLength(2);
    expect(shell).toContain("setReviewOn(f.league_integrity_v1 === true)");
    expect(read("app/(app)/admin/league/page.tsx")).toContain('flags?.league_integrity_v1 ? <p><Link className="qb-link" href="/admin/league/integrity">');
    expect(read("components/league/ReviewRequests.tsx")).toContain("flags.league_integrity_v1 !== true");
  });
});
