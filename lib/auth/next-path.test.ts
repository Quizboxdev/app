import { describe, expect, it } from "vitest";
import { loginHrefFor, nextFor, safeNextPath } from "./next-path";

describe("safeNextPath", () => {
  it("accepts an inter-school registration link, with the source it was shared through", () => {
    for (const path of ["/interschool/join/spelling-cup", "/interschool/join/spelling-cup?src=whatsapp", "/interschool/join/spelling-cup?src=direct", `/interschool/join/${"a".repeat(70)}?src=whatsapp`]) expect(safeNextPath(path)).toBe(path);
  });
  it("keeps a registration link's source and nothing else from the address", () => {
    expect(nextFor("/interschool/join/spelling-cup", "?src=qr")).toBe("/interschool/join/spelling-cup?src=qr");
    expect(nextFor("/interschool/join/spelling-cup", "?src=qr&fbclid=abc")).toBe("/interschool/join/spelling-cup");
    expect(nextFor("/play/maths-sprint", "?utm_source=x")).toBe("/play/maths-sprint");
    expect(nextFor("/admin", "?src=qr")).toBeNull();
    expect(loginHrefFor("/interschool/join/spelling-cup", "?src=qr")).toBe("/login?next=%2Finterschool%2Fjoin%2Fspelling-cup%3Fsrc%3Dqr");
  });
  it("accepts no other inter-school page or query", () => {
    for (const bad of ["/interschool", "/interschool/prizes", "/interschool/join/", "/interschool/join/x/y", "/interschool/join/x/../../admin", "/interschool/join/x?next=/admin", "/interschool/join/x?src=QR", "/interschool/join/x?src=", "/interschool/join/x?src=qr&next=//evil.example", "/interschool/join/x#a", "//evil.example/interschool/join/x", "/interschool/join/" + "a".repeat(120)]) expect(safeNextPath(bad), bad).toBeNull();
  });
  it("accepts only challenge paths and the subscribe page", () => {
    expect(safeNextPath("/play/maths-sprint")).toBe("/play/maths-sprint");
    expect(safeNextPath("/challenges/book-week-2")).toBe("/challenges/book-week-2");
    expect(safeNextPath("/competitions/spelling-cup")).toBe("/competitions/spelling-cup");
    expect(safeNextPath("/subscribe")).toBe("/subscribe");
  });
  it("rejects anything that could leave the app or reach a private area", () => {
    for (const bad of ["/subscribe/", "/subscribe?x=1", "/subscribe/../admin", "/subscribed", "/Subscribe", "https://evil.example/subscribe", "https://evil.example/play/x", "//evil.example", "/\\evil", "/play/../admin", "/admin", "/play/", "/play/x?y=1", "/play/X", "javascript:alert(1)", "", null, undefined, 5, "/play/" + "a".repeat(100)]) expect(safeNextPath(bad)).toBeNull();
  });
  it("builds a login link only for safe paths", () => {
    expect(loginHrefFor("/play/maths-sprint")).toBe("/login?next=%2Fplay%2Fmaths-sprint");
    expect(loginHrefFor("/subscribe")).toBe("/login?next=%2Fsubscribe");
    expect(loginHrefFor("/admin")).toBe("/login");
  });
});
