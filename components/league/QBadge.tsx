"use client";

import type { CSSProperties } from "react";
import { badgeStateForRank, championshipStarsForRank, rankColoursForRank, type BadgeMaterial, type BadgeSize } from "@/lib/league/badges";
import { badgeTokenSet } from "@/lib/league/badges";
import { useLeagueDesign } from "@/components/league/design/context";
import { ProtoBadge } from "@/components/league/design/ProtoBadge";

type Props = {
  material: BadgeMaterial;
  rank?: number | null;
  size?: BadgeSize;
  theme?: "light" | "dark";
  reducedMotion?: boolean;
  label?: string;
};

const titleFor = (material: BadgeMaterial, rank: number | null | undefined, state: string) =>
  `${material[0]}${material.slice(1).toLowerCase()} Q-Badge design preview, ${state.toLowerCase()}${rank ? `, rank ${rank}` : ""}`;

export function QBadge({ material, rank = null, size = 48, theme = "light", reducedMotion = false, label }: Props) {
  const proto = useLeagueDesign();
  if (proto) return <ProtoBadge material={material} rank={rank} size={size === 24 ? 36 : size === 48 ? 56 : size} label={label} />;
  const state = badgeStateForRank(rank);
  const colours = rankColoursForRank(rank);
  const stars = championshipStarsForRank(rank);
  const materialToken = badgeTokenSet.materials[material];
  const ink = materialToken[theme];
  const surface = theme === "dark" ? "#0F172A" : "#FFFFFF";
  const text = theme === "dark" ? "#F8FAFC" : "#172033";
  const style = {
    "--qb-badge-duration": `${reducedMotion ? badgeTokenSet.motion.reducedDurationMs : badgeTokenSet.motion.defaultDurationMs}ms`,
    display: "inline-flex",
    flexDirection: "column",
    alignItems: "center",
    gap: 4,
    color: text,
    fontFamily: "inherit",
  } as CSSProperties;
  const aria = label ?? titleFor(material, rank, state);
  return (
    <span role="img" aria-label={aria} data-badge-state={state} data-preview="marked-placeholder" data-material={material} data-rank={rank ?? ""} style={style}>
      <svg width={size} height={size} viewBox="0 0 96 96" aria-hidden="true" focusable="false">
        <polygon points="48,3 81,16 93,48 81,80 48,93 15,80 3,48 15,16" fill={surface} stroke={ink} strokeWidth="5" />
        <circle cx="48" cy="48" r="29" fill={materialToken.surface} stroke={ink} strokeWidth="3" />
        <path d="M31 65V31h12c11 0 18 5 18 14s-7 14-18 14h-5" fill="none" stroke={ink} strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M38 48h11" stroke={ink} strokeWidth="6" strokeLinecap="round" />
        {colours.map((colour, index) => <rect key={colour} x={28 + index * 11} y="72" width="8" height="5" rx="2" fill={badgeTokenSet.rankColours[colour][theme]} />)}
        {Array.from({ length: stars }).map((_, index) => <text key={index} x={40 + index * 8} y="23" textAnchor="middle" fontSize="9" fill={ink}>★</text>)}
      </svg>
      <span style={{ fontSize: 11, letterSpacing: ".04em", textTransform: "uppercase" }}>{label ?? state}</span>
    </span>
  );
}
