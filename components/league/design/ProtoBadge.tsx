import { championshipStarsForRank, rankColoursForRank, type BadgeMaterial, type RankColour } from "@/lib/league/badges";

// The Q-Badge as drawn in the supplied League prototype (artboard "QBadge"): a ring of four segments that fills with rank,
// the material in the letter Q, a rank plate, stars for the top three and a small chip for the badge's state.
export type ProtoBadgeState = "ranked" | "provisional" | "finalised" | "holder" | "former" | "review" | "superseded" | "revoked" | "contender" | "unranked" | "locked" | "insufficient";

const MATERIAL: Record<BadgeMaterial, { from: string; to: string; accent: string }> = {
  BRONZE: { from: "#F6CFA0", to: "#B8763A", accent: "#D08F52" },
  SILVER: { from: "#FFFFFF", to: "#AEB8C9", accent: "#C9D3E3" },
  GOLD: { from: "#FFF3A6", to: "#E5B012", accent: "#F2C200" },
  DIAMOND: { from: "#E6F5FF", to: "#6DBBF2", accent: "#8FD0FF" },
};
const ARCS = [
  "M10.30 45.13 A40 40 0 0 1 45.13 10.30", "M54.87 10.30 A40 40 0 0 1 89.70 45.13",
  "M89.70 54.87 A40 40 0 0 1 54.87 89.70", "M45.13 89.70 A40 40 0 0 1 10.30 54.87",
];
const SEGMENT: Record<RankColour, string> = { RED: "#E8303F", YELLOW: "#F2C200", GREEN: "#19B04B", BLUE: "#1783E8" };
const STAR = "0,-6 1.41,-1.94 5.71,-1.85 2.28,0.74 3.53,4.85 0,2.4 -3.53,4.85 -2.28,0.74 -5.71,-1.85 -1.41,-1.94";
const STAR_X: Record<number, number[]> = { 3: [36, 50, 64], 2: [43, 57], 1: [50] };
const CHIP: Partial<Record<ProtoBadgeState, { mark: string; fill: string }>> = {
  provisional: { mark: "~", fill: "#F2A900" }, finalised: { mark: "✓", fill: "#19B04B" }, holder: { mark: "◆", fill: "#1783E8" },
  former: { mark: "↺", fill: "#6B7A99" }, review: { mark: "!", fill: "#E0A100" }, superseded: { mark: "R", fill: "#6B7A99" }, revoked: { mark: "×", fill: "#E8303F" },
};

export function ProtoBadge({ material, rank = null, state = "ranked", size = 92, label }: {
  material: BadgeMaterial; rank?: number | null; state?: ProtoBadgeState; size?: number; label?: string;
}) {
  const empty = state === "unranked" || state === "locked" || state === "insufficient";
  const shown: ProtoBadgeState = !empty && rank != null && rank > 40 ? "contender" : !empty && rank == null ? "unranked" : state;
  const blank = shown === "unranked" || shown === "locked" || shown === "insufficient" || shown === "contender";
  const lit = blank ? [] : rankColoursForRank(rank);
  const stars = !blank && size >= 56 ? championshipStarsForRank(rank) : 0;
  const m = MATERIAL[material];
  const gradient = `lg-q-${material.toLowerCase()}`;
  const dashed = shown === "unranked" ? "#8C97AC" : shown === "locked" ? "#566075" : shown === "insufficient" ? "#E0A100" : shown === "review" ? "#E0A100" : shown === "superseded" ? "#8C97AC" : null;
  const plate = shown === "contender" ? "41+" : shown === "unranked" ? "—" : shown === "locked" ? "LOCK" : shown === "insufficient" ? "?" : String(rank).padStart(2, "0");
  const plateLine = shown === "contender" || shown === "unranked" || shown === "locked" ? "#566075" : shown === "insufficient" ? "#E0A100" : m.accent;
  const chip = size >= 56 ? CHIP[shown] : undefined;
  const elite = !blank && rank != null && rank <= 10;
  const name = label ?? `${material[0]}${material.slice(1).toLowerCase()} Q-Badge, ${blank ? shown : `rank ${rank}, ${shown}`}`;
  return (
    <svg role="img" aria-label={name} data-badge-state={shown} data-material={material} viewBox="0 -14 100 118" width={size} height={(size * 118) / 100} style={{ opacity: shown === "revoked" ? 0.5 : 1, flex: "none", fontFamily: "inherit" }}>
      <defs><linearGradient id={gradient} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor={m.from} /><stop offset="1" stopColor={m.to} /></linearGradient></defs>
      <circle cx="50" cy="50" r="47" fill="#161C28" stroke={elite ? m.accent : "#2B3446"} strokeWidth={elite ? 2.6 : 1} />
      {dashed ? <circle cx="50" cy="50" r="47" fill="none" stroke={dashed} strokeWidth="1.6" strokeDasharray="4 3" /> : null}
      {ARCS.map((d, i) => <path key={d} d={d} fill="none" strokeWidth="9" stroke={i < lit.length ? SEGMENT[lit[i]] : "#3A4354"} />)}
      <circle cx="50" cy="50" r="29" fill="#0B0F17" />
      <text x="50" y="66" textAnchor="middle" fontSize="50" fontWeight="900" opacity={shown === "unranked" ? 0.7 : 1} fill={shown === "contender" ? "#9AA4B8" : shown === "unranked" ? "#5A6478" : shown === "locked" ? "#4A5468" : `url(#${gradient})`}>Q</text>
      {stars ? STAR_X[stars].map((x) => <polygon key={x} points={STAR} fill="#F7C948" transform={`translate(${x} -6)`} />) : null}
      <rect x="31" y="82" width="38" height="20" rx="6" fill="#0F141D" stroke={plateLine} />
      <text x="50" y="96.3" textAnchor="middle" fontSize="13" fontWeight="900" fill="#FFFFFF">{plate}</text>
      {chip ? <g><circle cx="88" cy="6" r="9" fill={chip.fill} stroke="#0B0F17" strokeWidth="1.5" /><text x="88" y="10" textAnchor="middle" fontSize="11" fontWeight="900" fill="#FFFFFF">{chip.mark}</text></g> : null}
      {shown === "revoked" ? <line x1="20" y1="20" x2="80" y2="80" stroke="#E8303F" strokeWidth="5" /> : null}
    </svg>
  );
}
