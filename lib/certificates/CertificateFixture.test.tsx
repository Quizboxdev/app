import { createHash } from "node:crypto";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CertificateFixture } from "@/components/certificates/CertificateFixture";
import { canViewCertificateFixtures, certificateFixtures, recipientLines } from "./fixtures";
import tokens from "./tokens.json";

describe("certificate fixture gallery", () => {
  it("fails closed for missing, false or non-boolean flags, and for non-administrators", () => {
    for (const setting of [undefined, null, false, "true", 1]) {
      expect(canViewCertificateFixtures(["super_admin"], setting)).toBe(false);
    }
    for (const role of ["student", "school_admin", "competition_manager", "finance_admin"]) {
      expect(canViewCertificateFixtures([role], true)).toBe(false);
    }
    expect(canViewCertificateFixtures(["platform_admin"], true)).toBe(true);
    expect(canViewCertificateFixtures(["super_admin"], true)).toBe(true);
  });

  it("renders the full A4 matrix with the correct marks, star counts and sponsor visibility", () => {
    expect(certificateFixtures).toHaveLength(32);
    expect(new Set(certificateFixtures.map(({ id }) => id)).size).toBe(32);
    const snapshots = Object.fromEntries(
      certificateFixtures.map(({ id, template, award, branding }) => {
        const html = renderToStaticMarkup(
          <CertificateFixture template={template} award={award} branding={branding} recipient="Nana Ama Ɛsi Ŋɔ Mensah" />,
        );
        expect(html).toContain('viewBox="0 0 297 210"');
        expect(html).toContain("Nana Ama Ɛsi Ŋɔ Mensah");
        expect(html).toContain("SAMPLE-0001");
        expect(html).toContain("Inter-school");
        expect(html).toContain("For QuizBox");
        expect(html).toContain("Quiz Box Solutions");
        expect(html).not.toContain("https://quizbox.io");
        expect(html.includes("Sponsor logo placeholder")).toBe(branding === "sponsored");
        expect(html.match(/data-placement-star=/g) ?? []).toHaveLength(tokens.awards[award].stars);
        return [id, createHash("sha256").update(html).digest("hex")];
      }),
    );
    expect(snapshots).toMatchSnapshot();
  });

  it("preserves long names, accents, apostrophes and hyphens", () => {
    for (const name of [
      "Ɛsi Ŋɔ Mensah",
      "Nana Ama Élodie O’Connor Boateng-Mensah",
      "Nana Ama Élodie Ɛsi Ŋɔ O’Connor Boateng-Mensah Owusu Addo",
      "Nana Ama Élodie Ɛsi Ŋɔ O’Connor Boateng-Mensah Owusu Addo Ankrah Quartey Kyerematen",
      "Abcdefghijklmnopqrst Abcdefghijklmnopqrst Abcdefghijklmnopqrst Abcdefghijklmnopqrst",
    ]) {
      const lines = recipientLines(name);
      expect(lines.join(" ")).toBe(name);
      expect(lines.length).toBeLessThanOrEqual(3);
    }
    const name = "<script>alert(1)</script>";
    const html = renderToStaticMarkup(<CertificateFixture template="QBX-CERT-01" award="first" branding="origin" recipient={name} />);
    expect(html).toContain("&lt;script&gt;");
    expect(html).not.toContain("<script>");
  });
});
