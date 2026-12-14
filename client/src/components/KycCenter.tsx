import { useEffect, useMemo, useState } from "react";
import { AlertCircle, ArrowRight, BadgeCheck, Check, CheckCircle2, ChevronRight, Clock3, FileCheck2, Fingerprint, Info, LockKeyhole, MapPin, Phone, RefreshCw, ShieldAlert, ShieldCheck, Smartphone, Sparkles, UserRound } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { visibilityAwareRefetchInterval } from "../visibility-aware-polling";
import { FaceCaptureGuide } from "./kyc/FaceCaptureGuide";
import { DocumentCapture } from "./kyc/DocumentCapture";
import "../customer-kyc.css";

const STAGES = ["EMAIL", "PHONE", "ADDRESS", "IDENTITY_DOCUMENT", "FACE_LIVENESS"] as const;
type StageCode = typeof STAGES[number];
const labels: Record<string, string> = { EMAIL: "Email", PHONE: "Phone", ADDRESS: "Address", IDENTITY_DOCUMENT: "Identity document", FACE_LIVENESS: "Live face & liveness" };
const descriptions: Record<string, string> = { EMAIL: "Confirm you control the email on your WiseBond account.", PHONE: "Add a verified recovery channel and protect sensitive actions.", ADDRESS: "Tell us where you live so we can establish residency.", IDENTITY_DOCUMENT: "Capture a government-issued document for identity review.", FACE_LIVENESS: "Complete a short live challenge to compare you with your document." };
const icons: Record<string, typeof CheckCircle2> = { EMAIL: Smartphone, PHONE: Phone, ADDRESS: MapPin, IDENTITY_DOCUMENT: FileCheck2, FACE_LIVENESS: Fingerprint };
// Compact labels for the horizontal progress stepper (the full labels above are
// too long for the stepper nodes). The terminal "Approved" node is always shown.
const stepperLabels: Record<string, string> = { EMAIL: "Email", PHONE: "Phone", ADDRESS: "Address", IDENTITY_DOCUMENT: "Documents", FACE_LIVENESS: "Review" };

function stageState(state?: string) {
  if (state === "VERIFIED") return { label: "Complete", tone: "complete", icon: <Check size={12} /> };
  if (state === "REVIEW_REQUIRED") return { label: "Needs attention", tone: "attention", icon: <AlertCircle size={12} /> };
  if (["IN_PROGRESS", "PROCESSING"].includes(state || "")) return { label: "In progress", tone: "progress", icon: <Clock3 size={12} /> };
  if (state === "FAILED" || state === "RETRY_AVAILABLE") return { label: "Retry required", tone: "attention", icon: <RefreshCw size={12} /> };
  return { label: "Pending", tone: "pending", icon: <ChevronRight size={12} /> };
}

export function CustomerKycCenter() {
  const q = trpc.customer.kycCenter.useQuery(undefined, { refetchInterval: (query) => visibilityAwareRefetchInterval(5000, query.state.fetchFailureCount) });
  const start = trpc.customer.kycStartStage.useMutation();
  const consent = trpc.customer.kycConsent.useMutation();
  const email = trpc.customer.kycIssueEmail.useMutation();
  const verifyEmail = trpc.customer.kycVerifyEmail.useMutation();
  const phone = trpc.customer.kycIssuePhone.useMutation();
  const verifyPhone = trpc.customer.kycVerifyPhone.useMutation();
  const address = trpc.customer.kycSubmitAddress.useMutation();
  const [selected, setSelected] = useState<StageCode>("EMAIL");
  const [faceSession, setFaceSession] = useState("");
  useEffect(() => { const token = new URLSearchParams(window.location.search).get("kyc_token"); if (token && !verifyEmail.isPending) verifyEmail.mutate({ token }, { onSuccess: () => { window.history.replaceState({}, "", "/customer"); void q.refetch(); } }); }, []);
  const [token, setToken] = useState("");
  const [otp, setOtp] = useState("");
  const [phoneValue, setPhoneValue] = useState("");
  const [message, setMessage] = useState("");
  const [consented, setConsented] = useState(false);
  const [form, setForm] = useState({ countryCode: "GB", city: "", addressLine: "", postalCode: "", documentType: "PASSPORT", documentNumber: "" });
  const data = q.data;
  const stageList = useMemo(() => (data?.stages || []) as any[], [data]);
  const current = stageList.find((x) => x.stageCode === selected);
  const hasConsent = Boolean(data?.consent) || consented;
  const completed = stageList.filter((s) => s.state === "VERIFIED").length;
  const attention = stageList.filter((s) => ["REVIEW_REQUIRED", "FAILED", "RETRY_AVAILABLE"].includes(s.state)).length;
  const rawRequiredIndex = stageList.findIndex((s) => s.state !== "VERIFIED");
  const allComplete = rawRequiredIndex === -1 && stageList.length > 0;
  const currentRequiredIndex = Math.max(0, rawRequiredIndex);
  const currentRequired = allComplete ? stageList[stageList.length - 1] : stageList[currentRequiredIndex];
  const nextStage = allComplete ? "FACE_LIVENESS" : (currentRequired?.stageCode || "EMAIL");
  const progress = Math.round((completed / STAGES.length) * 100);
  const isLocked = (index: number, state: string) => index > currentRequiredIndex && state !== "VERIFIED";
  useEffect(() => {
    const selectedIndex = stageList.findIndex((s) => s.stageCode === selected);
    if (selectedIndex > currentRequiredIndex && current?.state !== "VERIFIED") setSelected((currentRequired?.stageCode || "EMAIL") as StageCode);
  }, [stageList, selected, currentRequiredIndex, current?.state, currentRequired?.stageCode]);

  const begin = async () => {
    setMessage("");
    try {
      const result = await start.mutateAsync({ stage: selected, idempotencyKey: `${selected}-${Date.now()}`, deviceMetadata: { userAgent: navigator.userAgent, platform: navigator.platform } });
      if (selected === "EMAIL") { const x = await email.mutateAsync(); setMessage(x.developmentToken ? `Verification token: ${x.developmentToken}` : "Verification email sent. Check your inbox."); }
      if (selected === "PHONE") { const x = await phone.mutateAsync({ phone: phoneValue }); setMessage(x.developmentOtp ? `Verification code: ${x.developmentOtp}` : "SMS code sent. Enter it below."); }
      if (selected === "FACE_LIVENESS") { setFaceSession(result.sessionId); setMessage("Live challenge ready. Follow the on-screen prompts."); }
      q.refetch();
    } catch (e) { setMessage(e instanceof Error ? e.message : "Unable to start verification"); }
  };
  const submitAddress = async () => { try { await address.mutateAsync({ ...form, method: "DECLARATION" }); setMessage("Address submitted. It is now in the compliance review queue."); q.refetch(); } catch (e) { setMessage(e instanceof Error ? e.message : "Address submission failed"); } };
  const selectNext = () => setSelected(nextStage as StageCode);

  return <div className="kyc-workspace arb-page portal-page">
    <section className="kyc-hero-card">
      <div className="kyc-hero-glow" />
      <div className="kyc-hero-copy"><div className="kyc-overline"><span className="kyc-live-dot" /> WiseBond Trust Layer</div><h1>Build your verified identity.</h1><p>One guided journey. Clear decisions. Your data stays protected while we unlock the right level of access for your account.</p><div className="kyc-current-step-note"><span className="kyc-current-step-number">{currentRequiredIndex + 1}</span><div><b>Current required stage</b><span>{allComplete ? "All verification stages complete" : `${currentRequired?.name || labels[nextStage]} · complete this before the next stage unlocks`}</span></div></div><div className="kyc-hero-actions"><button className="kyc-primary-action" onClick={selectNext}><Sparkles size={16} /> Continue verification <ArrowRight size={15} /></button><span className="kyc-secure-note"><LockKeyhole size={13} /> Encrypted · reviewable · auditable</span></div></div>
      <div className="kyc-progress-orb"><div className="kyc-progress-ring" style={{ "--progress": `${progress * 3.6}deg` } as React.CSSProperties}><div><strong>{progress}%</strong><span>verified</span></div></div><small>Level {data?.profile?.currentLevel || "L0"}</small></div>
    </section>

    <nav className="kyc-stepper" aria-label="Verification progress">
      <ol className="kyc-stepper-list">
        {stageList.map((s, index) => { const status = stageState(s.state); const isCurrent = !allComplete && s.stageCode === (currentRequired?.stageCode || "EMAIL"); return <li key={s.stageCode} className={`kyc-stepper-step ${status.tone} ${isCurrent ? "is-current" : ""}`} aria-current={isCurrent ? "step" : undefined}><span className="kyc-stepper-dot">{s.state === "VERIFIED" ? <Check size={13} /> : index + 1}</span><span className="kyc-stepper-copy"><b>{stepperLabels[s.stageCode] || s.name || s.stageCode}</b><small>{status.label}</small></span></li>; })}
        <li className={`kyc-stepper-step terminal ${allComplete ? "complete is-current" : "pending"}`} aria-current={allComplete ? "step" : undefined}><span className="kyc-stepper-dot">{allComplete ? <BadgeCheck size={14} /> : <LockKeyhole size={12} />}</span><span className="kyc-stepper-copy"><b>Approved</b><small>{allComplete ? "All stages verified" : "Locked"}</small></span></li>
      </ol>
    </nav>

    <div className="kyc-insight-grid"><div className="kyc-insight-card"><span className="kyc-insight-icon mint"><BadgeCheck size={16} /></span><div><b>{completed} of {STAGES.length}</b><span>stages completed</span></div></div><div className="kyc-insight-card"><span className="kyc-insight-icon amber"><AlertCircle size={16} /></span><div><b>{attention ? `${attention} needs attention` : "No urgent actions"}</b><span>priority signal</span></div></div><div className="kyc-insight-card"><span className="kyc-insight-icon blue"><ShieldCheck size={16} /></span><div><b>{data?.profile?.overallStatus || "Loading"}</b><span>account decision state</span></div></div><div className="kyc-insight-card"><span className="kyc-insight-icon violet"><LockKeyhole size={16} /></span><div><b>Protected</b><span>data handling mode</span></div></div></div>

    <div className="kyc-layout"><aside className="kyc-journey-panel"><div className="kyc-panel-heading"><div><div className="kyc-overline">Your journey</div><h2>Verification map</h2></div><button className="kyc-refresh" onClick={() => q.refetch()} title="Refresh status" aria-label="Refresh verification status"><RefreshCw size={15} aria-hidden="true" /></button></div><div className="kyc-journey-line" />{stageList.map((s, index) => { const I = icons[s.stageCode] || UserRound; const status = stageState(s.state); const locked = isLocked(index, s.state); return <button key={s.stageCode} type="button" aria-disabled={locked} className={`kyc-journey-step ${selected === s.stageCode ? "active" : ""} ${status.tone} ${locked ? "locked" : ""}`} onClick={() => { if (!locked) setSelected(s.stageCode as StageCode); }}><span className="kyc-step-number">{s.state === "VERIFIED" ? <Check size={13} /> : locked ? <LockKeyhole size={11} /> : index + 1}</span><span className="kyc-step-icon"><I size={16} /></span><span className="kyc-step-copy"><b>{s.name || labels[s.stageCode]}</b><small>{locked ? `Locked · complete ${currentRequired?.name || "previous stage"} first` : status.label}</small></span>{locked ? <LockKeyhole size={13} className="kyc-lock-icon" /> : <ChevronRight size={15} className="kyc-step-chevron" />}</button>; })}<div className="kyc-privacy-card"><ShieldCheck size={16} /><div><b>Your privacy is part of the flow</b><span>Only the minimum data needed for a decision is collected. Every decision is logged.</span></div></div></aside>

      <main className="kyc-detail-panel"><div className="kyc-detail-header"><div><div className="kyc-overline">Current required stage · {currentRequiredIndex + 1} of {STAGES.length}</div><h2>{labels[selected]}</h2><p>{descriptions[selected]}</p></div><span className={`kyc-state-pill ${stageState(current?.state).tone}`}>{stageState(current?.state).icon}{stageState(current?.state).label}</span></div><div className="kyc-stage-progress"><span style={{ width: `${((STAGES.indexOf(selected) + (current?.state === "VERIFIED" ? 1 : 0)) / STAGES.length) * 100}%` }} /></div>
        {selected === "IDENTITY_DOCUMENT" && !hasConsent ? <div className="kyc-consent-box"><div className="kyc-consent-icon"><LockKeyhole size={22} /></div><div><div className="kyc-overline">Before secure capture</div><h3>Give consent to verify your identity</h3><p>We use document data and, when enabled, biometric signals to evaluate your verification request. Raw captures follow the configured retention policy and access is restricted to authorized review staff.</p><label className="kyc-checkline"><input type="checkbox" checked={consented} onChange={(e) => setConsented(e.target.checked)} /><span>I consent to identity and biometric verification for this account.</span></label><button className="kyc-primary-action" disabled={!consented || consent.isPending} onClick={async () => { await consent.mutateAsync({ purpose: "Identity and biometric verification", version: "kyc-v2-consent-1" }); setMessage("Consent recorded. Secure capture is unlocked."); q.refetch(); }}>Unlock secure capture <LockKeyhole size={14} /></button></div></div> : <>
          <div className="kyc-operation-banner"><span className="kyc-operation-icon"><Info size={16} /></span><div><b>Why we ask for this</b><span>{current?.whyRequired || "This stage helps us keep your account secure and meet verification requirements."}</span></div></div>
          {current?.failureReason && <div className="kyc-rejection-reason" role="alert"><ShieldAlert size={15} /><div><b>Reviewer feedback</b><span>{current.failureReason}</span></div></div>}
          {selected === "EMAIL" && <div className="kyc-action-card"><div className="kyc-action-symbol"><Smartphone size={23} /></div><div className="kyc-action-content"><h3>Verify your email address</h3><p>We will email you a single-use verification link. Until email delivery is configured, the token is displayed here.</p><div className="kyc-inline-actions"><button className="kyc-primary-action" onClick={begin} disabled={start.isPending || email.isPending}>{current?.state === "VERIFIED" ? "Email verified" : "Send verification email"} <ArrowRight size={14} /></button><input value={token} onChange={(e) => setToken(e.target.value)} aria-label="Verification token" /><button className="kyc-secondary-action" disabled={!token || verifyEmail.isPending} onClick={async () => { await verifyEmail.mutateAsync({ token }); setMessage("Email verified. Next, protect your account with a phone number."); q.refetch(); }}>Confirm token</button></div></div></div>}
          {selected === "PHONE" && <div className="kyc-action-card"><div className="kyc-action-symbol blue"><Phone size={23} /></div><div className="kyc-action-content"><h3>Verify a phone number</h3><p>Use a number you can access. We limit attempts and resend frequency to prevent abuse.</p><div className="kyc-field-row"><label>Phone number<input value={phoneValue} onChange={(e) => setPhoneValue(e.target.value)} autoComplete="tel" /></label><button className="kyc-primary-action" onClick={begin} disabled={!phoneValue || start.isPending || phone.isPending}>Send code <ArrowRight size={14} /></button></div><div className="kyc-inline-actions"><input value={otp} onChange={(e) => setOtp(e.target.value)} aria-label="Verification code" inputMode="numeric" autoComplete="one-time-code" /><button className="kyc-secondary-action" disabled={!otp || verifyPhone.isPending} onClick={async () => { await verifyPhone.mutateAsync({ otp }); setMessage("Phone verified. Your address stage is now available."); q.refetch(); }}>Verify code</button></div></div></div>}
          {selected === "ADDRESS" && <div className="kyc-action-card"><div className="kyc-action-symbol amber"><MapPin size={23} /></div><div className="kyc-action-content"><h3>Confirm your residential address</h3><p>Use your current residential address. A declaration enters compliance review; it is not presented as automatically verified.</p><div className="kyc-form-grid"><label>Country code<input value={form.countryCode} onChange={(e) => setForm({ ...form, countryCode: e.target.value.toUpperCase() })} maxLength={8} /></label><label>City<input value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })} autoComplete="address-level2" /></label><label className="wide">Address line<input value={form.addressLine} onChange={(e) => setForm({ ...form, addressLine: e.target.value })} autoComplete="street-address" /></label><label>Postal code<input value={form.postalCode} onChange={(e) => setForm({ ...form, postalCode: e.target.value })} /></label></div><button className="kyc-primary-action" onClick={submitAddress} disabled={!form.city || !form.addressLine || address.isPending}>Submit address for review <ArrowRight size={14} /></button></div></div>}
          {selected === "IDENTITY_DOCUMENT" && <div className="kyc-action-card"><div className="kyc-action-symbol violet"><FileCheck2 size={23} /></div><div className="kyc-action-content"><h3>Capture your identity document</h3><p>Choose the document type and issuing country, then capture the document with your camera or upload a file. We read the machine-readable zone and portrait on your device, then review the consistency server-side.</p><div className="kyc-form-grid"><label>Document type<select value={form.documentType} onChange={(e) => setForm({ ...form, documentType: e.target.value })}><option>PASSPORT</option><option>NATIONAL_ID</option><option>DRIVER_LICENSE</option></select></label><label>Issuing country<input value={form.countryCode} onChange={(e) => setForm({ ...form, countryCode: e.target.value.toUpperCase() })} maxLength={3} /></label><label className="wide">Document number<input value={form.documentNumber} onChange={(e) => setForm({ ...form, documentNumber: e.target.value })} autoComplete="off" /></label></div><DocumentCapture documentType={form.documentType} countryCode={form.countryCode} documentNumber={form.documentNumber} onSubmitted={(result) => { setMessage(result.codes?.length ? `Document received with ${result.codes.length} consistency signal(s). It is queued for manual review.` : "Document received and queued for review. We will update this stage when a decision is available."); q.refetch(); }} /></div></div>}
          {selected === "FACE_LIVENESS" && <div className="kyc-action-card"><div className="kyc-action-symbol mint"><Fingerprint size={23} /></div><div className="kyc-action-content"><h3>Complete your live challenge</h3><p>Turn on your camera and follow the on-screen prompts. MediaPipe Face Landmarker checks your positioning on-device; the server makes the final liveness decision.</p>{faceSession ? <FaceCaptureGuide sessionId={faceSession} onSubmitted={(result) => { setMessage(result.outcome === "PASS" ? "Liveness verified. Your verified level has been updated." : "Liveness result recorded for review."); q.refetch(); }} /> : <div className="kyc-inline-actions"><button className="kyc-primary-action" onClick={begin} disabled={start.isPending}>Start live challenge <Fingerprint size={14} /></button></div>}</div></div>}
        </>}
        {message && <div className="kyc-feedback" role="status"><CheckCircle2 size={15} aria-hidden="true" /><span>{message}</span></div>}
        {current?.state === "VERIFIED" && <div className="kyc-success-banner"><BadgeCheck size={19} /><div><b>{labels[selected]} is complete</b><span>Great work. Continue with the next stage to increase your verified access level.</span></div><button onClick={selectNext}>Next stage <ArrowRight size={14} /></button></div>}
      </main>
    </div>
    <div className="kyc-footer-note"><ShieldAlert size={14} /><span>Verification decisions may require manual review. Never upload documents you do not own, and contact support if any account detail is incorrect.</span></div>
  </div>;
}

export function AdminKycCenter() { const dash = trpc.adminOperations.kycDashboard.useQuery(undefined, { refetchInterval: (query) => visibilityAwareRefetchInterval(5000, query.state.fetchFailureCount) }); const queue = trpc.adminOperations.kycQueue.useQuery(undefined, { refetchInterval: (query) => visibilityAwareRefetchInterval(5000, query.state.fetchFailureCount) }); const override = trpc.adminOperations.kycOverride.useMutation({ onSuccess: () => queue.refetch() }); const audit = trpc.adminOperations.kycVerifyAudit.useQuery(); const [reason, setReason] = useState(""); return <div className="portal-page arb-page"><div className="portal-page-top"><div><div className="eyebrow">KYC & Verification · administrator</div><h1>Verification operations</h1><p>All dashboard values are database-backed. Override history remains preserved and auditable.</p></div><span className="admin-live-chip"><span className="pulse" /> Audit chain {audit.data?.valid ? "valid" : "checking"}</span></div><div className="admin-kpi-grid">{[["Total", dash.data?.total], ["In progress", dash.data?.inProgress], ["Verified", dash.data?.verified], ["Manual review", dash.data?.manualReview], ["High risk", dash.data?.highRisk]].map(([label, value]) => <div key={label}><span>{label}</span><strong>{value ?? "—"}</strong><b>KYC profiles</b></div>)}</div><div className="settings-card"><div className="eyebrow">Manual review queue</div>{(queue.data || []).map((item: any) => <div className="customer-table-row" key={item.id}><span><strong>{item.name || "Customer"}</strong><small>{item.email} · {item.overallStatus} · {item.riskLevel}</small></span><select defaultValue="IDENTITY_DOCUMENT" onChange={(e) => override.mutate({ profileId: item.id, stage: e.target.value as any, reason })}><option value="EMAIL">Approve email</option><option value="PHONE">Approve phone</option><option value="ADDRESS">Approve address</option><option value="IDENTITY_DOCUMENT">Approve identity</option><option value="FACE_LIVENESS">Approve face/liveness</option></select></div>)}{!queue.data?.length && <div className="empty-state">No KYC profiles have been started.</div>}<label>Override reason<input value={reason} onChange={(e) => setReason(e.target.value)} /></label></div></div>; }
