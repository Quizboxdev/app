"use client";

import Link from "next/link";
import { useState } from "react";
import type { AcademicPassport, LeagueMilestones, Trophy, TrophyCabinet, TrophyState } from "@/lib/api/league";
import { dateText, periodText, rankText, scopeText } from "@/lib/league/trophies";
import { BADGE_STATE_TEXT, badgeProgressText, milestoneText } from "@/lib/league/milestones";
import { ProtoBadge, type ProtoBadgeState } from "@/components/league/design/ProtoBadge";
import { HallOfFame, SpecialAchievements, type HonoursData } from "@/components/league/Honours";

// The trophy cabinet as laid out in the supplied prototype (artboard "Cabinet").
const STATE: Record<TrophyState, { chip: string; fill: string; badge: ProtoBadgeState }> = {
  ACTIVE: { chip: "Current", fill: "#1783E8", badge: "finalised" },
  ARCHIVED: { chip: "Finalised", fill: "#0E7C4A", badge: "finalised" },
  SUPERSEDED: { chip: "Replaced", fill: "#6B7A99", badge: "superseded" },
  REVOKED: { chip: "Withdrawn", fill: "#C23A2B", badge: "revoked" },
};
type Filter = "all" | "earned" | "toearn" | "withdrawn";
const FILTERS: Array<[Filter, string]> = [["all", "All"], ["earned", "Earned"], ["toearn", "To earn"], ["withdrawn", "Replaced or withdrawn"]];
const stands = (t: Trophy) => t.state === "ACTIVE" || t.state === "ARCHIVED";

export default function CabinetDesign({ cabinet, who, progress, passport, honours, mode, certificates, sharing }: {
  cabinet: TrophyCabinet; who: string; progress: LeagueMilestones | null; passport: AcademicPassport | null; honours: HonoursData;
  mode: "learner" | "parent"; certificates: boolean; sharing: boolean;
}) {
  const [filter, setFilter] = useState<Filter>("all");
  const [chosen, setChosen] = useState("");
  const base = mode === "learner" ? "/student" : "/parent";
  const trophies = cabinet.trophies.filter((t) => (filter === "all" ? true : filter === "earned" ? stands(t) : filter === "withdrawn" ? !stands(t) : false));
  const toEarn = filter === "all" || filter === "toearn" ? (progress?.authorized ? progress.badges.filter((b) => b.state !== "EARNED") : []) : [];
  const selected = trophies.find((t) => t.id === chosen) ?? trophies[0] ?? null;
  const timeline = [
    ...cabinet.trophies.filter(stands).map((t) => ({ at: t.awarded_at, when: periodText(t.period), text: `${t.label} · ${rankText(t)}` })),
    ...(passport?.authorized ? passport.levels.map((l) => ({ at: l.valid_from, when: dateText(l.valid_from), text: `Level ${l.level_code}${l.school ? ` at ${l.school}` : ""}` })) : []),
  ].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 12);

  return (
    <>
      <nav className="lg-pills" aria-label="Sections">
        <a className="lg-pill" href="#trophy-cabinet">Trophy cabinet</a>
        <a className="lg-pill" href="#academic-passport">Academic passport</a>
        {honours.fame ? <a className="lg-pill" href="#hall-of-fame">Hall of Fame</a> : null}
      </nav>
      <div className="lg-cabinet" id="trophy-cabinet">
        <div className="lg-cabinet-main">
          <div className="lg-pills" role="group" aria-label="Filter badges">
            {FILTERS.map(([id, label]) => <button key={id} type="button" className="lg-pill" aria-pressed={filter === id} onClick={() => setFilter(id)}>{label}</button>)}
          </div>
          {trophies.length === 0 && toEarn.length === 0 ? <p className="qb-card" role="status">{cabinet.trophies.length === 0 ? `${who} will see badges here once a term’s rankings are confirmed and badges are issued.` : "No badge matches this filter."}</p> : null}
          <ul className="lg-badge-grid">
            {trophies.map((t) => (
              <li key={t.id} data-trophy-state={t.state}>
                <button type="button" className="lg-badge-card" aria-pressed={selected?.id === t.id} onClick={() => setChosen(t.id)}>
                  <ProtoBadge material={t.material} rank={t.rank} state={STATE[t.state].badge} size={92} label={`${t.label}, ${rankText(t)}`} />
                  <span className="lg-badge-title">{t.label}</span>
                  <span className="lg-badge-line">{scopeText(t.scope)} · {periodText(t.period)}</span>
                  <span className="lg-chip" style={{ background: STATE[t.state].fill }}>{STATE[t.state].chip}</span>
                </button>
              </li>
            ))}
            {toEarn.map((b) => (
              <li key={b.definition_key} data-badge-progress={b.state}>
                <div className="lg-aside" style={{ alignItems: "center", textAlign: "center", padding: "16px 12px", gap: 6, height: "100%", maxWidth: "none" }}>
                  <ProtoBadge material={b.material} rank={b.best_rank} state="locked" size={92} label={`${b.label}, ${BADGE_STATE_TEXT[b.state]}`} />
                  <span className="lg-badge-title">{b.label}</span>
                  <span className="lg-badge-line">{badgeProgressText(b)}</span>
                  <span className="lg-chip" style={{ background: b.state === "ACHIEVABLE" ? "#1B64C2" : "#566075" }}>{BADGE_STATE_TEXT[b.state]}</span>
                </div>
              </li>
            ))}
          </ul>
        </div>
        {selected ? (
          <aside className="lg-aside" aria-label="Badge details">
            <span style={{ fontSize: 13, fontWeight: 900, letterSpacing: 1.2, color: "#8CC4FF" }}>{stands(selected) ? "EARNED BADGE" : STATE[selected.state].chip.toUpperCase()}</span>
            <h2 style={{ margin: 0, fontSize: 22, color: "#F2F5FA" }}>{selected.label}</h2>
            <ul className="lg-facts">
              {([["Category", scopeText(selected.scope)], ["Subject", selected.subject_code ?? "All subjects"], ["Rank", `${selected.rank} of ${selected.eligible_cohort}`], ["Status", STATE[selected.state].chip], ["Verification", selected.credential_id], ["Term", periodText(selected.period)], ["Finalised", dateText(selected.awarded_at) || "—"]] as const)
                .map(([k, v]) => <li key={k}><span>{k}</span><strong>{v}</strong></li>)}
            </ul>
            {sharing && stands(selected) ? <Link className="qb-btn lg-btn" style={{ display: "flex", alignItems: "center", justifyContent: "center", textDecoration: "none" }} href={`${base}/badge-sharing`}>Share verification link</Link> : null}
            {certificates && stands(selected) ? <Link className="qb-btn qb-btn-secondary lg-btn" style={{ display: "flex", alignItems: "center", justifyContent: "center", textDecoration: "none", color: "#F2F5FA" }} href={`${base}/certificate?award=${selected.id}`}>Download certificate</Link> : null}
            <p className="lg-badge-line" style={{ margin: 0 }}>Shared pages show only the badge, the claim, level, subject, term and cohort size. No private learner data.</p>
          </aside>
        ) : null}
      </div>
      {progress?.authorized && progress.milestones.length > 0 ? (
        <section className="qb-card"><h2>Next milestones</h2>
          <ol className="lg-list">{progress.milestones.slice(0, 5).map((m, i) => { const text = milestoneText(m); return <li key={`${m.code}-${i}`} data-milestone={m.code}><strong>{text.title}</strong> {text.help ? <span className="qb-muted">{text.help}</span> : null}</li>; })}</ol>
        </section>
      ) : null}
      {honours.special ? <SpecialAchievements mine={honours.special} /> : null}
      <section className="lg-passport" id="academic-passport">
        <h2>Academic passport timeline</h2>
        {timeline.length === 0 ? <p style={{ margin: 0 }}>Nothing is on the timeline yet.</p> : (
          <ol className="lg-list lg-timeline">{timeline.map((row, i) => <li key={`${row.at}-${i}`}><span className="lg-when">{row.when}</span><span className="lg-dot" aria-hidden="true" /><span>{row.text}</span></li>)}</ol>
        )}
        <Link href={`${base}/passport`}>Open the full passport</Link>
      </section>
      {honours.fame ? <HallOfFame entries={honours.fame} /> : null}
    </>
  );
}
