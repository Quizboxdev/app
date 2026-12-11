"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { loadFlags } from "@/lib/api/core";
import { academicPassport, trophyCabinet, leagueMilestones, LeagueError, type AcademicPassport, type LeagueMilestones, type Trophy, type TrophyCabinet as Cabinet, type TrophyState } from "@/lib/api/league";
import { BADGE_STATE_TEXT, badgeProgressText, milestoneText } from "@/lib/league/milestones";
import { listGuardianChildren, type GuardianChild } from "@/lib/api/scheduled-assignments";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { QbEmptyState, QbPill } from "@/components/ui/QbPrimitives";
import { QBadge } from "@/components/league/QBadge";
import CabinetDesign from "@/components/league/CabinetDesign";
import { HallOfFame, SpecialAchievements, useHonours } from "@/components/league/Honours";
import { useLeagueDesign } from "@/components/league/design/context";
import { STATE_TEXT, TROPHY_STATES, dateText, groupByState, periodText, rankText, scopeText } from "@/lib/league/trophies";

const TONE: Record<TrophyState, "success" | "neutral" | "warning" | "danger"> = { ACTIVE: "success", ARCHIVED: "neutral", SUPERSEDED: "warning", REVOKED: "danger" };

export function TrophyCard({ trophy, certificateHref }: { trophy: Trophy; certificateHref?: string }) {
  const dim = trophy.state === "REVOKED" || trophy.state === "SUPERSEDED";
  return <li className="qb-card" data-trophy-state={trophy.state} style={{ display: "flex", gap: "1rem", alignItems: "center", opacity: dim ? 0.75 : 1, listStyle: "none" }}>
    <QBadge material={trophy.material} rank={trophy.rank} size={48} label={`${scopeText(trophy.scope)} ${trophy.material.toLowerCase()} badge, ${rankText(trophy)}`} />
    <div style={{ flex: 1, minWidth: 0 }}>
      <strong>{trophy.label}</strong>
      <div className="qb-muted">{scopeText(trophy.scope)} · {trophy.subject_code ?? "All subjects"} · Level {trophy.level_code}</div>
      <div className="qb-muted">{rankText(trophy)} · {periodText(trophy.period)}{dateText(trophy.awarded_at) ? ` · Awarded ${dateText(trophy.awarded_at)}` : ""}</div>
      {certificateHref && (trophy.state === "ACTIVE" || trophy.state === "ARCHIVED") ? <a href={`${certificateHref}?award=${trophy.id}`}>Certificate</a> : null}
    </div>
    <QbPill tone={TONE[trophy.state]}>{STATE_TEXT[trophy.state].title}</QbPill>
  </li>;
}

/** Pure display of one cabinet reply. Used by both screens and by the tests. */
export function TrophyShelves({ cabinet, who, certificateHref }: { cabinet: Cabinet; who: string; certificateHref?: string }) {
  if (!cabinet.authorized) return <QbEmptyState title="This cabinet is not available to you" description="Only the learner, and a parent or guardian they have allowed to see progress, can open it." />;
  if (cabinet.trophies.length === 0) return <QbEmptyState title="No badges yet" description={`${who} will see badges here once a term’s rankings are confirmed and badges are issued.`} />;
  const groups = groupByState(cabinet.trophies);
  const counts = cabinet.counts;
  return <div style={{ display: "grid", gap: "1rem" }}>
    {counts ? <div className="qb-grid cols-4" aria-label="Badge totals">
      <div className="qb-card"><span className="qb-muted">All badges</span><strong style={{ display: "block", fontSize: "1.55rem" }}>{counts.total}</strong></div>
      <div className="qb-card"><span className="qb-muted">Current</span><strong style={{ display: "block", fontSize: "1.55rem" }}>{counts.active}</strong></div>
      <div className="qb-card"><span className="qb-muted">Past terms</span><strong style={{ display: "block", fontSize: "1.55rem" }}>{counts.archived}</strong></div>
      <div className="qb-card"><span className="qb-muted">Replaced or withdrawn</span><strong style={{ display: "block", fontSize: "1.55rem" }}>{counts.superseded + counts.revoked}</strong></div>
    </div> : null}
    {TROPHY_STATES.filter((s) => groups[s].length > 0).map((s) => <section key={s} aria-labelledby={`shelf-${s}`}>
      <h2 id={`shelf-${s}`} style={{ marginBottom: "0.2rem" }}>{STATE_TEXT[s].title} ({groups[s].length})</h2>
      <p className="qb-muted" style={{ marginTop: 0 }}>{STATE_TEXT[s].help}</p>
      <ul style={{ display: "grid", gap: "0.6rem", padding: 0, margin: 0 }}>{groups[s].map((t) => <TrophyCard key={t.id} trophy={t} certificateHref={certificateHref} />)}</ul>
    </section>)}
    {cabinet.counts && cabinet.counts.total > cabinet.trophies.length ? <p className="qb-muted">Showing the {cabinet.trophies.length} most recent of {cabinet.counts.total} badges.</p> : null}
  </div>;
}

const SHOWN_MILESTONES = 5;

/** Pure display of one milestones reply. Renders nothing when there is none (switch off, or not loaded). */
export function MilestoneSections({ progress }: { progress: LeagueMilestones | null }) {
  if (!progress || !progress.authorized) return null;
  return <>
    <section aria-labelledby="next-milestones">
      <h2 id="next-milestones" style={{ marginBottom: "0.2rem" }}>Next milestones</h2>
      <p className="qb-muted" style={{ marginTop: 0 }}>Small steps to aim for. Ranks here are confirmed badge ranks, not a live position.</p>
      {progress.milestones.length === 0 ? <p>There is no new milestone right now.</p> :
        <ol style={{ display: "grid", gap: "0.6rem", padding: 0, margin: 0 }}>{progress.milestones.slice(0, SHOWN_MILESTONES).map((m, i) => {
          const text = milestoneText(m);
          return <li key={`${m.code}-${m.definition_key ?? m.topic ?? i}`} className="qb-card" data-milestone={m.code} style={{ listStyle: "none" }}>
            {i === 0 ? <QbPill tone="info">Next</QbPill> : null}
            <strong style={{ display: "block" }}>{text.title}</strong>
            {text.help ? <span className="qb-muted">{text.help}</span> : null}
          </li>;
        })}</ol>}
    </section>
    <section aria-labelledby="badge-progress">
      <h2 id="badge-progress" style={{ marginBottom: "0.2rem" }}>Locked and achievable</h2>
      <p className="qb-muted" style={{ marginTop: 0 }}>Each badge is earned on its own.</p>
      <ul style={{ display: "grid", gap: "0.6rem", padding: 0, margin: 0 }}>{progress.badges.map((b) => <li key={b.definition_key} className="qb-card" data-badge-progress={b.state} style={{ display: "flex", gap: "1rem", alignItems: "center", opacity: b.state === "LOCKED" ? 0.75 : 1, listStyle: "none" }}>
        <QBadge material={b.material} rank={b.best_rank} size={48} label={BADGE_STATE_TEXT[b.state]} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <strong>{b.label}</strong>
          <div className="qb-muted">{scopeText(b.scope)} · {badgeProgressText(b)}</div>
        </div>
      </li>)}</ul>
    </section>
  </>;
}

/** Asks for milestones only when their switch is on. A failure never hides the cabinet. */
export async function loadMilestones(flags: { league_milestones_v1?: boolean }, learner: string, read: (id: string) => Promise<LeagueMilestones> = leagueMilestones): Promise<LeagueMilestones | null> {
  if (flags.league_milestones_v1 !== true) return null;
  try { return await read(learner); } catch { return null; }
}

type Mode = "learner" | "parent";

export default function TrophyCabinetScreen({ mode }: { mode: Mode }) {
  const [on, setOn] = useState<boolean | null>(null);
  const [children, setChildren] = useState<GuardianChild[]>([]);
  const [learnerId, setLearnerId] = useState("");
  const [cabinet, setCabinet] = useState<Cabinet | null>(null);
  const [progress, setProgress] = useState<LeagueMilestones | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const design = useLeagueDesign();
  const [extras, setExtras] = useState<{ certificates: boolean; sharing: boolean; passport: AcademicPassport | null }>({ certificates: false, sharing: false, passport: null });
  const honours = useHonours(on && cabinet?.authorized ? learnerId : "");

  const load = useCallback(async (learner: string) => {
    setBusy(true); setError(""); setCabinet(null);
    try { setCabinet(await trophyCabinet(learner)); }
    catch (cause) { setError(cause instanceof LeagueError || cause instanceof Error ? cause.message : "We could not load the trophy cabinet."); }
    finally { setBusy(false); }
  }, []);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const flags = await loadFlags();
        if (!alive) return;
        if (flags.league_trophy_cabinet_v1 !== true) { setOn(false); setBusy(false); return; }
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
      } catch (cause) { if (alive) { setError(cause instanceof Error ? cause.message : "We could not load the trophy cabinet."); setBusy(false); } }
    })();
    return () => { alive = false; };
  }, [mode, load]);

  // Milestones are fetched apart from the cabinet. A reply for a learner who is no longer selected is dropped.
  useEffect(() => {
    let alive = true;
    setProgress(null);
    if (on && learnerId) void loadFlags().then((flags) => loadMilestones(flags, learnerId)).catch(() => null).then((p) => { if (alive) setProgress(p); });
    return () => { alive = false; };
  }, [on, learnerId]);

  useEffect(() => {
    let alive = true;
    setExtras({ certificates: false, sharing: false, passport: null });
    if (on && learnerId) void loadFlags().then(async (flags) => {
      const passport = design && flags.league_academic_passport_v1 === true ? await academicPassport(learnerId).catch(() => null) : null;
      if (alive) setExtras({ certificates: flags.league_certificates_v1 === true, sharing: flags.league_badge_verification_v1 === true, passport });
    }).catch(() => undefined);
    return () => { alive = false; };
  }, [on, learnerId, design]);

  const name = useMemo(() => mode === "learner" ? "You" : children.find((c) => c.student_user_id === learnerId)?.full_name ?? "The learner", [mode, children, learnerId]);

  if (on === false) return <div className="qb-card" role="status"><strong>The trophy cabinet is not switched on yet.</strong> It will appear here once QuizBox turns it on.</div>;
  if (busy && !cabinet) return <div className="qb-card" role="status">Loading the trophy cabinet…</div>;
  if (error) return <div className="qb-card qb-error" role="alert"><strong>We could not load the trophy cabinet</strong><p>{error}</p><button className="qb-btn qb-btn-secondary" type="button" onClick={() => learnerId && void load(learnerId)}>Try again</button></div>;
  if (mode === "parent" && children.length === 0) return <QbEmptyState title="No linked learner has progress permission" description="Link a learner in Family workspace, then ask them to approve progress viewing." />;
  return <div style={{ display: "grid", gap: "1rem" }}>
    {mode === "parent" ? <div className="qb-card" style={{ display: "flex", gap: "1rem", flexWrap: "wrap", alignItems: "end" }}>
      <label style={{ flex: "1 1 220px" }}><span className="qb-muted">Learner</span><select className="qb-input" value={learnerId} onChange={(e) => { setLearnerId(e.target.value); void load(e.target.value); }}>{children.map((c) => <option key={c.student_user_id} value={c.student_user_id}>{c.full_name}</option>)}</select></label>
      <QbPill tone="info">Authorized progress view</QbPill>
    </div> : null}
    {design && cabinet?.authorized ? <CabinetDesign cabinet={cabinet} who={name} progress={progress} passport={extras.passport} honours={honours} mode={mode} certificates={extras.certificates} sharing={extras.sharing} /> : <>
      {cabinet ? <TrophyShelves cabinet={cabinet} who={name} certificateHref={extras.certificates ? `/${mode === "learner" ? "student" : "parent"}/certificate` : undefined} /> : null}
      {cabinet?.authorized ? <MilestoneSections progress={progress} /> : null}
      {honours.special ? <SpecialAchievements mine={honours.special} /> : null}
      {honours.fame ? <HallOfFame entries={honours.fame} /> : null}
      <p className="qb-muted">Badge artwork is still a design preview. Ranks and states come from the League records, not from this screen.</p>
    </>}
  </div>;
}
