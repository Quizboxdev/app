import { renderToStaticMarkup } from "react-dom/server";
import { existsSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => ({ default: ({ children, href, className }: { children: React.ReactNode; href: string; className?: string }) => <a href={href} className={className}>{children}</a> }));
vi.mock("@/lib/api/core", () => ({ loadFlags: () => Promise.resolve({}) }));

import { OnboardingLinkView, OnboardingSteps, OnboardingView, STEPS } from "./Onboarding";
import LeagueStartPage from "@/app/(app)/student/league-start/page";
import { DEFAULT_FLAGS } from "@/lib/core/config";

const html = (el: React.ReactElement) => renderToStaticMarkup(el);
const noop = () => undefined;

describe("League onboarding", () => {
  it("is off by default and shows nothing of the tour or its link until switched on", () => {
    expect(DEFAULT_FLAGS.league_onboarding_v1).toBe(false);
    expect(html(<OnboardingLinkView on={false} />)).toBe("");
    expect(html(<OnboardingView on={false} />)).toContain("not switched on");
    const page = html(<LeagueStartPage />);
    expect(page).toContain("Loading"); expect(page).not.toContain("Step 1 of");
  });

  it("has the six steps of the plan, one at a time, with back and next", () => {
    expect(STEPS).toHaveLength(6);
    const first = html(<OnboardingSteps step={0} onStep={noop} />);
    expect(first).toContain("Step 1 of 6"); expect(first).toContain("Welcome to the QuizBox Academic League");
    expect(first).toMatch(/<button[^>]*disabled=""[^>]*>Back</); expect(first).toContain(">Next<");
    const last = html(<OnboardingSteps step={5} onStep={noop} />);
    expect(last).toContain("Step 6 of 6"); expect(last).not.toContain(">Next<");
    expect(html(<OnboardingSteps step={99} onStep={noop} />)).toContain("Step 6 of 6");
  });

  it("links only to pages that exist", () => {
    for (const step of STEPS) for (const link of step.links ?? []) expect(existsSync(`app/(app)${link.href}/page.tsx`), link.href).toBe(true);
  });
});
