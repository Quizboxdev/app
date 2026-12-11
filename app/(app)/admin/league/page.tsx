"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Head, Loading, Notice, useAction } from "@/components/interschool/ui";
import { BackfillCard, MappingCard, PeriodsCard, RegionsCard } from "@/components/league/LeagueCards";
import * as league from "@/lib/api/league";
import { LeagueError } from "@/lib/api/league";
import { listSmeRecords } from "@/lib/api/sme";
import type { BackfillPreview } from "@/lib/league/text";
import { type FlagMap } from "@/lib/core/config";
import { loadFlags } from "@/lib/api/core";

// Setup for the Academic League, for QuizBox administrators: regions and districts, links from schools, terms, and the one-off enrolment of existing learners.
// Everything is a database function that checks the person and the switch; nothing here is decided in the browser.
type Market = { id: string; name: string };

export default function AdminLeaguePage() {
  const [markets, setMarkets] = useState<Market[] | undefined>(undefined), [market, setMarket] = useState(""), [loadError, setLoadError] = useState("");
  const [regions, setRegions] = useState<league.Region[]>([]), [periods, setPeriods] = useState<league.Period[]>([]), [off, setOff] = useState(false);
  const [geo, setGeo] = useState<league.GeoPreview>(), [geoOk, setGeoOk] = useState(false);
  const [flags, setFlags] = useState<FlagMap>();
  const [plan, setPlan] = useState<BackfillPreview>(), [planOk, setPlanOk] = useState(false), [done, setDone] = useState<league.Backfilled>(), [diff, setDiff] = useState<league.Reconcile>();

  const reload = useCallback(async (m: string) => {
    if (!m) return;
    try { const [r, p] = await Promise.all([league.regions(m), league.periods(m)]); setRegions(r); setPeriods(p); setOff(false); setLoadError(""); }
    catch (e) { if (e instanceof LeagueError && e.code === "QB_FEATURE_DISABLED") setOff(true); else setLoadError(e instanceof Error ? e.message : "That did not work. Please try again."); }
  }, []);
  const act = useAction(async () => { await reload(market); });

  useEffect(() => {
    listSmeRecords("markets").then(({ rows }) => { const list = rows.map((r) => ({ id: String(r.id), name: String(r.name ?? r.id) })); setMarkets(list); setMarket(list[0]?.id ?? ""); })
      .catch(() => { setMarkets([]); setLoadError("The list of markets could not be loaded."); });
  }, []);
  useEffect(() => { loadFlags().then(setFlags).catch(() => setFlags(undefined)); }, []);
  useEffect(() => { setGeo(undefined); setGeoOk(false); setPlan(undefined); setPlanOk(false); setDone(undefined); setDiff(undefined); void reload(market); }, [market, reload]);

  if (!markets) return <><Head title="Academic League setup" /><Loading error={loadError} /></>;
  const name = markets.find((m) => m.id === market)?.name ?? "this market";
  return (
    <>
      <Head title="Academic League setup" lead="Regions, school links, terms and the enrolment of existing learners. Nothing here is visible to learners or schools yet." />
      <p><Link className="qb-link" href="/admin/league/scoring">Scoring methodology and dry run</Link></p>
      {flags?.league_curriculum_console ? <p><Link className="qb-link" href="/admin/league/curriculum">Curriculum evidence console</Link></p> : null}
      {flags?.league_institutional_aggregation ? <p><Link className="qb-link" href="/admin/league/rankings">Ranking and institutional aggregation</Link></p> : null}
      {flags?.league_badge_design_v1 ? <p><Link className="qb-link" href="/admin/league/badges">Q-Badge design fixtures</Link></p> : null}
      {flags?.league_badge_issuance ? <p><Link className="qb-link" href="/admin/league/badges/registry">Q-Badge registry review</Link></p> : null}
      {flags?.league_results_console_v1 ? <p><Link className="qb-link" href="/admin/league/results">Results and corrections</Link></p> : null}
      {flags?.league_special_awards_v1 ? <p><Link className="qb-link" href="/admin/league/achievements">Special achievements</Link></p> : null}
      {flags?.league_badge_issuing_v1 ? <p><Link className="qb-link" href="/admin/league/badges/issue">Issue Q-Badges</Link></p> : null}
      {flags?.league_integrity_v1 ? <p><Link className="qb-link" href="/admin/league/integrity">Integrity review and review requests</Link></p> : null}
      {flags?.league_public_leaderboard_v1 ? <p><Link className="qb-link" href="/admin/league/publication">Leaderboard publication</Link></p> : null}
      <Notice error={act.error || loadError} done={act.done} />
      <section className="qb-card"><div className="qb-field"><label htmlFor="lg-market">Market</label>
        <select id="lg-market" value={market} onChange={(e) => setMarket(e.target.value)}>{markets.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select></div></section>
      {off ? (
        <div className="qb-card" role="status"><strong>The Academic League is switched off.</strong> <Link className="qb-link" href="/admin/features">Open Features</Link> and turn on “Academic League: regions, periods and enrolments”. Nothing already recorded is lost when it is off.</div>
      ) : market && (
        <>
          <RegionsCard regions={regions} busy={act.busy} onRegion={(n) => void act.run(() => league.createRegion(market, n), "Region added.")} onDistrict={(r, n) => void act.run(() => league.createDistrict(r, n), "District added.")} />
          <MappingCard marketName={name} preview={geo} confirmed={geoOk} busy={act.busy} onConfirm={setGeoOk}
            onCheck={() => void act.run(async () => { setGeo(await league.geoPreview(market)); setGeoOk(false); })}
            onApply={() => void act.run(async () => { const r = await league.geoApply(market); setGeo(undefined); setGeoOk(false); return r; }, "Regions and districts created and schools linked.")} />
          <PeriodsCard periods={periods} busy={act.busy} onCreate={(y, t, f, to) => void act.run(() => league.createPeriod(market, y, t, f, to), "Term added.")} />
          <BackfillCard marketName={name} preview={plan} result={done} reconcile={diff} confirmed={planOk} busy={act.busy} onConfirm={setPlanOk}
            onCheck={() => void act.run(async () => { setPlan(await league.backfillPreview(market)); setPlanOk(false); setDone(undefined); })}
            onApply={() => void act.run(async () => { setDone(await league.backfillApply(market)); setPlan(await league.backfillPreview(market)); setPlanOk(false); })}
            onReconcile={() => void act.run(async () => { setDiff(await league.reconcileReport(market)); })} />
        </>
      )}
    </>
  );
}
