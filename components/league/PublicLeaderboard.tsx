"use client";

import { useEffect, useState } from "react";
import * as league from "@/lib/api/league";
import { BoardClosed, BoardFilters, BoardTable } from "@/components/league/PublicBoardView";
import { loadBoard, selectionFrom, selectionQuery, type BoardResult, type Selection } from "@/lib/league/public-board";

// The public Academic League page. Until the database has answered the first board request nothing but "Loading" is drawn,
// so a closed board shows no filters, market list or rows.
export default function PublicLeaderboard() {
  const [markets, setMarkets] = useState<league.PublicMarket[]>();
  const [selection, setSelection] = useState<Selection>();
  const [result, setResult] = useState<BoardResult & { query: string }>();
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let live = true;
    const fromAddress = (items: league.PublicMarket[]) => { setSelection(selectionFrom(window.location.search, items)); };
    let onBack: (() => void) | undefined;
    league.publicMarkets().then((items) => {
      if (!live) return;
      setMarkets(items);
      fromAddress(items);
      onBack = () => fromAddress(items);
      window.addEventListener("popstate", onBack);
    }).catch(() => { if (live) setFailed(true); });
    return () => { live = false; if (onBack) window.removeEventListener("popstate", onBack); };
  }, []);

  useEffect(() => {
    if (!selection?.market) return;
    let live = true;
    const query = selectionQuery(selection);
    void loadBoard(league, selection).then((next) => { if (live) setResult({ ...next, query }); });
    return () => { live = false; };
  }, [selection]);

  const choose = (next: Selection) => {
    window.history.pushState(null, "", `/league?${selectionQuery(next)}`);
    setSelection(next);
  };

  const closed = result?.state === "closed" || (markets !== undefined && markets.length === 0);
  const current = selection && result && result.query === selectionQuery(selection) ? result : undefined;

  return (
    <section className="qbp-wrap" style={{ paddingBottom: 64, display: "grid", gap: 18 }}>
      {failed ? <p className="qbp-card" role="alert">The leaderboard could not be loaded. Please try again.</p>
        : closed ? <BoardClosed />
        : !markets || !selection || !result ? <p className="qbp-card" role="status">Loading…</p>
        : <>
          <BoardFilters markets={markets} selection={selection} onChange={choose} />
          {!current && <p className="qbp-card" role="status">Loading…</p>}
          {current?.state === "error" && <p className="qbp-card" role="alert">{current.message}</p>}
          {current?.state === "ready" && <BoardTable board={current.board} myRank={current.myRank} marketName={markets.find((m) => m.id === selection.market)?.name ?? "this market"} />}
        </>}
    </section>
  );
}
