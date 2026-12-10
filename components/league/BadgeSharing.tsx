"use client";

import { useCallback, useEffect, useState } from "react";
import * as league from "@/lib/api/league";
import { LeagueError } from "@/lib/api/league";
import { loadFlags } from "@/lib/api/core";
import { listGuardianChildren, type GuardianChild } from "@/lib/api/scheduled-assignments";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";

// Turn sharing of single badges on or off. The database decides who may; this shows what it said.
export function SharingList({ data, busy, mode, onShare }: { data: league.BadgeSharing; busy: boolean; mode: "learner" | "parent"; onShare: (award: string, on: boolean) => void }) {
  if (!data.awards.length) return <p className="qb-card" role="status">No badges yet.</p>;
  return (
    <>
      {!data.may_share && <p className="qb-card" role="note">A parent or guardian can turn sharing on. {mode === "learner" ? "You can turn it off at any time." : "You need the learner's progress permission."}</p>}
      {data.awards.map((a) => (
        <section className="qb-card" key={a.award_id}>
          <h2>{a.badge} · rank {a.rank}</h2>
          <p>{a.shared ? <><strong>Shared.</strong> Anyone with this link can check it: <a className="qb-link" href={`/verify-badge?code=${encodeURIComponent(a.credential_id)}`}>/verify-badge?code={a.credential_id}</a></> : "Not shared. Nobody can look it up."}</p>
          {a.shared
            ? <button type="button" className="qb-btn secondary" disabled={busy} onClick={() => onShare(a.award_id, false)}>Stop sharing</button>
            : data.may_share && a.status === "FINALIZED" && <button type="button" className="qb-btn" disabled={busy} onClick={() => onShare(a.award_id, true)}>Share this badge</button>}
        </section>
      ))}
    </>
  );
}

/** Pure display: nothing at all unless the switch is on. */
export function BadgeSharingLinkView({ on, mode }: { on: boolean; mode: "learner" | "parent" }) {
  return on ? <p><a className="qb-btn qb-btn-secondary" href={mode === "parent" ? "/parent/badge-sharing" : "/student/badge-sharing"}>Share a badge</a></p> : null;
}
export function BadgeSharingLink({ mode }: { mode: "learner" | "parent" }) {
  const [on, setOn] = useState(false);
  useEffect(() => { let alive = true; loadFlags().then((f) => { if (alive) setOn(f.league_badge_verification_v1 === true); }).catch(() => {}); return () => { alive = false; }; }, []);
  return <BadgeSharingLinkView on={on} mode={mode} />;
}

export default function BadgeSharingScreen({ mode }: { mode: "learner" | "parent" }) {
  const [on, setOn] = useState<boolean>(), [children, setChildren] = useState<GuardianChild[]>([]), [learner, setLearner] = useState("");
  const [data, setData] = useState<league.BadgeSharing>(), [error, setError] = useState(""), [busy, setBusy] = useState(false);
  const message = (e: unknown) => (e instanceof Error ? e.message : "That did not work. Please try again.");
  const load = useCallback(async (id: string) => {
    try { setData(await league.badgeSharing(id)); setError(""); }
    catch (e) { if (e instanceof LeagueError && e.code === "QB_FEATURE_DISABLED") setOn(false); else setError(message(e)); }
  }, []);
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        if ((await loadFlags()).league_badge_verification_v1 !== true) { if (alive) setOn(false); return; }
        let id = "";
        if (mode === "learner") id = (await getSupabaseBrowserClient().auth.getSession()).data.session?.user.id ?? "";
        else { const rows = (await listGuardianChildren()).filter((c) => c.can_view_progress); if (alive) setChildren(rows); id = rows[0]?.student_user_id ?? ""; }
        if (alive) { setOn(true); setLearner(id); }
      } catch (e) { if (alive) { setOn(true); setError(message(e)); } }
    })();
    return () => { alive = false; };
  }, [mode]);
  useEffect(() => { setData(undefined); if (learner) void load(learner); }, [learner, load]);
  const share = async (award: string, value: boolean) => {
    setBusy(true); setError("");
    try { await league.badgeShare(award, value); await load(learner); } catch (e) { setError(message(e)); } finally { setBusy(false); }
  };
  if (on === false) return <p className="qb-card" role="status">Sharing badges is not switched on yet.</p>;
  if (on === undefined) return <p className="qb-card" role="status">Loading…</p>;
  if (mode === "parent" && !children.length && !error) return <p className="qb-card" role="status">No linked learner has given you progress permission.</p>;
  return (
    <div style={{ display: "grid", gap: "1rem" }}>
      {mode === "parent" && <div className="qb-card qb-field"><label htmlFor="bs-child">Learner</label><select id="bs-child" value={learner} onChange={(e) => setLearner(e.target.value)}>{children.map((c) => <option key={c.student_user_id} value={c.student_user_id}>{c.full_name || "Learner"}</option>)}</select></div>}
      {error && <p className="qb-card qb-error" role="alert">{error}</p>}
      {data && <SharingList data={data} busy={busy} mode={mode} onShare={(a, v) => void share(a, v)} />}
    </div>
  );
}
