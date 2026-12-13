"use client";

import { FormEvent, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { usernameToEmail } from "@/lib/managed/username";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { bootstrapUser, getHomeRouteForRole } from "@/lib/auth";
import { rememberNext, safeNextPath, takeNext } from "@/lib/auth/next-path";
import { userFacingError } from "@/lib/errors";
import { authErrorMessage, signUpErrorMessage } from "@/lib/auth-errors";
import { AUTH_CALLBACK_PATH, RESET_SUCCESS_MESSAGE } from "@/lib/auth-recovery";
import { listSignupCountries, type SignupCountry } from "@/lib/api/markets";
import { recordAuthFailure } from "@/lib/api/platform";
import { signupRole, type RegistrationParams } from "@/lib/public/registration-params";
import AuthShell from "@/components/auth/AuthShell";
import SocialButtons from "@/components/auth/SocialButtons";
import PasswordField from "@/components/auth/PasswordField";
import { PASSWORD_MIN_LENGTH, passwordProblem, suggestPassphrase } from "@/lib/password-policy";
import { useTurnstile } from "@/components/auth/useTurnstile";
import { captchaOptions, CAPTCHA_FAILED_MESSAGE, CAPTCHA_WAIT_MESSAGE } from "@/lib/auth/captcha";

type Notice = { kind: "error" | "success" | "info"; text: string } | null;

// Initial values come from parseRegistrationParams() on the server and are already validated;
// the country is applied only if it is also present in the live signup market list.
export default function LoginForm({ initial }: { initial: RegistrationParams }) {
  const [mode, setMode] = useState<"login" | "register">(initial.mode);
  const [fullName, setFullName] = useState("");
  const [countries, setCountries] = useState<SignupCountry[]>([]);
  const [countriesFailed, setCountriesFailed] = useState(false);
  const [countriesEmpty, setCountriesEmpty] = useState(false);
  // An empty list is an answer, not a pending load: no market is open for sign-up (none ACTIVE, or all marked test).
  const loadCountries = () => listSignupCountries().then((list) => { setCountries(list ?? []); setCountriesEmpty(!list?.length); setCountriesFailed(false); }).catch(() => setCountriesFailed(true));
  const [countryCode, setCountryCode] = useState("");
  const [role, setRole] = useState<string>(initial.role ?? "student");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const [busy, setBusy] = useState(false);
  const captcha = useTurnstile();   // off (nothing shown) until NEXT_PUBLIC_TURNSTILE_SITE_KEY is set
  const router = useRouter();

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("password_reset") === "success") setNotice({ kind: "success", text: RESET_SUCCESS_MESSAGE });
    if (params.get("suspended") === "1") setNotice({ kind: "error", text: userFacingError(new Error("ACCOUNT_SUSPENDED")) });
  }, []);
  useEffect(() => {
    if (mode !== "register" || countries.length) return;
    void loadCountries();
  }, [mode, countries.length]);
  useEffect(() => {
    if (initial.country && countries.some((c) => c.country_code === initial.country)) setCountryCode((current) => current || initial.country!);
  }, [countries, initial.country]);
  const country = countries.find((c) => c.country_code === countryCode);
  const smeIntent = initial.intent === "sme" && role === "teacher";

  // Authentication succeeded; anything failing here is about loading the account, not the credentials.
  async function routeAfterAuth() {
    try {
      const ctx = await bootstrapUser();
      const remembered = takeNext();   // always cleared, so an old link cannot pull a later sign-in to it
      router.replace(safeNextPath(new URLSearchParams(window.location.search).get("next")) ?? remembered ?? getHomeRouteForRole(String(ctx.role)));
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      if (code === "ONBOARDING_REQUIRED") { rememberNext(new URLSearchParams(window.location.search).get("next")); router.replace("/onboarding"); return; }
      if (code === "ACCOUNT_SUSPENDED") throw error;
      console.error("[auth] signed in but the account could not be loaded", error);
      throw new Error(`ACCOUNT_LOAD_FAILED:${userFacingError(error).startsWith("The operation") ? authErrorMessage(error) : userFacingError(error)}`);
    }
  }

  function switchMode(next: "login" | "register") { setNotice(null); setMode(next); }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (captcha.enabled && !captcha.token) { setNotice({ kind: "error", text: captcha.failed ? CAPTCHA_FAILED_MESSAGE : CAPTCHA_WAIT_MESSAGE }); return; }
    setBusy(true);
    setNotice(null);
    // Learners under 13 sign in with a username their teacher gave them; it maps to an address on the managed domain.
    const normalizedEmail = mode === "login" ? usernameToEmail(email) : email.trim().toLowerCase();
    try {
      const supabase = getSupabaseBrowserClient();
      if (mode === "login") {
        const { error } = await supabase.auth.signInWithPassword({ email: normalizedEmail, password, options: captchaOptions(captcha.token) });
        if (error) { void recordAuthFailure(error.code ?? "invalid_credentials"); throw error; }
        await routeAfterAuth();
        return;
      }
      if (!country?.available) throw new Error("QB_COUNTRY_NOT_AVAILABLE");
      const problem = passwordProblem(password);
      if (problem) { setNotice({ kind: "error", text: problem }); return; }
      rememberNext(new URLSearchParams(window.location.search).get("next"));   // an invited person returns to the shared link after confirming their email
      const { data, error } = await supabase.auth.signUp({
        email: normalizedEmail,
        password,
        options: {
          ...captchaOptions(captcha.token),
          emailRedirectTo: new URL(AUTH_CALLBACK_PATH, window.location.origin).href,
          data: { full_name: fullName.trim(), country_code: countryCode, ...signupRole(role), ...(smeIntent ? { sme_intent: true } : {}) },
        },
      });
      if (error) throw error;
      // Supabase returns a user with no identities when the email is already registered (enumeration protection).
      if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
        setNotice({ kind: "info", text: "An account with this email may already exist. Sign in, or reset your password." });
        setMode("login");
        return;
      }
      if (!data.session) {
        setNotice({ kind: "success", text: `Check ${normalizedEmail} for a confirmation link, then sign in.` });
        setMode("login");
        return;
      }
      await routeAfterAuth();
    } catch (error) {
      const message = error instanceof Error && error.message.startsWith("ACCOUNT_LOAD_FAILED:")
        ? `You're signed in, but your account could not be loaded: ${error.message.slice("ACCOUNT_LOAD_FAILED:".length)}`
        : mode === "register" ? signUpErrorMessage(error) : authErrorMessage(error);
      if (!(error instanceof Error && error.message.startsWith("ACCOUNT_LOAD_FAILED:"))) console.error("[auth]", mode, error);
      setNotice({ kind: "error", text: message });
    } finally { setBusy(false); captcha.reset(); }   // a captcha token works once, so every attempt gets a fresh one
  }

  const register = mode === "register";
  return (
    <AuthShell
      title={register ? "Create your QuizBox account" : "Welcome back"}
      subtitle={register ? "Start learning, teaching or sponsoring in minutes." : "Sign in to continue to QuizBox."}
      footer={<span>By continuing you agree to the <Link href="/terms">Terms</Link> and <Link href="/privacy">Privacy Policy</Link>.</span>}
    >
      <div className="qb-segmented" role="tablist" aria-label="Account">
        <button type="button" role="tab" aria-selected={!register} className={!register ? "is-active" : ""} onClick={() => switchMode("login")}>Sign in</button>
        <button type="button" role="tab" aria-selected={register} className={register ? "is-active" : ""} onClick={() => switchMode("register")}>Create account</button>
      </div>
      {register && smeIntent && <p className="qb-auth-alert is-info">After you create your teacher account, you can apply to review content as a subject-matter expert during setup. Applications require approval.</p>}

      <form className="qb-form" onSubmit={submit}>
        {register && (
          <div className="qb-field">
            <label htmlFor="auth-name">Full name</label>
            <input id="auth-name" autoComplete="name" value={fullName} onChange={(e) => setFullName(e.target.value)} required disabled={busy} />
          </div>
        )}
        {register && (
          <div className="qb-field">
            <label htmlFor="auth-country">Country</label>
            <select id="auth-country" value={countryCode} onChange={(e) => setCountryCode(e.target.value)} required disabled={busy}>
              <option value="">{countries.length ? "Select your country" : countriesFailed ? "Countries unavailable — retry" : countriesEmpty ? "No countries open yet" : "Loading countries…"}</option>
              {countries.map((c) => <option key={c.country_code} value={c.country_code}>{c.country}</option>)}
            </select>
            {countriesFailed && <button type="button" className="qb-link-btn" onClick={() => { setCountriesFailed(false); setCountries([]); void loadCountries(); }}>Retry loading countries</button>}
            {countriesEmpty && <div className="qb-error" role="alert">Sign-up is not open in any country yet. Please try again later or contact QuizBox support.</div>}
            {country && !country.available && <div className="qb-error" role="alert">QuizBox is not yet available in this country.</div>}
          </div>
        )}
        {register && (
          <div className="qb-field">
            <label htmlFor="auth-role">I am a</label>
            <select id="auth-role" value={role} onChange={(e) => setRole(e.target.value)} required disabled={busy}>
              <option value="student">Student</option><option value="teacher">Teacher</option><option value="parent">Parent or guardian</option><option value="sponsor">Sponsor or organization</option>
            </select>
          </div>
        )}

        <div className="qb-field">
          <label htmlFor="auth-email">{register ? "Email" : "Email or username"}</label>
          <input id="auth-email" autoComplete={register ? "email" : "username"} inputMode="email" type={register ? "email" : "text"} autoCapitalize="none" spellCheck={false} value={email} onChange={(e) => setEmail(e.target.value)} required disabled={busy} />
        </div>
        <PasswordField id="auth-password" label="Password" autoComplete={register ? "new-password" : "current-password"} minLength={register ? PASSWORD_MIN_LENGTH : undefined} visible={showPassword} onToggle={() => setShowPassword((v) => !v)} value={password} onChange={(e) => setPassword(e.target.value)} required disabled={busy} />
        {!register && <div className="qb-auth-row"><Link href="/auth/forgot-password">Forgot password?</Link></div>}
        {register && <p className="qb-auth-hint">At least {PASSWORD_MIN_LENGTH} characters. Two or three words are easy to remember, like &ldquo;blue mango river&rdquo;. <button type="button" className="qb-link-btn" disabled={busy} onClick={() => { setPassword(suggestPassphrase()); setShowPassword(true); }}>Suggest a password for me</button></p>}

        {captcha.widget}
        {notice && <div role={notice.kind === "error" ? "alert" : "status"} className={`qb-auth-alert is-${notice.kind}`}>{notice.text}</div>}

        <button className="qb-btn qb-btn-block" type="submit" disabled={busy || (register && !country?.available)} aria-busy={busy}>
          {busy && <span className="qb-spinner" aria-hidden />}
          {busy ? (register ? "Creating account…" : "Signing in…") : register ? "Create account" : "Sign in"}
        </button>
      </form>
      <SocialButtons disabled={busy} onError={(text) => setNotice({ kind: "error", text })} />
    </AuthShell>
  );
}
