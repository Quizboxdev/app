import type { PublicLeaderboard, PublicMarket, PublicMyRank } from "@/lib/api/league";
import { CATEGORIES, LEVELS, marketClaim, movement, publishedOn, type Selection } from "@/lib/league/public-board";

// Presentation only, so every state can be rendered in a test. A row shows exactly what the public reader returned:
// rank, display name, value, tie and movement. No school, class, contact or learner id exists here.

export function BoardClosed() {
  return (
    <div className="qbp-card" role="status" style={{ maxWidth: 640 }}>
      <h2 className="qbp-h3">The public leaderboard is not available yet</h2>
      <p className="qbp-meta">There is nothing to see here for now. Please check back later.</p>
    </div>
  );
}

export function BoardFilters({ markets, selection, onChange }: { markets: PublicMarket[]; selection: Selection; onChange: (next: Selection) => void }) {
  return (
    <section className="qbp-card" aria-label="Leaderboard filters">
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(180px,1fr))", gap: 12 }}>
        <div className="qb-field"><label htmlFor="pl-market">Market</label>
          <select id="pl-market" value={selection.market} onChange={(e) => onChange({ ...selection, market: e.target.value })}>{markets.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select></div>
        <div className="qb-field"><label htmlFor="pl-level">Academic level</label>
          <select id="pl-level" value={selection.level} onChange={(e) => onChange({ ...selection, level: e.target.value })}>{LEVELS.map((level) => <option key={level} value={level}>{level}</option>)}</select></div>
      </div>
      <div role="group" aria-label="Leaderboard category" className="qbp-chips">
        {CATEGORIES.map((c) => <button key={c.key} type="button" aria-pressed={selection.category === c.key} className={selection.category === c.key ? "qbp-btn" : "qbp-btn2"} onClick={() => onChange({ ...selection, category: c.key })}>{c.label}</button>)}
      </div>
    </section>
  );
}

function MyRank({ rank }: { rank: PublicMyRank }) {
  // The reader answers { visible: false } alone to a visitor who is not signed in, and adds published: true for a signed-in person who is not listed.
  if (!rank.visible) {
    return rank.published ? (
      <section className="qbp-card" aria-label="Your rank">
        <h3 className="qbp-h3">Your rank</h3>
        <p className="qbp-meta">You are not listed on this board. It lists only the Top 40 positions among eligible learners, and a learner under 18 is listed only with consent.</p>
      </section>
    ) : null;
  }
  return (
    <section className="qbp-card" aria-label="Your rank">
      <h3 className="qbp-h3">Your rank</h3>
      <p className="qbp-body">
        <strong>{rank.rank}</strong> of {rank.eligible_count} eligible learners{rank.shared ? " (shared position)" : ""}. Score {rank.value ?? "—"}.
        {typeof rank.rank_movement === "number" ? ` Since the last published board: ${movement(rank.rank_movement).toLowerCase()}.` : ""}
      </p>
      <p className="qbp-meta">Shown on the board as {rank.display_name}.</p>
    </section>
  );
}

export function BoardTable({ board, marketName, myRank }: { board: PublicLeaderboard; marketName: string; myRank?: PublicMyRank }) {
  if (!board.published) {
    return (
      <div className="qbp-card" style={{ maxWidth: 640 }}>
        <h2 className="qbp-h3">No published board for this view yet</h2>
        <p className="qbp-meta">Try another level or category.</p>
      </div>
    );
  }
  const category = CATEGORIES.find((c) => c.key === board.category)?.label ?? board.category;
  const date = publishedOn(board.published_at);
  return (
    <>
      <section className="qbp-card" aria-labelledby="leaderboard-title">
        <p className="qbp-meta">{marketName} › {board.level_code} › {category}</p>
        <h2 id="leaderboard-title" className="qbp-h3">{category}, {board.level_code}</h2>
        <p className="qbp-body">{marketClaim(marketName, board.level_code, board.category)}</p>
        <p className="qbp-meta">Top 40 positions · {board.eligible_count} eligible learners{date ? ` · published ${date}` : ""} · method {board.methodology_version}</p>
        <div style={{ overflowX: "auto" }}>
          <table className="qbp-compare">
            <thead><tr><th scope="col">Rank</th><th scope="col">Learner</th><th scope="col">Score</th><th scope="col">Movement</th></tr></thead>
            <tbody>
              {board.rows.map((row, i) => (
                <tr key={i}>
                  <td>{row.rank}{row.shared ? " (shared)" : ""}</td>
                  <th scope="row">{row.display_name}{row.rank <= 10 && <> <span className="qbp-tag">Elite 10</span></>}</th>
                  <td>{row.value ?? "—"}</td>
                  <td>{movement(row.rank_movement)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      {myRank && <MyRank rank={myRank} />}
      <p className="qbp-meta">A higher official score ranks first. Equal scores are separated by the recorded time and completion date, and share a position when all of these match. A tie at position 40 stays visible. QuizBox participants are not a representative sample of all learners in a country.</p>
    </>
  );
}
