import type { BadgeCheck } from "@/lib/api/league";
import { dateText } from "@/lib/league/trophies";
import type { BadgeMaterial } from "@/lib/league/badges";
import { ProtoBadge } from "@/components/league/design/ProtoBadge";

// The public verification result as laid out in the supplied prototype (artboard "Credentials"). It shows only what
// league_badge_verify returns, which never says whose badge it is.
const LOOK = {
  VALID: { chip: "VALID · FINALISED", colour: "#0E7C4A", claim: "This badge is genuine and still stands.", badge: "finalised" },
  REVOKED: { chip: "REVOKED", colour: "#C23A2B", claim: "This badge was withdrawn.", badge: "revoked" },
  REPLACED: { chip: "REPLACED", colour: "#6B7A99", claim: "This badge was replaced by a corrected one.", badge: "superseded" },
} as const;
const material = (m: string): BadgeMaterial => (m === "SILVER" || m === "GOLD" || m === "DIAMOND" ? m : "BRONZE");

export default function VerifyDesign({ result }: { result: BadgeCheck }) {
  if (!result.found) {
    return (
      <section className="lg-verify" role="status" data-verify="NOT_FOUND">
        <div className="lg-verify-badge"><ProtoBadge material="BRONZE" state="unranked" size={150} label="No badge" /></div>
        <div className="lg-verify-body">
          <span className="lg-chip" style={{ background: "#6B7A99" }}>NOT FOUND</span>
          <h2 style={{ margin: 0, fontSize: 26 }}>No shared badge has this code.</h2>
          <p style={{ margin: 0, fontSize: 16 }}>Check the code. The owner may also have turned sharing off.</p>
        </div>
      </section>
    );
  }
  const look = LOOK[result.status];
  const facts: Array<[string, string]> = [
    ["Rank", `${result.rank} of ${result.group_size}`], ["Material", result.material.toLowerCase().replace(/^./, (c) => c.toUpperCase())],
    ["Term", result.academic_year ? `${result.academic_year} · Term ${result.term}` : "Not tied to a term"], ["Market", result.market],
    ["Awarded", dateText(result.awarded_on) || "—"], ["Code", result.credential_id],
  ];
  return (
    <section className="lg-verify" role="status" data-verify={result.status} style={{ borderLeftColor: look.colour }}>
      <div className="lg-verify-badge"><ProtoBadge material={material(result.material)} rank={result.rank} state={look.badge} size={150} label={result.badge} /></div>
      <div className="lg-verify-body">
        <span className="lg-chip" style={{ background: look.colour }}>{look.chip}</span>
        <h2 style={{ margin: 0, fontSize: 26 }}>{result.badge}</h2>
        <p style={{ margin: 0, fontSize: 16 }}>{look.claim}</p>
        <ul className="lg-verify-facts">{facts.map(([k, v]) => <li key={k}><span>{k}</span><strong>{v}</strong></li>)}</ul>
        <p className="lg-small">Not shown by design: learner name, photo, school, date of birth, contact details, individual scores.</p>
      </div>
    </section>
  );
}
