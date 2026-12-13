// After signing in, a visitor can be sent back to what they opened from a shared link (deep-link auth return, blueprint test matrix B).
// Only a short allow-list of in-app paths is accepted, so the parameter can never become an open redirect:
// challenge links, the one fixed page /subscribe (the pricing page's Subscribe button), and inter-school registration.
const SAFE = /^(\/(play|challenges|competitions)\/[a-z0-9]+(-[a-z0-9]+)*|\/subscribe)$/;
// A registration link may also carry the source of the campaign link (?src=qr), and nothing else.
const JOIN = /^\/interschool\/join\/[a-z0-9]+(-[a-z0-9]+)*(\?src=[a-z]{1,10})?$/;
export function safeNextPath(value: unknown): string | null {
  if (typeof value !== "string") return null;
  return (value.length <= 80 && SAFE.test(value)) || (value.length <= 110 && JOIN.test(value)) ? value : null;
}
// The address a person was on, as far as it may be kept: with its query where that is allowed, otherwise the page alone.
export const nextFor = (path: string, search = "") => safeNextPath(path + search) ?? safeNextPath(path);
export const loginHrefFor = (path: string, search = "") => { const next = nextFor(path, search); return next ? `/login?next=${encodeURIComponent(next)}` : "/login"; };

// A shared link must survive sign-up: the confirmation email opens a new page, so the path is remembered on this device until the person lands on it.
const KEY = "qb-next";
export function rememberNext(path: unknown): void { const safe = safeNextPath(path); try { if (safe) window.localStorage.setItem(KEY, safe); } catch { /* private mode: they still arrive on their home page */ } }
export function takeNext(): string | null { try { const v = safeNextPath(window.localStorage.getItem(KEY)); window.localStorage.removeItem(KEY); return v; } catch { return null; } }
