import { isPlatformStaff } from "@/lib/core/roles";
import tokens from "./tokens.json";

export const TEMPLATES = {
  "QBX-CERT-01": { name: "Prestige Classic", paper: "#FAF5E8", ink: "#34281D", frame: "#765E39", centre: 148.5 },
  "QBX-CERT-02": { name: "Modern Scholar", paper: "#F4F8F8", ink: "#142E36", frame: "#15535C", centre: 148.5 },
  "QBX-CERT-03": { name: "Champions Collection", paper: "#152331", ink: "#292519", frame: "#927C58", centre: 148.5 },
  "QBX-CERT-04": { name: "Partnership Honours", paper: "#F5F7FA", ink: "#192C42", frame: "#172B42", centre: 148.5 },
} as const;

export type Template = keyof typeof TEMPLATES;
export type Award = keyof typeof tokens.awards;
export type Branding = "origin" | "sponsored";

export const awardKeys = Object.keys(tokens.awards) as Award[];
export const templateKeys = Object.keys(TEMPLATES) as Template[];

export const certificateFixtures = templateKeys.flatMap((template) =>
  awardKeys.flatMap((award) =>
    (["origin", "sponsored"] as const).map((branding) => ({
      template,
      award,
      branding,
      id: `${template}-${award}-${branding}`,
    })),
  ),
);

export function canViewCertificateFixtures(roles: readonly string[], setting: unknown) {
  return setting === true && isPlatformStaff(roles);
}

export function recipientLines(name: string): string[] {
  if (Array.from(name).length <= 35) return [name];
  const parts = name.trim().split(/\s+/);
  const lines: string[] = [];
  for (const part of parts) {
    const last = lines.at(-1);
    if (last && (lines.length === 3 || Array.from(`${last} ${part}`).length <= 29)) {
      lines[lines.length - 1] = `${last} ${part}`;
    } else {
      lines.push(part);
    }
  }
  return lines;
}
