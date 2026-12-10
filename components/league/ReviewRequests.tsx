"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { loadFlags } from "@/lib/api/core";
import { LeagueError, openReview, reviewStatus, reviewTargets, type ReviewRequests, type ReviewTargets, type ReviewTargetType } from "@/lib/api/league";
import { listGuardianChildren, type GuardianChild } from "@/lib/api/scheduled-assignments";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { QbEmptyState, QbPill } from "@/components/ui/QbPrimitives";
import { dateText } from "@/lib/league/trophies";
import { MAX_STATEMENT, MIN_STATEMENT, STATUS_TEXT, subjectText } from "@/lib/league/review";

// "Ask for a review" for a learner and a consented guardian. The database decides who may read and ask; nothing here is trusted.
export function AskForm({ targets, busy, onAsk }: { targets: ReviewTargets["targets"]; busy: boolean; onAsk: (type: ReviewTargetType, id: string, statement: string) => void }) {
  if (targets.length === 0) return <p className="qb-muted">There is nothing to ask about yet. A result appears here after its term has ended, and a badge once it is issued.</p>;
  return <form className="qb-card" style={{ display: "grid", gap: "0.75rem" }} onSubmit={(e) => {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const chosen = targets.find((t) => t.target_id === data.get("target"));
    if (chosen) onAsk(chosen.target_type, chosen.target_id, String(data.get("statement") ?? ""));
  }}>
    <div className="qb-field"><label htmlFor="rv-target">What should be looked at?</label>
      <select id="rv-target" name="target" required defaultValue="">
        <option value="" disabled>Choose a result or badge</option>
        {targets.map((t) => <option key={t.target_id} value={t.target_id}>{subjectText(t.target_type, t.subject)}</option>)}
      </select></div>
    <div className="qb-field"><label htmlFor="rv-statement">What do you think is wrong?</label>
      <textarea id="rv-statement" name="statement" required minLength={MIN_STATEMENT} maxLength={MAX_STATEMENT} rows={4} /></div>
    <div><button type="submit" className="qb-btn" disabled={busy}>Ask for a review</button></div>
  </form>;
}

export function RequestList({ requests }: { requests: ReviewRequests["requests"] }) {
  if (requests.length === 0) return <p className="qb-muted">No review has been asked for.</p>;
  return <ul style={{ display: "grid", gap: "0.6rem", padding: 0, margin: 0 }}>{requests.map((r) => <li key={r.dispute_id} className="qb-card" data-review-status={r.status} style={{ listStyle: "none" }}>
    <div style={{ display: "flex", gap: "1rem", flexWrap: "wrap", justifyContent: "space-between", alignItems: "baseline" }}>
      <strong>{subjectText(r.target_type, r.subject)}</strong>
      <QbPill tone={STATUS_TEXT[r.status].tone}>{STATUS_TEXT[r.status].label}</QbPill>
    </div>
    <div className="qb-muted">Asked {dateText(r.opened_at)} by {r.opened_as === "GUARDIAN" ? "a parent or guardian" : "the learner"}</div>
    <p style={{ margin: "0.4rem 0", whiteSpace: "pre-wrap" }}>{r.statement}</p>
    <div className="qb-muted">{STATUS_TEXT[r.status].help}{r.decided_at ? ` Answered ${dateText(r.decided_at)}.` : ""}</div>
    {r.message ? <p style={{ margin: "0.4rem 0 0", whiteSpace: "pre-wrap" }}><strong>Message from QuizBox:</strong> {r.message}</p> : null}
  </li>)}</ul>;
}

/** Pure display of one learner's reply. Used by both screens and by the tests. */
export function ReviewView({ targets, requests, busy, onAsk }: { targets: ReviewTargets; requests: ReviewRequests; busy: boolean; onAsk: (type: ReviewTargetType, id: string, statement: string) => void }) {
  if (!targets.authorized || !requests.authorized) return <QbEmptyState title="Reviews are not available to you" description="Only the learner, and a parent or guardian they have allowed to see progress, can ask for a review." />;
  return <div style={{ display: "grid", gap: "1rem" }}>
    <section aria-labelledby="review-ask"><h2 id="review-ask">Ask for a review</h2><AskForm targets={targets.targets} busy={busy} onAsk={onAsk} /></section>
    <section aria-labelledby="review-asked"><h2 id="review-asked">Your requests</h2><RequestList requests={requests.requests} /></section>
  </div>;
}

type Mode = "learner" | "parent";
const message = (cause: unknown) => (cause instanceof Error ? cause.message : "That did not work. Please try again.");

export default function ReviewRequestsScreen({ mode }: { mode: Mode }) {
  const [on, setOn] = useState<boolean | null>(null);
  const [children, setChildren] = useState<GuardianChild[]>([]);
  const [learnerId, setLearnerId] = useState("");
  const [data, setData] = useState<{ targets: ReviewTargets; requests: ReviewRequests } | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const [askError, setAskError] = useState("");
  const [done, setDone] = useState("");
  const [formKey, setFormKey] = useState(0);
  const wanted = useRef("");

  const load = useCallback(async (learner: string) => {
    wanted.current = learner;
    setBusy(true); setError("");
    try {
      const [targets, requests] = await Promise.all([reviewTargets(learner), reviewStatus(learner)]);
      if (wanted.current === learner) setData({ targets, requests });   // a slow reply for another child is dropped
    } catch (cause) {
      if (cause instanceof LeagueError && cause.code === "QB_FEATURE_DISABLED") setOn(false); else setError(message(cause));
    } finally { setBusy(false); }
  }, []);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const flags = await loadFlags();
        if (!alive) return;
        if (flags.league_integrity_v1 !== true) { setOn(false); setBusy(false); return; }
        setOn(true);
        if (mode === "learner") {
          const { data: session } = await getSupabaseBrowserClient().auth.getSession();
          const id = session.session?.user.id ?? "";
          if (!alive) return;
          if (!id) { setError("Please sign in again."); setBusy(false); return; }
          setLearnerId(id); await load(id);
        } else {
          const rows = (await listGuardianChildren()).filter((c) => c.can_view_progress);
          if (!alive) return;
          setChildren(rows);
          const first = rows[0]?.student_user_id ?? "";
          setLearnerId(first);
          if (first) await load(first); else setBusy(false);
        }
      } catch (cause) { if (alive) { setError(message(cause)); setBusy(false); } }
    })();
    return () => { alive = false; };
  }, [mode, load]);

  const ask = async (type: ReviewTargetType, target: string, statement: string) => {
    setBusy(true); setAskError(""); setDone("");
    try {
      await openReview(learnerId, type, target, statement);
      setDone("Your request has been sent."); setFormKey((k) => k + 1);
      await load(learnerId);
    } catch (cause) { setAskError(message(cause)); setBusy(false); }
  };

  if (on === false) return <div className="qb-card" role="status"><strong>Asking for a review is not switched on yet.</strong> It will appear here once QuizBox turns it on.</div>;
  if (busy && !data) return <div className="qb-card" role="status">Loading…</div>;
  if (error) return <div className="qb-card qb-error" role="alert"><strong>We could not load your reviews</strong><p>{error}</p><button className="qb-btn qb-btn-secondary" type="button" onClick={() => learnerId && void load(learnerId)}>Try again</button></div>;
  if (mode === "parent" && children.length === 0) return <QbEmptyState title="No linked learner has progress permission" description="Link a learner in Family workspace, then ask them to approve progress viewing." />;
  return <div style={{ display: "grid", gap: "1rem" }}>
    {mode === "parent" ? <div className="qb-card"><label><span className="qb-muted">Learner</span><select className="qb-input" value={learnerId} onChange={(e) => { setLearnerId(e.target.value); setData(null); setAskError(""); setDone(""); void load(e.target.value); }}>{children.map((c) => <option key={c.student_user_id} value={c.student_user_id}>{c.full_name}</option>)}</select></label></div> : null}
    {askError ? <div className="qb-card qb-error" role="alert">{askError}</div> : null}
    {done ? <div className="qb-card" role="status">{done}</div> : null}
    {data ? <ReviewView key={`${learnerId}-${formKey}`} targets={data.targets} requests={data.requests} busy={busy} onAsk={(t, id, s) => void ask(t, id, s)} /> : null}
  </div>;
}
