import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => ({ default: ({ children, href, className, "aria-current": current }: { children: React.ReactNode; href: string; className?: string; "aria-current"?: "page" }) => <a href={href} className={className} aria-current={current}>{children}</a> }));

import AccountMenu, { AccountPanel } from "./AccountMenu";
import { splitLeagueLinks } from "@/lib/nav/league-menu";
import { DEFAULT_FLAGS } from "@/lib/core/config";
import { FEATURE_SWITCHES } from "@/lib/admin/feature-switches";

const noop = () => undefined;
const links: [string, string][] = [["/student/trophies", "My trophy cabinet"], ["/league", "Leaderboard"]];
const panel = (over: Partial<Parameters<typeof AccountPanel>[0]> = {}) => renderToStaticMarkup(<AccountPanel leagueLinks={links} leagueOpen={false} onToggleLeague={noop} helpOpen={false} onToggleHelp={noop} onClose={noop} onSignOut={noop} {...over} />);
const groups = [
  { label: "My learning", items: [["/student/results", "Progress"], ["/student/trophies", "My trophy cabinet"], ["/student/review", "Ask for a review"]] as [string, string][] },
  { label: "SME", items: [["/review", "SME Reviews"]] as [string, string][] },
  { label: "Only League", items: [["/league/roster", "Academic League roster"], ["/admin/league", "Academic League setup"]] as [string, string][] },
];

describe("account menu", () => {
  it("ships off, and while off the side menu is untouched and gets no new link", () => {
    expect(DEFAULT_FLAGS.account_menu_v1).toBe(false);
    expect(FEATURE_SWITCHES.find((s) => s.key === "flags.account_menu_v1")?.screenOnly).toBe(true);
    const split = splitLeagueLinks(groups, false, [["/league", "Leaderboard"]]);
    expect(split.sidebar).toBe(groups);
    expect(split.league).toEqual([]);
    const shell = readFileSync("components/AppShell.tsx", "utf8");
    expect(shell).toContain("setAccountMenuOn(f.account_menu_v1 === true)");
    for (const kept of ['href="/guides" aria-label="Help"', 'href="/support" aria-label="Support"', "qb-account-link", 'aria-label="Sign out"']) expect(shell).toContain(kept);
  });

  it("moves only League links out of the side menu, adds the new ones, and drops emptied groups", () => {
    const split = splitLeagueLinks(groups, true, [["/parent/league", "Learner insights"], ["/league", "Leaderboard"]]);
    expect(split.sidebar.flatMap((g) => g.items.map(([href]) => href))).toEqual(["/student/results", "/review"]);
    expect(split.sidebar.map((g) => g.label)).toEqual(["My learning", "SME"]);
    expect(split.league.map(([href]) => href)).toEqual(["/student/trophies", "/student/review", "/league/roster", "/admin/league", "/parent/league", "/league"]);
  });

  it("starts closed, showing only the person", () => {
    const h = renderToStaticMarkup(<AccountMenu initials="AM" name="Ama Mensah" role="STUDENT" leagueLinks={links} pathname="/student" onSignOut={noop} />);
    expect(h).toContain('aria-expanded="false"');
    expect(h).toContain("Ama Mensah");
    expect(h).not.toContain("Sign out");
  });

  it("keeps the League links folded until asked, with Account, Help, Support and Sign out always there", () => {
    const folded = panel();
    for (const text of ["Academic League", 'href="/account"', "Help", "Sign out"]) expect(folded).toContain(text);
    expect(folded).not.toContain("/guides");
    const help = panel({ helpOpen: true, accountLinks: [["/drafts", "Unfinished work"]] });
    for (const text of ["How-to guides", 'href="/guides"', "Contact support", 'href="/support"', 'href="/drafts"']) expect(help).toContain(text);
    expect(folded).not.toContain("/student/trophies");
    const open = panel({ leagueOpen: true, activeHref: "/student/trophies" });
    expect(open).toContain('href="/student/trophies"');
    expect(open).toMatch(/aria-current="page"[^>]*>My trophy cabinet/);
    expect(open).toContain('href="/league"');
  });

  it("shows no League section to someone with no League link", () => {
    expect(panel({ leagueLinks: [] })).not.toContain("Academic League");
  });
});
