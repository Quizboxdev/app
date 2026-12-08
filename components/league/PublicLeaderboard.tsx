"use client";

import { useEffect, useMemo, useState } from "react";
import * as league from "@/lib/api/league";
import { LeagueError } from "@/lib/api/league";

const LEVELS = ["B7", "B8", "B9", "SHS1", "SHS2", "SHS3"];
const CATEGORIES = [
  { key: "MASTERY", label: "Mastery", hint: "QMI" },
  { key: "PRACTICE", label: "Practice", hint: "QPI" },
  { key: "COMPETITION", label: "Competition", hint: "QCI" },
  { key: "CURRICULUM", label: "Curriculum coverage", hint: "QCOI" },
] as const;

const valid = (value: string | null, allowed: readonly string[], fallback: string) => value && allowed.includes(value) ? value : fallback;
const errorText = (reason: unknown) => reason instanceof LeagueError && reason.code === "QB_FEATURE_DISABLED"
  ? "The public Academic League is not open yet. Approved snapshots remain private until the owner enables publication."
  : reason instanceof Error ? reason.message : "The leaderboard could not be loaded.";

export default function PublicLeaderboard() {
  const [markets, setMarkets] = useState<league.PublicMarket[] | null>(null);
  const [market, setMarket] = useState("");
  const [level, setLevel] = useState("B7");
  const [category, setCategory] = useState("MASTERY");
  const [board, setBoard] = useState<league.PublicLeaderboard>();
  const [myRank, setMyRank] = useState<league.PublicMyRank>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const query = useMemo(() => new URLSearchParams(typeof window === "undefined" ? "" : window.location.search), []);
  useEffect(() => {
    let live = true;
    league.publicMarkets().then((items) => {
      if (!live) return;
      const first = items[0]?.id ?? "";
      setMarkets(items);
      setMarket(valid(query.get("market"), items.map((item) => item.id), first));
      setLevel(valid(query.get("level"), LEVELS, "B7"));
      setCategory(valid(query.get("category"), CATEGORIES.map((item) => item.key), "MASTERY"));
    }).catch((reason) => { if (live) { setMarkets([]); setError(errorText(reason)); } });
    return () => { live = false; };
  }, [query]);

  useEffect(() => {
    if (!market) return;
    const params = new URLSearchParams({ market, level, category });
    window.history.replaceState(null, "", `/league?${params.toString()}`);
    let live = true;
    setBusy(true); setError(""); setBoard(undefined); setMyRank(undefined);
    Promise.all([league.publicLeaderboard(market, level, category), league.publicMyRank(market, level, category)])
      .then(([nextBoard, nextRank]) => { if (live) { setBoard(nextBoard); setMyRank(nextRank); } })
      .catch((reason) => { if (live) setError(errorText(reason)); })
      .finally(() => { if (live) setBusy(false); });
    return () => { live = false; };
  }, [market, level, category]);

  const selectedCategory = CATEGORIES.find((item) => item.key === category) ?? CATEGORIES[0];
  return <main className="qbp-wrap" style={{ paddingTop: 40, paddingBottom: 72 }}>
    <div style={{ maxWidth: 920, margin: "0 auto" }}>
      <p className="qbp-meta" style={{ letterSpacing: ".08em", textTransform: "uppercase" }}>QuizBox Academic League</p>
      <h1 className="qbp-h1" style={{ marginBottom: 10 }}>The leaderboard, when the evidence is ready.</h1>
      <p className="qbp-body" style={{ maxWidth: 680 }}>Published boards use an approved snapshot, a fixed methodology and the consent rules for learners. Scores are never read live from private assessment records.</p>
      {error && <div role="alert" className="qbp-card" style={{ marginTop: 22, borderColor: "#b42318" }}>{error}</div>}
      {!markets && !error && <p className="qbp-card" role="status" style={{ marginTop: 22 }}>Loading markets…</p>}
      {markets && <>
        <section className="qbp-card" aria-label="Leaderboard filters" style={{ marginTop: 24, display: "grid", gap: 14 }}>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(180px,1fr))", gap: 12 }}>
            <label className="qbp-field">Market<select value={market} onChange={(e) => setMarket(e.target.value)}>{markets.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
            <label className="qbp-field">Academic level<select value={level} onChange={(e) => setLevel(e.target.value)}>{LEVELS.map((item) => <option key={item}>{item}</option>)}</select></label>
          </div>
          <div role="tablist" aria-label="Leaderboard category" style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
            {CATEGORIES.map((item) => <button key={item.key} type="button" role="tab" aria-selected={category === item.key} className={`qbp-btn${category === item.key ? "" : " secondary"}`} onClick={() => setCategory(item.key)}>{item.label}</button>)}
          </div>
        </section>
        {busy && <p className="qbp-card" role="status" style={{ marginTop: 18 }}>Loading the approved snapshot…</p>}
        {!busy && board && !board.published && <section className="qbp-card" style={{ marginTop: 18 }}><h2 className="qbp-h3">No published board for this view yet</h2><p className="qbp-meta">The administrator must approve a complete, consent-filtered snapshot before it appears here.</p></section>}
        {!busy && board?.published && <>
          <section className="qbp-card" style={{ marginTop: 18 }} aria-labelledby="leaderboard-title">
            <div style={{ display: "flex", justifyContent: "space-between", gap: 12, alignItems: "baseline", flexWrap: "wrap" }}><div><h2 id="leaderboard-title" className="qbp-h2" style={{ marginBottom: 3 }}>{selectedCategory.label} · {board.level_code}</h2><p className="qbp-meta">Top 40 qualifying positions · {board.eligible_count} eligible learners · {board.methodology_version}</p></div><span className="qbp-meta">Published {board.published_at ? new Date(board.published_at).toLocaleDateString() : "—"}</span></div>
          <ol style={{ listStyle: "none", padding: 0, margin: "18px 0 0", display: "grid", gap: 8 }}>{board.rows.map((row) => <li key={`${row.rank}-${row.display_name}`} style={{ display: "grid", gridTemplateColumns: "52px 1fr auto auto", gap: 12, alignItems: "center", padding: "10px 12px", borderRadius: 10, background: row.rank <= 10 ? "#fff7e6" : "#f7f9fc", border: row.rank <= 10 ? "1px solid #f0b429" : "1px solid #e3e8ef" }}><strong>{row.rank}{row.shared ? " =" : ""}</strong><span>{row.display_name}{row.rank <= 10 && <small style={{ display: "block", color: "#8a5b00" }}>Elite 10</small>}</span><span aria-label="Rank movement">{row.rank_movement === null ? "—" : row.rank_movement > 0 ? `↑${row.rank_movement}` : row.rank_movement < 0 ? `↓${Math.abs(row.rank_movement)}` : "—"}</span><span>{row.value ?? "—"}</span></li>)}</ol>
          </section>
          {myRank?.visible && <section className="qbp-card" style={{ marginTop: 18 }} aria-label="Your rank"><h2 className="qbp-h3">Your current rank</h2><p className="qbp-body"><strong>{myRank.rank}</strong> of {myRank.eligible_count} eligible learners{myRank.shared ? " · shared position" : ""}{myRank.rank_movement ? ` · ${myRank.rank_movement > 0 ? `${myRank.rank_movement} places up` : `${Math.abs(myRank.rank_movement)} places down`}` : ""}. Your display name is shown using the same published projection.</p></section>}
          <p className="qbp-meta" style={{ marginTop: 16 }}>Methodology: higher official value ranks first; equal values use the stored completion keys and share a position when all keys match. A tie at position 40 remains visible.</p>
        </>}
      </>}
    </div>
  </main>;
}
