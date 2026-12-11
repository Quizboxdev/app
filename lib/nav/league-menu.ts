// While flags.account_menu_v1 is on, Academic League links move out of the side menu into the account menu at the top right.

type MenuLink = [string, string];
type MenuGroup = { label: string; items: MenuLink[] };

const LEAGUE_HREF = /^\/(league|admin\/league|school\/league|teacher\/league|parent\/league)(\/|$)|^\/(student|parent)\/(trophies|passport|review|insights)$/;

export function splitLeagueLinks(groups: MenuGroup[], on: boolean, extra: MenuLink[]): { sidebar: MenuGroup[]; league: MenuLink[] } {
  if (!on) return { sidebar: groups, league: [] };
  const league = new Map<string, string>();
  const sidebar: MenuGroup[] = [];
  for (const group of groups) {
    const rest: MenuLink[] = [];
    for (const item of group.items) {
      if (LEAGUE_HREF.test(item[0])) league.set(item[0], item[1]);
      else rest.push(item);
    }
    if (rest.length) sidebar.push({ label: group.label, items: rest });
  }
  for (const [href, label] of extra) league.set(href, label);
  return { sidebar, league: [...league] };
}
