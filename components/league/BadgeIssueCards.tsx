"use client";

import { useState } from "react";
import type { BadgeRunGroup, BadgeRunOption, BadgeRunPreview, BadgeRunScope } from "@/lib/api/league";

// Cards for the badge issuing screen. The browser only says which term and group; the database works out ranks and group size,
// decides who qualifies, and refuses to issue if the list is no longer the one that was shown.

export const BADGE_SCOPES: Array<{ key: BadgeRunScope; label: string }> = [
  { key: "CLASS", label: "Class (Bronze)" },
  { key: "SCHOOL", label: "School (Silver)" },
  { key: "REGION", label: "Region (Regional Gold)" },
  { key: "NATIONAL_OVERALL", label: "National (Diamond)" },
];
const INDEX: Record<string, string> = { QMI: "Mastery", QPI: "Practice", QCI: "Competition", QCOI: "Curriculum coverage" };
export const optionLabel = (o: BadgeRunOption) => `${o.market} · ${o.academic_year} term ${o.term} · ${o.level_code} · ${INDEX[o.index] ?? o.index} · ${o.policy} v${o.version_no}`;

export function RunPicker({ options, run, scope, group, groups, busy, onRun, onScope, onGroup, onPreview }: {
  options: BadgeRunOption[]; run: number; scope: BadgeRunScope; group: string; groups?: BadgeRunGroup[]; busy: boolean;
  onRun: (i: number) => void; onScope: (s: BadgeRunScope) => void; onGroup: (id: string) => void; onPreview: () => void;
}) {
  const national = scope === "NATIONAL_OVERALL";
  return (
    <section className="qb-card">
      <h2>Choose who to look at</h2>
      <div className="qb-field"><label htmlFor="bi-run">Finished term and results</label>
        <select id="bi-run" value={run} onChange={(e) => onRun(Number(e.target.value))}>{options.map((o, i) => <option key={i} value={i}>{optionLabel(o)}</option>)}</select></div>
      <div className="qb-field"><label htmlFor="bi-scope">Badge level</label>
        <select id="bi-scope" value={scope} onChange={(e) => onScope(e.target.value as BadgeRunScope)}>{BADGE_SCOPES.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}</select></div>
      {!national && (groups && groups.length === 0
        ? <p role="status">No learner with a result is linked to a {scope.toLowerCase()} for this term.</p>
        : <div className="qb-field"><label htmlFor="bi-group">Group</label>
            <select id="bi-group" value={group} disabled={!groups} onChange={(e) => onGroup(e.target.value)}>
              <option value="">{groups ? "Choose one" : "Loading…"}</option>
              {groups?.map((g) => <option key={g.id} value={g.id}>{g.name} ({g.cohort} learners)</option>)}
            </select></div>)}
      <button type="button" className="qb-btn" disabled={busy || (!national && !group)} onClick={onPreview}>See who would get a badge</button>
    </section>
  );
}

const state = (r: BadgeRunPreview["rows"][number]) =>
  r.credential_id ? `${r.award_status === "REVOKED" ? "Revoked" : "Already issued"} (${r.credential_id}${r.award_rank !== r.rank ? `, at rank ${r.award_rank}` : ""})` : r.held ? "On hold, not issued" : "Will be issued";

export function RunResult({ preview, busy, onIssue }: { preview: BadgeRunPreview; busy: boolean; onIssue: () => void }) {
  const [sure, setSure] = useState(false);
  if (preview.cohort < preview.minimum_cohort) {
    return <p className="qb-card" role="status">This group has {preview.cohort} learners with an official result. At least {preview.minimum_cohort} are needed, so no badge can be issued.</p>;
  }
  const pending = preview.rows.filter((r) => !r.credential_id && !r.held).length;
  return (
    <section className="qb-card">
      <h2>{preview.badge}</h2>
      <p>{preview.cohort} learners ranked · ranks 1 to {preview.maximum_rank} qualify · <strong>{pending} to be issued</strong></p>
      {preview.awards_not_matching > 0 && <p role="alert"><strong>{preview.awards_not_matching} earlier award(s) no longer match this ranking.</strong> The results have changed since they were issued. Issuing again does not change or remove them.</p>}
      <div className="qb-table-wrap">
        <table className="qb-table">
          <thead><tr><th>Rank</th><th>Learner</th><th>Badge</th></tr></thead>
          <tbody>{preview.rows.map((r, i) => <tr key={i}><td>{r.rank}{r.shared ? " =" : ""}</td><th scope="row">{r.name ?? "No name"}</th><td>{state(r)}</td></tr>)}</tbody>
        </table>
      </div>
      {pending > 0 && <>
        <label className="qb-small"><input type="checkbox" checked={sure} onChange={(e) => setSure(e.target.checked)} /> I have checked this list. An issued badge stays on record; it can be revoked but not deleted.</label>
        <div className="qb-actions"><button type="button" className="qb-btn" disabled={busy || !sure} onClick={onIssue}>Issue {pending} badge{pending === 1 ? "" : "s"}</button></div>
      </>}
    </section>
  );
}
