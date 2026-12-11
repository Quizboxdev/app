"use client";

import { useEffect, useState, type ReactNode } from "react";
import { Lato } from "next/font/google";
import { loadFlags } from "@/lib/api/core";
import { LeagueDesignContext } from "./context";
import "./league.css";

const lato = Lato({ subsets: ["latin"], weight: ["400", "700", "900"], variable: "--lg-font", display: "swap" });
// Remembered so that moving between League pages does not draw each one twice.
let known = false;

/**
 * Wraps a League page. With flags.league_design_v1 off (or unreadable) it adds nothing at all, so the page is exactly
 * what it was. With it on, the page takes the supplied prototype's look: dark for the learner's league, light for dashboards.
 */
export default function LeagueDesign({ tone, eyebrow, always = false, children }: { tone: "dark" | "light"; eyebrow: string; always?: boolean; children: ReactNode }) {
  // `always` is for screens that are new with the prototype and so have no earlier look to keep.
  const [flagged, setOn] = useState(known);
  const on = always || flagged;
  useEffect(() => {
    let alive = true;
    void loadFlags().then((flags) => { known = flags.league_design_v1 === true; if (alive) setOn(known); }).catch(() => { /* the classic look stays */ });
    return () => { alive = false; };
  }, []);
  if (!on) return <>{children}</>;
  return (
    <LeagueDesignContext.Provider value>
      <div className={`lg lg-${tone} ${lato.variable}`}>
        <div className="lg-eyebrow">{eyebrow}</div>
        {children}
      </div>
    </LeagueDesignContext.Provider>
  );
}
