"use client";

import type { FormEvent } from "react";
import { Row, Stat, Table } from "@/components/interschool/ui";
import type { DryRun, IndexCounts, Period } from "@/lib/api/league";
import type { Methodology } from "@/lib/league/methodology";
import { periodLabel } from "@/lib/league/text";

// The two cards of the scoring review page: the methodology in plain words, and the dry run. They only show what they are given and call back; the page holds the state.
export const INDEX_NAMES: Record<string, string> = { QMI: "Mastery (QMI)", QPI: "Practice (QPI)", QCI: "Competition (QCI)", QCOI: "Coverage (QCOI)", QGI: "Growth (QGI)" };
export const GROWTH_REASONS: Record<string, string> = {
  SAME_PERIOD: "Both terms are the same", BASELINE_NOT_FIRST: "The earlier term does not come first", LEVEL_NOT_COMPARABLE: "The learner changed or mixed levels",
  BASELINE_NOT_OFFICIAL: "The earlier term has no official mastery yet", CURRENT_NOT_OFFICIAL: "This term has no official mastery yet",
};
export const PROBLEM_LABELS: Record<string, string> = {
  SAMPLE_CAP_RANGE: "The sample size must be a whole number from 1 to 100", COVERAGE_RANGE: "The coverage needed must be above 0 and at most 100", WEIGHTS_NOT_100: "The subject weights must add up to 100",
  SUBJECTS_MISSING: "No required subjects are set", SUBJECT_NOT_FOUND: "A required subject is not in the curriculum", NODE_NOT_A_SUBJECT: "A required subject is not a subject in the curriculum",
  SUBJECT_HAS_NO_TOPICS: "A required subject has no topics", SUBJECT_TOPICS_EXCEED_SAMPLE: "A subject has more topics than the sample size", UNKNOWN_KEY: "A setting is not recognised",
};
const problemText = (code: string) => PROBLEM_LABELS[code] ?? `A setting needs attention (${code})`;
const entries = (o: Record<string, number> | undefined) => Object.entries(o ?? {}).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]);

export function MethodologyView({ doc }: { doc: Methodology }) {
  return (
    <section className="qb-card" aria-labelledby="lg-method">
      <h2 id="lg-method">{doc.title}</h2>
      <p className="qb-muted qb-small">{doc.intro}</p>
      <dl className="qb-small" style={{ display: "grid", gridTemplateColumns: "max-content 1fr", gap: "2px 12px" }}>
        {doc.facts.map((f) => <div key={f.label} style={{ display: "contents" }}><dt className="qb-muted">{f.label}</dt><dd style={{ margin: 0, wordBreak: "break-all" }}>{f.value}</dd></div>)}
      </dl>
      {doc.sections.map((s) => (
        <div key={s.id} aria-labelledby={`lg-m-${s.id}`}>
          <h3 id={`lg-m-${s.id}`}>{s.title}</h3>
          {s.paragraphs.map((p, i) => <p key={i}>{p}</p>)}
          {s.items && s.items.length > 0 && <ul>{s.items.map((it, i) => <li key={i}>{it}</li>)}</ul>}
        </div>
      ))}
    </section>
  );
}

const optionalInt = (e: FormEvent<HTMLFormElement>) => { const raw = String(new FormData(e.currentTarget).get("limit") ?? "").trim(); const n = Number(raw); return raw && Number.isInteger(n) && n > 0 ? n : null; };

export function DryRunCard({ periods, busy, result, onRun }: { periods: Period[]; busy: boolean; result: DryRun | undefined; onRun: (period: string, baseline: string | null, limit: number | null) => void }) {
  const title = new Map((result?.blueprint ?? []).map((b) => [b.subject_node_id, b.title]));
  const untimed = Math.max(0, ...Object.values(result?.indices ?? {}).map((i) => i.untimed_answers ?? 0));
  const rows = Object.entries(result?.indices ?? {}) as Array<[string, IndexCounts]>;
  return (
    <section className="qb-card" aria-labelledby="lg-dry">
      <h2 id="lg-dry">Scoring dry run</h2>
      <p className="qb-muted qb-small">Shows what working out the indices would do for a term, as counts only. It writes nothing, stores nothing and shows no learner. Choose an earlier term to see the growth index instead.</p>
      {periods.length === 0 ? <p className="qb-muted">Add a term on the setup page first.</p> : (
        <form onSubmit={(e) => { e.preventDefault(); const f = new FormData(e.currentTarget); onRun(String(f.get("period") ?? ""), String(f.get("baseline") ?? "") || null, optionalInt(e)); }}>
          <Row>
            <div className="qb-field"><label htmlFor="lg-dr-period">Term</label><select id="lg-dr-period" name="period" required>{periods.map((p) => <option key={p.id} value={p.id}>{periodLabel(p)}</option>)}</select></div>
            <div className="qb-field"><label htmlFor="lg-dr-base">Earlier term (growth only)</label><select id="lg-dr-base" name="baseline" defaultValue=""><option value="">None: the four main indices</option>{periods.map((p) => <option key={p.id} value={p.id}>{periodLabel(p)}</option>)}</select></div>
            <div className="qb-field"><label htmlFor="lg-dr-limit">Look at only this many learners</label><input id="lg-dr-limit" name="limit" inputMode="numeric" pattern="[0-9]*" placeholder="All" /></div>
            <button type="submit" className="qb-btn" disabled={busy}>Run dry run</button>
          </Row>
        </form>
      )}
      {result && (
        <div role="region" aria-label="Dry run result">
          {result.problems.length > 0 ? (
            <div className="qb-card qb-error" role="alert"><strong>This policy version cannot be worked out as it stands.</strong><ul>{result.problems.map((p, i) => <li key={i}>{problemText(p.code)}</li>)}</ul></div>
          ) : (
            <>
              <p className="qb-small" role="note">Version {result.version_no}, {result.version_status.toLowerCase()}. <strong>Nothing was written.</strong>{result.sampled ? ` Looked at ${result.learners_checked} of ${result.learners_total} learners (the same ones every time), so these counts are a sample.` : ""}</p>
              <Row><Stat label="Learners with evidence" value={result.learners_total ?? 0} /><Stat label="Looked at" value={result.learners_checked ?? 0} /></Row>
              {rows.length === 0 ? <p className="qb-muted">No learner has evidence in this term.</p> : (
                <Table head={["Index", "Learners", "Official", "Provisional", "Refused", "Counted answers", "Without a time"]}>
                  {rows.map(([code, c]) => <tr key={code}><td>{INDEX_NAMES[code] ?? code}</td><td>{c.learners}</td><td>{c.official}</td><td>{c.provisional}</td><td>{c.refused}</td><td>{c.counted_answers ?? "—"}</td><td>{c.untimed_answers ?? "—"}</td></tr>)}
                </Table>
              )}
              {rows.map(([code, c]) => {
                const why = entries(c.missing_subject_counts).map(([id, n]) => `${title.get(id) ?? "A subject"} (${n})`);
                const growth = entries(c.reason_counts).map(([r, n]) => `${GROWTH_REASONS[r] ?? "Another reason"} (${n})`);
                return why.length + growth.length === 0 ? null : <p key={code} className="qb-small"><strong>{INDEX_NAMES[code] ?? code}:</strong> {growth.length ? `held back because ${growth.join("; ").toLowerCase()}` : `held back by ${why.join(", ")}`}.</p>;
              })}
              {untimed > 0 && <p className="qb-card" role="note"><strong>{untimed} counted answers have no stored time.</strong> They count as zero seconds when ties are broken, so those learners would rank ahead of timed ones on an equal score. This is a known limit that needs a decision before any ranking is published.</p>}
              {result.would_store && (result.would_store.available
                ? <p className="qb-small" role="note">If results were stored now: <strong>{result.would_store.new}</strong> new, <strong>{result.would_store.revised}</strong> revised, <strong>{result.would_store.unchanged}</strong> unchanged, <strong>{result.would_store.not_stored}</strong> not stored.{result.would_store.needs_reason ? " Revising needs a reason." : ""}</p>
                : <p className="qb-small" role="note">Results cannot be stored for this version: only an approved version can produce them.</p>)}
              {result.content_problems && result.content_problems.length > 0 && <div className="qb-card" role="note"><strong>Still to fix before this version can be approved:</strong><ul>{result.content_problems.map((p, i) => <li key={i}>{problemText(p.code)}</li>)}</ul></div>}
              {result.blueprint && result.blueprint.length > 0 && (
                <Table head={["Subject", "Weight", "Topics", "Questions needed", "Questions the bank can supply", "Can the bank fill it?"]}>
                  {result.blueprint.map((b) => <tr key={b.subject_node_id}><td>{b.title}</td><td>{b.weight}%</td><td>{b.topics}</td><td>{b.required_questions}</td><td>{b.reachable_questions}</td><td>{b.can_reach_threshold ? "Yes" : <strong>No</strong>}</td></tr>)}
                </Table>
              )}
            </>
          )}
        </div>
      )}
    </section>
  );
}
