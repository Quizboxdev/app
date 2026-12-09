"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { loadFlags } from "@/lib/api/core";
import { academicPassport, LeagueError, type AcademicPassport as Passport, type PassportBest, type PassportLevel } from "@/lib/api/league";
import { listGuardianChildren, type GuardianChild } from "@/lib/api/scheduled-assignments";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { QbEmptyState, QbPill } from "@/components/ui/QbPrimitives";
import { QBadge } from "@/components/league/QBadge";
import { dateText, periodText, rankText, scopeText } from "@/lib/league/trophies";
import { endReasonText, spanText, verificationText } from "@/lib/league/passport";

export function LevelRow({ level }: { level: PassportLevel }) {
  return <li className="qb-card" data-level-current={level.current ? "yes" : "no"} style={{ display: "flex", gap: "1rem", alignItems: "center", listStyle: "none" }}>
    <div style={{ flex: 1, minWidth: 0 }}>
      <strong>Level {level.level_code}{level.section ? ` · ${level.section}` : ""}</strong>
      <div className="qb-muted">{level.school ?? "School not recorded"} · {spanText(level)}</div>
      <div className="qb-muted">{verificationText(level.verification)}{level.end_reason ? ` · ${endReasonText(level.end_reason)}` : ""}</div>
    </div>
    <QbPill tone={level.current ? "success" : "neutral"}>{level.current ? "Current" : "Past"}</QbPill>
  </li>;
}

export function BestRow({ best }: { best: PassportBest }) {
  return <li className="qb-card" style={{ display: "flex", gap: "1rem", alignItems: "center", listStyle: "none" }}>
    <QBadge material={best.material} rank={best.rank} size={48} label={`${scopeText(best.scope)} ${best.material.toLowerCase()} badge, ${rankText(best)}`} />
    <div style={{ flex: 1, minWidth: 0 }}>
      <strong>{best.label}</strong>
      <div className="qb-muted">{scopeText(best.scope)} · {best.subject_code ?? "All subjects"} · Level {best.level_code}</div>
      <div className="qb-muted">{rankText(best)} · {periodText(best.period)}{dateText(best.awarded_at) ? ` · Awarded ${dateText(best.awarded_at)}` : ""}</div>
    </div>
  </li>;
}

/** Pure display of one passport reply. Used by both screens and by the tests. */
export function PassportView({ passport, who }: { passport: Passport; who: string }) {
  if (!passport.authorized) return <QbEmptyState title="This passport is not available to you" description="Only the learner, and a parent or guardian they have allowed to see progress, can open it." />;
  const c = passport.counts;
  const empty = passport.levels.length === 0 && passport.highest_by_scope.length === 0;
  if (empty) return <QbEmptyState title="Nothing in the passport yet" description={`${who} will see school levels and best badges here once they are enrolled and badges are issued.`} />;
  return <div style={{ display: "grid", gap: "1rem" }}>
    {c ? <div className="qb-grid cols-3" aria-label="Passport totals">
      <div className="qb-card"><span className="qb-muted">Levels recorded</span><strong style={{ display: "block", fontSize: "1.55rem" }}>{c.enrolments}</strong></div>
      <div className="qb-card"><span className="qb-muted">Schools</span><strong style={{ display: "block", fontSize: "1.55rem" }}>{c.schools}</strong></div>
      <div className="qb-card"><span className="qb-muted">Badges earned</span><strong style={{ display: "block", fontSize: "1.55rem" }}>{c.finalized_badges}</strong></div>
    </div> : null}
    <section aria-labelledby="passport-levels">
      <h2 id="passport-levels" style={{ marginBottom: "0.2rem" }}>Levels and schools</h2>
      <p className="qb-muted" style={{ marginTop: 0 }}>Newest first. Earlier levels stay on the record when a learner moves up or changes school.</p>
      {passport.levels.length === 0 ? <p className="qb-muted">No level has been recorded.</p> : <ul style={{ display: "grid", gap: "0.6rem", padding: 0, margin: 0 }}>{passport.levels.map((l) => <LevelRow key={l.id} level={l} />)}</ul>}
    </section>
    <section aria-labelledby="passport-best">
      <h2 id="passport-best" style={{ marginBottom: "0.2rem" }}>Highest badge in each area</h2>
      <p className="qb-muted" style={{ marginTop: 0 }}>Only confirmed badges count. Replaced or withdrawn ones are not used here.</p>
      {passport.highest_by_scope.length === 0 ? <p className="qb-muted">No confirmed badge yet.</p> : <ul style={{ display: "grid", gap: "0.6rem", padding: 0, margin: 0 }}>{passport.highest_by_scope.map((b) => <BestRow key={b.scope} best={b} />)}</ul>}
    </section>
  </div>;
}

type Mode = "learner" | "parent";

export default function AcademicPassportScreen({ mode }: { mode: Mode }) {
  const [on, setOn] = useState<boolean | null>(null);
  const [children, setChildren] = useState<GuardianChild[]>([]);
  const [learnerId, setLearnerId] = useState("");
  const [passport, setPassport] = useState<Passport | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async (learner: string) => {
    setBusy(true); setError(""); setPassport(null);
    try { setPassport(await academicPassport(learner)); }
    catch (cause) { setError(cause instanceof LeagueError || cause instanceof Error ? cause.message : "We could not load the academic passport."); }
    finally { setBusy(false); }
  }, []);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const flags = await loadFlags();
        if (!alive) return;
        if (flags.league_academic_passport_v1 !== true) { setOn(false); setBusy(false); return; }
        setOn(true);
        if (mode === "learner") {
          const { data } = await getSupabaseBrowserClient().auth.getSession();
          const id = data.session?.user.id ?? "";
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
      } catch (cause) { if (alive) { setError(cause instanceof Error ? cause.message : "We could not load the academic passport."); setBusy(false); } }
    })();
    return () => { alive = false; };
  }, [mode, load]);

  const name = useMemo(() => mode === "learner" ? "You" : children.find((c) => c.student_user_id === learnerId)?.full_name ?? "The learner", [mode, children, learnerId]);

  if (on === false) return <div className="qb-card" role="status"><strong>The academic passport is not switched on yet.</strong> It will appear here once QuizBox turns it on.</div>;
  if (busy && !passport) return <div className="qb-card" role="status">Loading the academic passport…</div>;
  if (error) return <div className="qb-card qb-error" role="alert"><strong>We could not load the academic passport</strong><p>{error}</p><button className="qb-btn qb-btn-secondary" type="button" onClick={() => learnerId && void load(learnerId)}>Try again</button></div>;
  if (mode === "parent" && children.length === 0) return <QbEmptyState title="No linked learner has progress permission" description="Link a learner in Family workspace, then ask them to approve progress viewing." />;
  return <div style={{ display: "grid", gap: "1rem" }}>
    {mode === "parent" ? <div className="qb-card" style={{ display: "flex", gap: "1rem", flexWrap: "wrap", alignItems: "end" }}>
      <label style={{ flex: "1 1 220px" }}><span className="qb-muted">Learner</span><select className="qb-input" value={learnerId} onChange={(e) => { setLearnerId(e.target.value); void load(e.target.value); }}>{children.map((c) => <option key={c.student_user_id} value={c.student_user_id}>{c.full_name}</option>)}</select></label>
      <QbPill tone="info">Authorized progress view</QbPill>
    </div> : null}
    {passport ? <PassportView passport={passport} who={name} /> : null}
    <p className="qb-muted">This is the first part of the passport: school levels and best badges. Subject history, growth and sharing come later. Badge artwork is still a design preview.</p>
  </div>;
}
