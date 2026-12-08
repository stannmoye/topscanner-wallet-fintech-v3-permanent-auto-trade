import { useEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent } from "react";
import { Activity, BadgeCheck, CheckCircle2, ChevronRight, CircleHelp, Eye, EyeOff, Fingerprint, KeyRound, Lock, Mail, ShieldCheck, Sparkles, TrendingDown, TrendingUp, UserRound } from "lucide-react";
import { collectDeviceDescriptor } from "@/lib/device-identity";
import { EmailRecoveryPanel } from "@/components/EmailRecoveryPanel";
import { LanguageGlobeMenu } from "@/components/LanguageGlobeMenu";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const CODE_LENGTH = 6;

type Mode = "signup" | "signin";
type Step = "form" | "verify";

/**
 * Illustrative market rows for the sign-in backdrop. They are decorative only —
 * the panel is labelled "simulated" and never presented as live pricing or as
 * evidence of an executed result.
 */
const MARKET_ROWS = [
  { symbol: "BTC/USD", price: "67,412.80", change: "+1.24%", up: true, points: "0,25 14,20 28,23 42,13 56,16 70,7 84,11 100,3" },
  { symbol: "ETH/USD", price: "3,184.12", change: "+0.68%", up: true, points: "0,21 14,24 28,17 42,19 56,11 70,14 84,8 100,10" },
  { symbol: "EUR/USD", price: "1.0864", change: "-0.14%", up: false, points: "0,8 14,12 28,9 42,15 56,13 70,19 84,16 100,22" },
  { symbol: "XAU/USD", price: "2,384.50", change: "+0.42%", up: true, points: "0,22 14,18 28,20 42,14 56,17 70,10 84,13 100,6" },
] as const;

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

/**
 * Customer sign-in / registration entry point.
 *
 * Registration is gated by server-enforced email confirmation: a new account is
 * created with `registrationVerified = 0` and receives a secure 6-digit code by
 * email. Until the code is confirmed the account can neither sign in nor open the
 * portal — a flow deliberately different from admin-created customers, who are
 * provisioned as verified. The code is generated and validated server-side, so the
 * registration page holds no state a customer could tamper with to bypass it.
 */
export function CustomerAuthScreen({ onAuthenticated }: { onAuthenticated: () => void }) {
  const [mode, setMode] = useState<Mode>("signup");
  const [step, setStep] = useState<Step>("form");
  const [form, setForm] = useState({ firstName: "", lastName: "", email: "", password: "" });
  const [code, setCode] = useState<string[]>(() => Array.from({ length: CODE_LENGTH }, () => ""));
  const [verifyEmail, setVerifyEmail] = useState("");
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");
  const [busy, setBusy] = useState(false);
  const [resending, setResending] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const [showPassword, setShowPassword] = useState(false);
  const [showRecovery, setShowRecovery] = useState(false);
  const codeRefs = useRef<Array<HTMLInputElement | null>>([]);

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
    const normalizedEmail = form.email.trim();
    const emailIsValid = EMAIL_PATTERN.test(normalizedEmail);
    if (mode === "signup" && (!form.firstName.trim() || !form.lastName.trim() || !emailIsValid || form.password.length < 12)) {
      setError("Enter your first and last name, a valid email address, and a password of at least 12 characters.");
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
        ? { ...form, email: normalizedEmail, device: await collectDeviceDescriptor() }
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
      onAuthenticated();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to continue");
    } finally {
      setBusy(false);
    }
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

  return (
    <main className="auth-shell arb-page cust-auth">
      <div className="cust-auth-backdrop" aria-hidden="true">
        <span className="cust-auth-backdrop-grid" />
        <span className="cust-auth-orb cust-auth-orb--teal" />
        <span className="cust-auth-orb cust-auth-orb--indigo" />
        <span className="cust-auth-orb cust-auth-orb--gold" />
        <svg className="cust-auth-trace" viewBox="0 0 1200 600" preserveAspectRatio="none">
          <defs>
            <linearGradient id="custAuthTraceFill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--arb-color-accent)" stopOpacity="0.3" />
              <stop offset="100%" stopColor="var(--arb-color-accent)" stopOpacity="0" />
            </linearGradient>
          </defs>
          <path className="cust-auth-trace-area" d="M0,470 L120,452 L240,462 L360,418 L480,436 L600,392 L720,404 L840,352 L960,372 L1080,318 L1200,336 L1200,600 L0,600 Z" fill="url(#custAuthTraceFill)" />
          <path className="cust-auth-trace-line" d="M0,470 L120,452 L240,462 L360,418 L480,436 L600,392 L720,404 L840,352 L960,372 L1080,318 L1200,336" />
        </svg>
        <span className="cust-auth-scanline" />
      </div>

      <div className="cust-auth-frame">
        <aside className="cust-auth-brand">
          <div className="cust-auth-brand-top">
            <div className="cust-auth-brand-logo"><img src="/arbitrade-mark.svg" alt="" /><span>arbitrade</span></div>
            <span className="cust-auth-brand-chip"><ShieldCheck size={13} /> Bank-grade security</span>
          </div>
          <div className="cust-auth-brand-copy">
            <h2>Trade, earn and grow with confidence.</h2>
            <p>One secure workspace for your deposits, withdrawals, mining earnings, packages and tender activity — protected end to end and confirmed by email at every sensitive step.</p>
          </div>

          <div className="cust-auth-market" aria-hidden="true">
            <div className="cust-auth-market-head">
              <Activity size={13} />
              <span>Illustrative market feed</span>
              <em>simulated</em>
            </div>
            <ul className="cust-auth-market-list">
              {MARKET_ROWS.map(row => (
                <li key={row.symbol} className={`cust-auth-market-row ${row.up ? "is-up" : "is-down"}`}>
                  <span className="cust-auth-market-symbol">{row.symbol}</span>
                  <svg className="cust-auth-spark" viewBox="0 0 100 28" preserveAspectRatio="none">
                    <polyline points={row.points} />
                  </svg>
                  <span className="cust-auth-market-price">{row.price}</span>
                  <span className="cust-auth-market-change">{row.up ? <TrendingUp size={12} /> : <TrendingDown size={12} />}{row.change}</span>
                </li>
              ))}
            </ul>
          </div>

          <ul className="cust-auth-benefits">
            <li><Fingerprint size={16} /><div><strong>Verified access</strong><span>New accounts are confirmed with a secure 6-digit code before the portal unlocks.</span></div></li>
            <li><Sparkles size={16} /><div><strong>Live account alerts</strong><span>Deposits, withdrawals, KYC and earnings are emailed to you automatically.</span></div></li>
            <li><Lock size={16} /><div><strong>Protected sessions</strong><span>Device-aware sign-in and encrypted, server-managed sessions.</span></div></li>
          </ul>
          <div className="cust-auth-trust">
            <span><Lock size={13} /> 256-bit encrypted</span>
            <span><BadgeCheck size={13} /> KYC verified</span>
            <span><BellDot /> Live alerts</span>
          </div>
        </aside>

        <section className="cust-auth-form-panel">
          <div className="cust-auth-lang-bar"><LanguageGlobeMenu variant="auth" /></div>
          {step === "form" ? (
            <div className="cust-auth-card cust-auth-glass">
              <div className="auth-logo"><img src="/arbitrade-mark.svg" alt="Arbitrade" /><span>arbitrade</span></div>
              <div className="cust-auth-heading">
                <div className="auth-kicker"><span className="pulse" /> Secure customer access</div>
                <h1>{mode === "signup" ? "Create your customer account" : "Welcome back"}</h1>
                <p className="auth-subtitle">Use your Arbitrade customer email and password. Sign-in is handled securely by our server session and email-confirmed at sensitive steps.</p>
              </div>
              <div className="auth-tabs">
                <button type="button" className={mode === "signup" ? "active" : ""} aria-pressed={mode === "signup"} onClick={() => switchMode("signup")}>Register</button>
                <button type="button" className={mode === "signin" ? "active" : ""} aria-pressed={mode === "signin"} onClick={() => switchMode("signin")}>Sign in</button>
              </div>

              {mode === "signup" && (
                <div className="auth-form-grid">
                  <label><span>First name</span><div className="input-with-icon"><UserRound size={14} /><input value={form.firstName} onChange={event => update("firstName", event.target.value)} autoComplete="given-name" required aria-invalid={Boolean(error && mode === "signup" && !form.firstName.trim())} /></div></label>
                  <label><span>Last name</span><div className="input-with-icon"><UserRound size={14} /><input value={form.lastName} onChange={event => update("lastName", event.target.value)} autoComplete="family-name" required aria-invalid={Boolean(error && mode === "signup" && !form.lastName.trim())} /></div></label>
                </div>
              )}

              <label className="auth-email-label"><span>Email address</span><div className="input-with-icon"><Mail size={15} /><input type="email" value={form.email} onChange={event => update("email", event.target.value)} autoComplete="email" required aria-invalid={Boolean(error && !EMAIL_PATTERN.test(form.email.trim()))} /></div></label>
              <label className="auth-email-label"><span>Password</span><div className="input-with-icon"><KeyRound size={15} /><input type={showPassword ? "text" : "password"} value={form.password} onChange={event => update("password", event.target.value)} autoComplete={mode === "signup" ? "new-password" : "current-password"} required minLength={mode === "signup" ? 12 : 1} aria-invalid={Boolean(error && (!form.password || (mode === "signup" && form.password.length < 12)))} /><button type="button" className="input-action" onClick={() => setShowPassword(value => !value)} aria-label={showPassword ? "Hide password" : "Show password"} aria-pressed={showPassword}>{showPassword ? <EyeOff size={14} /> : <Eye size={14} />}</button></div></label>

              {mode === "signup" && (
                <div className="cust-auth-strength" data-score={strengthScore} aria-live="polite">
                  <div className="cust-auth-strength-track" aria-hidden="true">
                    {[0, 1, 2, 3].map(index => <span key={index} className={`cust-auth-strength-seg${index < strengthScore ? " is-on" : ""}`} />)}
                  </div>
                  <span className="cust-auth-strength-label">Password strength: <strong>{STRENGTH_LABELS[strengthScore]}</strong></span>
                </div>
              )}

              {error && <div id="customer-auth-error" className="auth-error" role="alert" aria-live="assertive"><CircleHelp size={14} />{error}</div>}
              <button className="auth-primary" disabled={busy} aria-busy={busy} aria-describedby={error ? "customer-auth-error" : undefined} onClick={submit}>{busy ? "Working…" : mode === "signup" ? "Register customer account" : "Sign in to customer portal"} <ChevronRight size={16} /></button>

              {mode === "signin" && <><button type="button" className="secondary-button" onClick={() => setShowRecovery(true)}>Forgot password?</button>{showRecovery && <EmailRecoveryPanel defaultEmail={form.email} onClose={() => setShowRecovery(false)} />}</>}

              <div className="auth-feature-strip">
                <div><ShieldCheck size={14} /><span>Secure session</span></div>
                <div><KeyRound size={14} /><span>Password protected</span></div>
                <div><BadgeCheck size={14} /><span>Email confirmed</span></div>
              </div>
              <div className="auth-demo-note">New accounts receive the administrator-configured welcome credit. It supports eligible allocations and is not withdrawable.</div>
            </div>
          ) : (
            <div className="cust-auth-card cust-auth-glass">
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
              <button className="auth-primary" disabled={busy || !codeComplete} aria-busy={busy} onClick={verify}>{busy ? "Confirming…" : "Confirm and continue"} <ChevronRight size={16} /></button>
              <div className="cust-auth-resend-row">
                <span>Didn't receive the code?</span>
                <button type="button" className="cust-auth-link" disabled={cooldown > 0 || resending} onClick={resend}>{cooldown > 0 ? `Resend in ${cooldown}s` : resending ? "Sending…" : "Resend code"}</button>
              </div>
              <div className="cust-auth-secure-row"><ShieldCheck size={14} /><span>Codes expire in 15 minutes. Never share this code with anyone — our team will never ask you for it.</span></div>
            </div>
          )}
          <p className="cust-auth-foot">Protected by device-aware sessions and server-side verification. Arbitrade will never email you asking for your password or your one-time code.</p>
        </section>
      </div>
    </main>
  );
}

/** Small inline bell glyph used in the trust row without adding another import. */
function BellDot() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" />
      <path d="M13.73 21a2 2 0 0 1-3.46 0" />
    </svg>
  );
}
