import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

const signedInPages = [
  "app/(app)/competition/[id]/page.tsx",
  "app/(app)/creator/new/page.tsx",
  "app/(app)/guides/page.tsx",
  "app/(app)/parent/page.tsx",
  "app/(app)/parent/schedule/page.tsx",
  "app/(app)/practise/page.tsx",
  "app/(app)/sponsor/page.tsx",
  "app/(app)/student/classroom/page.tsx",
  "app/(app)/student/page.tsx",
  "app/(app)/student/plan/page.tsx",
  "app/(app)/teacher/assignments/by-topic/page.tsx",
  "app/(app)/teacher/assignments/page.tsx",
  "app/(app)/teacher/classes/page.tsx",
  "app/(app)/teacher/gradebook/page.tsx",
  "app/(app)/teacher/learners/page.tsx",
  "app/(app)/teacher/page.tsx",
  "app/(app)/teacher/schedule/page.tsx",
];

describe("authenticated identity context", () => {
  it("passes the shell bootstrap through WorkspaceProvider", () => {
    const shell = readFileSync("components/AppShell.tsx", "utf8");
    const provider = readFileSync("components/WorkspaceProvider.tsx", "utf8");
    expect(shell).toContain("<WorkspaceProvider userContext={ctx}>");
    expect(provider).toContain("export function useUserContext()");
  });

  it("keeps signed-in pages on the shared context instead of re-fetching identity", () => {
    for (const file of signedInPages) {
      const source = readFileSync(file, "utf8");
      expect(source, file).toContain("useUserContext");
      expect(source, file).not.toContain("bootstrapUser");
    }
  });
});
