"use client";

import { useEffect, useState } from "react";
import { updateCampaign } from "@/lib/api/challenges";
import { FORMATS, formatOf } from "@/lib/challenges/types";

// The wording and the closing time of a challenge, which a creator can still fix after it has gone live. Questions, scoring, rounds and audience stay locked once it is live.
// The opening time can change only until it has opened. Rounds have their own times, so a competition with rounds shows them as read-only.
const toLocal = (iso?: string | null) => { if (!iso) return ""; const d = new Date(iso); return Number.isNaN(d.getTime()) ? "" : new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16); };
const toIso = (local: string) => (local ? new Date(local).toISOString() : null);
const extendLocal = (currentLocal: string, days: number) => {
  const base = currentLocal ? new Date(currentLocal).getTime() : Date.now();
  const next = new Date(Math.max(base, Date.now()) + days * 86_400_000);
  return new Date(next.getTime() - next.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
};

export default function DetailsPanel({ id, campaign, attemptCount = 0, onChanged, onError }: { id: string; campaign: Record<string, any>; attemptCount?: number; onChanged: () => void; onError: (m: string) => void }) {
  const noun = FORMATS[formatOf(campaign.format)].noun;
  const draft = campaign.status === "DRAFT", ended = ["COMPLETED", "ARCHIVED"].includes(campaign.status);
  const paused = campaign.status === "PAUSED";
  const notYetOpened = !!campaign.starts_at && new Date(campaign.starts_at).getTime() > Date.now();
  const opensLocked = !draft && !paused && !notYetOpened && attemptCount > 0;
  const rounds = (campaign.stage_count ?? 1) > 1;
  const [title, setTitle] = useState(""), [summary, setSummary] = useState(""), [opens, setOpens] = useState(""), [closes, setCloses] = useState(""), [busy, setBusy] = useState(false), [saved, setSaved] = useState(false);
  useEffect(() => { setTitle(campaign.title ?? ""); setSummary(campaign.summary ?? ""); setOpens(toLocal(campaign.starts_at)); setCloses(toLocal(campaign.ends_at)); }, [campaign.title, campaign.summary, campaign.starts_at, campaign.ends_at]);
  async function save() {
    setBusy(true); setSaved(false); onError("");
    try {
      const patch: Record<string, unknown> = { title: title.trim(), summary: summary.trim() };
      if (!rounds) { patch.ends_at = toIso(closes); if (!opensLocked) patch.starts_at = toIso(opens); }
      await updateCampaign(id, patch); setSaved(true); onChanged();
    } catch (e: any) { onError(e.message); }
    setBusy(false);
  }
  if (ended) return <div className="qb-card" role="note">This {noun} has ended, so its details can no longer be changed.</div>;
  return (
    <div className="qb-card qb-form">
      <h2>Details &amp; Schedule</h2>
      <p className="qb-muted">{draft ? `Change the wording and the dates before you publish.` : `You can edit the title, description, and dates. ${opensLocked ? "Because players have already started, the opening time is locked, while the closing time can still be extended." : "No players have started yet, so you can also set or extend the opening date and time."}`}</p>
      <label className="qb-field">Title<input value={title} maxLength={120} style={{ minHeight: 44 }} onChange={(e) => setTitle(e.target.value)} required /></label>
      <label className="qb-field">Description<textarea rows={3} maxLength={600} value={summary} onChange={(e) => setSummary(e.target.value)} /></label>
      {rounds ? <p className="qb-muted" role="note">The opening and closing times of each round are set on the Rounds tab and are locked once the {noun} is live.</p> : <>
        <label className="qb-field">Opens{opensLocked ? <span className="qb-muted qb-small"> (players have already started, so this cannot change)</span> : ""}<input type="datetime-local" style={{ minHeight: 44 }} value={opens} disabled={opensLocked} onChange={(e) => setOpens(e.target.value)} /></label>
        <label className="qb-field">Closes<input type="datetime-local" style={{ minHeight: 44 }} value={closes} onChange={(e) => setCloses(e.target.value)} /></label>
        <div className="qb-actions" style={{ flexWrap: "wrap" }}>
          <span className="qb-muted qb-small">Quick extend closing:</span>
          {[1, 3, 7].map((d) => (
            <button key={d} type="button" className="qb-btn ghost" style={{ minHeight: 40 }} onClick={() => setCloses((cur) => extendLocal(cur, d))}>
              +{d} day{d === 1 ? "" : "s"}
            </button>
          ))}
        </div>
        <p className="qb-muted qb-small">Leave &ldquo;Closes&rdquo; empty to keep the {noun} open until you end it. To close it now, use End {noun} above.</p>
      </>}
      <div><button type="button" className="qb-btn" style={{ minHeight: 44 }} disabled={busy || !title.trim()} onClick={() => void save()}>{busy ? "Saving…" : "Save details"}</button>{saved && <span role="status" className="qb-success" style={{ marginLeft: 12 }}>Saved.</span>}</div>
    </div>
  );
}
