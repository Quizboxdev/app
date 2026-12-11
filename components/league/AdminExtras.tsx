"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Notice, useAction } from "@/components/interschool/ui";
import { loadFlags } from "@/lib/api/core";
import * as league from "@/lib/api/league";
import type { FeatureFlag } from "@/lib/core/config";

// Administrator controls added with the League's re-marking, national subject badges and special achievements.
// Each one shows nothing while its switch is off. The database repeats every check.
export function useFlag(name: FeatureFlag): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => { let alive = true; void loadFlags().then((f) => { if (alive) setOn(f[name] === true); }).catch(() => undefined); return () => { alive = false; }; }, [name]);
  return on;
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function RemarkCard({ impact, busy, onApply }: { impact: league.RemarkImpact; busy: boolean; onApply: (reason: string) => void }) {
  const [reason, setReason] = useState(""), [sure, setSure] = useState(false);
  if (!impact.answers) return <p className="qb-card" role="status">No League evidence refers to this question.</p>;
  return (
    <section className="qb-card">
      <p><strong>{impact.to_change} answers by {impact.learners} learners would be marked differently</strong>: {impact.becoming_correct} become correct and {impact.becoming_incorrect} become incorrect.</p>
      {impact.terms.length > 0 && <p>Terms: {impact.terms.map((t) => `${t.academic_year} term ${t.term} (${t.answers})`).join(", ")}</p>}
      {impact.cannot_remark > 0 && <p className="qb-muted">{impact.cannot_remark} answer(s) cannot be re-marked because the option chosen was not recorded. They keep their old mark.</p>}
      {impact.to_change === 0 ? <p className="qb-muted">There is nothing to change.</p> : <>
        <p className="qb-muted">The old marks stay in the history. Afterwards, work those terms out again, then check any badges already issued: they are not changed on their own.</p>
        <div className="qb-field"><label htmlFor="rm-reason">Why the answer is being corrected (at least 10 characters)</label><input id="rm-reason" value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} /></div>
        <label className="qb-small"><input type="checkbox" checked={sure} onChange={(e) => setSure(e.target.checked)} /> I have checked the correct answer.</label>
        <div className="qb-actions"><button type="button" className="qb-btn" disabled={busy || !sure || reason.trim().length < 10} onClick={() => onApply(reason.trim())}>Re-mark answers</button></div>
      </>}
    </section>
  );
}

export function RemarkSection() {
  const on = useFlag("league_remark_v1");
  const [question, setQuestion] = useState(""), [correct, setCorrect] = useState("A"), [impact, setImpact] = useState<league.RemarkImpact>();
  const act = useAction();
  if (!on) return null;
  return (
    <>
      <section className="qb-card">
        <h2>Re-mark a question with a corrected answer</h2>
        <p className="qb-muted">This changes League marking only. Correct the question itself in Content Operations as well.</p>
        <div className="qb-field"><label htmlFor="rm-id">Question ID</label><input id="rm-id" value={question} onChange={(e) => { setQuestion(e.target.value.trim()); setImpact(undefined); }} /></div>
        <div className="qb-field"><label htmlFor="rm-correct">Correct option</label><select id="rm-correct" value={correct} onChange={(e) => { setCorrect(e.target.value); setImpact(undefined); }}>{["A", "B", "C", "D"].map((o) => <option key={o}>{o}</option>)}</select></div>
        <button type="button" className="qb-btn secondary" disabled={act.busy || !UUID.test(question)} onClick={() => void act.run(async () => setImpact(await league.remarkPreview(question, correct)))}>See what would change</button>
        <Notice error={act.error} done={act.done} />
      </section>
      {impact && <RemarkCard key={`${question}:${correct}:${impact.to_change}`} impact={impact} busy={act.busy}
        onApply={(reason) => void act.run(async () => { await league.remarkApply(question, correct, reason, impact.to_change); setImpact(await league.remarkPreview(question, correct)); }, "Re-marked. Now work the affected terms out again.")} />}
    </>
  );
}

export function SubjectBadgeList({ preview, busy, onIssue }: { preview: league.SubjectBadgePreview; busy: boolean; onIssue: () => void }) {
  const waiting = preview.rows.filter((r) => !r.credential_id).length;
  return (
    <section className="qb-card">
      <h3>{preview.badge}: {preview.subject}</h3>
      <p>{preview.cohort} eligible learners (at least {preview.minimum_cohort} needed) · ranks 1 to {preview.maximum_rank} get a badge.</p>
      {preview.rows.length === 0 ? <p className="qb-muted">Nobody qualifies yet.</p> : (
        <table className="qb-table"><thead><tr><th scope="col">Rank</th><th scope="col">Learner</th><th scope="col">Badge</th></tr></thead>
          <tbody>{preview.rows.map((r, i) => <tr key={`${r.name}-${i}`}><td>{r.rank}{r.shared ? " (shared)" : ""}</td><td>{r.name}</td><td>{r.credential_id ? `${r.credential_id} · ${r.award_status}` : "Not issued"}</td></tr>)}</tbody></table>
      )}
      <button type="button" className="qb-btn" disabled={busy || waiting === 0 || preview.cohort < preview.minimum_cohort} onClick={onIssue}>Issue {waiting} badge(s)</button>
    </section>
  );
}

export function SubjectBadgeSection() {
  const on = useFlag("league_subject_badges_v1");
  const [options, setOptions] = useState<league.SubjectBadgeOption[]>(), [chosen, setChosen] = useState(0), [preview, setPreview] = useState<league.SubjectBadgePreview>();
  const act = useAction();
  const run = act.run;
  useEffect(() => { if (on) void run(async () => setOptions(await league.subjectBadgeOptions())); }, [on]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!on) return null;
  const option = options?.[chosen];
  return (
    <>
      <section className="qb-card">
        <h2>National subject badges</h2>
        {options && options.length === 0 ? <p>No finished term has subject results yet. Work the term out again with this switch on.</p> : (
          <>
            <div className="qb-field"><label htmlFor="sb-run">Subject and term</label>
              <select id="sb-run" value={chosen} onChange={(e) => { setChosen(Number(e.target.value)); setPreview(undefined); }}>
                {(options ?? []).map((o, i) => <option key={`${o.version_id}-${o.period_id}-${o.level_code}-${o.subject_id}`} value={i}>{o.subject} · {o.level_code} · {o.market} · {o.academic_year} term {o.term}</option>)}
              </select></div>
            <button type="button" className="qb-btn secondary" disabled={act.busy || !option} onClick={() => option && void act.run(async () => setPreview(await league.subjectBadgePreview(option)))}>Check the list</button>
          </>
        )}
        <Notice error={act.error} done={act.done} />
      </section>
      {preview && option && <SubjectBadgeList preview={preview} busy={act.busy} onIssue={() => void act.run(async () => { await league.subjectBadgeIssue(option, preview.fingerprint); setPreview(await league.subjectBadgePreview(option)); }, "Badges issued.")} />}
    </>
  );
}

export function SpecialRuleCard({ rule, busy, onDecide, onAward }: { rule: league.SpecialRule; busy: boolean; onDecide: (status: league.SpecialRule["status"], threshold: number, note: string) => void; onAward: () => void }) {
  const [threshold, setThreshold] = useState(String(rule.threshold)), [note, setNote] = useState("");
  const ready = note.trim().length >= 10 && Number(threshold) > 0;
  return (
    <section className="qb-card">
      <h2>{rule.label}</h2>
      <p>{rule.description}</p>
      <p><strong>{rule.status === "APPROVED" ? "Approved" : rule.status === "RETIRED" ? "Retired" : "Draft: awards nothing"}</strong> · {rule.awarded} given · {rule.waiting} learner(s) meet it and have not been given it</p>
      <div className="qb-field"><label htmlFor={`sp-t-${rule.code}`}>{rule.threshold_label}</label><input id={`sp-t-${rule.code}`} type="number" min={1} value={threshold} onChange={(e) => setThreshold(e.target.value)} /></div>
      <div className="qb-field"><label htmlFor={`sp-n-${rule.code}`}>Why (kept with the decision, at least 10 characters)</label><input id={`sp-n-${rule.code}`} value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} /></div>
      <div className="qb-actions">
        <button type="button" className="qb-btn" disabled={busy || !ready} onClick={() => onDecide("APPROVED", Number(threshold), note.trim())}>Approve</button>
        {rule.status !== "RETIRED" && <button type="button" className="qb-btn secondary" disabled={busy || !ready} onClick={() => onDecide("RETIRED", Number(threshold), note.trim())}>Retire</button>}
        {rule.status === "APPROVED" && <button type="button" className="qb-btn" disabled={busy || rule.waiting === 0} onClick={onAward}>Give to {rule.waiting} learner(s)</button>}
      </div>
    </section>
  );
}

export function SpecialRules() {
  const on = useFlag("league_special_awards_v1");
  const [rules, setRules] = useState<league.SpecialRule[]>(), [loadError, setLoadError] = useState("");
  const reload = useCallback(async () => {
    try { setRules(await league.specialAdmin()); setLoadError(""); } catch (e) { setLoadError(e instanceof Error ? e.message : "That did not work. Please try again."); }
  }, []);
  const act = useAction(reload);
  useEffect(() => { if (on) void reload(); }, [on, reload]);
  if (!on) return <p className="qb-card" role="status"><strong>Special achievements are switched off.</strong> <Link className="qb-link" href="/admin/features">Open feature switches</Link></p>;
  return (
    <>
      <Notice error={act.error || loadError} done={act.done} />
      {(rules ?? []).map((r) => <SpecialRuleCard key={`${r.code}:${r.status}:${r.threshold}`} rule={r} busy={act.busy}
        onDecide={(status, threshold, note) => void act.run(() => league.specialDecide(r.code, status, threshold, note).then(() => undefined), "Saved.")}
        onAward={() => void act.run(() => league.specialAward(r.code, r.waiting).then(() => undefined), "Achievements given.")} />)}
    </>
  );
}
