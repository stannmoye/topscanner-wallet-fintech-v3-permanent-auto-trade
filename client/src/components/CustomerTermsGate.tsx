/**
 * First-login Terms & Conditions gate.
 *
 * Sits between the authenticated session and the customer workspace. It reads
 * the administrator-authored Terms document and, when the signed-in customer
 * has not yet accepted the live version, replaces the portal with a full-page
 * agreement. The customer must choose "Yes, I agree" and press accept before
 * the portal opens; a "No" is recorded as a decline and never unlocks it.
 *
 * Once accepted, the flag returned by `customerTerms.status` is refreshed and
 * the workspace renders normally — so the gate appears on the first login only
 * and never again for the same version.
 */

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { BadgeCheck, Check, CircleHelp, FileText, Loader2, Lock, LogOut, RefreshCw, ScrollText, ShieldCheck, X } from "lucide-react";
import { trpc } from "@/lib/trpc";
import type { CustomerTermsContent } from "@shared/customer-terms";

/** Split a section body into paragraphs on blank lines. */
function paragraphs(body: string): string[] {
  return body
    .split(/\n{2,}/)
    .map(part => part.trim())
    .filter(Boolean);
}

function TermsLoading() {
  return (
    <div className="terms-gate terms-gate--loading" role="status" aria-live="polite">
      <div className="terms-gate-loading-card">
        <span className="terms-gate-loading-icon"><Loader2 size={26} className="terms-spin" /></span>
        <h1>Preparing your agreement</h1>
        <p>Loading the Terms &amp; Conditions you need to review before your portal opens.</p>
      </div>
    </div>
  );
}

function TermsDocument({ content }: { content: CustomerTermsContent }) {
  const utils = trpc.useUtils();
  const [choice, setChoice] = useState<"yes" | "no" | null>(null);
  const [error, setError] = useState("");
  const [reviewed, setReviewed] = useState(false);
  const [progress, setProgress] = useState(0);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const accept = trpc.customerTerms.accept.useMutation({
    onSuccess: async () => {
      await utils.customerTerms.status.invalidate();
    },
    onError: caught => setError(caught instanceof Error ? caught.message : "We could not record your acceptance. Please try again."),
  });
  const logout = trpc.auth.logout.useMutation({
    onSuccess: () => window.location.replace("/customer"),
    onError: () => window.location.replace("/customer"),
  });

  const onScroll = useCallback(() => {
    const node = scrollRef.current;
    if (!node) return;
    const max = node.scrollHeight - node.clientHeight;
    setProgress(max > 0 ? Math.min(1, Math.max(0, node.scrollTop / max)) : 1);
    if (node.scrollTop + node.clientHeight >= node.scrollHeight - 24) setReviewed(true);
  }, []);

  useEffect(() => {
    const node = scrollRef.current;
    if (node && node.scrollHeight <= node.clientHeight + 24) {
      setReviewed(true);
      setProgress(1);
    }
  }, [content]);

  const updatedLabel = content.updatedAt ? new Date(content.updatedAt).toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" }) : null;

  const submit = () => {
    setError("");
    if (choice !== "yes") {
      setError("Please select “Yes, I agree” to continue, or sign out.");
      return;
    }
    accept.mutate({ version: content.version, accepted: true });
  };

  const decline = () => {
    setError("");
    if (choice !== "no") {
      setError("Please select “No, I do not agree” first.");
      return;
    }
    accept.mutate({ version: content.version, accepted: false });
  };

  const declined = accept.isSuccess && accept.data?.accepted === false;

  return (
    <div className="terms-gate">
      <div className="terms-gate-frame">
        <aside className="terms-gate-brand" aria-hidden="true">
          <span className="terms-gate-brand-glow" />
          <div className="terms-gate-brand-top">
            <div className="terms-gate-brand-logo"><img src="/arbitrade-mark.svg" alt="" /><span>arbitrade</span></div>
            <span className="terms-gate-brand-chip"><ShieldCheck size={13} /> Customer agreement</span>
          </div>
          <div className="terms-gate-brand-copy">
            <h2>One agreement. Clear terms. Before you trade.</h2>
            <p>Every Arbitrade customer reviews and accepts these Terms &amp; Conditions the first time they sign in, so the rules that protect your account, your data and your money are explicit from the start.</p>
          </div>
          <ul className="terms-gate-benefits">
            <li><ScrollText size={16} /><div><strong>Read at your pace</strong><span>The full agreement is on this page — scroll to review every section.</span></div></li>
            <li><FileText size={16} /><div><strong>Version controlled</strong><span>Your acceptance is recorded against this version: {content.version}.</span></div></li>
            <li><Lock size={16} /><div><strong>You are in control</strong><span>Nothing opens until you actively agree. You may sign out at any time.</span></div></li>
          </ul>
          <div className="terms-gate-trust">
            <span><BadgeCheck size={13} /> Recorded to your account</span>
            <span><ShieldCheck size={13} /> Auditable</span>
          </div>
        </aside>

        <section className="terms-gate-panel">
          <header className="terms-gate-head">
            <div className="terms-gate-eyebrow"><ScrollText size={14} /> {content.eyebrow}</div>
            <h1>{content.title}</h1>
            <p className="terms-gate-subtitle">{content.subtitle}</p>
            <div className="terms-gate-meta">
              <span className="terms-gate-version">Version {content.version}</span>
              {updatedLabel && <span className="terms-gate-updated">Updated {updatedLabel}</span>}
              <span className={`terms-gate-review${reviewed ? " is-done" : ""}`}>{reviewed ? <><Check size={12} /> Reviewed</> : "Scroll to review"}</span>
            </div>
          </header>

          <div className="terms-gate-scroll" ref={scrollRef} onScroll={onScroll} tabIndex={0} role="region" aria-label="Terms and Conditions text">
            <p className="terms-gate-intro">{content.intro}</p>
            {content.sections.map((section, index) => (
              <article className="terms-gate-section" key={`${section.heading}-${index}`}>
                <h2>{section.heading}</h2>
                {paragraphs(section.body).map((text, partIndex) => <p key={partIndex}>{text}</p>)}
              </article>
            ))}
          </div>

          <div className="terms-gate-consent terms-gate-dock">
            <div className="terms-gate-progress" aria-hidden="true"><span className="terms-gate-progress-fill" style={{ width: `${Math.round(progress * 100)}%` }} /></div>
            <p className="terms-gate-question">{content.acceptanceQuestion}</p>
            <div className="terms-gate-options" role="radiogroup" aria-label={content.acceptanceQuestion}>
              <button
                type="button"
                role="radio"
                aria-checked={choice === "yes"}
                className={`terms-gate-option terms-gate-option--yes${choice === "yes" ? " is-selected" : ""}`}
                onClick={() => { setChoice("yes"); setError(""); }}
              >
                <span className="terms-gate-option-tick" aria-hidden="true">{choice === "yes" ? <Check size={16} /> : null}</span>
                <span className="terms-gate-option-body"><strong>{content.yesLabel}</strong><small>Unlock my customer portal</small></span>
              </button>
              <button
                type="button"
                role="radio"
                aria-checked={choice === "no"}
                className={`terms-gate-option terms-gate-option--no${choice === "no" ? " is-selected" : ""}`}
                onClick={() => { setChoice("no"); setError(""); }}
              >
                <span className="terms-gate-option-tick" aria-hidden="true">{choice === "no" ? <X size={16} /> : null}</span>
                <span className="terms-gate-option-body"><strong>{content.noLabel}</strong><small>Do not open my portal</small></span>
              </button>
            </div>

            {declined && (
              <div className="terms-gate-declined" role="alert">
                <CircleHelp size={16} />
                <div><strong>{content.declineTitle}</strong><p>{content.declineMessage}</p></div>
              </div>
            )}
            {error && !declined && <div className="terms-gate-error" role="alert"><CircleHelp size={14} />{error}</div>}

            <div className="terms-gate-actions">
              <button
                type="button"
                className="terms-gate-accept"
                disabled={choice !== "yes" || accept.isPending}
                aria-busy={accept.isPending}
                onClick={submit}
              >
                {accept.isPending ? <><Loader2 size={16} className="terms-spin" /> Recording…</> : <><ShieldCheck size={16} /> {content.acceptButtonLabel}</>}
              </button>
              <button type="button" className="terms-gate-decline" disabled={choice !== "no" || accept.isPending} onClick={decline}>
                Record my choice not to agree
              </button>
              <button type="button" className="terms-gate-signout" disabled={logout.isPending} onClick={() => logout.mutate()}>
                {logout.isPending ? "Signing out…" : "Sign out instead"}
              </button>
            </div>

            <p className="terms-gate-footnote"><Lock size={13} /> {content.footnote}</p>
          </div>
        </section>
      </div>
    </div>
  );
}

function TermsUnavailable({ retrying, onRetry, onSignOut, signingOut }: {
  retrying: boolean;
  onRetry: () => void;
  onSignOut: () => void;
  signingOut: boolean;
}) {
  return (
    <div className="terms-gate terms-gate--loading" role="alert" aria-live="assertive">
      <div className="terms-gate-loading-card">
        <span className="terms-gate-loading-icon"><Lock size={26} /></span>
        <h1>We could not confirm your agreement</h1>
        <p>
          For your security your portal stays locked until we can verify whether you have accepted the current
          Terms &amp; Conditions. Please retry, or sign out and try again shortly.
        </p>
        <div className="terms-gate-actions">
          <button type="button" className="terms-gate-accept" disabled={retrying} aria-busy={retrying} onClick={onRetry}>
            {retrying ? <><Loader2 size={16} className="terms-spin" /> Checking…</> : <><RefreshCw size={16} /> Retry</>}
          </button>
          <button type="button" className="terms-gate-signout" disabled={signingOut} onClick={onSignOut}>
            {signingOut ? "Signing out…" : <><LogOut size={13} /> Sign out instead</>}
          </button>
        </div>
      </div>
    </div>
  );
}

export function CustomerTermsGate({ children }: { children: ReactNode }) {
  const status = trpc.customerTerms.status.useQuery(undefined, { retry: false, refetchOnWindowFocus: false });
  const logout = trpc.auth.logout.useMutation({
    onSuccess: () => window.location.replace("/customer"),
    onError: () => window.location.replace("/customer"),
  });

  if (status.isLoading) return <TermsLoading />;
  // Fail CLOSED: the portal must never open before the recorded acceptance can
  // be verified. An unreadable gate shows a locked retry screen instead of the
  // workspace, so a transient error can no longer flash or grant the portal.
  if (status.isError || !status.data) {
    return (
      <TermsUnavailable
        retrying={status.isFetching}
        signingOut={logout.isPending}
        onRetry={() => void status.refetch()}
        onSignOut={() => logout.mutate()}
      />
    );
  }
  if (status.data.accepted) return <>{children}</>;

  return <TermsDocument content={status.data.content} />;
}

export default CustomerTermsGate;
