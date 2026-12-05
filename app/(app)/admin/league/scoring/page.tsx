"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Head, Loading, Notice, useAction } from "@/components/interschool/ui";
import { DryRunCard, MethodologyView } from "@/components/league/ReviewCards";
import * as league from "@/lib/api/league";
import { LeagueError } from "@/lib/api/league";
import { listSmeRecords } from "@/lib/api/sme";
import { methodology, subjectsFromDryRun } from "@/lib/league/methodology";

// The scoring methodology in plain words and the scoring dry run, for QuizBox administrators. Nothing here is shown to learners, teachers or parents, and nothing is written.
type Market = { id: string; name: string };
const FEATURES = "/admin/features";

export default function AdminLeagueScoringPage() {
  const [markets, setMarkets] = useState<Market[] | undefined>(undefined), [market, setMarket] = useState(""), [loadError, setLoadError] = useState("");
  const [policies, setPolicies] = useState<league.PolicyEntry[]>([]), [periods, setPeriods] = useState<league.Period[]>([]), [off, setOff] = useState(false);
  const [policyId, setPolicyId] = useState(""), [versionId, setVersionId] = useState(""), [subjects, setSubjects] = useState<ReturnType<typeof subjectsFromDryRun>>([]);
  const [result, setResult] = useState<league.DryRun>(), [reviewOff, setReviewOff] = useState(false);
  const act = useAction();

  const reload = useCallback(async (m: string) => {
    if (!m) return;
    try {
      const [list, per] = await Promise.all([league.policyList(m), league.periods(m)]);
      setPolicies(list); setPeriods(per); setOff(false); setLoadError("");
      const first = list[0]; setPolicyId(first?.policy_id ?? "");
      const approved = [...(first?.versions ?? [])].reverse().find((v) => v.status === "APPROVED") ?? first?.versions[first.versions.length - 1];
      setVersionId(approved?.version_id ?? "");
    } catch (e) { if (e instanceof LeagueError && e.code === "QB_FEATURE_DISABLED") setOff(true); else setLoadError(e instanceof Error ? e.message : "That did not work. Please try again."); }
  }, []);

  useEffect(() => {
    listSmeRecords("markets").then(({ rows }) => { const list = rows.map((r) => ({ id: String(r.id), name: String(r.name ?? r.id) })); setMarkets(list); setMarket(list[0]?.id ?? ""); })
      .catch(() => { setMarkets([]); setLoadError("The list of markets could not be loaded."); });
  }, []);
  useEffect(() => { setResult(undefined); setReviewOff(false); void reload(market); }, [market, reload]);
  useEffect(() => {
    setResult(undefined); setSubjects([]);
    if (!versionId) return;
    let live = true;
    league.policyCheck(versionId).then((c) => { if (live) setSubjects(subjectsFromDryRun(c.subjects)); }).catch(() => { if (live) setSubjects([]); });
    return () => { live = false; };
  }, [versionId]);

  const policy = policies.find((p) => p.policy_id === policyId), version = policy?.versions.find((v) => v.version_id === versionId);
  const doc = useMemo(() => (version ? methodology({ parameters: version.parameters, subjects, version: { versionNo: version.version_no, status: version.status, effectiveFrom: version.effective_from, contentHash: version.content_hash } }) : undefined), [version, subjects]);

  if (!markets) return <><Head title="Academic League scoring" /><Loading error={loadError} /></>;
  return (
    <>
      <Head title="Academic League scoring" lead="How scores are worked out, in plain words, and a dry run that counts what would happen. Nothing here is visible to learners and nothing is written." />
      <p><Link className="qb-link" href="/admin/league">Back to setup</Link></p>
      <Notice error={act.error || loadError} done={act.done} />
      <section className="qb-card"><div className="qb-field"><label htmlFor="lg-market">Market</label>
        <select id="lg-market" value={market} onChange={(e) => setMarket(e.target.value)}>{markets.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select></div></section>
      {off ? (
        <div className="qb-card" role="status"><strong>The scoring policy is switched off.</strong> <Link className="qb-link" href={FEATURES}>Open Features</Link> and turn on “Academic League: scoring policy”. Nothing already recorded is lost when it is off.</div>
      ) : market && policies.length === 0 ? (
        <div className="qb-card" role="status">This market has no scoring policy yet.</div>
      ) : market && (
        <>
          <section className="qb-card">
            <div className="qb-field"><label htmlFor="lg-policy">Scoring policy</label>
              <select id="lg-policy" value={policyId} onChange={(e) => { const p = policies.find((x) => x.policy_id === e.target.value); setPolicyId(e.target.value); setVersionId([...(p?.versions ?? [])].reverse().find((v) => v.status === "APPROVED")?.version_id ?? p?.versions[0]?.version_id ?? ""); }}>
                {policies.map((p) => <option key={p.policy_id} value={p.policy_id}>{p.name}{p.retired_on ? " (retired)" : ""}</option>)}</select></div>
            {policy && policy.versions.length > 0 && (
              <div className="qb-field"><label htmlFor="lg-version">Version</label>
                <select id="lg-version" value={versionId} onChange={(e) => setVersionId(e.target.value)}>
                  {policy.versions.map((v) => <option key={v.version_id} value={v.version_id}>Version {v.version_no}, {v.status.toLowerCase()}{v.effective_from ? `, from ${v.effective_from}` : ""}</option>)}</select></div>
            )}
          </section>
          {doc ? <MethodologyView doc={doc} /> : <div className="qb-card" role="status">This policy has no versions yet.</div>}
          {reviewOff && <div className="qb-card" role="status"><strong>The scoring dry run is switched off.</strong> <Link className="qb-link" href={FEATURES}>Open Features</Link> and turn on “Academic League: scoring dry run”, after the switches it needs.</div>}
          {versionId && (
            <DryRunCard periods={periods} busy={act.busy} result={result}
              onRun={(period, baseline, limit) => void act.run(async () => {
                setReviewOff(false);
                try { setResult(await league.scoringDryRun(versionId, period, baseline, limit)); }
                catch (e) { if (e instanceof LeagueError && e.code === "QB_FEATURE_DISABLED") { setReviewOff(true); setResult(undefined); return; } throw e; }
              })} />
          )}
        </>
      )}
    </>
  );
}
