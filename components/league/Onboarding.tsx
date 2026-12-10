"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { loadFlags } from "@/lib/api/core";
import { QBadge } from "@/components/league/QBadge";

// The six-screen introduction of plan section 18.1. Fixed text: it reads no learner data, saves nothing and decides nothing.
// Where a step is about the learner's own figures it links to the page that already shows them. No animation.

type StepLink = { href: string; label: string };
export type Step = { title: string; body: string[]; art?: React.ReactNode; links?: StepLink[] };

const row = { display: "flex", gap: "0.75rem", flexWrap: "wrap" } as const;

export const STEPS: Step[] = [
  { title: "Welcome to the QuizBox Academic League", body: ["The League follows how well you understand your subjects, term by term.", "Everyone starts somewhere. What counts is learning more than you knew before."] },
  { title: "Bronze, Silver, Gold and Diamond", body: ["The Q in the middle of a badge shows where you competed: Bronze for your class, Silver for your school, Gold for a region or a subject, Diamond for the whole country.", "Each one is earned on its own."],
    art: <div style={row}>{(["BRONZE", "SILVER", "GOLD", "DIAMOND"] as const).map((m) => <QBadge key={m} material={m} size={48} label={m[0] + m.slice(1).toLowerCase()} />)}</div> },
  { title: "Unlock your four colours", body: ["The colours light up in order: red for ranks 31 to 40, then yellow, green and blue.", "All four colours mean you are in the Elite 10."],
    art: <div style={row}>{[[35, "Red"], [25, "Yellow"], [15, "Green"], [7, "Blue"]].map(([rank, name]) => <QBadge key={name} material="BRONZE" rank={rank as number} size={48} label={name as string} />)}</div> },
  { title: "See how you are doing", body: ["Your results show what you have already mastered and what to practise next."], links: [{ href: "/student/results", label: "Open my progress" }] },
  { title: "Find your next milestone", body: ["A badge is given only after a term has ended and the ranking has been checked. Your trophy cabinet keeps every badge you earn."], links: [{ href: "/student/trophies", label: "Open my trophy cabinet" }] },
  { title: "Start learning", body: ["Practise a little and often, and rest when you need to. A badge is never something you can buy."], links: [{ href: "/practise", label: "Start practising" }] },
];

export function OnboardingSteps({ step, onStep }: { step: number; onStep: (n: number) => void }) {
  const at = Math.min(Math.max(step, 0), STEPS.length - 1), s = STEPS[at];
  return (
    <section className="qb-card" aria-labelledby="lg-step">
      <p className="qb-muted" role="status">Step {at + 1} of {STEPS.length}</p>
      <h2 id="lg-step">{s.title}</h2>
      {s.art}
      {s.body.map((p) => <p key={p}>{p}</p>)}
      {s.links && <div style={row}>{s.links.map((l) => <Link key={l.href} className="qb-btn qb-btn-secondary" href={l.href}>{l.label}</Link>)}</div>}
      <div style={{ ...row, marginTop: "1rem" }}>
        <button type="button" className="qb-btn qb-btn-secondary" disabled={at === 0} onClick={() => onStep(at - 1)}>Back</button>
        {at < STEPS.length - 1 && <button type="button" className="qb-btn" onClick={() => onStep(at + 1)}>Next</button>}
      </div>
    </section>
  );
}

function useOnboardingSwitch(): boolean | null {
  const [on, setOn] = useState<boolean | null>(null);
  useEffect(() => {
    let alive = true;
    loadFlags().then((f) => { if (alive) setOn(f.league_onboarding_v1 === true); }).catch(() => { if (alive) setOn(false); });
    return () => { alive = false; };
  }, []);
  return on;
}

/** Pure display: nothing at all unless the switch is on. */
export function OnboardingLinkView({ on }: { on: boolean }) {
  return on ? <p><Link className="qb-btn qb-btn-secondary" href="/student/league-start">New to the League? Take the short tour</Link></p> : null;
}
export function OnboardingLink() {
  return <OnboardingLinkView on={useOnboardingSwitch() === true} />;
}

export function OnboardingView({ on }: { on: boolean | null }) {
  const [step, setStep] = useState(0);
  if (on === null) return <div className="qb-card" role="status">Loading…</div>;
  if (!on) return <div className="qb-card" role="status"><strong>The League tour is not switched on yet.</strong> It will appear here once QuizBox turns it on.</div>;
  return <OnboardingSteps step={step} onStep={setStep} />;
}
export default function OnboardingScreen() {
  return <OnboardingView on={useOnboardingSwitch()} />;
}
