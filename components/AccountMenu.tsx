"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { ChevronDown, CircleHelp, CircleUser, FileText, LogOut, Trophy } from "lucide-react";

type MenuLink = [string, string];

export function AccountPanel({ leagueLinks, accountLinks = [], activeHref, leagueOpen, onToggleLeague, helpOpen, onToggleHelp, onClose, onSignOut }: {
  leagueLinks: MenuLink[];
  accountLinks?: MenuLink[];
  activeHref?: string;
  leagueOpen: boolean;
  onToggleLeague: () => void;
  helpOpen: boolean;
  onToggleHelp: () => void;
  onClose: () => void;
  onSignOut: () => void;
}) {
  return (
    <nav id="qb-account-panel" className="qb-account-panel" aria-label="Your account">
      {leagueLinks.length > 0 && (
        <div className="qb-account-section">
          <button type="button" className="qb-account-item" aria-expanded={leagueOpen} onClick={onToggleLeague}>
            <Trophy size={18} aria-hidden="true" /><span>Academic League</span><ChevronDown size={16} aria-hidden="true" className="qb-account-chevron" />
          </button>
          {leagueOpen && (
            <ul className="qb-account-sublist">
              {leagueLinks.map(([href, label]) => (
                <li key={href}><Link className="qb-account-item" href={href} aria-current={href === activeHref ? "page" : undefined} onClick={onClose}>{label}</Link></li>
              ))}
            </ul>
          )}
        </div>
      )}
      <Link className="qb-account-item" href="/account" onClick={onClose}><CircleUser size={18} aria-hidden="true" /><span>Account</span></Link>
      {accountLinks.map(([href, label]) => (
        <Link key={href} className="qb-account-item" href={href} aria-current={href === activeHref ? "page" : undefined} onClick={onClose}><FileText size={18} aria-hidden="true" /><span>{label}</span></Link>
      ))}
      <div className="qb-account-section">
        <button type="button" className="qb-account-item" aria-expanded={helpOpen} onClick={onToggleHelp}>
          <CircleHelp size={18} aria-hidden="true" /><span>Help</span><ChevronDown size={16} aria-hidden="true" className="qb-account-chevron" />
        </button>
        {helpOpen && (
          <ul className="qb-account-sublist">
            <li><Link className="qb-account-item" href="/guides" onClick={onClose}>How-to guides</Link></li>
            <li><Link className="qb-account-item" href="/support" onClick={onClose}>Contact support</Link></li>
          </ul>
        )}
      </div>
      <button type="button" className="qb-account-item" onClick={onSignOut}><LogOut size={18} aria-hidden="true" /><span>Sign out</span></button>
    </nav>
  );
}

// The dropdown behind the person's initials: Account, the Academic League and Help (guides and support) in sections that fold, then Sign out.
// Used only while flags.account_menu_v1 is on; AppShell keeps the separate top bar buttons otherwise.
export default function AccountMenu({ initials, name, role, leagueLinks, accountLinks, activeHref, pathname, onSignOut }: {
  initials: string;
  name: string;
  role: string;
  leagueLinks: MenuLink[];
  accountLinks?: MenuLink[];
  activeHref?: string;
  pathname: string;
  onSignOut: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [leagueOpen, setLeagueOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const onLeaguePage = leagueLinks.some(([href]) => href === activeHref);

  useEffect(() => setOpen(false), [pathname]);
  useEffect(() => {
    if (!open) return;
    const key = (event: KeyboardEvent) => { if (event.key === "Escape") { setOpen(false); trigger.current?.focus(); } };
    const outside = (event: Event) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    window.addEventListener("keydown", key);
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    return () => {
      window.removeEventListener("keydown", key);
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
    };
  }, [open]);

  return (
    <div className="qb-account-menu" ref={root}>
      <button
        type="button"
        ref={trigger}
        className="qb-account-trigger"
        aria-label="Your account menu"
        aria-expanded={open}
        aria-controls="qb-account-panel"
        onClick={() => { if (!open) { setLeagueOpen(onLeaguePage); setHelpOpen(false); } setOpen(!open); }}
      >
        <span className="qb-avatar">{initials}</span>
        <span className="qb-topbar-who"><strong>{name}</strong><span className="qb-muted">{role}</span></span>
        <ChevronDown size={16} aria-hidden="true" />
      </button>
      {open && (
        <AccountPanel leagueLinks={leagueLinks} accountLinks={accountLinks} activeHref={activeHref} leagueOpen={leagueOpen} onToggleLeague={() => setLeagueOpen(!leagueOpen)} helpOpen={helpOpen} onToggleHelp={() => setHelpOpen(!helpOpen)} onClose={() => setOpen(false)} onSignOut={onSignOut} />
      )}
    </div>
  );
}
