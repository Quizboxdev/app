"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { loadFlags } from "@/lib/api/core";
import { QBadge } from "@/components/league/QBadge";
import type { BadgeMaterial } from "@/lib/league/badges";

// A static explainer of the Q-Badge rules (plan sections 16 to 18 and Q_BADGE_DESIGN_CONTRACT.md). It reads no learner data and decides nothing.

const MATERIALS: Array<{ material: BadgeMaterial; name: string; where: string }> = [
  { material: "BRONZE", name: "Bronze Q", where: "Your class." },
  { material: "SILVER", name: "Silver Q", where: "Your school, among learners at the same level." },
  { material: "GOLD", name: "Gold Q", where: "One subject across the country. A regional badge also uses gold and always says “Regional”." },
  { material: "DIAMOND", name: "Diamond Q", where: "All subjects together, across the country, at your level." },
];

export const RANK_BANDS: Array<{ rank: number | null; ranks: string; colours: string; stage: string }> = [
  { rank: null, ranks: "No rank yet", colours: "No colours", stage: "Waiting for enough confirmed results" },
  { rank: 41, ranks: "41 and below", colours: "No colours", stage: "Q-Contender" },
  { rank: 35, ranks: "31 to 40", colours: "Red", stage: "Q-40 Challenger" },
  { rank: 25, ranks: "21 to 30", colours: "Red and yellow", stage: "Q-30 Achiever" },
  { rank: 15, ranks: "11 to 20", colours: "Red, yellow and green", stage: "Q-20 Excellence" },
  { rank: 7, ranks: "1 to 10", colours: "Red, yellow, green and blue", stage: "Q-Elite 10" },
];

const grid = { display: "grid", gap: "0.6rem", padding: 0, margin: 0 } as const;
const row = { display: "flex", gap: "1rem", alignItems: "center", listStyle: "none" } as const;

export function BadgeGuideContent() {
  return <div style={{ display: "grid", gap: "1.25rem" }}>
    <div className="qb-card">
      <strong style={{ display: "block", fontSize: "1.3rem" }}>Climb the ranks. Upgrade your Q.</strong>
      <p style={{ marginBottom: 0 }}>A Q-Badge has two parts. The <strong>Q in the middle</strong> shows where you competed. The <strong>colours around it</strong> show how high you ranked.</p>
    </div>

    <section aria-labelledby="guide-materials">
      <h2 id="guide-materials">The Q in the middle</h2>
      <ul style={grid}>{MATERIALS.map((m) => <li key={m.material} className="qb-card" style={row}>
        <QBadge material={m.material} size={48} label={m.name.split(" ")[0]} />
        <div><strong>{m.name}</strong><div className="qb-muted">{m.where}</div></div>
      </li>)}</ul>
      <p className="qb-muted">Each badge is earned on its own. Coming first in your class does not give you the school badge. You can hold several at once.</p>
    </section>

    <section aria-labelledby="guide-colours">
      <h2 id="guide-colours">The four colours</h2>
      <p>The colours light up in the same order every time: red, yellow, green, blue. More colours mean a higher rank.</p>
      <ul style={grid}>{RANK_BANDS.map((b) => <li key={b.ranks} className="qb-card" style={row} data-band={b.ranks}>
        <QBadge material="BRONZE" rank={b.rank} size={48} label={b.colours} />
        <div><strong>{b.ranks}</strong><div className="qb-muted">{b.stage}</div></div>
      </li>)}</ul>
    </section>

    <section aria-labelledby="guide-elite">
      <h2 id="guide-elite">The Elite 10</h2>
      <p>Ranks 1 to 10 light all four colours, and the badge records your exact rank. The top three also carry stars: three for 1st, two for 2nd, one for 3rd.</p>
      <ul style={{ ...grid, gridTemplateColumns: "repeat(3, minmax(0, 1fr))" }}>{[[1, "1st"], [2, "2nd"], [3, "3rd"]].map(([rank, name]) => <li key={name} className="qb-card" style={{ listStyle: "none", textAlign: "center" }}>
        <QBadge material="GOLD" rank={rank as number} size={48} label={name as string} />
      </li>)}</ul>
    </section>

    <section aria-labelledby="guide-earn">
      <h2 id="guide-earn">How a badge is earned</h2>
      <ul>
        <li>It is issued only after the term has ended and the ranking has been checked and confirmed.</li>
        <li>You need a rank from 1 to 40 in that ranking.</li>
        <li>Enough learners must be in the ranking, normally at least 10.</li>
        <li>A badge cannot be bought.</li>
        <li>If your rank changes later, a badge you earned before is still yours.</li>
      </ul>
    </section>

    <section aria-labelledby="guide-change">
      <h2 id="guide-change">Kept, replaced or withdrawn</h2>
      <ul>
        <li><strong>Kept:</strong> badges from past terms stay in your trophy cabinet, even if you move up a level or change school.</li>
        <li><strong>Replaced:</strong> when a corrected result takes the place of an earlier one, the old badge is marked “Replaced”.</li>
        <li><strong>Withdrawn:</strong> after a review, a badge can be taken back. It is marked “Withdrawn”.</li>
      </ul>
    </section>

    <section aria-labelledby="guide-parents">
      <h2 id="guide-parents">For parents and guardians</h2>
      <ul>
        <li>Read the rank together with the group size shown on the badge. 9th out of 12 is not the same achievement as 9th out of 20,000.</li>
        <li>Practice, growth and competition awards are labelled as such. They are not the same as a mastery ranking.</li>
        <li>Praise effort and understanding. A learner with no badge yet is not behind; rankings need enough confirmed results first.</li>
      </ul>
    </section>

    <p className="qb-muted">Badge artwork is still a design preview, and not every ranking is open yet.</p>
  </div>;
}

export type GuideMode = "learner" | "parent";
export const badgeGuideHref = (mode: GuideMode) => (mode === "parent" ? "/parent/badges-guide" : "/student/badges-guide");

/** Pure display: nothing at all unless the switch is on. */
export function BadgeGuideLinkView({ on, mode }: { on: boolean; mode: GuideMode }) {
  return on ? <p><Link className="qb-btn qb-btn-secondary" href={badgeGuideHref(mode)}>How Q-Badges work</Link></p> : null;
}

function useGuideSwitch(): boolean | null {
  const [on, setOn] = useState<boolean | null>(null);
  useEffect(() => {
    let alive = true;
    loadFlags().then((f) => { if (alive) setOn(f.league_badge_guide_v1 === true); }).catch(() => { if (alive) setOn(false); });
    return () => { alive = false; };
  }, []);
  return on;
}

export function BadgeGuideLink({ mode }: { mode: GuideMode }) {
  return <BadgeGuideLinkView on={useGuideSwitch() === true} mode={mode} />;
}

export function BadgeGuideView({ on }: { on: boolean | null }) {
  if (on === null) return <div className="qb-card" role="status">Loading the badge guide…</div>;
  if (!on) return <div className="qb-card" role="status"><strong>The badge guide is not switched on yet.</strong> It will appear here once QuizBox turns it on.</div>;
  return <BadgeGuideContent />;
}

export default function BadgeGuideScreen() {
  return <BadgeGuideView on={useGuideSwitch()} />;
}
