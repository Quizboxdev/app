import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import CleanMenu from "@/components/CleanMenu";
import { cleanMenu, menuView, tabLinks, type MenuGroup, type MenuLink } from "./clean-menu";

const student: MenuGroup[] = [
  { label: "", items: [["/student", "Home"], ["/student/plan", "My Learning Plan"], ["/practise", "Practise"], ["/student/classroom", "My Classes"], ["/competition", "Compete"], ["/open", "Challenges"], ["/play", "My challenges"], ["/creator", "Create and share"]] },
  { label: "My learning", items: [["/student/results", "Progress"], ["/student/assessments", "Tests & Practice"], ["/marketplace", "Marketplace"], ["/marketplace/mine", "My question sets"]] },
  { label: "Me", items: [["/notifications", "Notifications"], ["/drafts", "Unfinished work"], ["/subscribe", "Subscribe"], ["/account", "Account"]] },
  { label: "SME", items: [["/review", "SME Reviews"]] },
  { label: "Administration", items: [["/admin/markets", "Markets"], ["/admin/exports", "Export data"]] },
];
const hrefs = (links: MenuLink[]) => links.map(([href]) => href);
const all = (groups: MenuGroup[]) => groups.flatMap((g) => hrefs(g.items)).sort();
const everywhere = (m: ReturnType<typeof cleanMenu>) => [...m.sections.flatMap((s) => hrefs(s.items)), ...hrefs(m.account), ...hrefs(m.hidden)].sort();

describe("clean menu", () => {
  it("groups a learner's menu around practice and competitions and loses no link", () => {
    const m = cleanMenu(student, "student");
    expect(m.sections.map((s) => s.title || s.items[0][1])).toEqual(["Home", "Practise", "Compete", "Progress", "Marketplace", "SME Reviews", "Administration"]);
    expect(everywhere(m)).toEqual(all(student));
    expect(hrefs(m.account)).toEqual(["/drafts", "/subscribe"]);
    expect(hrefs(m.hidden)).toEqual(["/notifications", "/account"]);
    expect(tabLinks(m.sections)).toEqual([["/student", "Home"], ["/practise", "Practise"], ["/competition", "Compete"], ["/student/results", "Progress"]]);
    for (const s of m.sections) if (s.title) expect(s.items.map(([, label]) => label)).not.toContain(s.title);
  });

  it("keeps a link no heading claims, and gives a single link no heading", () => {
    const groups: MenuGroup[] = [{ label: "Operations", items: [["/admin", "Dashboard"], ["/admin/pricing", "Prices"], ["/admin/brand-new", "Brand new"]] }];
    const m = cleanMenu(groups, "admin");
    expect(m.sections.every((s) => s.title === "")).toBe(true);
    expect(everywhere(m)).toEqual(all(groups));
  });

  it("picks the same view AppShell does", () => {
    expect(menuView("TEACHER", "/school/classes")).toBe("school");
    expect(menuView("OWNER", "/parent")).toBe("admin");
    expect(menuView("STUDENT", "/parent")).toBe("parent");
    expect(menuView("TEACHER", "/teacher")).toBe("teacher");
    expect(menuView("SPONSOR", "/sponsor")).toBe("sponsor");
    expect(menuView("STUDENT", "/student")).toBe("student");
  });

  it("opens only the heading holding the current page", () => {
    const { sections } = cleanMenu(student, "student");
    const html = renderToStaticMarkup(<CleanMenu sections={sections} activeHref="/open" pathname="/open" renderLinks={(items) => items.map(([href, label]) => <a key={href} href={href}>{label}</a>)} />);
    expect(html.match(/aria-expanded="true"/g)).toHaveLength(1);
    expect(html).toContain('href="/play"');
    expect(html).toContain('href="/student/results"');
    expect(html).not.toContain('href="/student/assessments"');
  });

  it("is used only while the switch is on", () => {
    expect(readFileSync("components/AppShell.tsx", "utf8")).toContain("accountMenuOn && ctx ? cleanMenu(");
  });
});
