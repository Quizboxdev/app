"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Head, Loading, Notice, useAction } from "@/components/interschool/ui";
import * as league from "@/lib/api/league";
import { LeagueError } from "@/lib/api/league";
import { listSmeRecords } from "@/lib/api/sme";

type Market = { id: string; name: string };
type View = "INDIVIDUAL" | "AGGREGATE";
const FEATURES = "/admin/features";
const INDEXES = ["QMI", "QPI", "QCI", "QCOI"] as const;
const LEVEL_FALLBACK = ["B7", "B8", "B9", "SHS1", "SHS2", "SHS3"];

const errorText = (error: unknown) => error instanceof LeagueError && error.code === "QB_FEATURE_DISABLED"
  ? "The required ranking switches are off. Open Features and enable the Academic League ranking switches in order."
  : error instanceof Error ? error.message : "The ranking report could not be loaded.";

export default function AdminLeagueRankingsPage() {
  const [markets, setMarkets] = useState<Market[] | undefined>(), [market, setMarket] = useState("");
  const [policies, setPolicies] = useState<league.PolicyEntry[]>([]), [periods, setPeriods] = useState<league.Period[]>([]);
  const [policyId, setPolicyId] = useState(""), [versionId, setVersionId] = useState(""), [periodId, setPeriodId] = useState("");
  const [index, setIndex] = useState<(typeof INDEXES)[number]>("QMI"), [level, setLevel] = useState("B7");
  const [view, setView] = useState<View>("AGGREGATE"), [scope, setScope] = useState<league.InstitutionalScope>("SCHOOL"), [region, setRegion] = useState("");
  const [regions, setRegions] = useState<league.Region[]>([]), [limit, setLimit] = useState("50");
  const [individual, setIndividual] = useState<league.EligiblePreview>(), [aggregate, setAggregate] = useState<league.InstitutionalReport>();
  const [error, setError] = useState(""), [off, setOff] = useState(false);
  const act = useAction();

  useEffect(() => {
    listSmeRecords("markets").then(({ rows }) => {
      const list = rows.map((r) => ({ id: String(r.id), name: String(r.name ?? r.id) }));
      setMarkets(list); setMarket(list[0]?.id ?? "");
    }).catch(() => { setMarkets([]); setError("The list of markets could not be loaded."); });
  }, []);
  useEffect(() => {
    if (!market) return;
    setIndividual(undefined); setAggregate(undefined); setError(""); setOff(false);
    Promise.all([league.policyList(market), league.periods(market), league.regions(market)]).then(([nextPolicies, nextPeriods, nextRegions]) => {
      setPolicies(nextPolicies); setPeriods(nextPeriods); setRegions(nextRegions);
      const nextPolicy = nextPolicies[0]; const nextVersion = [...(nextPolicy?.versions ?? [])].reverse().find((v) => v.status === "APPROVED") ?? nextPolicy?.versions[nextPolicy.versions.length - 1];
      setPolicyId(nextPolicy?.policy_id ?? ""); setVersionId(nextVersion?.version_id ?? ""); setPeriodId(nextPeriods[0]?.id ?? ""); setRegion(nextRegions[0]?.id ?? "");
    }).catch((reason) => { setOff(reason instanceof LeagueError && reason.code === "QB_FEATURE_DISABLED"); setError(errorText(reason)); });
  }, [market]);

  const policy = policies.find((item) => item.policy_id === policyId);
  const version = policy?.versions.find((item) => item.version_id === versionId);
  const levels = useMemo(() => {
    const fromPolicy = Array.isArray(version?.parameters?.level_codes) ? version.parameters.level_codes.filter((v): v is string => typeof v === "string") : [];
    return fromPolicy.length ? fromPolicy : LEVEL_FALLBACK;
  }, [version]);
  useEffect(() => { if (levels.length && !levels.includes(level)) setLevel(levels[0]); }, [levels, level]);

  if (!markets) return <><Head title="Academic League rankings" /><Loading error={error} /></>;
  return (
    <>
      <Head title="Academic League rankings" lead="Administrator preview of eligible learners and institutional cohorts. Results are bounded, provisional where coverage is low, and never published." />
      <p><Link className="qb-link" href="/admin/league">Back to Academic League setup</Link></p>
      <Notice error={act.error || error} done={act.done} />
      {off && <div className="qb-card" role="status"><strong>Ranking preview is switched off.</strong> <Link className="qb-link" href={FEATURES}>Open Features</Link> and enable the required Academic League ranking switches.</div>}
      {!off && market && <>
        <section className="qb-card">
          <h2>Ranking scope</h2>
          <div className="qb-field"><label htmlFor="lr-market">Market</label><select id="lr-market" value={market} onChange={(e) => setMarket(e.target.value)}>{markets.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></div>
          <div className="qb-field"><label htmlFor="lr-policy">Scoring policy</label><select id="lr-policy" value={policyId} onChange={(e) => { const next = policies.find((item) => item.policy_id === e.target.value); setPolicyId(e.target.value); const approved = [...(next?.versions ?? [])].reverse().find((item) => item.status === "APPROVED") ?? next?.versions[next.versions.length - 1]; setVersionId(approved?.version_id ?? ""); }}>{policies.map((item) => <option key={item.policy_id} value={item.policy_id}>{item.name}</option>)}</select></div>
          <div className="qb-field"><label htmlFor="lr-version">Version</label><select id="lr-version" value={versionId} onChange={(e) => setVersionId(e.target.value)}>{policy?.versions.map((item) => <option key={item.version_id} value={item.version_id}>v{item.version_no} · {item.status.toLowerCase()}</option>)}</select></div>
          <div className="qb-field"><label htmlFor="lr-period">Reporting period</label><select id="lr-period" value={periodId} onChange={(e) => setPeriodId(e.target.value)}>{periods.map((item) => <option key={item.id} value={item.id}>{item.academic_year} · Term {item.term}</option>)}</select></div>
          <div className="qb-field"><label htmlFor="lr-index">Index</label><select id="lr-index" value={index} onChange={(e) => setIndex(e.target.value as (typeof INDEXES)[number])}>{INDEXES.map((item) => <option key={item}>{item}</option>)}</select></div>
          <div className="qb-field"><label htmlFor="lr-level">Academic level</label><select id="lr-level" value={level} onChange={(e) => setLevel(e.target.value)}>{levels.map((item) => <option key={item}>{item}</option>)}</select></div>
          <div className="qb-field"><label htmlFor="lr-limit">Maximum rows</label><select id="lr-limit" value={limit} onChange={(e) => setLimit(e.target.value)}>{["25", "50", "100"].map((item) => <option key={item}>{item}</option>)}</select></div>
        </section>
        <section className="qb-card">
          <h2>View</h2>
          <div className="qb-actions"><button className={`qb-btn${view === "AGGREGATE" ? "" : " secondary"}`} type="button" onClick={() => { setView("AGGREGATE"); setIndividual(undefined); }}>Institutional aggregation</button><button className={`qb-btn${view === "INDIVIDUAL" ? "" : " secondary"}`} type="button" onClick={() => { setView("INDIVIDUAL"); setAggregate(undefined); }}>Eligible individual preview</button></div>
          {view === "AGGREGATE" && <><div className="qb-field"><label htmlFor="lr-scope">Group by</label><select id="lr-scope" value={scope} onChange={(e) => setScope(e.target.value as league.InstitutionalScope)}><option value="SCHOOL">School</option><option value="REGION">Region</option><option value="CLASS">Class section</option></select></div>{scope !== "REGION" && regions.length > 0 && <div className="qb-field"><label htmlFor="lr-region">Region filter</label><select id="lr-region" value={region} onChange={(e) => setRegion(e.target.value)}><option value="">All regions</option>{regions.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></div>}</>}
          <button className="qb-btn" type="button" disabled={act.busy || !versionId || !periodId || !level} onClick={() => void act.run(async () => {
            setError(""); setIndividual(undefined); setAggregate(undefined);
            if (view === "INDIVIDUAL") setIndividual(await league.eligiblePreview(versionId, periodId, index, level, Number(limit)));
            else setAggregate(await league.institutionalPreview(versionId, periodId, index, level, scope, region || null, Number(limit)));
          })}>{act.busy ? "Loading…" : "Run preview"}</button>
        </section>
      </>}
      {individual && <section className="qb-card"><h2>Eligible learners</h2><p>{individual.eligible_count} eligible official results · IDs only · not published.</p><div className="qb-table-wrap"><table className="qb-table"><thead><tr><th>Rank</th><th>Learner ID</th><th>Value</th><th>Time</th><th>Completed</th></tr></thead><tbody>{individual.rows.map((row) => <tr key={`${row.learner_user_id}-${row.revision_no}`}><td>{row.rank}{row.shared ? " =" : ""}</td><td>{row.learner_user_id}</td><td>{row.value}</td><td>{row.total_seconds ?? "—"}</td><td>{row.completed_at ? new Date(row.completed_at).toLocaleDateString() : "—"}</td></tr>)}</tbody></table></div></section>}
      {aggregate && <section className="qb-card"><h2>{aggregate.scope[0] + aggregate.scope.slice(1).toLowerCase()} aggregation</h2><p>{aggregate.eligible_count} verified eligible learners · {aggregate.groups_available} groups · minimum cohort {aggregate.minimum_cohort}, participation {aggregate.minimum_participation_pct}%.</p><div className="qb-table-wrap"><table className="qb-table"><thead><tr><th>Rank</th><th>Group</th><th>Average</th><th>Participants</th><th>Coverage</th><th>Status</th></tr></thead><tbody>{aggregate.rows.map((row) => <tr key={row.group_id}><td>{row.rank}</td><th scope="row">{row.group_name}</th><td>{row.average_value ?? "—"}</td><td>{row.participant_count}/{row.eligible_count}</td><td>{row.participation_pct}%</td><td>{row.qualification_status}</td></tr>)}</tbody></table></div>{aggregate.rows_returned < aggregate.groups_available && <p className="qb-muted">Showing {aggregate.rows_returned} of {aggregate.groups_available} groups. Increase the row limit to inspect more.</p>}</section>}
    </>
  );
}
