"use client";

import { useActionState } from "react";
import { loadLearnerEvidence } from "./actions";

const stateLabel = {
  VERIFIED: "Verified",
  DEVELOPING: "Developing",
  INSUFFICIENT_EVIDENCE: "Insufficient evidence",
} as const;

export function LearnerEvidence({ version, period, on }: { version: string; period: string; on: string | null }) {
  const [reply, submit, pending] = useActionState(loadLearnerEvidence, null);
  const report = reply && "drill" in reply ? reply : null;
  const context = <><input type="hidden" name="version" value={version} /><input type="hidden" name="period" value={period} /><input type="hidden" name="on" value={on ?? ""} /></>;
  return (
    <section className="qb-card">
      <h2>Learner curriculum evidence</h2>
      <form action={submit}>
        {context}
        <div className="qb-field"><label htmlFor="league-learner-id">Learner ID</label><input id="league-learner-id" name="learner" required defaultValue={report?.learner} autoComplete="off" /></div>
        <button className="qb-btn" disabled={pending}>Open required subjects</button>
      </form>
      {reply && "notice" in reply && <p role="status">{reply.notice}</p>}
      {report && <>
        {report.drill.node && <form action={submit} className="qb-field">
          {context}<input type="hidden" name="learner" value={report.learner} />
          <nav aria-label="Curriculum path">
            <button className="qb-link" disabled={pending} name="node" value="">Subjects</button>
            {report.drill.node.path.map((node) => <button className="qb-link" disabled={pending} key={node.node_id} name="node" value={node.node_id}>{node.title}</button>)}
          </nav>
        </form>}
        <p>{report.drill.total.eligible} eligible answers · {report.drill.total.in_sample} in the scoring sample</p>
        {report.sufficiency.node && <p>
          {stateLabel[report.sufficiency.node.evidence.state]} · {report.sufficiency.node.coverage.verified} of {report.sufficiency.node.coverage.indicators} indicators verified
        </p>}
        {!!report.drill.children.length && <form action={submit}>
          {context}<input type="hidden" name="learner" value={report.learner} />
          <div className="qb-table-wrap"><table className="qb-table">
            <thead><tr><th scope="col">Node</th><th scope="col">Eligible</th><th scope="col">In sample</th><th scope="col">Evidence state</th></tr></thead>
            <tbody>{report.drill.children.map((node) => {
              const evidence = report.sufficiency.children.find((item) => item.node_id === node.node_id);
              return <tr key={node.node_id}>
                <th scope="row"><button className="qb-link" disabled={pending} name="node" value={node.node_id}>{node.title}</button></th>
                <td>{node.total.eligible}</td><td>{node.total.in_sample}</td>
                <td>{evidence ? stateLabel[evidence.evidence.state] : "Unavailable"}</td>
              </tr>;
            })}</tbody>
          </table></div>
        </form>}
        {report.drill.node && <details>
          <summary>Evidence rows attached to this node</summary>
          {!report.drill.rows.length ? <p>No answer rows are attached to this node.</p> : <div className="qb-table-wrap"><table className="qb-table">
            <thead><tr><th scope="col">Date (UTC)</th><th scope="col">Outcome</th><th scope="col">Placement</th><th scope="col">Attribution</th></tr></thead>
            <tbody>{report.drill.rows.map((row) => <tr key={row.ledger_id}><td>{row.occurred_at.slice(0, 10)}</td>
              <td>{row.outcome.toLowerCase()}</td><td>{row.place.toLowerCase().replaceAll("_", " ")}</td>
              <td>{row.shared ? "Shared" : "This node"}</td></tr>)}</tbody>
          </table></div>}
        </details>}
      </>}
    </section>
  );
}
