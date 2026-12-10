import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => ({ default: ({ children, href, className }: { children: React.ReactNode; href: string; className?: string }) => <a href={href} className={className}>{children}</a> }));
vi.mock("@/lib/supabase/client", () => ({ getSupabaseBrowserClient: () => ({}) }));

import { BadgeGuideContent, BadgeGuideLink, BadgeGuideLinkView, BadgeGuideView, RANK_BANDS } from "./BadgeGuide";
import StudentGuidePage from "@/app/(app)/student/badges-guide/page";
import ParentGuidePage from "@/app/(app)/parent/badges-guide/page";
import StudentTrophiesPage from "@/app/(app)/student/trophies/page";
import ParentTrophiesPage from "@/app/(app)/parent/trophies/page";
import { rankColoursForRank } from "@/lib/league/badges";
import { DEFAULT_FLAGS } from "@/lib/core/config";

const html = (el: React.ReactElement) => renderToStaticMarkup(el);

describe("badge guide switched off", () => {
  it("is off by default, adds no link to either cabinet and shows no guide", () => {
    expect(DEFAULT_FLAGS.league_badge_guide_v1).toBe(false);
    expect(html(<BadgeGuideLinkView on={false} mode="learner" />)).toBe("");
    expect(html(<BadgeGuideLink mode="parent" />)).toBe("");
    for (const page of [<StudentTrophiesPage key="s" />, <ParentTrophiesPage key="p" />]) expect(html(page)).not.toContain("badges-guide");
    const off = html(<BadgeGuideView on={false} />);
    expect(off).toContain("not switched on yet"); expect(off).not.toContain("Climb the ranks");
  });
  it("shows nothing of the guide before the switch is known", () => {
    for (const page of [<StudentGuidePage key="s" />, <ParentGuidePage key="p" />]) {
      const h = html(page);
      expect(h).toContain("How Q-Badges work"); expect(h).toContain("Loading the badge guide"); expect(h).not.toContain("Climb the ranks");
    }
  });
});

describe("badge guide switched on", () => {
  it("links each cabinet to its own copy", () => {
    expect(html(<BadgeGuideLinkView on mode="learner" />)).toContain('href="/student/badges-guide"');
    expect(html(<BadgeGuideLinkView on mode="parent" />)).toContain('href="/parent/badges-guide"');
  });
  it("explains the four Q materials, the colours in words, the Elite 10 and the life of a badge", () => {
    const h = html(<BadgeGuideView on />);
    for (const text of ["Climb the ranks. Upgrade your Q.", "Bronze Q", "Silver Q", "Gold Q", "Diamond Q", "Regional", "Q-Contender", "Q-Elite 10", "three for 1st, two for 2nd, one for 3rd", "only after the term has ended", "normally at least 10", "cannot be bought", "Replaced", "Withdrawn", "9th out of 12"]) expect(h).toContain(text);
    expect(h).toContain('data-material="DIAMOND"'); expect(h).toContain('data-preview="marked-placeholder"');
    expect(h).toContain("design preview");
  });
  it("names exactly the colours the badge artwork draws for each band", () => {
    for (const band of RANK_BANDS) {
      const drawn = rankColoursForRank(band.rank).map((c) => c.toLowerCase());
      const named = ["red", "yellow", "green", "blue"].filter((c) => band.colours.toLowerCase().includes(c));
      expect(named).toEqual(drawn);
    }
    expect(html(<BadgeGuideContent />).match(/data-band=/g)).toHaveLength(6);
  });
});
