"use client";

import { useEffect, useState } from "react";
import { ChevronDown } from "lucide-react";
import type { MenuLink, MenuSection } from "@/lib/nav/clean-menu";

// Headings that open and close, one at a time. The section holding the current page starts open.
export default function CleanMenu({ sections, activeHref, pathname, renderLinks }: {
  sections: MenuSection[];
  activeHref?: string;
  pathname: string;
  renderLinks: (items: MenuLink[]) => React.ReactNode;
}) {
  const [chosen, setChosen] = useState<string | null>(null);
  useEffect(() => setChosen(null), [pathname]);
  const current = sections.find((s) => s.title && s.items.some(([href]) => href === activeHref))?.title ?? "";
  const open = chosen ?? current;

  return <>{sections.map((s, index) => {
    if (!s.title) return <div key={s.items[0][0]}>{renderLinks(s.items)}</div>;
    const isOpen = open === s.title;
    return <div key={`${s.title}-${index}`} role="group" aria-label={s.title}>
      <button type="button" className="qb-nav-toggle" aria-expanded={isOpen} data-current={current === s.title || undefined} onClick={() => setChosen(isOpen ? "" : s.title)}>
        <span>{s.title}</span><ChevronDown size={16} aria-hidden="true" />
      </button>
      {isOpen && <div className="qb-nav-sub">{renderLinks(s.items)}</div>}
    </div>;
  })}</>;
}
