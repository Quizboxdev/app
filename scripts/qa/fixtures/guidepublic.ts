import type { QaFixture } from "../fixture-server";
import { baseTables, uid } from "./common";
import { withGuideShell } from "./guidecommon";

// Signed-out screens for the user guides. Run with --anon.
export function buildGuidepublicFixture(): QaFixture {
  const base: QaFixture = { role: "guidepublic", user: { id: uid(1), email: "nobody@qa.example.invalid" }, routes: [], tables: { ...baseTables() }, rpc: {} };
  return withGuideShell(base, "guidepublic", [{ path: "/login", label: "sign-in" }, { path: "/login", label: "create-account", steps: [{ clickText: "Create account" }, { wait: 500 }] }], "Visitor");
}
