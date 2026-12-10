"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import * as league from "@/lib/api/league";

// Revoke one award from the registry. The database checks the person, the switches and the reason; the award stays on record.
export function RevokeAward({ award, credential }: { award: string; credential: string }) {
  const router = useRouter();
  const [reason, setReason] = useState(""), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const revoke = async () => {
    setBusy(true); setError("");
    try { await league.badgeRevoke(award, reason.trim()); router.refresh(); }
    catch (e) { setError(e instanceof Error ? e.message : "That did not work. Please try again."); }
    finally { setBusy(false); }
  };
  return (
    <details>
      <summary>Revoke this badge</summary>
      <div className="qb-field"><label htmlFor={`rv-${award}`}>Why ({credential}, at least 10 characters)</label><input id={`rv-${award}`} value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} /></div>
      {error && <p className="qb-error" role="alert">{error}</p>}
      <button type="button" className="qb-btn secondary" disabled={busy || reason.trim().length < 10} onClick={() => void revoke()}>Revoke</button>
    </details>
  );
}
