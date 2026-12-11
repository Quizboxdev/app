"use client";

import { useEffect, useState } from "react";
import * as league from "@/lib/api/league";
import { LeagueError } from "@/lib/api/league";
import VerifyDesign from "@/components/league/VerifyDesign";
import { useLeagueDesign } from "@/components/league/design/context";

// The public check of a shared badge. It shows only what league_badge_verify returns, which never says whose badge it is.
const STATUS = { VALID: "This badge is genuine and still stands.", REVOKED: "This badge was withdrawn.", REPLACED: "This badge was replaced by a corrected one." };

export function BadgeCheckResult({ result }: { result: league.BadgeCheck }) {
  if (!result.found) return <p className="qb-card" role="status"><strong>No shared badge has this code.</strong> Check the code. The owner may also have turned sharing off.</p>;
  return (
    <section className="qb-card" role="status">
      <h2>{result.badge}</h2>
      <p><strong>{STATUS[result.status]}</strong></p>
      <p>Rank {result.rank} of {result.group_size} · {result.academic_year ? `${result.academic_year} term ${result.term} · ` : ""}{result.market}</p>
      <p className="qb-muted">Code {result.credential_id}. QuizBox does not show whose badge this is.</p>
    </section>
  );
}

export default function BadgeCheckScreen() {
  const [code, setCode] = useState(""), [result, setResult] = useState<league.BadgeCheck>(), [error, setError] = useState(""), [off, setOff] = useState(false), [busy, setBusy] = useState(false);
  const design = useLeagueDesign();
  const check = async (value: string) => {
    setBusy(true); setError(""); setResult(undefined);
    try { setResult(await league.badgeVerify(value.trim())); }
    catch (e) { if (e instanceof LeagueError && e.code === "QB_FEATURE_DISABLED") setOff(true); else setError(e instanceof Error ? e.message : "That did not work. Please try again."); }
    finally { setBusy(false); }
  };
  useEffect(() => {
    const given = new URLSearchParams(window.location.search).get("code")?.slice(0, 40) ?? "";
    if (given) { setCode(given); void check(given); }
  }, []);
  if (off) return <p className="qb-card" role="status">Badge checking is not available yet.</p>;
  return (
    <>
      <form className="qb-card" onSubmit={(e) => { e.preventDefault(); void check(code); }}>
        <div className="qb-field"><label htmlFor="bc-code">Badge code</label><input id="bc-code" value={code} maxLength={40} placeholder="QB-…" onChange={(e) => setCode(e.target.value)} /></div>
        <button type="submit" className="qb-btn" disabled={busy || code.trim().length < 5}>Check</button>
      </form>
      {error && <p className="qb-card qb-error" role="alert">{error}</p>}
      {result && (design ? <VerifyDesign result={result} /> : <BadgeCheckResult result={result} />)}
    </>
  );
}
