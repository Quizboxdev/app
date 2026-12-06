import { TEMPLATES, recipientLines, type Award, type Branding, type Template } from "@/lib/certificates/fixtures";
import tokens from "@/lib/certificates/tokens.json";

const ACHIEVEMENT: Record<Award, string> = {
  first: "In recognition of outstanding performance and achievement of First Place.",
  second: "In recognition of exceptional performance and achievement of Second Place.",
  third: "In recognition of distinguished performance and achievement of Third Place.",
  participation: "In recognition of active participation and commitment to learning.",
};

function Decoration({ template, frame }: { template: Template; frame: string }) {
  switch (template) {
    case "QBX-CERT-01":
      return <g fill="none" stroke={frame}><rect x="6" y="6" width="285" height="198" strokeWidth="1.1" /><rect x="9" y="9" width="279" height="192" strokeWidth=".35" /><path d="M9 23V9h14M274 9h14v14M9 187v14h14m251 0h14v-14" strokeWidth="1.5" /></g>;
    case "QBX-CERT-02":
      return <g fill={frame}><path d="M0 0h297v5H0zM0 205h297v5H0zM0 5h28L0 33zm297 200h-28l28-28z" />{tokens.accents.map((colour, index) => <rect key={colour} x={12 + index * 8} y="8" width="7" height="1.2" fill={colour} />)}</g>;
    case "QBX-CERT-03":
      return <g fill="none" stroke={frame}><path d="M5 25 25 5h247l20 20v160l-20 20H25L5 185z" strokeWidth="1.35" fill="#FAF3E4" /><path d="M9 36 36 9h225l27 27v138l-27 27H36L9 174z" strokeWidth=".5" /><path d="M0 60 60 0M237 210l60-60" strokeWidth="2" /></g>;
    case "QBX-CERT-04":
      return <g fill="none" stroke={frame}><path d="M0 0h64l-18 8H0zm297 210h-64l18-8h46z" fill={frame} /><rect x="7" y="8" width="283" height="194" strokeWidth=".35" />{tokens.accents.map((colour, index) => <path key={colour} d={`M${12 + index * 7} 196h5`} stroke={colour} strokeWidth="1.2" />)}</g>;
  }
}

export function CertificateFixture({ template, award, branding, recipient }: {
  template: Template;
  award: Award;
  branding: Branding;
  recipient: string;
}) {
  const style = TEMPLATES[template];
  const treatment = tokens.awards[award];
  const lines = recipientLines(recipient);
  const nameSize = lines.length > 1 ? 8 : 11;
  const cx = style.centre;
  const sponsored = branding === "sponsored";
  const samples = Array.from({ length: treatment.stars }, (_, index) => index);
  return (
    <svg role="img" aria-label={`${style.name} — ${treatment.label} — Sample`}
      viewBox="0 0 297 210" width="297mm" height="210mm"
      style={{ display: "block", width: "100%", height: "auto" }}
      xmlns="http://www.w3.org/2000/svg">
      <rect width="297" height="210" fill={style.paper} />
      <Decoration template={template} frame={style.frame} />
      <g fill={style.ink} fontFamily={`var(--qb-cert-body, ${tokens.typography.body.family})`} textAnchor="middle">
        <text x={cx} y="18" fontSize="3.2" letterSpacing="1.4">SAMPLE</text>
        <g transform={`translate(${sponsored ? 78 : cx} 26)`}>
          <rect x="-25" y="0" width="50" height="12" rx="2" fill="none" stroke={style.frame} strokeDasharray="1.5 1" />
          <text y="7.6" fontSize="3.4">QuizBox logo placeholder</text>
        </g>
        {sponsored && <g transform="translate(219 26)">
          <rect x="-26" y="0" width="52" height="12" rx="2" fill="none" stroke={style.frame} strokeDasharray="1.5 1" />
          <text y="7.6" fontSize="3.4">Sponsor logo placeholder</text>
          <text y="17" fontSize="3.3">Demonstration Education Foundation</text>
        </g>}
        <text x={cx} y="56" fontSize="8.7" fontFamily={`var(--qb-cert-title, ${tokens.typography.title.family})`} fontWeight={tokens.typography.title.weight}>{treatment.title}</text>
        <path d="M99 61h99" stroke={treatment.metal} strokeWidth=".6" />
        <text x={cx} y="69" fontSize="5.4" fontWeight="700">{treatment.label}</text>
        <text x={cx} y="80" fontSize="3.8">Presented to</text>
        <text x={cx} y={101 - (lines.length - 1) * 4.5} fontSize={nameSize} fontFamily={`var(--qb-cert-recipient, ${tokens.typography.recipient.family})`} fontWeight={tokens.typography.recipient.weight}>
          {lines.map((line, index) => <tspan key={index} x={cx} dy={index === 0 ? undefined : 9}
            textLength={Array.from(line).length > 39 ? 223 : undefined} lengthAdjust="spacingAndGlyphs">{line}</tspan>)}
        </text>
        <text x={cx} y="119" fontSize="4.2">{ACHIEVEMENT[award]}</text>
        <text x={cx} y="129" fontSize="5.5" fontWeight="700">Ghana Mathematics Championship</text>
        <text x={cx} y="138" fontSize="3.9">Inter-school / National Final / 15 November 2026</text>
        <g transform="translate(63 176)">
          <path d="M-29 0h58" stroke={style.frame} strokeWidth=".35" />
          <text y="-3" fontSize="3.3">For QuizBox</text>
          <text y="6" fontSize="4.1" fontWeight="700">Quiz Box Solutions</text>
        </g>
        <g transform={`translate(${cx} 173)`} aria-label={`${treatment.stars} placement stars`}>
          <circle r="12" fill="none" stroke={treatment.metal} strokeWidth="1.5" />
          {samples.length > 0
            ? samples.map((index) => <path key={index} transform={`translate(${(index - (samples.length - 1) / 2) * 6} 0)`} d="M0-2.9.9-1 3-.9 1.5.6 1.9 2.8 0 1.8-1.9 2.8-1.5.6-3-.9-.9-1z" fill={treatment.metal} data-placement-star="" />)
            : tokens.accents.map((colour, index) => <rect key={colour} x={-8 + index * 4} y="-1.5" width="3" height="3" rx=".5" fill={colour} />)}
        </g>
        <g transform="translate(247 151)">
          <rect x="-13" width="26" height="26" rx="1" fill="none" stroke={style.frame} strokeDasharray="1.5 1" />
          <text y="12" fontSize="3">QR</text>
          <text y="17" fontSize="2.8">placeholder</text>
          <text y="32" fontSize="3.1" fontFamily={`var(--qb-cert-serial, ${tokens.typography.serial.family})`}>SAMPLE-0001</text>
        </g>
      </g>
    </svg>
  );
}
