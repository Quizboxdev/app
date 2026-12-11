"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Head, Loading, Notice, useAction } from "@/components/interschool/ui";
import { RunPicker, RunResult } from "@/components/league/BadgeIssueCards";
import { SubjectBadgeSection } from "@/components/league/AdminExtras";
import * as league from "@/lib/api/league";
import { LeagueError } from "@/lib/api/league";

// Issue Q-Badges from the stored official results of a finished term. Every check is made by the database.
const message = (e: unknown) => (e instanceof Error ? e.message : "That did not work. Please try again.");

export default function AdminLeagueBadgeIssuePage() {
  const [options, setOptions] = useState<league.BadgeRunOption[]>(), [off, setOff] = useState(false), [loadError, setLoadError] = useState("");
  const [run, setRun] = useState(0), [scope, setScope] = useState<league.BadgeRunScope>("CLASS"), [group, setGroup] = useState("");
  const [groups, setGroups] = useState<league.BadgeRunGroup[]>(), [preview, setPreview] = useState<league.BadgeRunPreview>(), [done, setDone] = useState("");
  const act = useAction();
  const chosen = options?.[run];

  useEffect(() => {
    league.badgeRunOptions().then(setOptions).catch((e) => { if (e instanceof LeagueError && e.code === "QB_FEATURE_DISABLED") setOff(true); else setLoadError(message(e)); });
  }, []);
  useEffect(() => {
    setGroups(undefined); setGroup(""); setPreview(undefined); setDone("");
    if (!chosen || scope === "NATIONAL_OVERALL") return;
    let live = true;
    league.badgeRunGroups(chosen, scope).then((g) => { if (live) setGroups(g); }).catch((e) => { if (live) { setGroups([]); setLoadError(message(e)); } });
    return () => { live = false; };
  }, [chosen, scope]);

  const groupId = scope === "NATIONAL_OVERALL" ? null : group;
  const look = () => chosen && void act.run(async () => { setDone(""); setPreview(await league.badgeRunPreview(chosen, scope, groupId)); });
  const issue = () => chosen && preview && void act.run(async () => {
    const r = await league.badgeRunIssue(chosen, scope, groupId, preview.fingerprint);
    setDone(`${r.issued} badge(s) issued. ${r.already} already had one, ${r.held} on hold.`);
    setPreview(await league.badgeRunPreview(chosen, scope, groupId));
  });

  return (
    <>
      <Head title="Issue Q-Badges" lead="Badges come from the stored official results of a finished term. Choose a group, check the list, then issue." />
      <p><Link className="qb-link" href="/admin/league">Back to Academic League setup</Link> · <Link className="qb-link" href="/admin/league/badges/registry">Q-Badge registry</Link></p>
      <Notice error={act.error || loadError} done={done} />
      {off ? (
        <div className="qb-card" role="status"><strong>Badge issuing is switched off.</strong> The issuing switch, or a switch it needs, is off. <Link className="qb-link" href="/admin/features">Open feature switches</Link></div>
      ) : !options ? (!loadError && <Loading />) : !options.length ? (
        <p className="qb-card" role="status">No finished term has official results yet, so there is nothing to issue from.</p>
      ) : (
        <>
          <RunPicker options={options} run={run} scope={scope} group={group} groups={groups} busy={act.busy}
            onRun={setRun} onScope={setScope} onGroup={(id) => { setGroup(id); setPreview(undefined); setDone(""); }} onPreview={() => void look()} />
          {preview && <RunResult key={preview.fingerprint} preview={preview} busy={act.busy} onIssue={() => void issue()} />}
        </>
      )}
      <SubjectBadgeSection />
    </>
  );
}
