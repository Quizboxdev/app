import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => ({ default: ({ children, href, className }: { children: React.ReactNode; href: string; className?: string }) => <a href={href} className={className}>{children}</a> }));
vi.mock("@/lib/supabase/client", () => ({ getSupabaseBrowserClient: () => ({}) }));

import { ImpactCard, RunCard } from "./ResultsConsole";
import AdminLeagueResultsPage from "@/app/(app)/admin/league/results/page";
import type { ResultsRun } from "@/lib/api/league";
import { DEFAULT_FLAGS } from "@/lib/core/config";
import { leagueMessage } from "@/lib/league/text";

const html = (el: React.ReactElement) => renderToStaticMarkup(el);
const noop = () => undefined;
const run = (over: Partial<ResultsRun> = {}): ResultsRun => ({ version_id: "v", period_id: "p", market: "Ghana", policy: "League policy", version_no: 1, academic_year: "2025/2026", term: 1, finished: true, learners: 12, learners_with_results: 0, last_worked_out: null, ...over });

describe("results console screen", () => {
  it("ships off and draws no controls before data loads", () => {
    expect(DEFAULT_FLAGS.league_results_console_v1).toBe(false);
    const h = html(<AdminLeagueResultsPage />);
    expect(h).toContain("Loading"); expect(h).not.toContain("<button");
  });

  it("asks for a reason only when working out again, and says when a term is still open", () => {
    const first = html(<RunCard run={run()} busy={false} onWorkOut={noop} />);
    expect(first).toContain("Work out results"); expect(first).not.toContain("<input"); expect(first).not.toMatch(/<button[^>]*disabled/);
    const again = html(<RunCard run={run({ learners_with_results: 12, finished: false })} busy={false} onWorkOut={noop} />);
    expect(again).toMatch(/<button[^>]*disabled=""[^>]*>Work out again</); expect(again).toContain("has not finished");
  });

  it("needs a reason and a confirmation before withdrawing, and offers nothing when there is nothing to withdraw", () => {
    const impact = { answers: 5, to_withdraw: 5, learners: 4, terms: [{ period_id: "p", academic_year: "2025/2026", term: 1, answers: 5 }] };
    const h = html(<ImpactCard impact={impact} busy={false} onWithdraw={noop} />);
    expect(h).toContain("5 answers by 4 learners"); expect(h).toContain("Nobody is credited"); expect(h).toMatch(/<button[^>]*disabled=""[^>]*>Withdraw question</);
    for (const none of [{ answers: 0, to_withdraw: 0 }, { answers: 5, to_withdraw: 0 }]) expect(html(<ImpactCard impact={{ ...impact, ...none }} busy={false} onWithdraw={noop} />)).not.toContain("<button");
  });

  it("explains the refusals", () => {
    for (const code of ["LG_QUESTION_REASON_REQUIRED", "LG_QUESTION_IMPACT_CHANGED", "LG_POLICY_NOT_APPROVED", "LG_REASON_REQUIRED", "LG_POLICY_INVALID"]) expect(leagueMessage(code), code).not.toBe("That did not work. Please try again.");
  });
});
