"use client";

import Link from "next/link";
import NotificationBell from "@/components/NotificationBell";
import GlobalSearch from "@/components/GlobalSearch";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { LayoutGrid, X, Home, BookOpen, Dumbbell, FileText, BarChart3, Bell, Users, Trophy, ShoppingBag, Globe, ShieldCheck, Layers, LifeBuoy, Settings, CircleUser, CircleHelp, LogOut, type LucideIcon } from "lucide-react";
import { bootstrapUser, getHomeRouteForRole, signOut } from "@/lib/auth";
import type { UserContext } from "@/lib/types";
import { getSmeContext, type SmeContext } from "@/lib/api/sme";
import { getMyStaffAccess, type MyStaffAccess } from "@/lib/api/staff";
import { loadFlags } from "@/lib/api/core";
import { tabsFor } from "@/lib/staff/workflows";
import MarketContextControl from "@/components/MarketContextControl";
import BrandLockup from "@/components/BrandLockup";
import AppSocialLinks from "@/components/AppSocialLinks";
import WorkspaceProvider from "@/components/WorkspaceProvider";
import { loginHrefFor, nextFor, rememberNext } from "@/lib/auth/next-path";
import WorkspaceChip from "@/components/WorkspaceChip";
import { SponsorEngineProvider } from "@/components/SponsorEngineFlag";
import DraftReminder from "@/components/DraftReminder";
import PolicyGate from "@/components/policies/PolicyGate";
import HelpStarter from "@/components/help/HelpStarter";
import ConnectionBanner from "@/components/ConnectionBanner";
import { baseRoutePrefixes, isBaseRoute } from "@/lib/nav/role-routes";
import { captureReferralIfAny } from "@/lib/referral/capture";
import AccountMenu from "@/components/AccountMenu";
import { splitLeagueLinks } from "@/lib/nav/league-menu";
import CleanMenu from "@/components/CleanMenu";
import { cleanMenu, menuView, tabLinks } from "@/lib/nav/clean-menu";

type NavItem = [string, string];
type NavGroup = { label: string; items: NavItem[] };

function navigationIcon(href: string): LucideIcon {
  if (/^\/practise/.test(href)) return Dumbbell;
  if (/^\/learn/.test(href)) return BookOpen;
  if (/student\/results/.test(href)) return BarChart3;
  if (/notifications/.test(href)) return Bell;
  if (/^\/account/.test(href)) return CircleUser;
  if (/student\/classroom/.test(href)) return FileText;
  if (/competition|creator|challenges|open/.test(href)) return Trophy;
  if (/affiliate/.test(href)) return Users;
  if (/marketplace|seller/.test(href)) return ShoppingBag;
  if (/classes|classroom|tenants|school|admin\/staff/.test(href)) return Users;
  if (/markets|market-setup/.test(href)) return Globe;
  if (/question-banks|curriculum|content/.test(href)) return BookOpen;
  if (/assignments|assessments|gradebook|results/.test(href)) return FileText;
  if (/review|quality/.test(href)) return ShieldCheck;
  if (/support/.test(href)) return LifeBuoy;
  if (/operations|compensation|payout/.test(href)) return Settings;
  if (/workspace/.test(href)) return Layers;
  return Home;
}

export default function AppShell({
  children,
  sponsorEngine = false,
}: {
  children: React.ReactNode;
  sponsorEngine?: boolean;
}) {
  const [ctx, setCtx] = useState<UserContext | null>(null);
  const [sme, setSme] = useState<SmeContext | null>(null);
  const [staff, setStaff] = useState<MyStaffAccess | null>(null);                                  // the connected workflows a Super Admin gave this person (Admin, Staff access)
  const [accessReady, setAccessReady] = useState(false);                                              // true once both the SME context and the staff workflows have been read
  const [moreOpen, setMoreOpen] = useState(false);
  const [mockOn, setMockOn] = useState(false);                                                      // the Mock exams flag (closed until the owner opens it)
  const [familyOn, setFamilyOn] = useState(false);                                                  // the Family workspace flag (closed until the owner opens it)
  const [leagueOn, setLeagueOn] = useState(false);                                                   // the Academic League flag (closed until the owner opens it)
  const [leagueSchoolOn, setLeagueSchoolOn] = useState(false);                                       // verified school League summaries (closed until the owner opens it)
  const [leagueTeacherOn, setLeagueTeacherOn] = useState(false);                                     // assigned-class League summaries (closed until the owner opens it)
  const [passportOn, setPassportOn] = useState(false);                                                // the League academic passport (closed until the owner opens it)
  const [reviewOn, setReviewOn] = useState(false);                                                   // asking for a League review (closed until the owner opens it)
  const [trophyOn, setTrophyOn] = useState(false);                                                   // the League trophy cabinet (closed until the owner opens it)
  const [interschoolOn, setInterschoolOn] = useState(false);                                      // the Inter-school flag (closed until the owner opens it)
  const [accountMenuOn, setAccountMenuOn] = useState(false);                                          // grouped menus and the account dropdown (closed until the owner opens it)
  const [insightsOn, setInsightsOn] = useState(false);                                                // League learner insights, listed for parents in the account menu
  const [boardOn, setBoardOn] = useState(false);                                                      // the published League leaderboard, listed in the account menu
  const [myInsightsOn, setMyInsightsOn] = useState(false);                                            // the learner's own insights screen (closed until the owner opens it)
  const contentRef = useRef<HTMLDivElement>(null);
  const pathname = usePathname();
  const router = useRouter();

  useEffect(() => {
    bootstrapUser()
      .then(async (context) => {
        setCtx(context);
        void captureReferralIfAny();                                                                 // a visitor who arrived through an affiliate link is attributed once, after sign-in
        // An unapplied foundation migration must not disrupt existing role access.
        const [smeResult, staffResult] = await Promise.allSettled([getSmeContext(), getMyStaffAccess()]);
        setSme(smeResult.status === "fulfilled" ? smeResult.value : null);
        setStaff(staffResult.status === "fulfilled" ? staffResult.value : null);
        setAccessReady(true);
      })
      .catch((error) => {
        const { pathname: path, search } = window.location;
        const code = error instanceof Error ? error.message : "";
        if (code === "ONBOARDING_REQUIRED") { rememberNext(nextFor(path, search)); router.replace("/onboarding"); return; }   // they come back here once set up
        router.replace(code === "ACCOUNT_SUSPENDED" ? "/login?suspended=1" : loginHrefFor(path, search));
      });
  }, [router]);

  useEffect(() => { loadFlags().then((f) => { setFamilyOn(f.family_workspace === true); setMockOn(f.mock_exams === true); setInterschoolOn(f.interschool === true); setLeagueOn(f.league_hierarchy === true); setLeagueSchoolOn(f.league_school_dashboard_v1 === true); setLeagueTeacherOn(f.league_teacher_dashboard_v1 === true); setTrophyOn(f.league_trophy_cabinet_v1 === true); setPassportOn(f.league_academic_passport_v1 === true); setReviewOn(f.league_integrity_v1 === true); setAccountMenuOn(f.account_menu_v1 === true); setInsightsOn(f.league_dashboard_insights_v1 === true); setBoardOn(f.league_public_leaderboard_v1 === true); setMyInsightsOn(f.league_learner_insights_v1 === true); }).catch(() => { setFamilyOn(false); setMockOn(false); setInterschoolOn(false); setLeagueOn(false); setLeagueSchoolOn(false); setLeagueTeacherOn(false); setTrophyOn(false); setPassportOn(false); setReviewOn(false); setAccountMenuOn(false); setInsightsOn(false); setBoardOn(false); setMyInsightsOn(false); }); }, []);

  // Whether this person may see the current address. Null until their role and staff access have been read, so nobody is sent away early.
  const routeCheck = useMemo<{ allowed: boolean; home: string } | null>(() => {
    if (!ctx || !accessReady) return null;

    const role = String(ctx.role).toUpperCase();
    const allowedPrefixes = baseRoutePrefixes(role, familyOn);
    if (["ADMIN", "OWNER", "SPONSOR", "STUDENT"].includes(role)) allowedPrefixes.push("/parent");
    if (sme?.reviewer || sme?.content_admin || sme?.super_admin) allowedPrefixes.push("/review");
    if (sme?.super_admin) allowedPrefixes.push("/admin/markets", "/admin/partners", "/admin/sponsor-verification", "/admin/reviewers", "/admin/compensation", "/admin/policies", "/admin/schools", "/admin/social", "/admin/families", "/admin/features");
    if (sme?.super_admin || sme?.sme_support) allowedPrefixes.push("/admin/inbox", "/admin/reviewer-applications", "/admin/tickets", "/admin/help", "/admin/posts");
    if (sme?.super_admin || sme?.finance_admin) allowedPrefixes.push("/admin/sme-performance", "/admin/payouts", "/admin/payment-checks", "/admin/affiliates");
    if (sme?.super_admin || sme?.finance_admin || sme?.content_admin || sme?.sme_support) allowedPrefixes.push("/admin/exports");

    if (staff?.enabled) for (const [href] of tabsFor(staff.workflows)) allowedPrefixes.push(href);
    if (sme?.super_admin && staff?.enabled) allowedPrefixes.push("/admin/staff");

    // An administrator with no teaching profile has nothing to show on the teacher dashboard; send them to the admin dashboard instead of an error.
    const adminWithoutTeaching = ["ADMIN", "OWNER"].includes(role) && pathname === "/teacher" && !ctx.teacherProfile;
    const isAllowed = !adminWithoutTeaching && allowedPrefixes.some(
      (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
    );

    const home = getHomeRouteForRole(role);
    // A parent's home is /family, which is closed while the Family workspace flag is off; send them to the account page instead of looping.
    return { allowed: isAllowed, home: home === "/family" && !familyOn ? "/account" : home };
  }, [ctx, accessReady, pathname, sme, staff, familyOn]);

  useEffect(() => { if (routeCheck && !routeCheck.allowed) router.replace(routeCheck.home); }, [routeCheck, router]);
  // Until extra duties are read, a page outside the role's own pages is not shown (no flash of /admin for a teacher); the person sees a short message instead.
  const holdForAccess = Boolean(ctx && !accessReady && !isBaseRoute(String(ctx.role), pathname, familyOn));

  const inSchool = pathname.startsWith("/school");
  const groups = useMemo<NavGroup[]>(() => {
    if (!ctx) return [];

    const role = String(ctx.role).toUpperCase();
    const isAdmin = ["ADMIN", "OWNER"].includes(role);
    const reviewer = Boolean(sme?.reviewer || sme?.content_admin || sme?.super_admin);
    const seller: NavItem[] = role === "TEACHER" ? [["/seller", "Sell question sets"]] : [];
    const when = (condition: unknown, items: NavItem[]): NavItem[] => (condition ? items : []);
    const groups: NavGroup[] = [];
    const add = (label: string, items: NavItem[]) => { if (items.length) groups.push({ label, items }); };
    const family: NavItem[] = familyOn && role !== "STUDENT" ? [["/family", "Family workspace"]] : [];
    // Non-admin accounts can still hold SME super-admin or finance duties.
    const staffTabs: NavItem[] = staff?.enabled ? tabsFor(staff.workflows) : [];
    const seen = new Set<string>();
    const administration: NavItem[] = [
      ...when(sme?.super_admin, [["/admin/markets", "Markets"], ["/admin/schools", "School directory"], ["/admin/social", "Social channels"], ["/admin/curriculum-sources", "Curriculum Sources"], ["/admin/reviewers", "Reviewers"], ["/admin/compensation", "Compensation"], ["/admin/policies", "Policies"], ["/admin/tickets", "Support requests"], ["/admin/help", "Help guides"], ["/admin/posts", "Posts"], ["/admin/help/videos", "Help videos"], ["/admin/features", "Feature switches"]]),
      ...when(sme?.super_admin || sme?.finance_admin, [["/admin/sme-performance", "SME Performance"], ["/admin/payouts", "Payouts"], ["/admin/payment-checks", "Payment checks"], ["/admin/affiliates", "Affiliates"]]),
      ...when(sme?.super_admin || sme?.finance_admin || sme?.content_admin || sme?.sme_support, [["/admin/exports", "Export data"]]),
      ...when(sme?.sme_support && !sme?.super_admin, [["/admin/inbox", "Enquiry Inbox"], ["/admin/tickets", "Support requests"], ["/admin/help", "Help guides"], ["/admin/posts", "Posts"], ["/admin/help/videos", "Help videos"], ["/admin/reviewer-applications", "Reviewer Applications"]]),
      ...staffTabs,
      ...when(sme?.super_admin && staff?.enabled, [["/admin/staff", "Staff access"]]),
    ].filter(([href]) => !seen.has(href) && seen.add(href));

    if (inSchool) {
      add("School", [["/school", "Overview"], ["/school/classes", "Classes"], ["/school/teachers", "Teachers"], ["/school/learners", "Learners"], ...when(leagueOn, [["/league/roster", "Academic League roster"]]), ...when(leagueSchoolOn, [["/school/league", "Academic League insights"]]), ["/school/performance", "Performance"], ["/creator", "Challenges"], ["/creator?format=competition", "Competitions"], ...when(interschoolOn, [["/interschool", "Inter-school"]])]);
      return groups;
    }

    if (isAdmin) {
      add("Overview", [["/admin", "Dashboard"], ["/drafts", "Unfinished work"]]);
      add("Markets & organizations", [
        ...when(sme?.super_admin, [["/admin/markets", "Markets"]]),
        ["/admin/market-setup", "Market Setup"],
        ...when(sme?.super_admin, [["/admin/schools", "School directory"]]),
        ...when(leagueOn, [["/admin/league", "Academic League setup"], ["/league/roster", "Academic League roster"]]),
        ...when(sme?.super_admin, [["/admin/partners", "Partner Integrations"], ["/admin/sponsor-verification", "Sponsor verification"]]),
      ]);
      add("Content & curriculum", [
        ["/admin/content", "Content Operations"],
        ...when(sme?.super_admin || sme?.content_admin, [["/admin/content-factory", "Content Factory"]]),
        ...when(sme?.super_admin, [["/admin/curriculum-sources", "Curriculum Sources"], ["/admin/curriculum-structure", "Curriculum Structure"]]),
        ...when(sme?.super_admin || sme?.content_admin, [["/admin/question-loading", "Load Questions"]]),
        ...when(sme?.super_admin, [["/admin/question-batches", "Approve Batches"]]),
        ...when(sme?.super_admin || sme?.content_admin, [["/admin/topics", "Topics for Teachers"]]),
        ["/admin/quality", "Content Quality"],
        ["/admin/marketplace", "Marketplace Governance"],
      ]);
      add("Competitions", [
        ["/creator", "Challenges"],
        ["/admin/challenge-reports", "Challenge Reports"],
        ["/admin/competitions", "Competition Operations"],
        ...when(interschoolOn, [["/admin/interschool", "Inter-school"]]),
        ...when(sponsorEngine, [["/admin/competitions/assignments", "Assignments"], ["/admin/competitions/oversight", "Oversight"]]),
      ]);
      add("SME & payments", [
        ...when(reviewer, [["/review", "SME Reviews"]]),
        ...when(reviewer || sme?.content_admin || sme?.super_admin, [["/review/policy", "Reviewer Policy"]]),
        ...when(sme?.super_admin, [["/admin/reviewers", "Reviewers"]]),
        ...when(sme?.super_admin || sme?.sme_support, [["/admin/reviewer-applications", "Reviewer Applications"]]),
        ...when(sme?.super_admin || sme?.finance_admin, [["/admin/sme-performance", "SME Performance"]]),
        ...when(sme?.super_admin || sme?.content_admin, [["/admin/sme-workforce", "SME Workforce"]]),
        ...when(sme?.super_admin, [["/admin/compensation", "Compensation"]]),
        ...when(sme?.super_admin || sme?.finance_admin, [["/admin/payouts", "Payouts"]]),
      ]);
      add("Operations", [
        ["/admin/operations", "Platform Operations"],
        ["/admin/support", "Support"],
        ...when(sme?.super_admin || sme?.sme_support, [["/admin/inbox", "Enquiry Inbox"]]),
        ...when(sme?.super_admin, [["/admin/young-learners", "Young learners (privacy)"]]),
        ...when(sme?.super_admin, [["/admin/social", "Social channels"], ["/admin/families", "Families"]]),
        ...when(sme?.super_admin, [["/admin/access", "Access & Subscriptions"], ["/admin/features", "Feature switches"]]),
        ...when(sme?.super_admin && staff?.enabled, [["/admin/staff", "Staff access"]]),
        ["/admin/pricing", "Prices"],
        ["/admin/tickets", "Support requests"],
        ["/admin/help", "Help guides"], ["/admin/posts", "Posts"], ["/admin/help/videos", "Help videos"],
        ["/admin/refunds", "Refunds"],
        ["/admin/policies", "Policies"],
        ["/admin/exports", "Export data"],
        ...when(sme?.super_admin || sme?.finance_admin, [["/admin/payment-checks", "Payment checks"], ["/admin/affiliates", "Affiliates"]]),
      ]);
      add("Marketplace", [["/marketplace", "Catalogue"], ["/marketplace/mine", "My question sets"]]);
      return groups;
    }

    if (pathname.startsWith("/parent")) {
      add("Parent", [
        ["/parent", "Learning summary"],
        ["/parent/schedule", "Learning plan"],
        ...when(trophyOn, [["/parent/trophies", "Trophy cabinet"]]),
        ...when(passportOn, [["/parent/passport", "Academic passport"]]),
        ...when(reviewOn, [["/parent/review", "Ask for a review"]]),
      ]);
      add("Me", [["/notifications", "Notifications"], ["/subscribe", "Subscribe"], ["/account", "Account"]]);
      return groups;
    }

    if (role === "SPONSOR") {
      add("", [
        ["/sponsor", "Dashboard"],
        ["/parent", "Parent view"],
        ["/drafts", "Unfinished work"],
        ...when(sponsorEngine, [["/sponsor/workspace", "Workspace"]]),
        ...when(mockOn, [["/mock-exams", "Mock exams"]]),
        ["/creator", "Challenges"],
        ["/competition", "Competitions"],
        ...when(interschoolOn, [["/interschool", "Inter-school"]]),
        ["/marketplace", "Marketplace"],
        ...when(mockOn, [["/seller", "Sell on the Marketplace"]]),
      ]);
      add("SME", when(reviewer, [["/review", "SME Reviews"]]));
      add("Family", family);
      add("Administration", administration);
      return groups;
    }

    if (role === "TEACHER") {
      add("Teaching", [
        ["/teacher", "Dashboard"],
        ["/teacher/schedule", "Schedule classwork"],
        ["/drafts", "Unfinished work"],
        ["/teacher/classes", "Classes"],
        ["/teacher/learners", "Young learners"],
        ...when(leagueOn, [["/league/roster", "Academic League roster"]]),
        ...when(leagueTeacherOn, [["/teacher/league", "Academic League insights"]]),
        ["/teacher/assignments", "Assignments"],
        ...when(mockOn, [["/mock-exams", "Mock exams"]]),
        ["/teacher/gradebook", "Gradebook"],
        ["/teacher/question-banks", "Question Banks"],
        ["/practise", "Practise questions"],
      ]);
      add("Explore", [["/creator", "Challenges"], ["/open", "Open to join"], ["/competition", "Competitions"], ...when(interschoolOn, [["/interschool", "Inter-school"]]), ["/marketplace", "Marketplace"], ...seller]);
      add("SME", when(reviewer, [["/review", "SME Reviews"]]));
      add("Family", family);
      add("Administration", administration);
      return groups;
    }

    // Learn → Practise → Assignments (delivery, not a mode) → Compete; secondary destinations follow.
    add("", [
      ["/student", "Home"],
      ["/student/plan", "My Learning Plan"],
      ["/practise", "Practise"],
      ["/student/classroom", "My Classes"],
      ["/competition", "Compete"],
      ...when(interschoolOn, [["/interschool", "Inter-school"]]),
      ["/open", "Challenges"],
      ["/play", "My challenges"],
      ["/creator", "Create and share"],
    ]);
    add("My learning", [
      ["/student/results", "Progress"],
      ...when(myInsightsOn, [["/student/insights", "My insights"]]),
      ...when(trophyOn, [["/student/trophies", "My trophy cabinet"]]),
      ...when(passportOn, [["/student/passport", "My academic passport"]]),
      ...when(reviewOn, [["/student/review", "Ask for a review"]]),
      ["/student/assessments", "Tests & Practice"],
      ["/marketplace", "Marketplace"],
      ["/marketplace/mine", "My question sets"],
    ]);
    add("Me", [["/notifications", "Notifications"], ["/drafts", "Unfinished work"], ["/subscribe", "Subscribe"], ["/account", "Account"]]);
    add("SME", when(reviewer, [["/review", "SME Reviews"]]));
    add("Administration", administration);
    return groups;
  }, [ctx, inSchool, pathname, sme, staff, sponsorEngine, familyOn, mockOn, interschoolOn, leagueOn, leagueSchoolOn, leagueTeacherOn, trophyOn, passportOn, reviewOn, myInsightsOn]);

  const { sidebar, league } = useMemo(() => splitLeagueLinks(groups, accountMenuOn, [
    ...(insightsOn && pathname.startsWith("/parent") ? [["/parent/league", "Learner insights"] as NavItem] : []),
    ...(boardOn ? [["/league", "Leaderboard"] as NavItem] : []),
  ]), [groups, accountMenuOn, insightsOn, boardOn, pathname]);
  const clean = useMemo(() => (accountMenuOn && ctx ? cleanMenu(sidebar, menuView(String(ctx.role).toUpperCase(), pathname)) : null), [accountMenuOn, ctx, sidebar, pathname]);
  const sideNav = useMemo(() => (clean ? clean.sections.flatMap((s) => s.items) : sidebar.flatMap((group) => group.items)), [clean, sidebar]);
  const nav = useMemo(() => [...sideNav, ...league, ...(clean?.account ?? []), ...(clean?.hidden ?? [])], [sideNav, league, clean]);
  // The most specific matching link is the current page (so /admin is not active on /admin/content).
  const activeHref = useMemo(
    () => nav.map(([href]) => href).filter((href) => pathname === href || pathname.startsWith(`${href}/`)).sort((a, b) => b.length - a.length)[0],
    [nav, pathname]
  );

  // The tab title follows the page (audit UX-003): pages here are client components and cannot export metadata.
  const docTitle = useMemo(() => {
    const label = nav.find(([href]) => href === activeHref)?.[1];
    return label ? `${label} | QuizBox` : "QuizBox";
  }, [nav, activeHref]);
  useEffect(() => { document.title = docTitle; }, [docTitle]);

  useEffect(() => setMoreOpen(false), [pathname]);
  useEffect(() => {
    if (!moreOpen) return;
    const close = (event: KeyboardEvent) => { if (event.key === "Escape") setMoreOpen(false); };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [moreOpen]);

  // Phones show tables as record cards; each cell is labelled with its column header.
  useEffect(() => {
    const root = contentRef.current;
    if (!root) return;
    let frame = 0;
    const label = () => {
      frame = 0;
      root.querySelectorAll<HTMLElement>(".qb-table-wrap").forEach((wrap) => {
        if (wrap.scrollWidth > wrap.clientWidth + 1) {
          if (!wrap.hasAttribute("tabindex")) { wrap.tabIndex = 0; wrap.setAttribute("role", "region"); wrap.setAttribute("aria-label", "Scrollable table"); }
        } else if (wrap.getAttribute("aria-label") === "Scrollable table") { wrap.removeAttribute("tabindex"); wrap.removeAttribute("role"); wrap.removeAttribute("aria-label"); }
      });
      root.querySelectorAll("table").forEach((table) => {
        const headers = Array.from(table.querySelectorAll("thead th")).map((th) => th.textContent?.trim() ?? "");
        if (!headers.length) return;
        table.querySelectorAll("tbody tr").forEach((row) => {
          Array.from(row.children).forEach((cell, index) => {
            if (cell.tagName === "TD" && !cell.hasAttribute("data-label") && headers[index]) cell.setAttribute("data-label", headers[index]);
          });
        });
      });
    };
    const observer = new MutationObserver(() => { if (!frame) frame = requestAnimationFrame(label); });
    observer.observe(root, { childList: true, subtree: true });
    label();
    return () => { observer.disconnect(); if (frame) cancelAnimationFrame(frame); };
  }, [ctx]);

  if (!ctx) {
    return <div className="qb-boot" role="status" aria-live="polite"><BrandLockup variant="mark" size={36} /><span>Loading your workspace…</span></div>;
  }

  const role = String(ctx.role).toUpperCase();
  const name =
    String((ctx.profile as any).full_name ?? "") ||
    String((ctx.profile as any).email ?? "QuizBox User");
  const navLinks = (items: NavItem[]) => items.map(([href, label]) => {
    const Icon = navigationIcon(href);
    return <Link key={href} href={href} aria-current={href === activeHref ? "page" : undefined}>
      <Icon size={18} aria-hidden="true" /><span>{label}</span>
    </Link>;
  });
  const navGroups = clean ? <CleanMenu sections={clean.sections} activeHref={activeHref} pathname={pathname} renderLinks={navLinks} /> : sidebar.map((group, index) => (
    <div key={group.label || index} role="group" aria-label={group.label || undefined}>
      {group.label && <div className="qb-nav-group" aria-hidden="true">{group.label}</div>}
      {navLinks(group.items)}
    </div>
  ));
  // Role accent (design system): drives --role for the eyebrow, workspace label, avatar ring and hero rule.
  const roleKey = pathname.startsWith("/review") ? "sme" : pathname.startsWith("/school") ? "school"
    : ["ADMIN", "OWNER"].includes(role) ? "admin" : role === "TEACHER" ? "teacher" : role === "SPONSOR" ? "sponsor" : "student";
  // Phones get four primary destinations plus "More", which opens the full navigation.
  const primary = clean ? tabLinks(clean.sections) : sideNav.slice(0, roleKey === "student" ? 5 : 4);
  const activeLabel = nav.find(([href]) => href === activeHref)?.[1];
  const pageTitle = pathname === "/review" ? "SME Dashboard"
    : pathname === "/school" ? "School Dashboard"
      : activeLabel === "Home" && roleKey === "student" ? "Home"
        : activeLabel === "Home" || activeLabel === "Dashboard" ? `${role.charAt(0)}${role.slice(1).toLowerCase()} Dashboard`
        : activeLabel ?? "QuizBox";
  const initials = name.trim().split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase();

  const leave = async () => {
    await signOut();
    router.replace("/login");
  };

  return (
    <div className="qb-shell" data-role={roleKey}>
      <a href="#qb-main" className="qb-skip">Skip to main content</a>
      <aside className="qb-sidebar">
        <div className="qb-brand">
          <BrandLockup variant="compact" size={32} />
        </div>
        <div className="qb-workspace-label">{pathname.startsWith("/review") ? "SME" : pathname.startsWith("/school") ? "School" : role.toLowerCase()} workspace</div>

        <nav className="qb-nav" aria-label="Main">
          {navGroups}
        </nav>
        <div className="qb-follow"><p className="qb-follow-title">Follow QuizBox</p><AppSocialLinks /></div>
      </aside>

      <main className="qb-main" id="qb-main" tabIndex={-1}>
        <header className="qb-topbar">
          <BrandLockup variant="mark" size={28} href={getHomeRouteForRole(role)} className="qb-topbar-brand" />
          <strong className="qb-topbar-title">{pageTitle}</strong>
          <GlobalSearch/>
          <NotificationBell/>

          <div className="qb-topbar-user">
            {accountMenuOn ? <AccountMenu initials={initials} name={name} role={role} leagueLinks={league} accountLinks={clean?.account ?? []} activeHref={activeHref} pathname={pathname} onSignOut={leave} /> : <>
              <Link className="qb-avatar" href="/account" aria-label="Your profile" title="Your profile">{initials}</Link>
              <div className="qb-topbar-who">
                <strong>{name}</strong>
                <span className="qb-muted">{role}</span>
              </div>
              <Link className="qb-btn secondary" href="/guides" aria-label="Help" title="Help"><CircleHelp size={16} aria-hidden="true" /><span className="qb-signout-label">Help</span></Link>
              <Link className="qb-btn secondary" href="/support" aria-label="Support" title="Support"><LifeBuoy size={16} aria-hidden="true" /><span className="qb-signout-label">Support</span></Link>
              <Link className="qb-btn secondary qb-account-link" href="/account"><CircleUser size={16} aria-hidden="true" />Account</Link>
              <button
                className="qb-btn ghost"
                title="Sign out"
                aria-label="Sign out"
                onClick={leave}
              >
                <LogOut size={16} aria-hidden="true" /><span className="qb-signout-label">Sign out</span>
              </button>
            </>}
          </div>
        </header>
        <ConnectionBanner />

        <div className={pathname.startsWith("/admin") ? "qb-content dx-admin" : "qb-content"} ref={contentRef}>
          <SponsorEngineProvider value={sponsorEngine}><WorkspaceProvider>
            <div className="qb-context-bar"><WorkspaceChip/><MarketContextControl/></div>
            <DraftReminder />
            <HelpStarter pathname={pathname} />
            {holdForAccess ? <p className="qb-muted" role="status">Checking your access…</p> : routeCheck && !routeCheck.allowed ? <p className="qb-muted" role="status">Taking you to your home page…</p> : <PolicyGate>{children}</PolicyGate>}
          </WorkspaceProvider></SponsorEngineProvider>
        </div>

        <nav className="qb-mobile-nav" aria-label="Main" style={{ gridTemplateColumns: `repeat(${primary.length + 1}, minmax(0, 1fr))` }}>
          {navLinks(primary)}
          <button type="button" aria-haspopup="dialog" aria-expanded={moreOpen} onClick={() => setMoreOpen(true)}>
            <LayoutGrid size={18} aria-hidden="true" />More
          </button>
        </nav>

        {moreOpen && (
          <div className="qb-more-sheet" onClick={(event) => { if (event.target === event.currentTarget) setMoreOpen(false); }}>
            <div className="qb-more-panel" role="dialog" aria-modal="true" aria-label="All sections">
              <div className="qb-more-head">
                <span>All sections</span>
                <button type="button" aria-label="Close" onClick={() => setMoreOpen(false)} autoFocus><X size={18} aria-hidden="true" /></button>
              </div>
              <nav className="qb-nav" aria-label="All sections">{navGroups}</nav>
              <div className="qb-follow"><p className="qb-follow-title">Follow QuizBox</p><AppSocialLinks /></div>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
