import { useEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent, type ReactElement } from "react";
import { Activity, ArrowRight, CheckCircle2, ChevronRight, CircleHelp, Eye, EyeOff, Headphones, Lock, LogIn, Mail, ShieldCheck, TrendingDown, TrendingUp, UserRound, UserRoundPlus, X, Zap } from "lucide-react";
import { collectDeviceDescriptor } from "@/lib/device-identity";
import { EmailRecoveryPanel } from "@/components/EmailRecoveryPanel";
import { LanguageGlobeMenu } from "@/components/LanguageGlobeMenu";
import { trpc } from "@/lib/trpc";
import type { OAuthProviderId } from "@shared/oauth-providers";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const CODE_LENGTH = 6;
/** Where the "Remember me" choice keeps the customer's email on this device. */
const REMEMBERED_EMAIL_KEY = "arbitrade.customer.rememberedEmail";

type Mode = "signup" | "signin";
type Step = "form" | "verify";

/** Presentation-only navigation labels that mirror the marketing hero. */
const NAV_LINKS = ["Markets", "Trading", "Wallet", "Support"] as const;

/**
 * Social sign-in choices. Both providers are offered from the first render so the
 * sign-in panel matches the approved design; the server still fails closed — if a
 * provider is disabled or unconfigured its start route redirects back with a
 * neutral `oauth_error`, which the panel surfaces below the form.
 */
const SOCIAL_PROVIDERS: ReadonlyArray<{ id: OAuthProviderId; label: string }> = [
  { id: "google", label: "Google" },
  { id: "microsoft", label: "Microsoft" },
];

/** Friendly, non-enumerating copy for every OAuth failure code. */
const OAUTH_ERROR_MESSAGES: Record<string, string> = {
  provider_unavailable: "That sign-in provider isn't available right now. Please use your email and password, or try the other provider.",
  provider_unsupported: "That sign-in provider isn't available right now. Please use your email and password, or try the other provider.",
  state_invalid: "Your sign-in session expired before it finished. Please try again.",
  device_blocked: "This device has been blocked for this account. Contact support to restore access.",
  email_unverified: "We couldn't confirm a verified email on that account. Sign in with your email and password and confirm your address.",
  email_unavailable: "That provider did not share a verified email address. Sign in with your email and password instead.",
  account_closed: "That account is closed. Contact support if you believe this is a mistake.",
  signin_failed: "We couldn't finish signing you in with that provider. Please try again, or use your email and password.",
};
const OAUTH_ERROR_FALLBACK = "We couldn't finish signing you in with that provider. Please try again, or use your email and password.";

/** Official Google mark (four-colour G). */
function GoogleMark() {
  return (
    <svg viewBox="0 0 48 48" width="18" height="18" aria-hidden="true" focusable="false">
      <path fill="#FFC107" d="M43.611 20.083H42V20H24v8h11.303c-1.649 4.657-6.08 8-11.303 8-6.627 0-12-5.373-12-12s5.373-12 12-12c3.059 0 5.842 1.154 7.961 3.039l5.657-5.657C34.046 6.053 29.268 4 24 4 12.955 4 4 12.955 4 24s8.955 20 20 20 20-8.955 20-20c0-1.341-.138-2.65-.389-3.917z" />
      <path fill="#FF3D00" d="M6.306 14.691l6.571 4.819C14.655 15.108 18.961 12 24 12c3.059 0 5.842 1.154 7.961 3.039l5.657-5.657C34.046 6.053 29.268 4 24 4 16.318 4 9.656 8.337 6.306 14.691z" />
      <path fill="#4CAF50" d="M24 44c5.166 0 9.86-1.977 13.409-5.192l-6.19-5.238C29.211 35.091 26.715 36 24 36c-5.202 0-9.619-3.317-11.283-7.946l-6.522 5.025C9.505 39.556 16.227 44 24 44z" />
      <path fill="#1976D2" d="M43.611 20.083H42V20H24v8h11.303c-.792 2.237-2.231 4.166-4.087 5.571l.003-.002 6.19 5.238C36.971 39.205 44 34 44 24c0-1.341-.138-2.65-.389-3.917z" />
    </svg>
  );
}

/** Official Microsoft mark (four-colour squares). */
function MicrosoftMark() {
  return (
    <svg viewBox="0 0 23 23" width="17" height="17" aria-hidden="true" focusable="false">
      <rect x="1" y="1" width="10" height="10" fill="#F25022" />
      <rect x="12" y="1" width="10" height="10" fill="#7FBA00" />
      <rect x="1" y="12" width="10" height="10" fill="#00A4EF" />
      <rect x="12" y="12" width="10" height="10" fill="#FFB900" />
    </svg>
  );
}

const PROVIDER_MARKS: Record<OAuthProviderId, () => ReactElement> = {
  google: GoogleMark,
  microsoft: MicrosoftMark,
};

/** Score a candidate password 0–4 for the registration strength rail. */
function passwordStrength(value: string): number {
  if (!value) return 0;
  let score = 1;
  if (value.length >= 12) score = 2;
  if (value.length >= 12 && /[A-Za-z]/.test(value) && /\d/.test(value)) score = 3;
  if (value.length >= 14 && /[^A-Za-z0-9]/.test(value)) score = 4;
  return score;
}

const STRENGTH_LABELS = ["Start typing", "Weak", "Fair", "Strong", "Excellent"] as const;

/** Format a live ticker price for its asset class. */
function formatTickerPrice(row: { assetClass: string; price: number }): string {
  const value = row.price;
  if (row.assetClass === "forex") return value.toFixed(4);
  if (row.assetClass === "equity") return value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (value >= 1000) return value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (value >= 1) return value.toFixed(2);
  return value.toFixed(4);
}

/** Format a live ticker change. A missing provider value is shown as a dash, never invented. */
function formatTickerChange(changePercent: number | null): string {
  if (changePercent === null || changePercent === undefined) return "—";
  return `${changePercent >= 0 ? "+" : ""}${changePercent.toFixed(2)}%`;
}

/**
 * Customer sign-in / registration entry point.
 *
 * The credential panel mirrors the approved design: a two-tab switch (Login /
 * Create Account), email + password with leading icons, a remember-me row, a
 * gold primary action, and a "continue with Google or Microsoft" row. Social
 * sign-in and email/password both hand off to the same server-side session, and
 * registration stays gated by server-enforced email confirmation: a new account
 * is created with `registrationVerified = 0` and receives a secure 6-digit code
 * by email. Until the code is confirmed the account can neither sign in nor open
 * the portal. The code is generated and validated server-side, so the page holds
 * no state a customer could tamper with to bypass it.
 */
export function CustomerAuthScreen({ onAuthenticated }: { onAuthenticated: () => void }) {
  const [mode, setMode] = useState<Mode>("signin");
  const [step, setStep] = useState<Step>("form");
  const [form, setForm] = useState({ firstName: "", lastName: "", email: "", password: "" });
  const [code, setCode] = useState<string[]>(() => Array.from({ length: CODE_LENGTH }, () => ""));
  const [verifyEmail, setVerifyEmail] = useState("");
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");
  const [budgetNote, setBudgetNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [resending, setResending] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const [showPassword, setShowPassword] = useState(false);
  const [showRecovery, setShowRecovery] = useState(false);
  const [rememberMe, setRememberMe] = useState(false);
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [showTerms, setShowTerms] = useState(false);
  const codeRefs = useRef<Array<HTMLInputElement | null>>([]);

  // Live market feed for the bottom ticker. Served same-origin by our own tRPC
  // endpoint (the browser cannot reach third-party market APIs under the CSP),
  // which itself proxies real external providers. Every value is real.
  const ticker = trpc.marketTicker.useQuery(undefined, {
    staleTime: 60_000,
    refetchInterval: 60_000,
    retry: 1,
  });
  const tickerRows = ticker.data?.rows ?? [];

  // The live Terms & Conditions document, read on demand so the Create Account
  // form can show the exact agreement the customer accepts. This is a public
  // read — no session exists yet — and the acceptance itself is recorded
  // server-side when the account is created.
  const termsDoc = trpc.customerTerms.document.useQuery(undefined, {
    enabled: showTerms,
    staleTime: 300_000,
    retry: false,
  });

  // Surface an OAuth failure (or a provider that refused) without leaking which
  // emails exist, then strip the query string so a refresh starts clean.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const oauthError = params.get("oauth_error");
    if (oauthError) {
      setError(OAUTH_ERROR_MESSAGES[oauthError] ?? OAUTH_ERROR_FALLBACK);
      window.history.replaceState({}, "", window.location.pathname);
    }
  }, []);

  // Prefill a remembered email so a returning customer on this device is one
  // step from signing in. Only the email is kept locally — never the password.
  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      const remembered = window.localStorage.getItem(REMEMBERED_EMAIL_KEY);
      if (remembered) {
        setForm(current => (current.email ? current : { ...current, email: remembered }));
        setRememberMe(true);
      }
    } catch { /* storage may be unavailable in private mode */ }
  }, []);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = window.setInterval(() => setCooldown(value => (value <= 1 ? 0 : value - 1)), 1000);
    return () => window.clearInterval(timer);
  }, [cooldown]);

  useEffect(() => {
    if (step !== "verify") return;
    const timer = window.setTimeout(() => codeRefs.current[0]?.focus(), 80);
    return () => window.clearTimeout(timer);
  }, [step]);

  const update = (key: keyof typeof form, value: string) => setForm(current => ({ ...current, [key]: value }));

  const switchMode = (next: Mode) => {
    setMode(next);
    setError("");
    setInfo("");
    setBudgetNote("");
    setShowRecovery(false);
  };

  const goToVerify = (email: string, message: string) => {
    const target = email || form.email.trim();
    setVerifyEmail(target);
    setCode(Array.from({ length: CODE_LENGTH }, () => ""));
    setStep("verify");
    setCooldown(60);
    setError("");
    setInfo(message);
  };

  const backToForm = () => {
    setStep("form");
    setMode("signin");
    setError("");
    setInfo("");
    setCode(Array.from({ length: CODE_LENGTH }, () => ""));
  };

  const submit = async () => {
    setError("");
    setInfo("");
    setBudgetNote("");
    const normalizedEmail = form.email.trim();
    const emailIsValid = EMAIL_PATTERN.test(normalizedEmail);
    if (mode === "signup" && (!form.firstName.trim() || !form.lastName.trim() || !emailIsValid || form.password.length < 12)) {
      setError("Enter your first and last name, a valid email address, and a password of at least 12 characters.");
      return;
    }
    if (mode === "signup" && !acceptedTerms) {
      setError("Please read and agree to the Terms & Conditions to create your account.");
      return;
    }
    if (mode === "signin" && (!emailIsValid || !form.password)) {
      setError("Enter a valid email address and password.");
      return;
    }
    setBusy(true);
    try {
      const url = mode === "signup" ? "/api/customer/register" : "/api/customer/login";
      const payload = mode === "signup"
        ? { ...form, email: normalizedEmail, termsAccepted: true, device: await collectDeviceDescriptor() }
        : { email: normalizedEmail, password: form.password, device: await collectDeviceDescriptor() };
      const response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, credentials: "include", body: JSON.stringify(payload) });
      const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
      // 202: the account exists but must confirm the emailed 6-digit code first.
      if (response.status === 202 && data.verificationRequired) {
        goToVerify(String(data.email || normalizedEmail), `We emailed a secure 6-digit code to ${String(data.email || normalizedEmail)}. Enter it below to activate your account and sign in.`);
        return;
      }
      // 403 on sign-in: the account was created but never confirmed.
      if (response.status === 403 && data.emailVerificationRequired) {
        goToVerify(String(data.email || normalizedEmail), `Your account still needs email confirmation. We emailed a 6-digit code to ${String(data.email || normalizedEmail)}.`);
        return;
      }
      if (!response.ok) throw new Error(typeof data.error === "string" ? data.error : "Unable to continue");
      // Only reachable for an already-confirmed sign-in/registration.
      if (mode === "signin") rememberEmail(rememberMe, normalizedEmail);
      onAuthenticated();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to continue");
    } finally {
      setBusy(false);
    }
  };

  const rememberEmail = (remember: boolean, email: string) => {
    if (typeof window === "undefined") return;
    try {
      if (remember) window.localStorage.setItem(REMEMBERED_EMAIL_KEY, email);
      else window.localStorage.removeItem(REMEMBERED_EMAIL_KEY);
    } catch { /* storage may be unavailable in private mode */ }
  };

  const startSocialSignIn = (provider: OAuthProviderId) => {
    if (typeof window === "undefined") return;
    setError("");
    setInfo("");
    window.location.href = `/api/customer/oauth/${provider}/start`;
  };

  const verify = async () => {
    setError("");
    setInfo("");
    const joined = code.join("");
    if (!new RegExp(`^\\d{${CODE_LENGTH}}$`).test(joined)) {
      setError(`Enter the complete ${CODE_LENGTH}-digit code we emailed you.`);
      return;
    }
    setBusy(true);
    try {
      const response = await fetch("/api/customer/register/verify", { method: "POST", headers: { "Content-Type": "application/json" }, credentials: "include", body: JSON.stringify({ email: verifyEmail, code: joined, device: await collectDeviceDescriptor() }) });
      const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
      if (!response.ok) throw new Error(typeof data.error === "string" ? data.error : "That code is invalid or expired. Request a new one and try again.");
      onAuthenticated();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "That code is invalid or expired. Request a new one and try again.");
    } finally {
      setBusy(false);
    }
  };

  const resend = async () => {
    if (cooldown > 0 || resending) return;
    setError("");
    setInfo("");
    setResending(true);
    try {
      await fetch("/api/customer/register/resend", { method: "POST", headers: { "Content-Type": "application/json" }, credentials: "include", body: JSON.stringify({ email: verifyEmail }) });
      setInfo(`If an account is awaiting confirmation, a new code has been sent to ${verifyEmail}. Codes can take a minute to arrive — please check your spam folder too.`);
      setCooldown(60);
    } catch {
      setError("We could not send a new code just now. Please try again shortly.");
    } finally {
      setResending(false);
    }
  };

  const setCodeAt = (index: number, value: string) => {
    setCode(current => {
      const next = [...current];
      next[index] = value;
      return next;
    });
  };

  const onCodeChange = (index: number, raw: string) => {
    const digits = raw.replace(/\D/g, "");
    if (!digits) {
      setCodeAt(index, "");
      return;
    }
    if (digits.length > 1) {
      setCode(current => {
        const next = [...current];
        for (let offset = 0; offset < digits.length && index + offset < CODE_LENGTH; offset += 1) next[index + offset] = digits[offset];
        return next;
      });
      codeRefs.current[Math.min(index + digits.length, CODE_LENGTH - 1)]?.focus();
      return;
    }
    setCodeAt(index, digits);
    if (index < CODE_LENGTH - 1) codeRefs.current[index + 1]?.focus();
  };

  const onCodeKeyDown = (index: number, event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Backspace" && !code[index] && index > 0) {
      event.preventDefault();
      setCodeAt(index - 1, "");
      codeRefs.current[index - 1]?.focus();
      return;
    }
    if (event.key === "ArrowLeft" && index > 0) codeRefs.current[index - 1]?.focus();
    if (event.key === "ArrowRight" && index < CODE_LENGTH - 1) codeRefs.current[index + 1]?.focus();
    if (event.key === "Enter") void verify();
  };

  const onCodePaste = (event: ClipboardEvent<HTMLDivElement>) => {
    const digits = event.clipboardData.getData("text").replace(/\D/g, "").slice(0, CODE_LENGTH);
    if (!digits) return;
    event.preventDefault();
    setCode(() => {
      const next = Array.from({ length: CODE_LENGTH }, () => "");
      for (let index = 0; index < digits.length; index += 1) next[index] = digits[index];
      return next;
    });
    codeRefs.current[Math.min(digits.length, CODE_LENGTH - 1)]?.focus();
  };

  const codeComplete = code.every(digit => digit.length === 1);
  const strengthScore = passwordStrength(form.password);
  const isSignup = mode === "signup";

  return (
    <main className="auth-shell cust-auth cust-auth-hero">
      {/* Layered structural backdrop: a generated financial scene under CSS
       * gradients, a masked structural grid, drifting orbs, a scanline and a
       * market trace. Every layer is decorative and brand-pinned. */}
      <div className="cust-auth-backdrop" aria-hidden="true">
        <span className="cust-auth-backdrop-photo" />
        <span className="cust-auth-backdrop-grid" />
        <span className="cust-auth-backdrop-veil" />
        <span className="cust-auth-orb cust-auth-orb--teal" />
        <span className="cust-auth-orb cust-auth-orb--indigo" />
        <span className="cust-auth-orb cust-auth-orb--gold" />
        <svg className="cust-auth-trace" viewBox="0 0 1200 600" preserveAspectRatio="none">
          <defs>
            <linearGradient id="custAuthTraceFill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--arb-color-accent)" stopOpacity="0.32" />
              <stop offset="100%" stopColor="var(--arb-color-accent)" stopOpacity="0" />
            </linearGradient>
          </defs>
          <path className="cust-auth-trace-area" d="M0,470 L120,452 L240,462 L360,418 L480,436 L600,392 L720,404 L840,352 L960,372 L1080,318 L1200,336 L1200,600 L0,600 Z" fill="url(#custAuthTraceFill)" />
          <path className="cust-auth-trace-line" d="M0,470 L120,452 L240,462 L360,418 L480,436 L600,392 L720,404 L840,352 L960,372 L1080,318 L1200,336" />
        </svg>
        <span className="cust-auth-scanline" />
        <span className="cust-auth-grain" />
      </div>

      {/* Generated bull-and-bear artwork, the reference's foreground hero piece. */}
      <img className="cust-auth-arena" src="/auth-bull-bear.webp" alt="" aria-hidden="true" />

      <div className="cust-auth-stage">
        <header className="cust-auth-nav">
          <div className="cust-auth-nav-brand">
            <span className="cust-auth-brand-logo"><img src="/arbitrade-mark.svg" alt="" /><span>arbitrade</span></span>
          </div>
          <div className="cust-auth-nav-links" aria-hidden="true">
            {NAV_LINKS.map(link => <span key={link} className="cust-auth-nav-link">{link}</span>)}
          </div>
          <div className="cust-auth-nav-side">
            <div className="cust-auth-lang-bar"><LanguageGlobeMenu variant="auth" /></div>
            <span className="cust-auth-live-badge"><span className="cust-auth-live-dot" /> Live Market</span>
          </div>
        </header>

        <section className="cust-auth-hero-body">
          <div className="cust-auth-hero-copy">
            <div className="auth-kicker cust-auth-hero-kicker"><span className="pulse" /> Global markets, one account</div>
            <h1 className="cust-auth-hero-title">
              <span className="cust-auth-hero-line">Trade smarter.</span>
              <span className="cust-auth-hero-line cust-auth-hero-line--accent">Grow bigger.</span>
            </h1>
            <p className="cust-auth-hero-lede">
              Access global markets with confidence. Trade forex, indices, commodities, digital assets and
              more with real-time data, advanced tools and a workspace built for scale.
            </p>
            <div className="cust-auth-hero-cta">
              <button type="button" className="cust-auth-cta-primary" onClick={() => switchMode("signup")}>
                Start trading <ArrowRight size={16} />
              </button>
              <button type="button" className="cust-auth-cta-ghost" onClick={() => switchMode("signin")}>
                <span className="cust-auth-cta-play" aria-hidden="true"><ArrowRight size={12} /></span> Watch demo
              </button>
            </div>
            <ul className="cust-auth-hero-chips">
              <li><ShieldCheck size={16} /><span>Bank-grade security</span></li>
              <li><Zap size={16} /><span>Ultra-fast execution</span></li>
              <li><Activity size={16} /><span>Real-time market data</span></li>
              <li><Headphones size={16} /><span>24/7 support</span></li>
            </ul>
          </div>

          <section className="cust-auth-form-panel">
            {step === "form" ? (
              <div className="cust-auth-card cust-auth-glass">
                <span className="cust-auth-card-glow" aria-hidden="true" />
                <div className="cust-auth-tabs" role="tablist" aria-label="Customer access">
                  <button type="button" role="tab" aria-selected={mode === "signin"} className={mode === "signin" ? "is-active" : ""} onClick={() => switchMode("signin")}>
                    <LogIn size={15} /> Login
                  </button>
                  <button type="button" role="tab" aria-selected={mode === "signup"} className={mode === "signup" ? "is-active" : ""} onClick={() => switchMode("signup")}>
                    <UserRoundPlus size={15} /> Create Account
                  </button>
                </div>

                <div className="cust-auth-heading">
                  <h1>{isSignup ? "Create your account" : "Welcome Back"}</h1>
                  <p className="auth-subtitle">{isSignup ? "Open your account and start trading global markets in minutes." : "Access your account and continue trading."}</p>
                </div>

                {isSignup && (
                  <div className="auth-form-grid">
                    <label><span>First name</span><div className="input-with-icon"><UserRound size={14} /><input value={form.firstName} onChange={event => update("firstName", event.target.value)} autoComplete="given-name" required aria-invalid={Boolean(error && mode === "signup" && !form.firstName.trim())} /></div></label>
                    <label><span>Last name</span><div className="input-with-icon"><UserRound size={14} /><input value={form.lastName} onChange={event => update("lastName", event.target.value)} autoComplete="family-name" required aria-invalid={Boolean(error && mode === "signup" && !form.lastName.trim())} /></div></label>
                  </div>
                )}

                <label className="auth-email-label"><span>Email address</span><div className="input-with-icon"><Mail size={15} /><input type="email" value={form.email} onChange={event => update("email", event.target.value)} autoComplete="email" required aria-invalid={Boolean(error && !EMAIL_PATTERN.test(form.email.trim()))} /></div></label>
                <label className="auth-email-label"><span>Password</span><div className="input-with-icon"><Lock size={15} /><input type={showPassword ? "text" : "password"} value={form.password} onChange={event => update("password", event.target.value)} autoComplete={isSignup ? "new-password" : "current-password"} required minLength={mode === "signup" ? 12 : 1} aria-invalid={Boolean(error && (!form.password || (mode === "signup" && form.password.length < 12)))} /><button type="button" className="input-action" onClick={() => setShowPassword(value => !value)} aria-label={showPassword ? "Hide password" : "Show password"} aria-pressed={showPassword}>{showPassword ? <EyeOff size={14} /> : <Eye size={14} />}</button></div></label>

                {isSignup && (
                  <div className="cust-auth-strength" data-score={strengthScore} aria-live="polite">
                    <div className="cust-auth-strength-track" aria-hidden="true">
                      {[0, 1, 2, 3].map(index => <span key={index} className={`cust-auth-strength-seg${index < strengthScore ? " is-on" : ""}`} />)}
                    </div>
                    <span className="cust-auth-strength-label">Password strength: <strong>{STRENGTH_LABELS[strengthScore]}</strong></span>
                  </div>
                )}

                {isSignup && (
                  <div className="cust-auth-consent">
                    <input
                      id="cust-auth-terms-consent"
                      type="checkbox"
                      checked={acceptedTerms}
                      onChange={event => { setAcceptedTerms(event.target.checked); if (event.target.checked) setError(""); }}
                      aria-label="I have read and agree to the Terms & Conditions"
                      aria-invalid={Boolean(error && mode === "signup" && !acceptedTerms)}
                    />
                    <label htmlFor="cust-auth-terms-consent">I have read and agree to the</label>
                    <button type="button" className="cust-auth-consent-link" onClick={() => setShowTerms(true)}>Terms &amp; Conditions</button>
                  </div>
                )}

                {!isSignup && (
                  <div className="cust-auth-row">
                    <label className="cust-auth-remember">
                      <input type="checkbox" checked={rememberMe} onChange={event => setRememberMe(event.target.checked)} />
                      <span>Remember me</span>
                    </label>
                    <button type="button" className="cust-auth-forgot" onClick={() => setShowRecovery(true)}>Forgot password?</button>
                  </div>
                )}

                {error && <div id="customer-auth-error" className="auth-error" role="alert" aria-live="assertive"><CircleHelp size={14} />{error}</div>}
                <button className="auth-primary cust-auth-submit" disabled={busy} aria-busy={busy} aria-describedby={error ? "customer-auth-error" : undefined} onClick={submit}>{busy ? (isSignup ? "Creating account…" : "Signing in…") : (isSignup ? "Create Account" : "Sign In")} <ArrowRight size={16} /></button>

                {isSignup && <p className="cust-auth-hint">New accounts receive the administrator-configured welcome credit. It supports eligible allocations and is not withdrawable.</p>}

                {showRecovery && <EmailRecoveryPanel defaultEmail={form.email} onClose={() => setShowRecovery(false)} />}

                <div className="cust-auth-or"><span>or continue with</span></div>
                <div className="cust-auth-social" role="group" aria-label="Continue with a provider">
                  {SOCIAL_PROVIDERS.map(({ id, label }) => {
                    const Mark = PROVIDER_MARKS[id];
                    return (
                      <button key={id} type="button" className="cust-auth-social-btn" onClick={() => startSocialSignIn(id)}>
                        <span className="cust-auth-social-mark"><Mark /></span>
                        <span>{label}</span>
                      </button>
                    );
                  })}
                </div>

                <p className="cust-auth-switch">
                  {isSignup ? "Already have an account? " : "Don't have an account? "}
                  <button type="button" onClick={() => switchMode(isSignup ? "signin" : "signup")}>{isSignup ? "Login" : "Create Account"} <ChevronRight size={13} /></button>
                </p>
              </div>
            ) : (
              <div className="cust-auth-card cust-auth-glass">
                <span className="cust-auth-card-glow" aria-hidden="true" />
                <button type="button" className="cust-auth-back" onClick={backToForm}><ChevronRight size={14} /> Back to sign in</button>
                <div className="cust-auth-verify-head">
                  <span className="cust-auth-verify-icon"><Mail size={22} /></span>
                  <h1>Confirm your email</h1>
                  <p>We emailed a secure 6-digit code to <strong>{verifyEmail}</strong>. Enter it below to activate your account and open your portal.</p>
                </div>
                <div className="cust-auth-otp" onPaste={onCodePaste}>
                  {code.map((digit, index) => (
                    <input
                      key={index}
                      ref={element => { codeRefs.current[index] = element; }}
                      value={digit}
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      maxLength={1}
                      aria-label={`Verification code digit ${index + 1} of ${CODE_LENGTH}`}
                      onChange={event => onCodeChange(index, event.target.value)}
                      onKeyDown={event => onCodeKeyDown(index, event)}
                    />
                  ))}
                </div>
                {error && <div className="auth-error" role="alert" aria-live="assertive"><CircleHelp size={14} />{error}</div>}
                {info && <div className="test-notice" role="status"><CheckCircle2 size={14} />{info}</div>}
                <button className="auth-primary cust-auth-submit" disabled={busy || !codeComplete} aria-busy={busy} onClick={verify}>{busy ? "Confirming…" : "Confirm and continue"} <ChevronRight size={16} /></button>
                <div className="cust-auth-resend-row">
                  <span>Didn't receive the code?</span>
                  <button type="button" className="cust-auth-link" disabled={cooldown > 0 || resending} onClick={resend}>{cooldown > 0 ? `Resend in ${cooldown}s` : resending ? "Sending…" : "Resend code"}</button>
                </div>
                <div className="cust-auth-secure-row"><ShieldCheck size={14} /><span>Codes expire in 15 minutes. Never share this code with anyone — our team will never ask you for it.</span></div>
              </div>
            )}
            {budgetNote && <p className="cust-auth-foot">{budgetNote}</p>}
            <p className="cust-auth-foot">Protected by device-aware sessions and server-side verification. Arbitrade will never email you asking for your password or your one-time code.</p>
          </section>
        </section>
      </div>

      {/* Live market ticker: real provider values proxied same-origin, scrolling
       * continuously across the foot of the page. */}
      <footer className="cust-auth-ticker" aria-label="Live market prices">
        <div className="cust-auth-ticker-head">
          <Activity size={14} />
          <span>Live Markets</span>
        </div>
        <div className="cust-auth-ticker-viewport">
          {tickerRows.length > 0 ? (
            <div className="cust-auth-ticker-track">
              {[0, 1].map(pass => (
                <ul className="cust-auth-ticker-group" key={pass} aria-hidden={pass === 1}>
                  {tickerRows.map(row => (
                    <li key={`${pass}-${row.symbol}`} className={`cust-auth-tick is-${row.direction}`}>
                      <span className="cust-auth-tick-symbol">{row.symbol}</span>
                      <span className="cust-auth-tick-price">{formatTickerPrice(row)}</span>
                      <span className="cust-auth-tick-change">
                        {row.direction === "down" ? <TrendingDown size={12} /> : <TrendingUp size={12} />}
                        {formatTickerChange(row.changePercent)}
                      </span>
                    </li>
                  ))}
                </ul>
              ))}
            </div>
          ) : (
            <span className="cust-auth-ticker-idle">{ticker.isError ? "Market data is temporarily unavailable." : "Connecting to live markets…"}</span>
          )}
        </div>
      </footer>

      {/* Full Terms & Conditions document, opened from the Create Account form so
       * the customer can read the exact agreement they accept at registration. */}
      {showTerms && (
        <div className="cust-auth-terms-overlay" role="dialog" aria-modal="true" aria-label="Terms & Conditions">
          <div className="cust-auth-terms-modal">
            <div className="cust-auth-terms-head">
              <h2>{termsDoc.data?.title ?? "Terms & Conditions"}</h2>
              {termsDoc.data && <span className="cust-auth-terms-version">Version {termsDoc.data.version}</span>}
              <button type="button" className="cust-auth-terms-close" onClick={() => setShowTerms(false)} aria-label="Close Terms & Conditions"><X size={18} /></button>
            </div>
            {termsDoc.isLoading && <p className="cust-auth-terms-state">Loading the Terms &amp; Conditions…</p>}
            {termsDoc.isError && <p className="cust-auth-terms-state" role="alert">We could not load the Terms &amp; Conditions just now. Please try again.</p>}
            {termsDoc.data && (
              <>
                <div className="terms-gate-scroll cust-auth-terms-scroll" tabIndex={0} role="region" aria-label="Terms and Conditions text">
                  <p className="terms-gate-intro">{termsDoc.data.intro}</p>
                  {termsDoc.data.sections.map((section, index) => (
                    <article className="terms-gate-section" key={`${section.heading}-${index}`}>
                      <h2>{section.heading}</h2>
                      {section.body.split(/\n{2,}/).map((text, partIndex) => text.trim() ? <p key={partIndex}>{text.trim()}</p> : null)}
                    </article>
                  ))}
                </div>
                <div className="cust-auth-terms-actions">
                  <button type="button" className="auth-primary cust-auth-terms-agree" onClick={() => { setAcceptedTerms(true); setShowTerms(false); setError(""); }}>I have read and agree</button>
                  <button type="button" className="cust-auth-consent-link" onClick={() => setShowTerms(false)}>Close</button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </main>
  );
}
