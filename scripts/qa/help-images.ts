// Turns guide screenshots into the small images the Help centre serves (public/help-images).
// First capture them, one role at a time:
//   npx tsx scripts/qa/visual-qa.ts --role guidestudent --widths 1280     (also guideteacher, guideschool, guidefamily, guideadmin)
//   npx tsx scripts/qa/visual-qa.ts --role guidepublic --widths 1280 --anon
// Then: npx tsx scripts/qa/help-images.ts
// Only synthetic fixture data is ever on these screens.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";

// image name -> [role, captured screen, height kept from the top of the page]
export const HELP_IMAGES: Record<string, [string, string, number]> = {
  "sign-in": ["guidepublic", "sign-in", 900],
  "create-account": ["guidepublic", "create-account", 900],
  "student-home": ["guidestudent", "student", 900],
  "student-practise": ["guidestudent", "practise", 900],
  "student-answer-feedback": ["guidestudent", "player-feedback", 800],
  "student-progress": ["guidestudent", "student_results", 900],
  "student-classes": ["guidestudent", "student_classroom", 640],
  "teacher-home": ["guideteacher", "teacher", 900],
  "teacher-classes": ["guideteacher", "teacher_classes", 660],
  "teacher-assignments": ["guideteacher", "teacher_assignments", 800],
  "teacher-young-learners": ["guideteacher", "teacher_learners", 850],
  "school-overview": ["guideschool", "school", 900],
  "family-home": ["guidefamily", "family", 700],
  "family-give-work": ["guidefamily", "family_assign", 900],
  "family-coins": ["guidefamily", "family_wallet", 850],
  "parent-summary": ["guidefamily", "parent", 640],
  "admin-dashboard": ["guideadmin", "admin", 900],
  "admin-feature-switches": ["guideadmin", "admin_features", 800],
  "admin-load-questions": ["guideadmin", "admin_question_loading", 640],
  "admin-access": ["guideadmin", "admin_access", 900],
  "admin-help-guides": ["guideadmin", "admin_help", 640],
};

async function main() {
  const out = join("public", "help-images");
  mkdirSync(out, { recursive: true });
  for (const [name, [role, screen, height]] of Object.entries(HELP_IMAGES)) {
    const source = sharp(join("reports", "qa", role, `${screen}-1280.png`));
    const meta = await source.metadata();
    const info = await source.extract({ left: 0, top: 0, width: meta.width!, height: Math.min(height, meta.height!) }).resize({ width: 1100 }).webp({ quality: 78 }).toFile(join(out, `${name}.webp`));
    console.log(`${name}.webp ${info.width}x${info.height} ${Math.round(info.size / 1024)} KB`);
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
