"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Head, Loading, Notice, useAction } from "@/components/interschool/ui";
import { PrepareCard, SnapshotCard } from "@/components/league/PublicationCards";
import * as league from "@/lib/api/league";
import { LeagueError } from "@/lib/api/league";
import { listSmeRecords } from "@/lib/api/sme";

// Prepare, approve and publish public leaderboard snapshots. Every step is a database function that checks the person and the switches.
type Market = { id: string; name: string };
const LEVEL_FALLBACK = ["B7", "B8", "B9", "SHS1", "SHS2", "SHS3"];
const message = (e: unknown) => (e instanceof Error ? e.message : "That did not work. Please try again.");

export default function AdminLeaguePublicationPage() {
  const [markets, setMarkets] = useState<Market[]>(), [market, setMarket] = useState(""), [loadError, setLoadError] = useState(""), [off, setOff] = useState(false);
  const [items, setItems] = useState<league.PublicationItem[]>(), [policies, setPolicies] = useState<league.PolicyEntry[]>([]), [periods, setPeriods] = useState<league.Period[]>([]);
  const [previews, setPreviews] = useState<Record<string, league.PublicationRows>>({});

  const reload = useCallback(async (m: string) => {
    if (!m) return;
    try { setItems(await league.publicationList(m)); setOff(false); setLoadError(""); }
    catch (e) { setItems(undefined); if (e instanceof LeagueError && e.code === "QB_FEATURE_DISABLED") setOff(true); else setLoadError(message(e)); }
  }, []);
  const refresh = useCallback(async () => { await reload(market); }, [reload, market]);
  const act = useAction(refresh);

  useEffect(() => {
    listSmeRecords("markets").then(({ rows }) => { const list = rows.map((r) => ({ id: String(r.id), name: String(r.name ?? r.id) })); setMarkets(list); setMarket(list[0]?.id ?? ""); })
      .catch(() => { setMarkets([]); setLoadError("The list of markets could not be loaded."); });
  }, []);
  useEffect(() => {
    setItems(undefined); setPolicies([]); setPeriods([]); setPreviews({}); setOff(false); setLoadError("");
    if (!market) return;
    let live = true;
    void reload(market);
    Promise.all([league.policyList(market), league.periods(market)]).then(([p, t]) => { if (live) { setPolicies(p); setPeriods(t); } }).catch(() => { /* the snapshot list reports why */ });
    return () => { live = false; };
  }, [market, reload]);

  if (!markets) return <><Head title="Leaderboard publication" /><Loading error={loadError} /></>;
  const approved = policies.flatMap((p) => p.versions.filter((v) => v.status === "APPROVED").map((v) => ({ id: v.version_id, label: `${p.name} v${v.version_no}`, parameters: v.parameters })));
  const codes = approved.flatMap((v) => (Array.isArray(v.parameters?.level_codes) ? v.parameters.level_codes.filter((c): c is string => typeof c === "string") : []));
  const levels = codes.length ? [...new Set(codes)] : LEVEL_FALLBACK;
  return (
    <>
      <Head title="Leaderboard publication" lead="Prepare a snapshot, check the names, approve it, then publish it to the public Academic League page." />
      <p><Link className="qb-link" href="/admin/league">Back to Academic League setup</Link></p>
      <Notice error={act.error || loadError} done={act.done} />
      <section className="qb-card"><div className="qb-field"><label htmlFor="pb-market">Market</label>
        <select id="pb-market" value={market} onChange={(e) => setMarket(e.target.value)}>{markets.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select></div></section>
      {off ? (
        <div className="qb-card" role="status"><strong>Publication is switched off.</strong> The public leaderboard switch and the switches it needs are off, so nothing can be prepared, approved or published. <Link className="qb-link" href="/admin/features">Open Features</Link></div>
      ) : !items ? (!loadError && <Loading />) : (
        <>
          <PrepareCard key={market} versions={approved} periods={periods.map((p) => ({ id: p.id, label: `${p.academic_year} · Term ${p.term}` }))} levels={levels} busy={act.busy}
            onPrepare={(i) => void act.run(() => league.publicationPrepare(i.version, i.period, i.level, i.category, i.notes), "Draft prepared. It is not public.")} />
          {items.length === 0 && <p className="qb-card" role="status">No snapshots yet for this market.</p>}
          {items.map((item) => (
            <SnapshotCard key={item.snapshot_id} item={item} preview={previews[item.snapshot_id]} busy={act.busy}
              onPreview={() => void act.run(async () => { const rows = await league.publicationRows(item.snapshot_id); setPreviews((all) => ({ ...all, [item.snapshot_id]: rows })); })}
              onApprove={() => void act.run(() => league.publicationApprove(item.snapshot_id), "Approved. It is still not public.")}
              onPublish={() => void act.run(() => league.publicationPublish(item.snapshot_id), "Published. The board is now public.")}
              onRetire={(reason) => void act.run(() => league.publicationRetire(item.snapshot_id, reason), "Taken down. It is not public.")} />
          ))}
        </>
      )}
    </>
  );
}
