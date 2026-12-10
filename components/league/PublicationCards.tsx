"use client";

import { useState } from "react";
import type { PublicationItem, PublicationRows } from "@/lib/api/league";

// Cards for the publication screen. A button appears only for the step the database will accept from that status;
// who may press it, and whether it succeeds, is decided by the database.

export const PUBLICATION_CATEGORIES = [
  { key: "MASTERY", label: "Mastery" },
  { key: "PRACTICE", label: "Practice" },
  { key: "COMPETITION", label: "Competition" },
  { key: "CURRICULUM", label: "Curriculum coverage" },
] as const;

const STATUS: Record<PublicationItem["status"], string> = { DRAFT: "Draft", APPROVED: "Approved, not public", PUBLISHED: "Public now", RETIRED: "Replaced or taken down" };
const category = (key: string) => PUBLICATION_CATEGORIES.find((c) => c.key === key)?.label ?? key;
const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : "—");

export type PrepareInput = { version: string; period: string; level: string; category: string; notes: string };

export function PrepareCard({ versions, periods, levels, busy, onPrepare }: {
  versions: Array<{ id: string; label: string }>; periods: Array<{ id: string; label: string }>; levels: string[]; busy: boolean; onPrepare: (input: PrepareInput) => void;
}) {
  const [version, setVersion] = useState(""), [period, setPeriod] = useState(""), [level, setLevel] = useState(""), [kind, setKind] = useState("MASTERY"), [notes, setNotes] = useState("");
  const chosen = { version: version || versions[0]?.id || "", period: period || periods[0]?.id || "", level: level || levels[0] || "", category: kind, notes };
  return (
    <section className="qb-card">
      <h2>Prepare a draft</h2>
      <p className="qb-muted">A draft takes the latest official results of verified learners. Nothing is public until it is approved and then published. A group of fewer than ten eligible learners is refused.</p>
      {(!versions.length || !periods.length) && <p role="status">A draft needs an approved scoring policy version and a term for this market.</p>}
      <div className="qb-field"><label htmlFor="pb-version">Approved scoring policy version</label><select id="pb-version" value={chosen.version} onChange={(e) => setVersion(e.target.value)}>{versions.map((v) => <option key={v.id} value={v.id}>{v.label}</option>)}</select></div>
      <div className="qb-field"><label htmlFor="pb-period">Term</label><select id="pb-period" value={chosen.period} onChange={(e) => setPeriod(e.target.value)}>{periods.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}</select></div>
      <div className="qb-field"><label htmlFor="pb-level">Academic level</label><select id="pb-level" value={chosen.level} onChange={(e) => setLevel(e.target.value)}>{levels.map((l) => <option key={l} value={l}>{l}</option>)}</select></div>
      <div className="qb-field"><label htmlFor="pb-category">Category</label><select id="pb-category" value={kind} onChange={(e) => setKind(e.target.value)}>{PUBLICATION_CATEGORIES.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}</select></div>
      <div className="qb-field"><label htmlFor="pb-notes">Note (optional, administrators only)</label><input id="pb-notes" value={notes} onChange={(e) => setNotes(e.target.value)} /></div>
      <button type="button" className="qb-btn" disabled={busy || !chosen.version || !chosen.period || !chosen.level} onClick={() => onPrepare(chosen)}>Prepare draft</button>
    </section>
  );
}

export function PreviewTable({ preview }: { preview: PublicationRows }) {
  if (!preview.rows.length) return <p role="status">This snapshot has no rows.</p>;
  return (
    <div className="qb-table-wrap">
      <table className="qb-table">
        <thead><tr><th>Rank</th><th>Name as the public sees it</th><th>Score</th><th>Movement</th></tr></thead>
        <tbody>{preview.rows.map((r, i) => <tr key={i}><td>{r.rank}{r.shared ? " =" : ""}</td><th scope="row">{r.display_name}</th><td>{r.value ?? "—"}</td><td>{r.rank_movement ?? "—"}</td></tr>)}</tbody>
      </table>
    </div>
  );
}

export function SnapshotCard({ item, preview, busy, onPreview, onApprove, onPublish, onRetire }: {
  item: PublicationItem; preview?: PublicationRows; busy: boolean; onPreview: () => void; onApprove: () => void; onPublish: () => void; onRetire?: (reason: string) => void;
}) {
  const [sure, setSure] = useState(false), [reason, setReason] = useState("");
  return (
    <section className="qb-card">
      <h2>{category(item.category)} · {item.level_code} · {item.academic_year} term {item.term}</h2>
      <p><strong>{STATUS[item.status] ?? item.status}</strong> · {item.row_count} listed of {item.eligible_count} eligible · policy v{item.policy_version_no}</p>
      <p className="qb-muted qb-small">Prepared {day(item.created_at)} · approved {day(item.approved_at)} · published {day(item.published_at)}{item.notes ? ` · ${item.notes}` : ""}</p>
      {item.status === "DRAFT" && item.created_by_me && <p className="qb-small">You prepared this draft. The database does not require a second administrator to approve it.</p>}
      {item.approved_by_creator && item.status !== "DRAFT" && <p className="qb-small">Approved by the same administrator who prepared it.</p>}
      <div className="qb-actions">
        <button type="button" className="qb-btn secondary" disabled={busy} onClick={onPreview}>See names and ranks</button>
        {item.status === "DRAFT" && <button type="button" className="qb-btn" disabled={busy} onClick={onApprove}>Approve</button>}
        {item.status === "APPROVED" && <button type="button" className="qb-btn" disabled={busy || !sure} onClick={onPublish}>Publish</button>}
      </div>
      {item.status === "APPROVED" && <label className="qb-small"><input type="checkbox" checked={sure} onChange={(e) => setSure(e.target.checked)} /> I understand that publishing shows these names to anyone, without signing in.</label>}
      {onRetire && (item.status === "APPROVED" || item.status === "PUBLISHED") && (
        <details>
          <summary>{item.status === "PUBLISHED" ? "Take this board off the public page" : "Withdraw this approved board"}</summary>
          <div className="qb-field"><label htmlFor={`pb-retire-${item.snapshot_id}`}>Why (at least 10 characters, administrators only)</label><input id={`pb-retire-${item.snapshot_id}`} value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} /></div>
          <button type="button" className="qb-btn secondary" disabled={busy || reason.trim().length < 10} onClick={() => onRetire(reason.trim())}>Take down</button>
        </details>
      )}
      {preview && <PreviewTable preview={preview} />}
    </section>
  );
}
