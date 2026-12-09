"use client";

import { useCallback, useEffect, useState } from "react";
import { Award, CalendarDays, LockKeyhole, RefreshCw, Sparkles } from "lucide-react";
import { bootstrapUser } from "@/lib/auth";
import { trophyCabinet, type Trophy, type TrophyCabinet as TrophyCabinetData, type TrophyState } from "@/lib/api/league";
import { formatDate } from "@/lib/format";
import { QbEmptyState, QbPill, QbSectionTitle } from "@/components/ui/QbPrimitives";

const stateLabel: Record<TrophyState, string> = {
  ACTIVE: "Active title",
  ARCHIVED: "Archived",
  REVOKED: "Revoked",
  SUPERSEDED: "Superseded",
};

const stateTone: Record<TrophyState, "success" | "neutral" | "danger" | "warning"> = {
  ACTIVE: "success",
  ARCHIVED: "neutral",
  REVOKED: "danger",
  SUPERSEDED: "warning",
};

const titleFor = (trophy: Trophy) => [trophy.label, trophy.scope, trophy.level_code].filter(Boolean).join(" · ");

export function TrophyCollection({ cabinet }: { cabinet: TrophyCabinetData }) {
  const active = cabinet.trophies.filter((trophy) => trophy.state === "ACTIVE");
  const history = cabinet.trophies.filter((trophy) => trophy.state !== "ACTIVE");

  if (!cabinet.trophies.length) {
    return <QbEmptyState title="Your trophy cabinet is ready" description="Official badges and championship honours will appear here after they are issued." />;
  }

  return <div style={{ display: "grid", gap: "1rem" }}>
    <div className="qb-grid qb-grid-4" aria-label="Trophy counts">
      <Count label="All awards" value={cabinet.counts?.total ?? cabinet.trophies.length} />
      <Count label="Active titles" value={cabinet.counts?.active ?? active.length} tone="success" />
      <Count label="Archived" value={cabinet.counts?.archived ?? history.filter((trophy) => trophy.state === "ARCHIVED").length} />
      <Count label="Other history" value={(cabinet.counts?.revoked ?? 0) + (cabinet.counts?.superseded ?? 0)} />
    </div>
    {active.length > 0 && <section id="active-trophies" className="qb-card" aria-labelledby="active-trophies">
      <QbSectionTitle icon={<Sparkles size={18} aria-hidden="true" />}>Current titles</QbSectionTitle>
      <p className="qb-muted">These awards are currently active for you. They remain tied to the achievement period that issued them.</p>
      <div className="qb-grid qb-grid-2" aria-labelledby="active-trophies">
        {active.map((trophy) => <TrophyCard key={trophy.id} trophy={trophy} />)}
      </div>
    </section>}
    {history.length > 0 && <section id="trophy-history" className="qb-card" aria-labelledby="trophy-history">
      <QbSectionTitle icon={<Award size={18} aria-hidden="true" />}>Achievement history</QbSectionTitle>
      <p className="qb-muted">Archived, superseded and revoked awards remain visible as part of your permanent achievement record.</p>
      <div className="qb-grid qb-grid-2" aria-labelledby="trophy-history">
        {history.map((trophy) => <TrophyCard key={trophy.id} trophy={trophy} />)}
      </div>
    </section>}
    <div className="qb-card" style={{ display: "flex", gap: "0.65rem", alignItems: "flex-start" }}>
      <LockKeyhole size={18} aria-hidden="true" />
      <div><strong>Private achievement record</strong><p className="qb-muted" style={{ marginBottom: 0 }}>Only you, an administrator, or a guardian with permission can see this cabinet. Public sharing and verification are separate features.</p></div>
    </div>
  </div>;
}

function Count({ label, value, tone = "neutral" }: { label: string; value: number; tone?: "success" | "neutral" }) {
  return <div className="qb-card" style={{ minHeight: 90 }}><span className="qb-muted">{label}</span><strong style={{ display: "block", fontSize: "1.55rem", marginTop: "0.3rem" }}>{value}</strong>{tone === "success" ? <QbPill tone="success">Official</QbPill> : null}</div>;
}

function TrophyCard({ trophy }: { trophy: Trophy }) {
  return <article className="qb-card" style={{ display: "grid", gap: "0.7rem", borderTop: `4px solid ${trophy.state === "ACTIVE" ? "var(--qb-blue, #2563eb)" : "var(--qb-border, #d8dee9)"}` }}>
    <div style={{ display: "flex", justifyContent: "space-between", gap: "0.75rem", alignItems: "flex-start" }}>
      <div><p className="qb-overline"><Award size={14} aria-hidden="true" /> Q-Badge achievement</p><h3 style={{ margin: 0 }}>{titleFor(trophy)}</h3></div>
      <QbPill tone={stateTone[trophy.state]}>{stateLabel[trophy.state]}</QbPill>
    </div>
    <div style={{ display: "flex", flexWrap: "wrap", gap: "0.55rem 1rem" }}>
      <span><strong>{trophy.material}</strong> · {trophy.rank_band}</span>
      <span>Rank #{trophy.rank}</span>
      {trophy.subject_code ? <span>{trophy.subject_code}</span> : null}
    </div>
    <p className="qb-muted" style={{ margin: 0 }}>{trophy.achievement_category}{trophy.period ? ` · ${trophy.period.academic_year} · Term ${trophy.period.term}` : ""}</p>
    <span className="qb-small qb-muted"><CalendarDays size={14} aria-hidden="true" style={{ verticalAlign: "-2px", marginRight: "0.25rem" }} />Awarded {formatDate(trophy.awarded_at)}</span>
  </article>;
}

export default function LeagueTrophyCabinet() {
  const [cabinet, setCabinet] = useState<TrophyCabinetData | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setBusy(true); setError("");
    try {
      const user = await bootstrapUser();
      setCabinet(await trophyCabinet(user.userId));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "We could not load your trophy cabinet.");
    } finally { setBusy(false); }
  }, []);

  useEffect(() => { void load(); }, [load]);

  if (busy && !cabinet) return <div className="qb-card" role="status" aria-busy="true">Loading your trophy cabinet…</div>;
  if (error) return <div className="qb-card qb-error" role="alert"><strong>We could not load your trophy cabinet</strong><p>{error}</p><button className="qb-btn qb-btn-secondary" type="button" onClick={() => void load()}><RefreshCw size={16} aria-hidden="true" />Try again</button></div>;
  if (!cabinet?.authorized) return <div className="qb-card" role="status"><QbEmptyState title="Trophy cabinet unavailable" description="This private achievement record is not available for the current account." /></div>;
  return <TrophyCollection cabinet={cabinet} />;
}
