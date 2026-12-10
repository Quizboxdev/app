import type { IntegrityDispute, IntegrityQueue, IntegrityTrailEntry } from "@/lib/api/league";
import { Row, Stat, Table } from "@/components/interschool/ui";
import { dateText, periodText } from "@/lib/league/trophies";
import { actionText, MAX_REASON, MIN_REASON, STATUS_TEXT, subjectText } from "@/lib/league/review";

// Display for the administrator integrity queue. Every button only asks the page to call a database function, which checks the person again.
const who = (name: string | null, id: string) => name ?? id;
type HoldKind = "LEARNER" | "RESULT" | "BADGE";
export type QueueActions = {
  onEvidence: (ledgerId: string, decision: "CLEAR" | "EXCLUDED", eligibility: IntegrityQueue["evidence"][number]["eligibility"]) => void;
  onResult: (resultId: string, decision: "CLEARED" | "CONFIRMED") => void;
  onHold: (kind: HoldKind, ref: string) => void;
  onRelease: (holdId: string) => void;
  onOpen: (disputeId: string) => void;
};

export function QueueCounts({ counts }: { counts: IntegrityQueue["counts"] }) {
  return <Row><Stat label="Review requests" value={counts.disputes} /><Stat label="Flagged answers" value={counts.evidence} /><Stat label="Flagged results" value={counts.results} /><Stat label="Active holds" value={counts.holds} /></Row>;
}

export function QueueTables({ queue, busy, actions }: { queue: IntegrityQueue; busy: boolean; actions: QueueActions }) {
  const button = (label: string, onClick: () => void) => <button type="button" className="qb-link-btn" disabled={busy} onClick={onClick}>{label}</button>;
  return <>
    <section className="qb-card"><h2>Review requests waiting</h2>
      {queue.disputes.length === 0 ? <p className="qb-muted">None.</p> : <Table head={["Learner", "About", "Asked by", "Asked", ""]}>{queue.disputes.map((d) => <tr key={d.dispute_id}>
        <td>{who(d.learner_name, d.learner_user_id)}</td><td>{subjectText(d.target_type, d.subject)}</td><td>{d.opened_as === "GUARDIAN" ? "Guardian" : "Learner"}</td><td>{dateText(d.opened_at)}</td>
        <td>{button("Open", () => actions.onOpen(d.dispute_id))}</td></tr>)}</Table>}
    </section>
    <section className="qb-card"><h2>Flagged answers</h2>
      {queue.evidence.length === 0 ? <p className="qb-muted">None.</p> : <Table head={["Learner", "Answer", "Why flagged", "Flagged", ""]}>{queue.evidence.map((e) => <tr key={e.ledger_id}>
        <td>{who(e.learner_name, e.learner_user_id)}</td><td>{e.source.toLowerCase()} · {e.outcome.toLowerCase()} · {dateText(e.occurred_at)}</td><td>{e.reason}</td><td>{dateText(e.flagged_at)}</td>
        <td><Row>{button("Clear", () => actions.onEvidence(e.ledger_id, "CLEAR", e.eligibility))}{button("Exclude", () => actions.onEvidence(e.ledger_id, "EXCLUDED", e.eligibility))}{button("Hold learner", () => actions.onHold("LEARNER", e.learner_user_id))}</Row></td></tr>)}</Table>}
    </section>
    <section className="qb-card"><h2>Flagged results</h2>
      {queue.results.length === 0 ? <p className="qb-muted">None.</p> : <Table head={["Learner", "Result", "Why flagged", "Flagged", ""]}>{queue.results.map((r) => <tr key={r.result_id}>
        <td>{who(r.learner_name, r.learner_user_id)}</td><td>{subjectText("RESULT", { index: r.index, label: null, period: r.period })}</td><td>{r.reason}</td><td>{dateText(r.flagged_at)}</td>
        <td><Row>{button("Clear", () => actions.onResult(r.result_id, "CLEARED"))}{button("Confirm concern", () => actions.onResult(r.result_id, "CONFIRMED"))}{button("Hold result", () => actions.onHold("RESULT", r.result_id))}</Row></td></tr>)}</Table>}
    </section>
    <section className="qb-card"><h2>Active holds</h2>
      <p className="qb-muted">A hold stops a badge being issued and a leaderboard being approved or published for that learner. It does not take back what is already issued or public.</p>
      {queue.holds.length === 0 ? <p className="qb-muted">None.</p> : <Table head={["Learner", "Covers", "Reason", "Placed", ""]}>{queue.holds.map((h) => <tr key={h.hold_id}>
        <td>{who(h.learner_name, h.learner_user_id)}</td><td>{h.kind === "LEARNER" ? "Everything" : `${h.index ?? "Badges"} · ${periodText(h.period)}`}</td><td>{h.reason}</td><td>{dateText(h.placed_at)}</td>
        <td>{button("Release", () => actions.onRelease(h.hold_id))}</td></tr>)}</Table>}
    </section>
  </>;
}

const FACT_TEXT: Record<string, string> = {
  status: "Status", value: "Figure", total_seconds: "Counted seconds", revision_no: "Revision asked about", latest_revision_no: "Latest revision", computed_at: "Worked out",
  credential_id: "Credential", material: "Material", rank: "Rank", eligible_cohort: "Cohort", verification_status: "Badge status", revocation_reason: "Why revoked", awarded_at: "Awarded",
};

export function DisputeCard({ dispute, busy, onDecide, onHold, onClose }: {
  dispute: IntegrityDispute; busy: boolean;
  onDecide: (outcome: "UPHELD" | "REJECTED", reason: string, message: string) => void; onHold: (kind: HoldKind, ref: string) => void; onClose: () => void;
}) {
  const ref = dispute.target_type === "RESULT" ? dispute.facts?.result_id : dispute.facts?.award_id;
  return <section className="qb-card" aria-labelledby="ig-dispute">
    <h2 id="ig-dispute">{subjectText(dispute.target_type, dispute.subject)}</h2>
    <p className="qb-muted">{who(dispute.learner_name, dispute.learner_user_id)} · asked by {dispute.opened_as === "GUARDIAN" ? "a guardian" : "the learner"} on {dateText(dispute.opened_at)} · {STATUS_TEXT[dispute.status].label} · {dispute.active_holds} active hold{dispute.active_holds === 1 ? "" : "s"}</p>
    <p style={{ whiteSpace: "pre-wrap" }}>{dispute.statement}</p>
    {dispute.facts ? <dl>{Object.entries(dispute.facts).filter(([k, v]) => FACT_TEXT[k] && v !== null).map(([k, v]) => <div key={k}><dt className="qb-muted">{FACT_TEXT[k]}</dt><dd>{String(v)}</dd></div>)}</dl> : <p className="qb-muted">The record this is about is no longer there.</p>}
    {dispute.decisions.length > 0 ? <><h3>Decisions so far</h3><Table head={["Decision", "Internal reason", "Message sent", "When"]}>{dispute.decisions.map((d, i) => <tr key={i}><td>{STATUS_TEXT[d.outcome].label}</td><td>{d.reason}</td><td>{d.learner_message ?? "None"}</td><td>{dateText(d.decided_at)}</td></tr>)}</Table></> : null}
    <form style={{ display: "grid", gap: "0.75rem" }} onSubmit={(e) => {
      e.preventDefault();
      const data = new FormData(e.currentTarget);
      onDecide(data.get("outcome") === "UPHELD" ? "UPHELD" : "REJECTED", String(data.get("reason") ?? ""), String(data.get("message") ?? ""));
    }}>
      <h3>{dispute.decisions.length > 0 ? "Record a new decision" : "Decide"}</h3>
      <p className="qb-muted">Recording a decision changes no result, badge or hold. Make any correction with the usual tools.</p>
      <div className="qb-field"><label htmlFor="ig-outcome">Decision</label><select id="ig-outcome" name="outcome" required defaultValue=""><option value="" disabled>Choose</option><option value="UPHELD">Agree with the request</option><option value="REJECTED">Do not change</option></select></div>
      <div className="qb-field"><label htmlFor="ig-reason">Reason (administrators only)</label><textarea id="ig-reason" name="reason" required minLength={MIN_REASON} maxLength={MAX_REASON} rows={3} /></div>
      <div className="qb-field"><label htmlFor="ig-message">Message for the learner and guardian (optional)</label><textarea id="ig-message" name="message" maxLength={MAX_REASON} rows={2} /></div>
      <Row>
        <button type="submit" className="qb-btn" disabled={busy}>Save decision</button>
        {typeof ref === "string" ? <button type="button" className="qb-btn qb-btn-secondary" disabled={busy} onClick={() => onHold(dispute.target_type, ref)}>Place a hold</button> : null}
        <button type="button" className="qb-link-btn" onClick={onClose}>Close</button>
      </Row>
    </form>
  </section>;
}

// For something that is not in the queue yet: flag a stored result, or place a hold, by its ID (shown on the ranking and registry screens).
export function ByIdForm({ busy, onFlag, onHold }: { busy: boolean; onFlag: (resultId: string) => void; onHold: (kind: HoldKind, ref: string) => void }) {
  return <form className="qb-card" style={{ display: "grid", gap: "0.75rem" }} onSubmit={(e) => {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const ref = String(data.get("ref") ?? "").trim(), action = String(data.get("action") ?? "");
    if (!ref) return;
    if (action === "FLAG") onFlag(ref); else if (action === "LEARNER" || action === "RESULT" || action === "BADGE") onHold(action, ref);
  }}>
    <h2>Flag or hold by ID</h2>
    <div className="qb-field"><label htmlFor="ig-action">What to do</label><select id="ig-action" name="action" required defaultValue="FLAG">
      <option value="FLAG">Flag a stored result</option><option value="RESULT">Hold a stored result</option><option value="BADGE">Hold a badge</option><option value="LEARNER">Hold a learner (everything)</option></select></div>
    <div className="qb-field"><label htmlFor="ig-ref">ID</label><input id="ig-ref" name="ref" required pattern="[0-9a-fA-F\-]{36}" /></div>
    <div><button type="submit" className="qb-btn qb-btn-secondary" disabled={busy}>Continue</button></div>
  </form>;
}

export function TrailTable({ trail }: { trail: IntegrityTrailEntry[] }) {
  return <section className="qb-card"><h2>Recent decisions</h2>
    {trail.length === 0 ? <p className="qb-muted">Nothing recorded yet.</p> : <Table head={["When", "What", "Reason", "By"]}>{trail.map((t) => <tr key={t.seq}>
      <td>{dateText(t.at)}</td><td>{actionText(t.action)}</td><td>{typeof t.details.reason === "string" ? t.details.reason : ""}</td><td className="qb-small">{t.actor_user_id ?? "System"}</td></tr>)}</Table>}
  </section>;
}
