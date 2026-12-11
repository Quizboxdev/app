import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

import LeagueDesign from "@/components/league/design/LeagueDesign";
import { LeagueDesignContext } from "@/components/league/design/context";
import { ProtoBadge } from "@/components/league/design/ProtoBadge";
import { QBadge } from "@/components/league/QBadge";
import { LeagueCertificate, verifyUrl } from "@/components/league/Certificate";
import CabinetDesign from "@/components/league/CabinetDesign";
import InsightsDesign from "@/components/league/InsightsDesign";
import VerifyDesign from "@/components/league/VerifyDesign";
import { HallOfFame, SpecialAchievements } from "@/components/league/Honours";
import { RemarkCard, RemarkSection, SubjectBadgeSection, SpecialRuleCard } from "@/components/league/AdminExtras";
import { TrophyShelves } from "@/components/league/TrophyCabinet";
import { bandFor, insightModel } from "@/lib/league/insights";
import { DEFAULT_FLAGS } from "@/lib/core/config";
import type { CertificateFacts, Trophy, TrophyCabinet } from "@/lib/api/league";

const html = renderToStaticMarkup;
const trophy: Trophy = { id: "award-1", credential_id: "QB-ABC12345", definition_key: "CLASS", label: "Class Champion", scope: "CLASS", material: "BRONZE", rank_band: "TOP_10", rank: 1, rank_colours: [], championship_stars: 3, achievement_category: "OVERALL", level_code: "JHS2", subject_code: null, eligible_cohort: 32, awarded_at: "2026-04-10T00:00:00Z", state: "ARCHIVED", period: { id: "p", academic_year: "2025/2026", term: 2 } };
const cabinet: TrophyCabinet = { authorized: true, counts: { total: 1, active: 0, archived: 1, revoked: 0, superseded: 0 }, trophies: [trophy] };
const facts: CertificateFacts = { name: "Nana Ama Owusu Mensah", badge: "Class Champion", material: "BRONZE", scope: "CLASS", category: "OVERALL", rank: 1, group_size: 32, level_code: "JHS2", market: "GH", academic_year: "2025/2026", term: 2, credential_id: "QB-ABC12345", awarded_on: "2026-04-10", shared: true };

describe("the new League switches", () => {
  it("are all off until the owner turns them on", () => {
    for (const flag of ["league_design_v1", "league_learner_insights_v1", "league_remark_v1", "league_subject_badges_v1", "league_hall_of_fame_v1", "league_special_awards_v1", "league_certificates_v1", "league_notices_v2"] as const) expect(DEFAULT_FLAGS[flag]).toBe(false);
  });
  it("leave pages exactly as they were", () => {
    const page = <main className="qb-page"><h1>Title</h1></main>;
    expect(html(<LeagueDesign tone="dark" eyebrow="Anything">{page}</LeagueDesign>)).toBe(html(page));
    expect(html(<><RemarkSection /><SubjectBadgeSection /></>)).toBe("");
    const shelves = html(<TrophyShelves cabinet={cabinet} who="You" />);
    expect(shelves).not.toContain("certificate");
    expect(html(<TrophyShelves cabinet={cabinet} who="You" certificateHref="/student/certificate" />)).toContain("/student/certificate?award=award-1");
  });
  it("keep the earlier badge drawing unless the design is on", () => {
    expect(html(<QBadge material="GOLD" rank={2} size={48} />)).not.toContain("data-badge-state=\"ranked\" data-material");
    expect(html(<LeagueDesignContext.Provider value><QBadge material="GOLD" rank={2} size={48} /></LeagueDesignContext.Provider>)).toContain('viewBox="0 -14 100 118"');
  });
});

describe("the prototype's badge and layouts", () => {
  it("fills the ring with rank and shows stars for the top three", () => {
    const lit = (rank: number) => ["#E8303F", "#F2C200", "#19B04B", "#1783E8"].filter((c) => html(<ProtoBadge material="DIAMOND" rank={rank} />).includes(`stroke="${c}"`)).length;
    expect([lit(5), lit(15), lit(25), lit(35)]).toEqual([4, 3, 2, 1]);
    expect(html(<ProtoBadge material="GOLD" rank={1} />).match(/<polygon/g)).toHaveLength(3);
    expect(html(<ProtoBadge material="GOLD" rank={50} />)).toContain("41+");
  });
  it("lays the cabinet out with details, a certificate and the passport timeline", () => {
    const page = html(<CabinetDesign cabinet={cabinet} who="You" progress={null} passport={null} honours={{ fame: null, special: null }} mode="learner" certificates sharing />);
    expect(page).toContain("/student/certificate?award=award-1");
    expect(page).toContain("Academic passport timeline");
    expect(page).not.toContain("Hall of Fame");
    const plain = html(<CabinetDesign cabinet={cabinet} who="You" progress={null} passport={null} honours={{ fame: null, special: null }} mode="learner" certificates={false} sharing={false} />);
    expect(plain).not.toContain("Download certificate");
    expect(plain).not.toContain("Share verification link");
  });
  it("shows a public badge check without saying whose badge it is", () => {
    const page = html(<VerifyDesign result={{ found: true, status: "VALID", credential_id: "QB-ABC12345", badge: "Class Champion", material: "BRONZE", rank: 1, group_size: 32, academic_year: "2025/2026", term: 2, market: "GH", awarded_on: "2026-04-10" }} />);
    expect(page).toContain("VALID · FINALISED");
    expect(page).not.toContain("Nana");
    expect(html(<VerifyDesign result={{ found: false }} />)).toContain("NOT FOUND");
  });
  it("draws a certificate with the facts and a QR code to the badge check", () => {
    const page = html(<LeagueCertificate facts={facts} style="champions" origin="https://example.test" />);
    for (const text of ["CERTIFICATE OF EXCELLENCE", "FIRST PLACE — CHAMPION", "Nana Ama Owusu Mensah", "QB-ABC12345", "Rank 1 of 32"]) expect(page).toContain(text);
    expect(page).toMatch(/data-qr[^>]*>.*<path d="M0 0h1v1h-1z/);
    expect(verifyUrl("https://example.test", "QB-ABC12345")).toBe("https://example.test/verify-badge?code=QB-ABC12345");
    expect(html(<LeagueCertificate facts={{ ...facts, rank: 7 }} style="scholar" origin="https://example.test" />)).toContain("CERTIFICATE OF ACHIEVEMENT");
  });
  it("names mastery bands as the design does and shows no unofficial figure", () => {
    expect([bandFor(80).label, bandFor(68).label, bandFor(54).label, bandFor(40).label, bandFor(39).label, bandFor(null).label])
      .toEqual(["Strong", "Proficient", "Developing", "Needs improvement", "Priority support", "Not enough evidence"]);
    const model = insightModel({ authorized: true, ready: true, mastery: { qmi: { status: "PROVISIONAL", value: 71 }, subjects: [{ title: "Science", status: "OFFICIAL", mastery: 51 }, { title: "Maths", status: "OFFICIAL", mastery: 82 }, { title: "English", status: "PROVISIONAL", mastery: 90 }] }, metrics: { overall: { answered: 40, accuracy_pct: 60 } } }, null, null);
    expect(model.qmi).toEqual({ value: null, official: false });
    expect(model.subjects.map((s) => [s.title, s.mastery])).toEqual([["Maths", 82], ["Science", 51], ["English", null]]);
    expect(model.focus.map((s) => s.title)).toEqual(["Science"]);
    const page = html(<InsightsDesign mode="learner" name="You" model={model} cabinet={cabinet} progress={null} notices={null} preference={null} onPreference={() => {}} />);
    expect(page).toContain("What to focus on next");
    expect(page).not.toContain("Notification centre");
  });
  it("lists the Hall of Fame and special achievements as given", () => {
    expect(html(<HallOfFame entries={[{ academic_year: "2025/2026", term: 2, who: "N. M.", level_code: "JHS2", badge: "National Champion", material: "DIAMOND", scope: "NATIONAL_OVERALL", category: "OVERALL", rank: 1, cohort: 400 }]} />)).toContain("N. M.");
    const special = html(<SpecialAchievements mine={{ earned: [], locked: [{ code: "Q_LEGEND", label: "Q Legend", description: "Five championships." }] }} />);
    expect(special).toContain("not yet earned");
  });
  it("lets an administrator act only after giving a reason, and never on a draft rule", () => {
    const impact = { answers: 3, to_change: 2, becoming_correct: 2, becoming_incorrect: 0, learners: 2, cannot_remark: 1, unanswered: 0, terms: [] };
    expect(html(<RemarkCard impact={impact} busy={false} onApply={() => {}} />)).toMatch(/disabled="">Re-mark answers/);
    expect(html(<SpecialRuleCard rule={{ code: "Q_LEGEND", label: "Q Legend", description: "d", threshold: 5, threshold_label: "Championships", status: "DRAFT", awarded: 0, waiting: 4 }} busy={false} onDecide={() => {}} onAward={() => {}} />)).not.toContain("Give to");
  });
});
