"use client";

import { useCallback, useEffect, useState } from "react";
import { loadFlags } from "@/lib/api/core";
import * as league from "@/lib/api/league";
import { listNotifications, type Notice } from "@/lib/api/platform";
import { listGuardianChildren, type GuardianChild } from "@/lib/api/scheduled-assignments";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { insightModel, type InsightModel } from "@/lib/league/insights";
import InsightsDesign from "@/components/league/InsightsDesign";

type Loaded = { model: InsightModel; cabinet: league.TrophyCabinet | null; progress: league.LeagueMilestones | null };
const failed = (e: unknown) => (e instanceof Error ? e.message : "We could not load these insights.");

export default function InsightsScreen({ mode }: { mode: "learner" | "parent" }) {
  const [on, setOn] = useState<boolean | null>(null);
  const [children, setChildren] = useState<GuardianChild[]>([]);
  const [learner, setLearner] = useState("");
  const [periods, setPeriods] = useState<league.DashboardPeriod[]>([]);
  const [period, setPeriod] = useState("");
  const [data, setData] = useState<Loaded | null>(null);
  const [message, setMessage] = useState("Loading insights…");
  const [notices, setNotices] = useState<Notice[] | null>(null);
  const [preference, setPreference] = useState<boolean | null>(null);

  const load = useCallback(async (who: string, wanted?: string) => {
    setData(null); setMessage("Loading insights…");
    try {
      const available = await league.dashboardPeriods(who);
      setPeriods(available);
      const chosen = available.find((p) => p.id === wanted) ?? available[0];
      setPeriod(chosen?.id ?? "");
      if (!chosen) { setMessage("Insights appear after a League enrolment and an academic term are set up."); return; }
      const flags = await loadFlags();
      const quiet = <T,>(on: boolean, read: () => Promise<T>) => (on ? read().catch(() => null) : Promise.resolve(null));
      const [dashboard, cabinet, history, activity, progress] = await Promise.all([
        league.dashboardFor(who, chosen.id),
        quiet(flags.league_trophy_cabinet_v1 === true, () => league.trophyCabinet(who)),
        quiet(flags.league_passport_mastery_v1 === true, () => league.passportMastery(who)),
        quiet(flags.league_passport_activity_v1 === true, () => league.passportActivity(who)),
        quiet(flags.league_milestones_v1 === true, () => league.leagueMilestones(who)),
      ]);
      if (!dashboard.ready) { setMessage(dashboard.reason === "NO_APPROVED_POLICY" ? "An approved scoring policy is still needed. Existing work is safe." : "This term is not ready for insights yet."); return; }
      setData({ model: insightModel(dashboard, history, activity), cabinet, progress }); setMessage("");
    } catch (cause) { setMessage(failed(cause)); }
  }, []);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const flags = await loadFlags();
        const open = mode === "parent" ? flags.league_dashboard_insights_v1 === true : flags.league_learner_insights_v1 === true;
        if (!alive) return;
        setOn(open);
        if (!open) return;
        if (mode === "parent") {
          const rows = (await listGuardianChildren()).filter((c) => c.can_view_progress);
          if (!alive) return;
          setChildren(rows);
          const first = rows[0]?.student_user_id ?? "";
          setLearner(first);
          if (first) await load(first); else setMessage("No linked learner has progress permission. Link a learner in Family workspace, then ask them to approve progress viewing.");
        } else {
          const id = (await getSupabaseBrowserClient().auth.getSession()).data.session?.user.id ?? "";
          if (!alive) return;
          if (!id) { setMessage("Please sign in again."); return; }
          setLearner(id); await load(id);
          if (flags.league_badge_notices_v1 === true || flags.league_notices_v2 === true) {
            const list = await listNotifications().catch(() => null);
            if (alive && list) setNotices(list.items.filter((n) => n.type.startsWith("league_")));
          }
          if (flags.league_notices_v2 === true) {
            const choice = await league.noticePreference().catch(() => null);
            if (alive && choice) setPreference(choice.enabled);
          }
        }
      } catch (cause) { if (alive) setMessage(failed(cause)); }
    })();
    return () => { alive = false; };
  }, [mode, load]);

  if (on === false) return <div className="qb-card" role="status"><strong>Insights are not switched on yet.</strong> They will appear here once QuizBox turns them on.</div>;
  const name = mode === "learner" ? "You" : children.find((c) => c.student_user_id === learner)?.full_name ?? "The learner";
  return (
    <>
      {mode === "parent" && children.length > 0 ? (
        <div className="lg-pills" role="group" aria-label="Choose a child">{children.map((c) => <button key={c.student_user_id} type="button" className="lg-pill" aria-pressed={c.student_user_id === learner} onClick={() => { setLearner(c.student_user_id); void load(c.student_user_id); }}>{c.full_name}</button>)}</div>
      ) : null}
      {periods.length > 0 ? (
        <label className="lg-noprint" style={{ display: "grid", gap: 4, maxWidth: 320 }}>Academic term
          <select value={period} onChange={(e) => { setPeriod(e.target.value); void load(learner, e.target.value); }}>{periods.map((p) => <option key={p.id} value={p.id}>{p.academic_year} · Term {p.term}</option>)}</select>
        </label>
      ) : null}
      {data ? (
        <InsightsDesign mode={mode} name={name} model={data.model} cabinet={data.cabinet} progress={data.progress} notices={notices} preference={preference}
          onPreference={(enabled) => { setPreference(enabled); void league.setNoticePreference(enabled).then((r) => setPreference(r.enabled)).catch(() => setPreference(!enabled)); }} />
      ) : <div className="qb-card" role="status">{message}</div>}
    </>
  );
}
