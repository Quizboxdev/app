"use client";

import QRCode from "qrcode";
import { useEffect, useRef, useState } from "react";
import { loadFlags } from "@/lib/api/core";
import { badgeCertificate, type CertificateFacts } from "@/lib/api/league";
import { dateText, scopeText } from "@/lib/league/trophies";
import { recipientLines } from "@/lib/certificates/fixtures";

// The badge certificate, drawn to the supplied "QuizBox Certificate Design System" visual reference. The reference pages are
// 2100 x 1485 (A4 landscape), so its measurements are used here unchanged. Every fact comes from league_badge_certificate.
export type CertificateStyle = "champions" | "scholar" | "classic";
export const CERTIFICATE_STYLES: Record<CertificateStyle, { name: string; ink: string; serifTitle: boolean }> = {
  champions: { name: "Champions Collection", ink: "#17202B", serifTitle: true },
  scholar: { name: "Modern Scholar", ink: "#172A45", serifTitle: false },
  classic: { name: "Prestige Classic", ink: "#233044", serifTitle: true },
};
const SANS = "var(--lg-font, Lato), Lato, 'Segoe UI', Arial, sans-serif";
const SERIF = "'Liberation Serif', 'Times New Roman', Times, serif";
const BRAND = ["#D83A42", "#EABC25", "#239457", "#285DB8"];
const MEDAL = {
  1: { metal: "#B08A38", light: "#F9E7AE", line: "FIRST PLACE — CHAMPION", mark: "1ST", stars: 3 },
  2: { metal: "#8695A8", light: "#E4E9F0", line: "SECOND PLACE — FIRST RUNNER-UP", mark: "2ND", stars: 2 },
  3: { metal: "#A96F48", light: "#F6D3BC", line: "THIRD PLACE — SECOND RUNNER-UP", mark: "3RD", stars: 1 },
} as const;
const STAR = "0,-9 2.1,-2.9 8.6,-2.8 3.4,1.1 5.3,7.3 0,3.6 -5.3,7.3 -3.4,1.1 -8.6,-2.8 -2.1,-2.9";

function Frame({ style }: { style: CertificateStyle }) {
  if (style === "champions") {
    return (
      <g>
        <rect width="2100" height="1485" fill="#121C2B" />
        <polygon points="275,87 1825,87 2005,267 2005,1215 1823,1397 277,1397 95,1215 95,267" fill="#FAF6EA" />
        <path d="M300 64H1800M300 1420H1800M64 300V1185M2036 300V1185M277 87H1823M277 1397H1823M95 267V1215M2005 267V1215" stroke="#B08A38" strokeWidth="5" fill="none" />
        {[[1, 1, 0, 0], [-1, 1, 2100, 0], [1, -1, 0, 1485], [-1, -1, 2100, 1485]].map(([sx, sy, x, y]) => (
          <g key={`${x}-${y}`} transform={`translate(${x} ${y}) scale(${sx} ${sy})`}>
            <polygon points="0,0 358,0 0,358" fill="#1D2939" />
            <path d="M300 0 0 300M329 0 0 329M358 0 0 358" stroke="#B08A38" strokeWidth="5" />
          </g>
        ))}
      </g>
    );
  }
  if (style === "classic") {
    return (
      <g fill="none" stroke="#B08A38">
        <rect width="2100" height="1485" fill="#F7F3E7" stroke="none" />
        <rect x="37" y="38" width="2025" height="1409" strokeWidth="6" />
        <rect x="58" y="58" width="1984" height="1369" strokeWidth="2" />
        <rect x="79" y="79" width="1942" height="1327" strokeWidth="1.5" />
        {[[1, 1, 0, 0], [-1, 1, 2100, 0], [1, -1, 0, 1485], [-1, -1, 2100, 1485]].map(([sx, sy, x, y]) => (
          <path key={`${x}-${y}`} transform={`translate(${x} ${y}) scale(${sx} ${sy})`} strokeWidth="4" d="M87 277V87H277M87 157 157 87M87 87 122 122M111 219A108 108 0 0 1 219 111M137 190A53 53 0 0 1 190 137" />
        ))}
      </g>
    );
  }
  return (
    <g>
      <rect width="2100" height="1485" fill="#FFFFFF" />
      <polygon points="111,0 524,0 408,50 111,50" fill={BRAND[0]} />
      <polygon points="524,0 1049,0 933,50 408,50" fill={BRAND[1]} />
      <polygon points="1049,0 1575,0 1459,50 933,50" fill={BRAND[2]} />
      <polygon points="1575,0 2100,0 1983,50 1459,50" fill={BRAND[3]} />
      <polygon points="0,0 111,0 111,322 0,482" fill="#172A45" />
      <polygon points="2100,1003 2100,1485 1989,1485 1989,1163" fill="#172A45" />
      <rect x="111" y="111" width="1878" height="1263" fill="none" stroke="#C8D2E0" strokeWidth="2.5" />
    </g>
  );
}

/** The seal at the foot: a medal in the placing's metal, with the four-colour ring and the Q. */
function Seal({ rank }: { rank: number }) {
  const medal = rank === 1 || rank === 2 || rank === 3 ? MEDAL[rank] : { metal: "#1F4E8C", light: "#D9E6F6", mark: String(rank), stars: 0 };
  const arcs = ["M-75 -7A75 75 0 0 1 -7 -75", "M7 -75A75 75 0 0 1 75 -7", "M75 7A75 75 0 0 1 7 75", "M-7 75A75 75 0 0 1 -75 7"];
  const order = [BRAND[0], BRAND[1], BRAND[2], BRAND[3]];
  const stars = medal.stars === 3 ? [-25, 0, 25] : medal.stars === 2 ? [-13, 13] : medal.stars === 1 ? [0] : [];
  return (
    <g transform="translate(1050 1135)">
      <circle r="103" fill={medal.light} />
      <circle r="93" fill="none" stroke={medal.metal} strokeWidth="14" />
      <circle r="93" fill="none" stroke={medal.light} strokeWidth="7" strokeDasharray="3 12" />
      {arcs.map((d, i) => <path key={d} d={d} fill="none" stroke={order[i]} strokeWidth="9" />)}
      {stars.map((x) => <polygon key={x} points={STAR} transform={`translate(${x} -43)`} fill={medal.metal} />)}
      <text y="28" fontSize="92" fontWeight="900" fill={medal.metal}>Q</text>
      <text y="57" fontSize="19" fontWeight="700" fill={medal.metal}>{medal.mark}</text>
    </g>
  );
}

export function qrPath(value: string): { size: number; d: string } {
  const { modules } = QRCode.create(value, { errorCorrectionLevel: "M" });
  let d = "";
  for (let row = 0; row < modules.size; row++) for (let col = 0; col < modules.size; col++) if (modules.get(row, col)) d += `M${col} ${row}h1v1h-1z`;
  return { size: modules.size, d };
}

export const verifyUrl = (origin: string, credential: string) => `${origin}/verify-badge?code=${encodeURIComponent(credential)}`;

export function LeagueCertificate({ facts, style, origin }: { facts: CertificateFacts; style: CertificateStyle; origin: string }) {
  const theme = CERTIFICATE_STYLES[style];
  const medal = facts.rank === 1 || facts.rank === 2 || facts.rank === 3 ? MEDAL[facts.rank] : null;
  const metal = medal?.metal ?? "#1F4E8C";
  const lines = recipientLines(facts.name);
  const nameSize = lines.length > 1 ? 70 : 100;
  const qr = qrPath(verifyUrl(origin, facts.credential_id));
  const term = facts.academic_year ? `${facts.academic_year} Term ${facts.term}` : "";
  const detail = [facts.level_code, scopeText(facts.scope), term, `Rank ${facts.rank} of ${facts.group_size}`].filter(Boolean).join(" · ");
  const title = facts.badge.length > 44 ? { textLength: 1500, lengthAdjust: "spacingAndGlyphs" as const } : {};
  return (
    <svg role="img" aria-label={`Certificate for ${facts.name}: ${facts.badge}`} viewBox="0 0 2100 1485" width="2100" height="1485" xmlns="http://www.w3.org/2000/svg" data-certificate-style={style} style={{ display: "block", width: "100%", height: "auto" }}>
      <Frame style={style} />
      <g textAnchor="middle" fill={theme.ink} fontFamily={SANS}>
        <text x="1050" y="1010" fontSize="720" fontWeight="900" fill={metal} opacity=".05">Q</text>
        <text x="1050" y="205" fontSize="95" fontWeight="900" fill="#233044">QuizBox</text>
        {BRAND.map((colour, i) => <rect key={colour} x={933 + i * 61.5} y="225" width="50" height="8" rx="3" fill={colour} />)}
        <text x="1050" y="368" fontSize={theme.serifTitle ? 82 : 72} fontWeight="700" fontFamily={theme.serifTitle ? SERIF : SANS} letterSpacing="1">{medal ? "CERTIFICATE OF EXCELLENCE" : "CERTIFICATE OF ACHIEVEMENT"}</text>
        <path d="M700 405h700" stroke={metal} strokeWidth="2.5" />
        <text x="1050" y="478" fontSize="46" fontWeight="700" letterSpacing="3" fill={metal}>{medal?.line ?? "ACADEMIC RECOGNITION"}</text>
        <text x="1050" y="565" fontSize="38">This certificate is proudly presented to</text>
        <text x="1050" y={lines.length > 1 ? 697 - (lines.length - 1) * 36 : 697} fontSize={nameSize} fontWeight="700" fontFamily={SERIF}>
          {lines.map((line, i) => <tspan key={i} x="1050" dy={i === 0 ? undefined : 74}>{line}</tspan>)}
        </text>
        <path d="M438 738h1224" stroke={metal} strokeWidth="2.5" />
        <text x="1050" y="842" fontSize="35">In recognition of outstanding academic performance in the QuizBox Academic League</text>
        <text x="1050" y="908" fontSize="58" fontWeight="700" fontFamily={theme.serifTitle ? SERIF : SANS} {...title}>{facts.badge}</text>
        <text x="1050" y="964" fontSize="32">{detail}</text>
        <Seal rank={facts.rank} />
        <path d="M245 1190h455M1400 1190h455" stroke={theme.ink} strokeWidth="2" />
        <text x="472" y="1233" fontSize="30">Competition Director</text>
        <text x="1627" y="1233" fontSize="30">Authorized Signatory</text>
        <text x="1050" y="1296" fontSize="24">{facts.credential_id} · Verification reference</text>
        <text x="1050" y="1340" fontSize="24" fontWeight="700">Awarded {dateText(facts.awarded_on)} · Scan the code to check this badge</text>
      </g>
      <g data-qr transform="translate(262 1248)">
        <rect x="-8" y="-8" width="146" height="146" fill="#FFFFFF" />
        <path d={qr.d} fill="#000000" transform={`scale(${130 / qr.size})`} />
      </g>
    </svg>
  );
}

const PRINT = "@media print { @page { size: A4 landscape; margin: 0 } body * { visibility: hidden } .qb-certificate, .qb-certificate * { visibility: visible } .qb-certificate { position: fixed; inset: 0; width: 100vw } }";

/** Draws the certificate to a PNG in the browser. Nothing is sent anywhere. */
async function saveImage(svg: SVGSVGElement, name: string) {
  const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(svg)], { type: "image/svg+xml" }));
  try {
    const image = new Image();
    await new Promise<void>((resolve, reject) => { image.onload = () => resolve(); image.onerror = () => reject(new Error("image")); image.src = url; });
    const canvas = document.createElement("canvas");
    canvas.width = 2100; canvas.height = 1485;
    canvas.getContext("2d")!.drawImage(image, 0, 0, 2100, 1485);
    const link = document.createElement("a");
    link.href = canvas.toDataURL("image/png"); link.download = name; link.click();
  } finally { URL.revokeObjectURL(url); }
}

export default function CertificateScreen({ mode }: { mode: "learner" | "parent" }) {
  const [facts, setFacts] = useState<CertificateFacts | null>(null);
  const [style, setStyle] = useState<CertificateStyle>("scholar");
  const [message, setMessage] = useState("Loading the certificate…");
  const holder = useRef<HTMLDivElement>(null);
  const back = mode === "learner" ? "/student/trophies" : "/parent/trophies";

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        if ((await loadFlags()).league_certificates_v1 !== true) { if (alive) setMessage("Certificates are not switched on yet."); return; }
        const award = new URLSearchParams(window.location.search).get("award") ?? "";
        if (!award) { if (alive) setMessage("Choose a badge in the trophy cabinet to see its certificate."); return; }
        const result = await badgeCertificate(award);
        if (!alive) return;
        setFacts(result); setStyle(result.rank <= 3 ? "champions" : "scholar"); setMessage("");
      } catch (cause) { if (alive) setMessage(cause instanceof Error ? cause.message : "We could not load the certificate."); }
    })();
    return () => { alive = false; };
  }, []);

  if (!facts) return <div className="qb-card" role="status">{message} <a href={back}>Back to the trophy cabinet</a></div>;
  return (
    <div style={{ display: "grid", gap: 16 }}>
      <style>{PRINT}</style>
      {!facts.shared && <p className="qb-card" role="status"><strong>Sharing is off for this badge.</strong> Someone who scans the code will be told no shared badge was found, until sharing is turned on under <a href={mode === "learner" ? "/student/badge-sharing" : "/parent/badge-sharing"}>Badge sharing</a>.</p>}
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "end" }}>
        <label style={{ display: "grid", gap: 4 }}>Design
          <select value={style} onChange={(e) => setStyle(e.target.value as CertificateStyle)}>{Object.entries(CERTIFICATE_STYLES).map(([id, s]) => <option key={id} value={id}>{s.name}</option>)}</select>
        </label>
        <button type="button" className="qb-btn" onClick={() => { const svg = holder.current?.querySelector("svg"); if (svg) void saveImage(svg, `QuizBox-certificate-${facts.credential_id}.png`).catch(() => setMessage("The image could not be made. Use Print instead.")); }}>Download image</button>
        <button type="button" className="qb-btn qb-btn-secondary" onClick={() => window.print()}>Print or save as PDF</button>
        <a href={back}>Back to the trophy cabinet</a>
      </div>
      {message && <p className="qb-card qb-error" role="alert">{message}</p>}
      <div className="qb-certificate" ref={holder}><LeagueCertificate facts={facts} style={style} origin={window.location.origin} /></div>
    </div>
  );
}
