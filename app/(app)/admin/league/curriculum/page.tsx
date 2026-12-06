import Link from "next/link";
import { notFound } from "next/navigation";
import type { Period, PolicyEntry } from "@/lib/api/league";
import { Head } from "@/components/interschool/ui";
import { LearnerEvidence } from "./LearnerEvidence";
import { cleanDate, cleanId, cleanNodeType, curriculumConsoleClient, NODE_TYPES, ROUTE, type CountsReport, type ThresholdsReport } from "./data";

type Search = Record<string, string | string[] | undefined>;

export default async function CurriculumConsole({ searchParams }: { searchParams: Promise<Search> }) {
  const client = await curriculumConsoleClient();
  if (!client) notFound();
  const query = await searchParams;
  const { data: markets, error: marketError } = await client.from("markets").select("id,name").order("name");
  const selected = markets?.find((market) => market.id === cleanId(query.market)) ?? markets?.[0];
  if (!selected || marketError) return <><Head title="Curriculum evidence" /><p role="status">No markets could be loaded.</p></>;

  const on = cleanDate(query.on);
  const type = cleanNodeType(query.type);
  const sample = ["25", "50", "100"].find((n) => n === query.sample) ?? "50";
  const [{ data: policies, error: policyError }, { data: periods, error: periodError }, { data: rawThresholds, error: thresholdError }] = await Promise.all([
    client.rpc("league_policy_list", { p_market: selected.id }),
    client.rpc("league_periods", { p_market: selected.id }),
    client.rpc("league_curriculum_thresholds_get", { p_market: selected.id, p_on: on }),
  ]);
  const versions = ((policies ?? []) as PolicyEntry[]).flatMap((policy) =>
    policy.versions.map((version) => ({ id: version.version_id, label: `${policy.name} · v${version.version_no} · ${version.status.toLowerCase()}`, status: version.status })),
  );
  const version = versions.find((item) => item.id === cleanId(query.version)) ?? versions.find((item) => item.status === "APPROVED") ?? versions[0];
  const terms = (periods ?? []) as Period[];
  const period = terms.find((item) => item.id === cleanId(query.period)) ?? terms[0];
  const thresholds = rawThresholds as ThresholdsReport | null;
  const fetchCounts = query.run === "counts" && version && period;
  const { data: rawCounts, error: reportError } = fetchCounts
    ? await client.rpc("league_curriculum_deficiency_counts", { p_version: version.id, p_period: period.id, p_node_type: type, p_on: on, p_limit: Number(sample) })
    : { data: null, error: null };
  const counts = rawCounts as CountsReport | null;

  return (
    <>
      <Head title="Curriculum evidence" lead="Review curriculum findings, evidence sufficiency and thresholds." />
      <p><Link className="qb-link" href="/admin/league">Academic League setup</Link></p>
      <section className="qb-card">
        <h2>Reporting scope</h2>
        <form action={ROUTE} method="get">
          <div className="qb-field"><label htmlFor="cc-market">Market</label><select id="cc-market" name="market" defaultValue={selected.id}>
            {markets?.map((market) => <option key={market.id} value={market.id}>{market.name}</option>)}
          </select></div>
          <button className="qb-btn">Load market</button>
        </form>
        {policyError || periodError ? <p role="status">The policy or reporting periods could not be loaded.</p> : version && period
          ? <form action={ROUTE} method="get">
              <input type="hidden" name="market" value={selected.id} />
              <div className="qb-field"><label htmlFor="cc-policy">Scoring policy</label><select name="version" id="cc-policy" defaultValue={version.id}>
                {versions.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
              </select></div>
              <div className="qb-field"><label htmlFor="cc-term">Reporting period</label><select name="period" id="cc-term" defaultValue={period.id}>
                {terms.map((item) => <option key={item.id} value={item.id}>{item.academic_year} · Term {item.term}</option>)}
              </select></div>
              <div className="qb-field"><label htmlFor="cc-type">Curriculum level</label><select name="type" id="cc-type" defaultValue={type}>
                {NODE_TYPES.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
              </select></div>
              <div className="qb-field"><label htmlFor="cc-date">Threshold date</label><input type="date" name="on" id="cc-date" defaultValue={on ?? ""} /></div>
              <div className="qb-field"><label htmlFor="cc-sample">Maximum learners to sample</label><select name="sample" id="cc-sample" defaultValue={sample}>
                {["25", "50", "100"].map((value) => <option key={value}>{value}</option>)}
              </select></div>
              <button className="qb-btn" name="run" value="counts">Run counts report</button>
            </form>
          : <p role="status">Add a scoring policy and reporting period for this market to continue.</p>}
      </section>
      {reportError && <p className="qb-card" role="status">{reportError.message.includes("QB_FEATURE_DISABLED") ? "Deficiency reporting is switched off." : "The counts report could not be loaded."}</p>}
      {counts && (counts.problems.length ? <p className="qb-card" role="status">Review the scoring policy setup before running counts.</p> :
        <section className="qb-card">
          <h2>Findings and gaps in evidence</h2>
          <p>Looked at {counts.learners_looked_at} of {counts.learners_total} learners. Found {counts.deficiencies} findings and {counts.gaps_in_evidence} gaps in evidence.</p>
          {counts.nodes_listed < counts.nodes_total && <p>Showing {counts.nodes_listed} of {counts.nodes_total} curriculum nodes.</p>}
          {counts.nodes.length === 0 ? <p role="status">There are no curriculum nodes at this level in this policy.</p> :
            <div className="qb-table-wrap"><table className="qb-table">
              <thead><tr><th scope="col">Node</th><th scope="col">Findings</th><th scope="col">Gaps in evidence</th><th scope="col">Bank questions</th></tr></thead>
              <tbody>{counts.nodes.map((node) => <tr key={node.node_id}><th scope="row">{node.title}</th><td>{node.with_deficiency}</td>
                <td>{node.with_gap_in_evidence}</td><td>{node.bank_questions}</td></tr>)}</tbody>
            </table></div>}
        </section>)}
      <section className="qb-card">
        <h2>Evidence thresholds</h2>
        {thresholds ? <>
          <p>{thresholds.source === "DEFAULTS" ? "Proposed defaults awaiting owner confirmation" : `Version ${thresholds.version_no}, effective ${thresholds.effective_from}`}</p>
          <dl>
            <dt>Minimum distinct questions</dt><dd>{thresholds.parameters.min_distinct_questions}</dd>
            <dt>Minimum distinct days</dt><dd>{thresholds.parameters.min_distinct_days}</dd>
            <dt>Minimum independent share</dt><dd>{thresholds.parameters.independent_share_pct}%</dd>
            <dt>Verified accuracy threshold</dt><dd>{thresholds.parameters.verified_accuracy_pct}%</dd>
            <dt>Deficiency accuracy threshold</dt><dd>{thresholds.parameters.deficiency_accuracy_pct}%</dd>
          </dl>
        </> : <p role="status">{thresholdError?.message.includes("QB_FEATURE_DISABLED") ? "Evidence sufficiency is switched off." : "Thresholds could not be loaded."}</p>}
      </section>
      {version && period && <LearnerEvidence key={`${version.id}/${period.id}/${on}`} version={version.id} period={period.id} on={on} />}
    </>
  );
}
