"use client";

import { useEffect, useState } from "react";
import { loadFlags } from "@/lib/api/core";
import { hallOfFame, specialMine, type FameEntry, type SpecialMine } from "@/lib/api/league";
import { dateText, scopeText } from "@/lib/league/trophies";
import "@/components/league/design/league.css";

// The Hall of Fame and special achievements. The database chooses who appears and how they are named.
export function HallOfFame({ entries }: { entries: FameEntry[] }) {
  return (
    <section id="hall-of-fame" className="lg-darkbox">
      <h2>Hall of Fame</h2>
      <p style={{ margin: 0 }}>Finalised, verified title holders by term. Consent is required before a learner&rsquo;s name appears; initials are used for minors.</p>
      {entries.length === 0 ? <p style={{ margin: 0 }}>No finished term has title holders to show yet.</p> : (
        <ul className="lg-fame">
          {entries.map((e, i) => (
            <li key={`${e.academic_year}-${e.term}-${e.badge}-${e.who}-${i}`}>
              <span className="lg-fame-term">{e.academic_year} · TERM {e.term}</span>
              <strong>{e.who}</strong>
              <span>{e.badge} · rank {e.rank} of {e.cohort} · {scopeText(e.scope)} · {e.level_code}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function SpecialAchievements({ mine }: { mine: SpecialMine }) {
  return (
    <section className="qb-card" aria-labelledby="special-achievements">
      <h2 id="special-achievements">Special achievements</h2>
      <ul className="lg-list">
        {mine.earned.map((a) => (
          <li key={`${a.code}-${a.awarded_on}`} data-special="earned"><strong>★ {a.label}</strong> · {a.description} <span className="qb-muted">Earned {dateText(a.awarded_on)}{a.academic_year ? ` · ${a.academic_year} term ${a.term}` : ""}</span></li>
        ))}
        {mine.locked.map((a) => <li key={a.code} data-special="locked" className="qb-muted"><strong>{a.label}</strong> (not yet earned) · {a.description}</li>)}
      </ul>
      {mine.earned.length === 0 && mine.locked.length === 0 && <p className="qb-muted">No special achievement is open yet.</p>}
    </section>
  );
}

export type HonoursData = { fame: FameEntry[] | null; special: SpecialMine | null };

/** Asks only for what is switched on. A failure never hides the rest of the page. */
export function useHonours(learner: string): HonoursData {
  const [data, setData] = useState<HonoursData>({ fame: null, special: null });
  useEffect(() => {
    let alive = true;
    setData({ fame: null, special: null });
    if (!learner) return;
    void loadFlags().then(async (flags) => {
      const [fame, special] = await Promise.all([
        flags.league_hall_of_fame_v1 === true ? hallOfFame().catch(() => null) : null,
        flags.league_special_awards_v1 === true ? specialMine(learner).catch(() => null) : null,
      ]);
      if (alive) setData({ fame, special });
    }).catch(() => undefined);
    return () => { alive = false; };
  }, [learner]);
  return data;
}
