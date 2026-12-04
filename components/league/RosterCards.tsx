"use client";

import { Row, Stat } from "@/components/interschool/ui";
import type { Roster, RosterLearner } from "@/lib/api/league";
import { ACTIONS, classOptions, missingInput, needsConfirm, planChange, type ChangeInput, type RosterAction } from "@/lib/league/roster";
import { END_REASONS, isoDay, levelLabel, ROSTER_STATUS, rosterSummary, VERIFICATION_LABELS } from "@/lib/league/text";

// The two cards of the school-staff roster page. They show what they are given and call back; the page holds the state.
export const FILTERS = [["", "Everyone"], ["NOT_ENROLLED", "Not enrolled"], ["ENROLLED", "Enrolled"], ["ELSEWHERE", "Enrolled elsewhere"]] as const;

export function CountsCard({ roster }: { roster: Roster }) {
  const c = roster.counts;
  return (
    <section className="qb-card" aria-labelledby="lg-roster-counts">
      <h2 id="lg-roster-counts">{roster.school.name}</h2>
      <p className="qb-muted qb-small">{rosterSummary(c)}</p>
      <Row><Stat label="Learners" value={c.total} /><Stat label="Enrolled" value={c.enrolled} /><Stat label="Not enrolled" value={c.not_enrolled} /><Stat label="Enrolled elsewhere" value={c.elsewhere} /></Row>
    </section>
  );
}

export function RosterTable({ roster, rows, selected, filter, query, hidden, onFilter, onQuery, onToggle, onToggleAll }: {
  roster: Roster; rows: RosterLearner[]; selected: ReadonlySet<string>; filter: string; query: string; hidden: number;
  onFilter: (v: string) => void; onQuery: (v: string) => void; onToggle: (id: string) => void; onToggleAll: (ids: string[], on: boolean) => void;
}) {
  const allOn = rows.length > 0 && rows.every((l) => selected.has(l.learner_user_id));
  return (
    <section className="qb-card" aria-labelledby="lg-roster-list">
      <h2 id="lg-roster-list">Learners</h2>
      <Row>
        <div className="qb-field"><label htmlFor="lg-roster-search">Search by name</label><input id="lg-roster-search" type="search" value={query} onChange={(e) => onQuery(e.target.value)} /></div>
        <div className="qb-field"><label htmlFor="lg-roster-filter">Show</label>
          <select id="lg-roster-filter" value={filter} onChange={(e) => onFilter(e.target.value)}>{FILTERS.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></div>
      </Row>
      {rows.length === 0 ? <div className="qb-empty"><strong>No learners to show</strong>{roster.counts.total ? "Clear the search or the filter." : "Students appear here once they join the school."}</div> : (
        <div className="qb-table-wrap"><table className="qb-table">
          <thead><tr>
            <th scope="col"><input type="checkbox" aria-label="Tick every learner shown" checked={allOn} onChange={(e) => onToggleAll(rows.map((l) => l.learner_user_id), e.target.checked)} /></th>
            <th scope="col">Learner</th><th scope="col">Status</th><th scope="col">Level</th><th scope="col">Class</th><th scope="col">Record</th>
          </tr></thead>
          <tbody>{rows.map((l) => {
            const e = l.enrolment;
            return (
              <tr key={l.learner_user_id}>
                <td><input type="checkbox" aria-label={`Tick ${l.name}`} checked={selected.has(l.learner_user_id)} onChange={() => onToggle(l.learner_user_id)} /></td>
                <td><strong>{l.name}</strong>{!l.is_member && <div className="qb-muted qb-small">No longer an active student of the school</div>}</td>
                <td title={ROSTER_STATUS[l.status]?.help}>{ROSTER_STATUS[l.status]?.label ?? l.status}</td>
                <td>{e ? levelLabel(roster.levels, e.level_code) : l.suggested_level ? <span className="qb-muted">{levelLabel(roster.levels, l.suggested_level)} (from profile)</span> : "—"}</td>
                <td>{e ? [e.class_name, e.section].filter(Boolean).join(" · ") || "—" : "—"}</td>
                <td>{e ? <>{VERIFICATION_LABELS[e.verification] ?? e.verification}<div className="qb-muted qb-small">since {isoDay(e.valid_from)}</div></> : "—"}</td>
              </tr>
            );
          })}</tbody>
        </table></div>
      )}
      {hidden > 0 && <p className="qb-muted qb-small" role="note">{hidden} more learner{hidden === 1 ? " is" : "s are"} on other pages.</p>}
    </section>
  );
}

export function ChangeCard({ roster, picked, action, input, confirmed, busy, onAction, onInput, onConfirm, onRun }: {
  roster: Roster; picked: RosterLearner[]; action: RosterAction; input: ChangeInput; confirmed: boolean; busy: boolean;
  onAction: (a: RosterAction) => void; onInput: (patch: Partial<ChangeInput>) => void; onConfirm: (v: boolean) => void; onRun: () => void;
}) {
  const spec = ACTIONS[action], { eligible, skipped } = planChange(action, picked, input, roster.levels);
  const missing = missingInput(action, input), confirm = needsConfirm(action, eligible.length);
  const levels = roster.levels;
  const classes = classOptions(roster.classes, input.level);
  const blocked = busy || eligible.length === 0 || Boolean(missing) || (confirm && !confirmed);
  return (
    <section className="qb-card" aria-labelledby="lg-roster-change">
      <h2 id="lg-roster-change">Change enrolments</h2>
      {picked.length === 0 ? <p className="qb-muted">Tick one or more learners above to enrol, promote, transfer or end an enrolment.</p> : (
        <>
          <p className="qb-muted qb-small">{picked.length} learner{picked.length === 1 ? "" : "s"} ticked.</p>
          <div className="qb-field"><label htmlFor="lg-action">What do you want to do?</label>
            <select id="lg-action" value={action} onChange={(e) => onAction(e.target.value as RosterAction)}>{(Object.keys(ACTIONS) as RosterAction[]).map((a) => <option key={a} value={a}>{ACTIONS[a].label}</option>)}</select></div>
          <p className="qb-muted qb-small">{spec.help}</p>
          {action !== "end" ? (
            <Row>
              <div className="qb-field"><label htmlFor="lg-level">{action === "promote" ? "Promote to" : action === "transfer" ? "Level (leave empty to keep each learner’s level)" : "Level"}</label>
                <select id="lg-level" value={input.level} onChange={(e) => onInput({ level: e.target.value, classId: "" })}>
                  <option value="">{action === "transfer" ? "Keep current level" : "Choose a level"}</option>{levels.map((l) => <option key={l.code} value={l.code}>{l.label}</option>)}</select></div>
              <div className="qb-field"><label htmlFor="lg-class">Class (optional)</label>
                <select id="lg-class" value={input.classId} onChange={(e) => onInput({ classId: e.target.value })}><option value="">No class</option>{classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></div>
              <div className="qb-field"><label htmlFor="lg-section">Section (optional)</label><input id="lg-section" value={input.section} maxLength={20} onChange={(e) => onInput({ section: e.target.value })} /></div>
              <div className="qb-field"><label htmlFor="lg-on">{action === "enrol" ? "Starts on (empty is today)" : "Takes effect on (empty is today)"}</label><input id="lg-on" type="date" value={input.on} onChange={(e) => onInput({ on: e.target.value })} /></div>
            </Row>
          ) : (
            <Row>
              <div className="qb-field"><label htmlFor="lg-reason">Why is it ending?</label>
                <select id="lg-reason" value={input.reason} onChange={(e) => onInput({ reason: e.target.value as ChangeInput["reason"] })}>{END_REASONS.map((r) => <option key={r.code} value={r.code}>{r.label}</option>)}</select></div>
              <div className="qb-field"><label htmlFor="lg-on">Ends on (empty is today)</label><input id="lg-on" type="date" value={input.on} onChange={(e) => onInput({ on: e.target.value })} /></div>
            </Row>
          )}
          {action === "end" && <p className="qb-muted qb-small">{END_REASONS.find((r) => r.code === input.reason)?.help}</p>}
          <p role="status"><strong>{eligible.length} of {picked.length}</strong> will be changed{missing ? `. ${missing}` : "."}</p>
          {skipped.length > 0 && <ul className="qb-muted qb-small" aria-label="Left out">{skipped.slice(0, 5).map((s) => <li key={s.name}>{s.name} {s.why}</li>)}{skipped.length > 5 && <li>and {skipped.length - 5} more</li>}</ul>}
          {confirm && <label className="qb-check"><input type="checkbox" checked={confirmed} onChange={(e) => onConfirm(e.target.checked)} /> I have checked the list and want these {eligible.length === 1 ? "learner" : `${eligible.length} learners`} changed</label>}
          <Row><button type="button" className="qb-btn" disabled={blocked} onClick={onRun}>{spec.verb} {eligible.length || ""} {eligible.length === 1 ? "learner" : "learners"}</button></Row>
          <p className="qb-muted qb-small">Every change is kept as history. If a learner’s profile or class is changed later, the League record may be updated to follow it.</p>
        </>
      )}
    </section>
  );
}
