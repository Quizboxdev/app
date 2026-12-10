// The grouped side menu used while flags.account_menu_v1 is on: a few headings that open and close, built around practice and competitions.
// It only rearranges the links AppShell already built for this person. A link that no heading claims stays under its old heading, so none is lost.

export type MenuLink = [string, string];
export type MenuGroup = { label: string; items: MenuLink[] };
export type MenuView = "student" | "teacher" | "sponsor" | "admin" | "parent" | "school";
// title "" means plain links with no heading.
export type MenuSection = { title: string; items: MenuLink[] };

type Plan = { title: string; hrefs: string[] }[];

const link = (href: string): { title: string; hrefs: string[] } => ({ title: "", hrefs: [href] });
const section = (title: string, ...hrefs: string[]) => ({ title, hrefs });

const PLANS: Record<MenuView, Plan> = {
  student: [
    link("/student"),
    section("Practise", "/practise", "/student/assessments", "/student/plan", "/student/classroom"),
    section("Compete", "/competition", "/open", "/play", "/creator", "/interschool"),
    link("/student/results"),
    section("Marketplace", "/marketplace", "/marketplace/mine"),
  ],
  teacher: [
    link("/teacher"),
    section("My classes", "/teacher/classes", "/teacher/learners", "/teacher/assignments", "/teacher/schedule", "/teacher/gradebook"),
    section("Questions", "/teacher/question-banks", "/practise", "/mock-exams"),
    section("Compete", "/creator", "/open", "/competition", "/interschool"),
    section("Marketplace", "/marketplace", "/seller"),
  ],
  sponsor: [
    link("/sponsor"),
    link("/parent"),
    link("/sponsor/workspace"),
    section("Compete", "/creator", "/competition", "/interschool"),
    link("/mock-exams"),
    section("Marketplace", "/marketplace", "/seller"),
  ],
  admin: [
    link("/admin"),
    section("Content", "/admin/content", "/admin/content-factory", "/admin/question-loading", "/admin/question-batches", "/admin/topics", "/admin/quality", "/admin/curriculum-sources", "/admin/curriculum-structure", "/admin/marketplace", "/marketplace", "/marketplace/mine"),
    section("Competitions", "/creator", "/admin/competitions", "/admin/challenge-reports", "/admin/interschool", "/admin/competitions/assignments", "/admin/competitions/oversight"),
    section("People & schools", "/admin/markets", "/admin/market-setup", "/admin/schools", "/admin/families", "/admin/young-learners", "/admin/staff", "/admin/partners", "/admin/sponsor-verification", "/review", "/review/policy", "/admin/reviewers", "/admin/reviewer-applications", "/admin/sme-performance", "/admin/sme-workforce"),
    section("Money", "/admin/pricing", "/admin/access", "/admin/payouts", "/admin/compensation", "/admin/payment-checks", "/admin/refunds", "/admin/affiliates"),
    section("Help & support", "/admin/support", "/admin/inbox", "/admin/tickets", "/admin/help", "/admin/help/videos", "/admin/posts"),
    section("Settings", "/admin/features", "/admin/operations", "/admin/policies", "/admin/social", "/admin/exports"),
  ],
  parent: [link("/parent"), link("/parent/schedule")],
  school: [
    link("/school"),
    section("People", "/school/classes", "/school/teachers", "/school/learners"),
    link("/school/performance"),
    section("Compete", "/creator", "/creator?format=competition", "/interschool"),
  ],
};

// A link must not repeat the heading above it.
const RENAMED: Record<string, string> = { "/competition": "Competitions", "/practise": "Practise questions" };

// These move to the account menu. Notifications stays on the bell and Account is already in that menu.
const TO_ACCOUNT = ["/drafts", "/subscribe"];
const ELSEWHERE = ["/notifications", "/account"];

export function menuView(role: string, pathname: string): MenuView {
  if (pathname.startsWith("/school")) return "school";
  if (role === "ADMIN" || role === "OWNER") return "admin";
  if (pathname.startsWith("/parent")) return "parent";
  if (role === "SPONSOR") return "sponsor";
  return role === "TEACHER" ? "teacher" : "student";
}

export function cleanMenu(groups: MenuGroup[], view: MenuView): { sections: MenuSection[]; account: MenuLink[]; hidden: MenuLink[] } {
  const left = new Map<string, string>();
  for (const group of groups) for (const [href, label] of group.items) left.set(href, label);
  const take = (hrefs: string[]): MenuLink[] => hrefs.flatMap((href) => {
    const label = left.get(href);
    if (label === undefined) return [];
    left.delete(href);
    const renamed = view === "student" || view === "teacher" || view === "sponsor" ? RENAMED[href] : undefined;
    return [[href, href === "/marketplace" && view !== "sponsor" ? "Catalogue" : renamed ?? label] as MenuLink];
  });

  const account = take(TO_ACCOUNT);
  const hidden = take(ELSEWHERE);
  const sections: MenuSection[] = [];
  const add = (title: string, items: MenuLink[]) => {
    if (!items.length) return;
    // A heading over a single link only adds a click.
    if (items.length === 1) sections.push({ title: "", items: [[items[0][0], items[0][1] === "Catalogue" && title === "Marketplace" ? "Marketplace" : items[0][1]]] });
    else sections.push({ title, items });
  };
  for (const part of PLANS[view]) add(part.title, take(part.hrefs));
  for (const group of groups) add(group.label || "More", take(group.items.map(([href]) => href)));
  return { sections, account, hidden };
}

// Phones show one tab per section, named after its heading and leading to its first page; "More" opens the rest.
export const tabLinks = (sections: MenuSection[]): MenuLink[] => sections.slice(0, 4).map((s) => [s.items[0][0], s.title || s.items[0][1]]);
