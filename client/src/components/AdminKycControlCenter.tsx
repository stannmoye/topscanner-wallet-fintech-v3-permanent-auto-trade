import { useEffect, useState } from "react";
import {
  Activity, AlertTriangle, BadgeCheck, BarChart3, Camera, Check, ChevronLeft, ChevronRight, ClipboardCheck,
  Clock3, DatabaseZap, FileCheck2, FileText, Fingerprint, Gauge, ListChecks, LockKeyhole, MailCheck,
  MapPin, Phone, Plus, Radio, RefreshCw, Save, Search, Settings2, ShieldAlert, ShieldCheck, TimerReset, Trash2, Users, Wallet,
  type LucideIcon,
} from "lucide-react";
import { trpc } from "@/lib/trpc";
import "../admin-kyc.css";
import { visibilityAwareRefetchInterval } from "../visibility-aware-polling";

const CORE_STAGES = [
  { code: "EMAIL", title: "Email verification", detail: "Confirm inbox control before collecting further information.", icon: MailCheck },
  { code: "PHONE", title: "Phone verification", detail: "Verify a controlled phone number with an expiring one-time code.", icon: Phone },
  { code: "ADDRESS", title: "Address verification", detail: "Collect residency details only in the secured customer flow; route declarations to review.", icon: MapPin },
  { code: "IDENTITY_DOCUMENT", title: "ID document verification", detail: "Use a secure capture provider and manual review; never treat metadata as proof.", icon: FileCheck2 },
] as const;

const STATUS_LABEL: Record<string, string> = {
  NOT_STARTED: "Not started", IN_PROGRESS: "In progress", PROCESSING: "Processing",
  VERIFIED: "Verified", REVIEW_REQUIRED: "In review", RETRY_AVAILABLE: "Retry required",
  FAILED: "Failed", REJECTED: "Rejected", EXPIRED: "Expired",
};
const statusClass = (value?: string) => (value || "NOT_STARTED").toLowerCase().replaceAll("_", "-");
const statusLabel = (value?: string) => STATUS_LABEL[value || "NOT_STARTED"] || value || "Not started";
const dateLabel = (value?: string | Date | null) => value ? new Date(value).toLocaleString() : "—";

type KycPolicyDraft = {
  emailExpiryMinutes: number;
  phoneExpiryMinutes: number;
  rawRetentionDays: number;
  extractedRetentionDays: number;
  resultRetentionDays: number;
  faceMatchPassThreshold: number;
  faceMatchReviewThreshold: number;
  reviewSlaHours: number;
};
const DEFAULT_POLICY: KycPolicyDraft = {
  emailExpiryMinutes: 15, phoneExpiryMinutes: 10, rawRetentionDays: 1,
  extractedRetentionDays: 365, resultRetentionDays: 2555,
  faceMatchPassThreshold: 0.82, faceMatchReviewThreshold: 0.68, reviewSlaHours: 24,
};

type Region = "overview" | "workflow" | "access" | "capture" | "governance" | "screening" | "customers" | "reviews" | "audit";
const REGIONS: Array<{ id: Region; label: string; icon: LucideIcon }> = [
  { id: "overview", label: "Overview", icon: Activity },
  { id: "workflow", label: "Workflow & settings", icon: Settings2 },
  { id: "access", label: "Access & limits", icon: Wallet },
  { id: "capture", label: "Capture & providers", icon: Camera },
  { id: "governance", label: "Stages, providers & risk", icon: ListChecks },
  { id: "screening", label: "Screening & risk", icon: ShieldAlert },
  { id: "customers", label: "Customers", icon: Users },
  { id: "reviews", label: "Review queue", icon: ClipboardCheck },
  { id: "audit", label: "Audit trail", icon: FileText },
];

/** Provider capabilities the registry can hold a strategy for. Mirrors the server list. */
const KYC_CAPABILITIES = ["email", "phone", "address", "identityDocument", "faceLiveness", "screening"] as const;

/** Canonical KYC level codes, in escalation order. Mirrors `KYC_LEVEL_CODES` on the server. */
const KYC_LEVEL_CODES = ["NONE", "L0", "L1", "L2", "L3", "L4"] as const;
const KYC_LEVEL_LABELS: Record<string, string> = {
  NONE: "Unverified (base)", L0: "Level 0", L1: "Level 1", L2: "Level 2", L3: "Level 3", L4: "Level 4",
};
const FALLBACK_CURRENCY = "*";

type LimitsDraftRow = {
  levelCode: string;
  currency: string;
  perTransactionMinor: number;
  dailyMinor: number;
  monthlyMinor: number;
  enabled: boolean;
};

type ChallengeDraftRow = { code: string; label: string; instruction: string; enabled: boolean; rank: number };
type InstructionDraftRow = { step: string; locale: string; title: string; body: string; enabled: boolean };
type StageDraftRow = { code: string; name: string; enabled: boolean; dependsOn: string };
type ProviderDraftRow = { capability: string; provider: string; priority: number; enabled: boolean };
type RiskDraftRow = { ruleCode: string; description: string; weight: number; enabled: boolean };
type ReasonDraftRow = { code: string; label: string; enabled: boolean };
type ScreeningDraftRow = { listCode: string; name: string; dateOfBirth: string; countryCode: string; source: string; enabled: boolean };

export function AdminKycControlCenter() {
  const [region, setRegion] = useState<Region>("overview");
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [page, setPage] = useState(1);
  const [policy, setPolicy] = useState<KycPolicyDraft>(DEFAULT_POLICY);
  const [policyMessage, setPolicyMessage] = useState("");
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [limitsDraft, setLimitsDraft] = useState<LimitsDraftRow[]>([]);
  const [enforcementEnabled, setEnforcementEnabled] = useState(false);
  const [limitsMessage, setLimitsMessage] = useState("");
  const [newLimitLevel, setNewLimitLevel] = useState<string>("NONE");
  const [newLimitCurrency, setNewLimitCurrency] = useState<string>(FALLBACK_CURRENCY);
  const [captureDraft, setCaptureDraft] = useState<ChallengeDraftRow[]>([]);
  const [instructionDraft, setInstructionDraft] = useState<InstructionDraftRow[]>([]);
  const [captureMessage, setCaptureMessage] = useState("");
  const [stagesDraft, setStagesDraft] = useState<StageDraftRow[]>([]);
  const [providersDraft, setProvidersDraft] = useState<ProviderDraftRow[]>([]);
  const [riskDraft, setRiskDraft] = useState<RiskDraftRow[]>([]);
  const [reasonsDraft, setReasonsDraft] = useState<ReasonDraftRow[]>([]);
  const [governanceMessage, setGovernanceMessage] = useState("");
  const [screeningDraft, setScreeningDraft] = useState<ScreeningDraftRow[]>([]);
  const [screeningMessage, setScreeningMessage] = useState("");
  const [runProfileId, setRunProfileId] = useState("");
  const [newProviderCapability, setNewProviderCapability] = useState<string>(KYC_CAPABILITIES[0]);
  const [newProviderName, setNewProviderName] = useState("");

  const dashboard = trpc.adminOperations.kycDashboard.useQuery(undefined, { refetchInterval: (query) => visibilityAwareRefetchInterval(15_000, query.state.fetchFailureCount) });
  const customers = trpc.adminOperations.kycCustomers.useQuery({
    page, pageSize: 25, search: search.trim() || undefined,
    status: statusFilter === "ALL" ? undefined : statusFilter as "NOT_STARTED" | "IN_PROGRESS" | "VERIFIED" | "REVIEW_REQUIRED" | "RETRY_AVAILABLE" | "REJECTED",
  }, { refetchInterval: (query) => visibilityAwareRefetchInterval(15_000, query.state.fetchFailureCount) });
  const queue = trpc.adminOperations.kycQueue.useQuery(undefined, { refetchInterval: (query) => visibilityAwareRefetchInterval(10_000, query.state.fetchFailureCount) });
  const settings = trpc.adminOperations.kycSettings.useQuery(undefined, { staleTime: 30_000 });
  const auditChain = trpc.adminOperations.kycVerifyAudit.useQuery(undefined, { refetchInterval: (query) => visibilityAwareRefetchInterval(30_000, query.state.fetchFailureCount) });
  const auditEvents = trpc.adminOperations.kycAuditEvents.useQuery(undefined, { refetchInterval: (query) => visibilityAwareRefetchInterval(30_000, query.state.fetchFailureCount) });
  const accessConfig = trpc.adminOperations.kycAccessConfig.useQuery(undefined, { staleTime: 30_000 });
  const adminConfig = trpc.adminOperations.kycAdminConfig.useQuery(undefined, { staleTime: 30_000 });
  const screeningConfig = trpc.adminOperations.kycScreeningConfig.useQuery(undefined, { staleTime: 30_000 });

  useEffect(() => {
    setPage(1);
  }, [search, statusFilter]);
  useEffect(() => {
    if (settings.data?.settings) setPolicy({ ...DEFAULT_POLICY, ...settings.data.settings });
  }, [settings.data]);
  useEffect(() => {
    if (!accessConfig.data) return;
    setEnforcementEnabled(accessConfig.data.enforcementEnabled);
    setLimitsDraft(accessConfig.data.withdrawalLimits.map((row: any) => ({ ...row })));
    setCaptureDraft(accessConfig.data.challenges.map((row: any) => ({ ...row })));
    setInstructionDraft(accessConfig.data.instructions.map((row: any) => ({ ...row })));
  }, [accessConfig.data]);
  useEffect(() => {
    if (!adminConfig.data) return;
    const depsByStage = new Map<string, string[]>();
    for (const edge of adminConfig.data.dependencies) depsByStage.set(edge.stageCode, [...(depsByStage.get(edge.stageCode) || []), edge.dependsOnStageCode]);
    setStagesDraft(adminConfig.data.stages.map((s: any) => ({ code: s.code, name: s.name, enabled: s.enabled, dependsOn: (depsByStage.get(s.code) || []).join(", ") })));
    setProvidersDraft(adminConfig.data.providerConfigs.map((p: any) => ({ ...p })));
    setRiskDraft(adminConfig.data.riskRules.map((r: any) => ({ ...r })));
    setReasonsDraft(adminConfig.data.rejectionReasons.map((r: any) => ({ ...r })));
  }, [adminConfig.data]);
  useEffect(() => {
    if (!screeningConfig.data) return;
    setScreeningDraft(screeningConfig.data.entries.map((row: any) => ({ ...row })));
  }, [screeningConfig.data]);

  const savePolicy = trpc.adminOperations.updateKycSettings.useMutation({
    onSuccess: () => { setPolicyMessage("KYC settings saved. Provider-backed identity, SMS, and liveness automation remains unavailable until those services are configured."); void settings.refetch(); void auditChain.refetch(); void auditEvents.refetch(); },
    onError: error => setPolicyMessage(error.message),
  });
  const saveLimits = trpc.adminOperations.updateKycWithdrawalLimits.useMutation({
    onSuccess: () => { setLimitsMessage("Withdrawal limits saved. Enforcement now follows the configured rows."); void accessConfig.refetch(); void auditChain.refetch(); void auditEvents.refetch(); },
    onError: error => setLimitsMessage(error.message),
  });
  const saveCapture = trpc.adminOperations.updateKycCaptureConfig.useMutation({
    onSuccess: () => { setCaptureMessage("Capture configuration saved. The customer camera flow uses these challenges and instructions."); void accessConfig.refetch(); void auditChain.refetch(); void auditEvents.refetch(); },
    onError: error => setCaptureMessage(error.message),
  });
  const saveStages = trpc.adminOperations.updateKycStageConfig.useMutation({
    onSuccess: () => { setGovernanceMessage("Stage workflow saved. New gating applies to the next customer action."); void adminConfig.refetch(); void auditChain.refetch(); void auditEvents.refetch(); },
    onError: error => setGovernanceMessage(error.message),
  });
  const saveProviders = trpc.adminOperations.updateKycProviderStrategies.useMutation({
    onSuccess: () => { setGovernanceMessage("Provider strategies saved."); void adminConfig.refetch(); void settings.refetch(); void auditChain.refetch(); void auditEvents.refetch(); },
    onError: error => setGovernanceMessage(error.message),
  });
  const saveRisk = trpc.adminOperations.updateKycRiskRules.useMutation({
    onSuccess: () => { setGovernanceMessage("Risk rule weights saved. They feed the screening and scoring engine."); void adminConfig.refetch(); void auditChain.refetch(); void auditEvents.refetch(); },
    onError: error => setGovernanceMessage(error.message),
  });
  const saveReasons = trpc.adminOperations.updateKycRejectionReasons.useMutation({
    onSuccess: () => { setGovernanceMessage("Rejection reasons saved."); void adminConfig.refetch(); void auditChain.refetch(); void auditEvents.refetch(); },
    onError: error => setGovernanceMessage(error.message),
  });
  const saveScreening = trpc.adminOperations.updateKycScreeningConfig.useMutation({
    onSuccess: () => { setScreeningMessage("Watchlist entries saved. The next screening run uses the updated lists."); void screeningConfig.refetch(); void auditChain.refetch(); void auditEvents.refetch(); },
    onError: error => setScreeningMessage(error.message),
  });
  const runScreening = trpc.adminOperations.runKycScreening.useMutation({
    onSuccess: (result: any) => { setScreeningMessage(`Screening complete: ${result.outcome} · ${result.riskLevel} (score ${result.score}).`); void screeningConfig.refetch(); void auditChain.refetch(); void auditEvents.refetch(); },
    onError: error => setScreeningMessage(error.message),
  });
  const decide = trpc.adminOperations.kycDecision.useMutation({
    onSuccess: () => {
      void dashboard.refetch(); void queue.refetch(); void customers.refetch();
      void auditChain.refetch(); void auditEvents.refetch();
    },
  });

  const total = Number(dashboard.data?.total || 0);
  const coreMetrics = (dashboard.data?.stageMetrics || []) as Array<{ stageCode: string; started: number | string; verified: number | string; inReview: number | string; inProgress: number | string }>;
  const currentCustomers = customers.data?.items || [];
  const reviewItems = queue.data || [];

  const changePolicy = (key: keyof KycPolicyDraft, value: number) => setPolicy(current => ({ ...current, [key]: value }));

  const updateLimitRow = (index: number, patch: Partial<LimitsDraftRow>) =>
    setLimitsDraft(current => current.map((row, position) => position === index ? { ...row, ...patch } : row));
  const addLimitRow = () => {
    const currency = newLimitCurrency.trim().toUpperCase() || FALLBACK_CURRENCY;
    setLimitsDraft(current => [...current, { levelCode: newLimitLevel, currency, perTransactionMinor: 0, dailyMinor: 0, monthlyMinor: 0, enabled: true }]);
    setNewLimitCurrency(FALLBACK_CURRENCY);
  };
  const removeLimitRow = (index: number) => setLimitsDraft(current => current.filter((_, position) => position !== index));
  const submitLimits = () => {
    const rows = limitsDraft.map(row => ({
      levelCode: row.levelCode,
      currency: (row.currency.trim().toUpperCase() || FALLBACK_CURRENCY).slice(0, 12),
      perTransactionMinor: Math.max(0, Math.trunc(Number(row.perTransactionMinor)) || 0),
      dailyMinor: Math.max(0, Math.trunc(Number(row.dailyMinor)) || 0),
      monthlyMinor: Math.max(0, Math.trunc(Number(row.monthlyMinor)) || 0),
      enabled: row.enabled,
    })) as Array<{ levelCode: "NONE" | "L0" | "L1" | "L2" | "L3" | "L4"; currency: string; perTransactionMinor: number; dailyMinor: number; monthlyMinor: number; enabled: boolean }>;
    const seen = new Set<string>();
    for (const row of rows) {
      const key = `${row.levelCode}::${row.currency}`;
      if (seen.has(key)) { setLimitsMessage(`Duplicate limit row for ${row.levelCode} / ${row.currency}.`); return; }
      seen.add(key);
    }
    setLimitsMessage("");
    saveLimits.mutate({ enforcementEnabled, rows });
  };

  const updateChallenge = (index: number, patch: Partial<ChallengeDraftRow>) =>
    setCaptureDraft(current => current.map((row, position) => position === index ? { ...row, ...patch } : row));
  const moveChallenge = (index: number, direction: -1 | 1) => setCaptureDraft(current => {
    const target = index + direction;
    if (target < 0 || target >= current.length) return current;
    const next = [...current];
    [next[index], next[target]] = [next[target], next[index]];
    return next;
  });
  const updateInstruction = (index: number, patch: Partial<InstructionDraftRow>) =>
    setInstructionDraft(current => current.map((row, position) => position === index ? { ...row, ...patch } : row));
  const submitCapture = () => {
    const challenges = captureDraft.map((row, index) => ({
      code: row.code.trim().toUpperCase(),
      label: row.label.trim(),
      instruction: row.instruction.trim(),
      enabled: row.enabled,
      rank: index,
    }));
    const instructions = instructionDraft.map(row => ({
      step: row.step.trim().toUpperCase(),
      locale: (row.locale.trim().toLowerCase() || "en"),
      title: row.title.trim(),
      body: row.body.trim(),
      enabled: row.enabled,
    }));
    setCaptureMessage("");
    saveCapture.mutate({ challenges, instructions });
  };

  const updateStage = (index: number, patch: Partial<StageDraftRow>) =>
    setStagesDraft(current => current.map((row, position) => position === index ? { ...row, ...patch } : row));
  const submitStages = () => {
    const known = new Set(stagesDraft.map(row => row.code));
    const dependencies: Array<{ stageCode: string; dependsOnStageCode: string }> = [];
    for (const row of stagesDraft) {
      for (const token of row.dependsOn.split(",").map(value => value.trim().toUpperCase()).filter(Boolean)) {
        if (!known.has(token) || token === row.code) continue;
        dependencies.push({ stageCode: row.code, dependsOnStageCode: token });
      }
    }
    setGovernanceMessage("");
    saveStages.mutate({ stages: stagesDraft.map(row => ({ code: row.code, enabled: row.enabled })), dependencies });
  };
  const updateProvider = (index: number, patch: Partial<ProviderDraftRow>) =>
    setProvidersDraft(current => current.map((row, position) => position === index ? { ...row, ...patch } : row));
  const addProvider = () => {
    const provider = newProviderName.trim();
    if (!provider) return;
    setProvidersDraft(current => [...current, { capability: newProviderCapability, provider, priority: current.filter(row => row.capability === newProviderCapability).length + 1, enabled: true }]);
    setNewProviderName("");
  };
  const removeProvider = (index: number) => setProvidersDraft(current => current.filter((_, position) => position !== index));
  const submitProviders = () => {
    setGovernanceMessage("");
    saveProviders.mutate({ rows: providersDraft.map(row => ({ capability: row.capability, provider: row.provider.trim(), priority: Math.max(1, Math.trunc(Number(row.priority)) || 1), enabled: row.enabled })) });
  };
  const updateRisk = (index: number, patch: Partial<RiskDraftRow>) =>
    setRiskDraft(current => current.map((row, position) => position === index ? { ...row, ...patch } : row));
  const submitRisk = () => {
    setGovernanceMessage("");
    saveRisk.mutate({ rows: riskDraft.map(row => ({ ruleCode: row.ruleCode, weight: Math.min(1, Math.max(0, Number(row.weight) || 0)), enabled: row.enabled })) });
  };
  const updateReason = (index: number, patch: Partial<ReasonDraftRow>) =>
    setReasonsDraft(current => current.map((row, position) => position === index ? { ...row, ...patch } : row));
  const submitReasons = () => {
    setGovernanceMessage("");
    saveReasons.mutate({ rows: reasonsDraft.map(row => ({ code: row.code, label: row.label.trim(), enabled: row.enabled })) });
  };
  const updateScreeningRow = (index: number, patch: Partial<ScreeningDraftRow>) =>
    setScreeningDraft(current => current.map((row, position) => position === index ? { ...row, ...patch } : row));
  const addScreeningRow = () => setScreeningDraft(current => [...current, { listCode: "OFAC_SDN", name: "", dateOfBirth: "", countryCode: "", source: "", enabled: true }]);
  const removeScreeningRow = (index: number) => setScreeningDraft(current => current.filter((_, position) => position !== index));
  const submitScreening = () => {
    setScreeningMessage("");
    saveScreening.mutate({ entries: screeningDraft.map(row => ({
      listCode: row.listCode.trim().toUpperCase(),
      name: row.name.trim(),
      dateOfBirth: row.dateOfBirth.trim(),
      countryCode: row.countryCode.trim().toUpperCase(),
      source: row.source.trim(),
      enabled: row.enabled,
    })) });
  };
  const submitRunScreening = () => {
    const profileId = Math.trunc(Number(runProfileId));
    if (!Number.isFinite(profileId) || profileId <= 0) { setScreeningMessage("Enter a valid KYC profile ID."); return; }
    setScreeningMessage("");
    runScreening.mutate({ profileId });
  };

  const submitDecision = (item: any, decision: "APPROVE" | "REJECT") => {
    const key = `${item.profileId}-${item.stageCode}`;
    const reason = (reasons[key] || "").trim();
    if (reason.length < 5) return;
    const action = decision === "APPROVE" ? "approve" : "reject";
    if (!window.confirm(`${action === "approve" ? "Approve" : "Reject"} ${item.stageName} for ${item.email}? This decision will be recorded in the audit trail.`)) return;
    decide.mutate({ profileId: item.profileId, stage: item.stageCode, decision, reason });
  };

  const renderOverview = () => {
    const kpis: Array<{ label: string; value: number; note: string; icon: LucideIcon; tone: string }> = [
      { label: "Customers", value: Number(dashboard.data?.total || 0), note: "Customer accounts in scope", icon: Users, tone: "mint" },
      { label: "Fully verified", value: Number(dashboard.data?.verified || 0), note: "All core stages complete", icon: BadgeCheck, tone: "green" },
      { label: "In review", value: Number(dashboard.data?.manualReview || 0), note: "Stage decisions awaiting staff", icon: ClipboardCheck, tone: "amber" },
      { label: "In progress", value: Number(dashboard.data?.inProgress || 0), note: "Customer journey started", icon: Activity, tone: "blue" },
      { label: "High risk", value: Number(dashboard.data?.highRisk || 0), note: "Requires risk-team attention", icon: ShieldAlert, tone: "red" },
    ];
    const verifiedCustomers = Number(dashboard.data?.verified || 0);
    const reviewCustomers = Number(dashboard.data?.manualReview || 0);
    const completionRate = total ? Math.round(verifiedCustomers / total * 100) : 0;
    const reviewRate = total ? Math.round(reviewCustomers / total * 100) : 0;
    const readyProviders = settings.data ? Object.values(settings.data.providers || {}).filter((provider: any) => provider?.configured).length : 0;
    const providerTotal = settings.data ? Object.keys(settings.data.providers || {}).filter(key => key !== "registry").length : 5;
    const updatedAt = dashboard.dataUpdatedAt ? new Date(dashboard.dataUpdatedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "syncing";
    return <>
      <section className="kyc-admin-command-deck">
        <div className="kyc-admin-posture-card">
          <div className="kyc-admin-posture-head"><div><span className="kyc-admin-kicker">Live operating posture</span><h2>Verification confidence</h2><p>One view across journey completion, human review load, provider readiness, and audit integrity.</p></div><span className="kyc-admin-posture-badge"><Radio size={12} /> {updatedAt}</span></div>
          <div className="kyc-admin-posture-body">
            <div className="kyc-admin-dial" style={{ background: `conic-gradient(#74ddbc ${completionRate * 3.6}deg, #203746 0deg)` }}><div><strong>{completionRate}%</strong><span>core journey<br />verified</span></div></div>
            <div className="kyc-admin-posture-copy"><div className="kyc-admin-posture-score"><strong>{completionRate >= 80 ? "Controlled" : completionRate >= 45 ? "Building" : "Early-stage"}</strong><span>launch posture</span></div><div className="kyc-admin-posture-stats"><div><span>Decision coverage</span><strong>{verifiedCustomers} / {total}</strong></div><div><span>Review load</span><strong>{reviewRate}%</strong></div><div><span>Provider readiness</span><strong>{readyProviders} / {providerTotal}</strong></div></div></div>
          </div>
        </div>
        <div className="kyc-admin-signal-rail">
          <div className="kyc-admin-signal-head"><span className="kyc-admin-kicker">Control signals</span><span className="kyc-admin-live-mark"><i /> live</span></div>
          <div className="kyc-admin-signal-row"><span className="kyc-admin-signal-icon amber"><ClipboardCheck size={15} /></span><div><strong>{reviewCustomers ? `${reviewCustomers} customer${reviewCustomers === 1 ? "" : "s"} need attention` : "No customer reviews waiting"}</strong><small>Human decision queue · SLA {policy.reviewSlaHours}h</small></div><button onClick={() => setRegion("reviews")} aria-label="Open review queue"><ChevronRight size={15} /></button></div>
          <div className="kyc-admin-signal-row"><span className="kyc-admin-signal-icon mint"><ShieldCheck size={15} /></span><div><strong>{auditChain.data?.valid ? "Audit chain verified" : "Audit chain checking"}</strong><small>{Number(auditChain.data?.records || 0).toLocaleString()} signed entries · append-only</small></div><button onClick={() => setRegion("audit")} aria-label="Open audit trail"><ChevronRight size={15} /></button></div>
          <div className="kyc-admin-signal-row"><span className="kyc-admin-signal-icon blue"><DatabaseZap size={15} /></span><div><strong>{readyProviders === providerTotal ? "Provider plane ready" : "Provider setup incomplete"}</strong><small>Secrets stay server-side · {readyProviders}/{providerTotal} configured</small></div><button onClick={() => setRegion("workflow")} aria-label="Open workflow settings"><ChevronRight size={15} /></button></div>
        </div>
      </section>
      <section className="kyc-admin-signal-grid" aria-label="KYC control signals">
        <article><span className="kyc-admin-signal-grid-icon"><Gauge size={16} /></span><div><span>Risk posture</span><strong>{Number(dashboard.data?.highRisk || 0) ? "Escalate" : "Within guardrails"}</strong><small>{Number(dashboard.data?.highRisk || 0)} high-risk profiles in scope</small></div></article>
        <article><span className="kyc-admin-signal-grid-icon"><TimerReset size={16} /></span><div><span>Retention policy</span><strong>{policy.rawRetentionDays}d raw capture</strong><small>{policy.resultRetentionDays}d decision record horizon</small></div></article>
        <article><span className="kyc-admin-signal-grid-icon"><BarChart3 size={16} /></span><div><span>Journey mode</span><strong>Sequential gates</strong><small>Later stages unlock after verified predecessors</small></div></article>
        <article><span className="kyc-admin-signal-grid-icon"><LockKeyhole size={16} /></span><div><span>Data exposure</span><strong>Minimized</strong><small>Queue excludes raw images, document numbers, and full addresses</small></div></article>
      </section>
      <section className="kyc-admin-kpis" aria-label="KYC overview metrics">
        {kpis.map(item => { const Icon = item.icon; return <article className="kyc-admin-kpi" key={item.label}>
          <span className={`kyc-admin-kpi-icon ${item.tone}`}><Icon size={17} /></span>
          <span className="kyc-admin-kpi-label">{item.label}</span><strong>{item.value.toLocaleString()}</strong><small>{item.note}</small>
        </article>; })}
      </section>
      <section className="kyc-admin-panel">
        <div className="kyc-admin-panel-head"><div><span className="kyc-admin-kicker">Required customer journey</span><h2>Stage completion funnel</h2><p>Four core checkpoints, in order. A later step remains locked until its predecessors are verified.</p></div><span className="kyc-admin-count">{total} customers</span></div>
        <div className="kyc-admin-funnel">
          {CORE_STAGES.map((stage, index) => {
            const Icon = stage.icon;
            const metric = coreMetrics.find(item => item.stageCode === stage.code);
            const verified = Number(metric?.verified || 0);
            const inReview = Number(metric?.inReview || 0);
            const percent = total ? Math.min(100, Math.round(verified / total * 100)) : 0;
            return <article className="kyc-admin-funnel-card" key={stage.code}>
              <div className="kyc-admin-funnel-top"><span className="kyc-admin-step-number">0{index + 1}</span><span className="kyc-admin-funnel-icon"><Icon size={17} /></span></div>
              <h3>{stage.title}</h3><div className="kyc-admin-progress"><i style={{ width: `${percent}%` }} /></div>
              <div className="kyc-admin-funnel-foot"><strong>{verified}<small> / {total} verified</small></strong><span>{inReview} in review</span></div>
            </article>;
          })}
        </div>
      </section>
      <div className="kyc-admin-two-col">
        <section className="kyc-admin-panel kyc-admin-callout"><div className="kyc-admin-panel-head"><div><span className="kyc-admin-kicker">Decision discipline</span><h2>Review before approval</h2></div><ShieldCheck size={20} /></div><p>Address and ID decisions require available evidence, a mandatory reason, role-protected review, and an audit entry. No image, document number, or full address is displayed in this queue.</p><button className="kyc-admin-link-button" onClick={() => setRegion("reviews")}>Open review queue <ChevronRight size={14} /></button></section>
        <section className="kyc-admin-panel"><div className="kyc-admin-panel-head"><div><span className="kyc-admin-kicker">System integrity</span><h2>Audit-chain status</h2></div><span className={`kyc-admin-pill ${auditChain.data?.valid ? "verified" : "attention"}`}>{auditChain.isLoading ? "Checking" : auditChain.data?.valid ? "Valid" : "Review"}</span></div><p className="kyc-admin-audit-count">{Number(auditChain.data?.records || 0).toLocaleString()} signed-chain entries checked</p><button className="kyc-admin-link-button" onClick={() => setRegion("audit")}>Inspect audit trail <ChevronRight size={14} /></button></section>
      </div>
    </>;
  };

  const renderWorkflow = () => {
    const settingsData = settings.data;
    const providers = settingsData?.providers;
    const providerCards = [
      ["Email", providers?.email?.label || "Checking", Boolean(providers?.email?.configured)],
      ["Phone / SMS", providers?.phone?.label || "Checking", Boolean(providers?.phone?.configured)],
      ["ID capture", providers?.identityDocument?.label || "Checking", Boolean(providers?.identityDocument?.configured)],
      ["Liveness", providers?.faceLiveness?.label || "Checking", Boolean(providers?.faceLiveness?.configured)],
    ] as Array<[string, string, boolean]>;
    return <>
      <div className="kyc-admin-safety-note"><LockKeyhole size={17} /><div><strong>Live control plane · changes apply to customers immediately</strong><span>Settings saved here drive the customer verification journey and the withdrawal limits that follow it. Provider-backed identity, SMS, and liveness automation stays unavailable until the matching service is configured.</span></div></div>
      <section className="kyc-admin-panel">
        <div className="kyc-admin-panel-head"><div><span className="kyc-admin-kicker">Workflow map</span><h2>Required stages & gates</h2><p>Core order of the KYC journey. Capture prompts, instruction copy, and access limits are configured in their own regions.</p></div><span className="kyc-admin-pill required">4 core stages</span></div>
        <div className="kyc-admin-workflow">
          {CORE_STAGES.map((stage, index) => { const Icon = stage.icon; return <article className="kyc-admin-workflow-step" key={stage.code}><div className="kyc-admin-workflow-num">{String(index + 1).padStart(2, "0")}</div><span className="kyc-admin-workflow-icon"><Icon size={18} /></span><div><h3>{stage.title}</h3><p>{stage.detail}</p><span className="kyc-admin-pill required">Required · sequential</span></div>{index < CORE_STAGES.length - 1 && <ChevronRight className="kyc-admin-workflow-arrow" size={17} />}</article>; })}
        </div>
        <div className="kyc-admin-optional-stage"><Fingerprint size={17} /><div><strong>Face & liveness</strong><span>Optional extension; not part of the four required launch stages. The camera challenges and positioning instructions are managed in <em>Capture &amp; providers</em>.</span></div><button className="kyc-admin-link-button" onClick={() => setRegion("capture")}>Configure capture <ChevronRight size={14} /></button></div>
      </section>
      <section className="kyc-admin-panel">
        <div className="kyc-admin-panel-head"><div><span className="kyc-admin-kicker">Provider readiness</span><h2>Integration status</h2><p>Provider status is informational; no secrets or credentials are shown in the browser.</p></div><span className="kyc-admin-count">{providerCards.filter(item => item[2]).length} / {providerCards.length} ready</span></div>
        <div className="kyc-admin-provider-grid">{providerCards.map(([name, detail, ready]) => <article className="kyc-admin-provider" key={name}><span className={`kyc-admin-provider-led ${ready ? "ready" : "off"}`} /><div><strong>{name}</strong><small>{detail}</small></div><span className={`kyc-admin-pill ${ready ? "verified" : "attention"}`}>{ready ? "Ready" : "Pending"}</span></article>)}</div>
      </section>
      <section className="kyc-admin-panel">
        <div className="kyc-admin-panel-head"><div><span className="kyc-admin-kicker">Policy parameters</span><h2>KYC settings</h2><p>Live journey parameters. Code expiry, retention, review SLA, and switch thresholds apply to the customer flow on save.</p></div><button className="kyc-admin-primary" onClick={() => savePolicy.mutate(policy)} disabled={savePolicy.isPending || settings.isLoading}><Check size={14} />{savePolicy.isPending ? "Saving…" : "Save settings"}</button></div>
        {policyMessage && <div className="kyc-admin-message" role="status">{policyMessage}</div>}
        {settings.isError ? <div className="kyc-admin-error">KYC settings could not be loaded.</div> : <div className="kyc-admin-settings-grid">
          <label>Email code expiry (minutes)<input type="number" min={5} max={60} value={policy.emailExpiryMinutes} onChange={event => changePolicy("emailExpiryMinutes", Number(event.target.value))} /></label>
          <label>Phone code expiry (minutes)<input type="number" min={1} max={30} value={policy.phoneExpiryMinutes} onChange={event => changePolicy("phoneExpiryMinutes", Number(event.target.value))} /></label>
          <label>Raw capture retention (days)<input type="number" min={1} max={30} value={policy.rawRetentionDays} onChange={event => changePolicy("rawRetentionDays", Number(event.target.value))} /></label>
          <label>Extracted data retention (days)<input type="number" min={30} max={3650} value={policy.extractedRetentionDays} onChange={event => changePolicy("extractedRetentionDays", Number(event.target.value))} /></label>
          <label>Verification result retention (days)<input type="number" min={365} max={3650} value={policy.resultRetentionDays} onChange={event => changePolicy("resultRetentionDays", Number(event.target.value))} /></label>
          <label>Manual review SLA (hours)<input type="number" min={1} max={168} value={policy.reviewSlaHours} onChange={event => changePolicy("reviewSlaHours", Number(event.target.value))} /></label>
          <label>Face-match pass threshold<input type="number" min={0.7} max={0.99} step={0.01} value={policy.faceMatchPassThreshold} onChange={event => changePolicy("faceMatchPassThreshold", Number(event.target.value))} /></label>
          <label>Face-match review threshold<input type="number" min={0.5} max={0.98} step={0.01} value={policy.faceMatchReviewThreshold} onChange={event => changePolicy("faceMatchReviewThreshold", Number(event.target.value))} /></label>
        </div>}
        <p className="kyc-admin-footnote"><ShieldAlert size={13} /> Thresholds guide automated switching only; they are not a substitute for provider validation, jurisdiction-specific counsel, or a documented risk policy.</p>
      </section>
    </>;
  };

  const renderAccess = () => <>
    <div className="kyc-admin-safety-note"><Wallet size={17} /><div><strong>KYC opens higher withdrawal ceilings</strong><span>Set what each verification level may withdraw. Enforcement is a live server control: when it is on, a withdrawal that breaches a configured ceiling is blocked before it is created.</span></div></div>
    <section className="kyc-admin-panel">
      <div className="kyc-admin-panel-head"><div><span className="kyc-admin-kicker">Global enforcement</span><h2>Withdrawal limit enforcement</h2><p>When off, no KYC ceiling is applied and withdrawals behave exactly as before. Turn it on to enforce the rows below.</p></div><label className={`kyc-admin-toggle ${enforcementEnabled ? "on" : "off"}`}><input type="checkbox" checked={enforcementEnabled} onChange={event => setEnforcementEnabled(event.target.checked)} /><span>{enforcementEnabled ? "Enforced" : "Off"}</span></label></div>
      {limitsMessage && <div className="kyc-admin-message" role="status">{limitsMessage}</div>}
      {accessConfig.isLoading ? <div className="kyc-admin-empty">Loading withdrawal policy…</div> : accessConfig.isError ? <div className="kyc-admin-error">The withdrawal limit policy could not be loaded.</div> : <>
        <p className="kyc-admin-footnote"><ShieldAlert size={13} /> Amounts are entered in each currency&apos;s minor unit (for example cents for USD). A stored 0 means no ceiling for that window. The <strong>*</strong> currency row is the fallback applied when a currency has no exact row.</p>
        <div className="kyc-admin-table-wrap"><table className="kyc-admin-table kyc-admin-limits-table"><thead><tr><th>Level</th><th>Currency</th><th>Per withdrawal</th><th>Daily</th><th>Monthly</th><th>Active</th><th /></tr></thead><tbody>
          {limitsDraft.map((row, index) => <tr key={`${row.levelCode}-${row.currency}-${index}`}>
            <td><select aria-label="Level" value={row.levelCode} onChange={event => updateLimitRow(index, { levelCode: event.target.value })}>{KYC_LEVEL_CODES.map(code => <option key={code} value={code}>{KYC_LEVEL_LABELS[code] || code}</option>)}</select></td>
            <td><input aria-label="Currency" className="kyc-admin-currency-input" value={row.currency} maxLength={12} onChange={event => updateLimitRow(index, { currency: event.target.value.toUpperCase() })} /></td>
            <td><input aria-label="Per withdrawal minor units" type="number" min={0} value={row.perTransactionMinor} onChange={event => updateLimitRow(index, { perTransactionMinor: Number(event.target.value) })} /></td>
            <td><input aria-label="Daily minor units" type="number" min={0} value={row.dailyMinor} onChange={event => updateLimitRow(index, { dailyMinor: Number(event.target.value) })} /></td>
            <td><input aria-label="Monthly minor units" type="number" min={0} value={row.monthlyMinor} onChange={event => updateLimitRow(index, { monthlyMinor: Number(event.target.value) })} /></td>
            <td><label className={`kyc-admin-toggle compact ${row.enabled ? "on" : "off"}`}><input type="checkbox" checked={row.enabled} onChange={event => updateLimitRow(index, { enabled: event.target.checked })} /><span>{row.enabled ? "On" : "Off"}</span></label></td>
            <td><button className="kyc-admin-icon-button danger" aria-label="Remove limit row" onClick={() => removeLimitRow(index)}><Trash2 size={14} /></button></td>
          </tr>)}
        </tbody></table></div>
        <div className="kyc-admin-limits-add">
          <select aria-label="New limit level" value={newLimitLevel} onChange={event => setNewLimitLevel(event.target.value)}>{KYC_LEVEL_CODES.map(code => <option key={code} value={code}>{KYC_LEVEL_LABELS[code] || code}</option>)}</select>
          <input aria-label="New limit currency" value={newLimitCurrency} maxLength={12} placeholder={FALLBACK_CURRENCY} onChange={event => setNewLimitCurrency(event.target.value.toUpperCase())} />
          <button className="kyc-admin-secondary" onClick={addLimitRow}><Plus size={14} />Add level / currency row</button>
          <span className="kyc-admin-action-spacer" />
          <button className="kyc-admin-primary" onClick={submitLimits} disabled={saveLimits.isPending}><Save size={14} />{saveLimits.isPending ? "Saving…" : "Save withdrawal policy"}</button>
        </div>
      </>}
    </section>
    <section className="kyc-admin-panel">
      <div className="kyc-admin-panel-head"><div><span className="kyc-admin-kicker">Live preview</span><h2>What each level unlocks</h2><p>The <strong>*</strong> fallback ceilings each verification level currently unlocks, in minor units. A 0 means no ceiling for that window.</p></div></div>
      <div className="kyc-admin-limit-preview">
        {KYC_LEVEL_CODES.map(level => {
          const row = limitsDraft.find(item => item.levelCode === level && item.currency === FALLBACK_CURRENCY && item.enabled) || limitsDraft.find(item => item.levelCode === level && item.enabled);
          return <div className="kyc-admin-limit-preview-row" key={level}>
            <span className="kyc-admin-pill neutral">{level}</span>
            <span className="kyc-admin-governance-name">{KYC_LEVEL_LABELS[level]}</span>
            <span className="kyc-admin-limit-preview-values">{row ? `per tx ${row.perTransactionMinor || "∞"} · daily ${row.dailyMinor || "∞"} · monthly ${row.monthlyMinor || "∞"}` : "not configured"}</span>
          </div>;
        })}
      </div>
    </section>
  </>;

  const renderCapture = () => <>
    <div className="kyc-admin-safety-note"><Camera size={17} /><div><strong>Live camera capture with guided challenges</strong><span>These settings drive the customer camera: the ordered liveness challenges and the on-screen positioning instructions. Disabled challenges are skipped.</span></div></div>
    <section className="kyc-admin-panel">
      <div className="kyc-admin-panel-head"><div><span className="kyc-admin-kicker">Liveness challenges</span><h2>Guided face-positioning prompts</h2><p>Reorder, enable, or rewrite the prompts the customer is asked to perform in front of the camera.</p></div><span className="kyc-admin-count">{captureDraft.filter(row => row.enabled).length} / {captureDraft.length} active</span></div>
      {captureMessage && <div className="kyc-admin-message" role="status">{captureMessage}</div>}
      {accessConfig.isLoading ? <div className="kyc-admin-empty">Loading capture configuration…</div> : accessConfig.isError ? <div className="kyc-admin-error">The capture configuration could not be loaded.</div> : <div className="kyc-admin-capture-list">
        {captureDraft.map((row, index) => <article className="kyc-admin-capture-card" key={row.code}>
          <div className="kyc-admin-capture-top"><span className="kyc-admin-step-number">{String(index + 1).padStart(2, "0")}</span><strong>{row.code}</strong><span className="kyc-admin-action-spacer" /><button className="kyc-admin-icon-button" aria-label="Move challenge up" disabled={index === 0} onClick={() => moveChallenge(index, -1)}><ChevronLeft className="kyc-admin-rotate-up" size={14} /></button><button className="kyc-admin-icon-button" aria-label="Move challenge down" disabled={index === captureDraft.length - 1} onClick={() => moveChallenge(index, 1)}><ChevronRight className="kyc-admin-rotate-down" size={14} /></button><label className={`kyc-admin-toggle compact ${row.enabled ? "on" : "off"}`}><input type="checkbox" checked={row.enabled} onChange={event => updateChallenge(index, { enabled: event.target.checked })} /><span>{row.enabled ? "On" : "Off"}</span></label></div>
          <label>Label<input value={row.label} maxLength={120} onChange={event => updateChallenge(index, { label: event.target.value })} /></label>
          <label>Camera instruction<textarea value={row.instruction} maxLength={240} onChange={event => updateChallenge(index, { instruction: event.target.value })} /></label>
        </article>)}
      </div>}
    </section>
    <section className="kyc-admin-panel">
      <div className="kyc-admin-panel-head"><div><span className="kyc-admin-kicker">Camera instruction copy</span><h2>Positioning guidance</h2><p>Edit the title and body the customer sees while the camera is active (for example &quot;Move closer&quot; or &quot;Hold still&quot;).</p></div><span className="kyc-admin-count">{instructionDraft.filter(row => row.enabled).length} / {instructionDraft.length} active</span></div>
      <div className="kyc-admin-instruction-list">
        {instructionDraft.map((row, index) => <article className="kyc-admin-capture-card" key={`${row.step}-${row.locale}`}>
          <div className="kyc-admin-capture-top"><strong>{row.step}</strong><span className="kyc-admin-pill neutral">{row.locale}</span><span className="kyc-admin-action-spacer" /><label className={`kyc-admin-toggle compact ${row.enabled ? "on" : "off"}`}><input type="checkbox" checked={row.enabled} onChange={event => updateInstruction(index, { enabled: event.target.checked })} /><span>{row.enabled ? "On" : "Off"}</span></label></div>
          <label>Title<input value={row.title} maxLength={160} onChange={event => updateInstruction(index, { title: event.target.value })} /></label>
          <label>Body<textarea value={row.body} maxLength={400} onChange={event => updateInstruction(index, { body: event.target.value })} /></label>
        </article>)}
      </div>
      <div className="kyc-admin-limits-add"><span className="kyc-admin-action-spacer" /><button className="kyc-admin-primary" onClick={submitCapture} disabled={saveCapture.isPending}><Save size={14} />{saveCapture.isPending ? "Saving…" : "Save capture configuration"}</button></div>
    </section>
  </>;

  const renderGovernance = () => <>
    <div className="kyc-admin-safety-note"><ListChecks size={17} /><div><strong>Stage workflow, providers and risk</strong><span>Every gate here is enforced server-side on the next customer action. A disabled stage stops blocking; a dependency change re-shapes the journey immediately.</span></div></div>
    {governanceMessage && <div className="kyc-admin-message" role="status">{governanceMessage}</div>}
    {adminConfig.isLoading ? <div className="kyc-admin-empty">Loading governance configuration…</div> : adminConfig.isError ? <div className="kyc-admin-error">The governance configuration could not be loaded.</div> : <>
      <section className="kyc-admin-panel">
        <div className="kyc-admin-panel-head"><div><span className="kyc-admin-kicker">Stage builder</span><h2>Enablement &amp; dependencies</h2><p>Toggle a stage on or off, and list the stages it requires (comma-separated codes). A disabled prerequisite never blocks.</p></div><button className="kyc-admin-primary" onClick={submitStages} disabled={saveStages.isPending}><Save size={14} />{saveStages.isPending ? "Saving…" : "Save stage workflow"}</button></div>
        <div className="kyc-admin-governance-list">
          {stagesDraft.map((row, index) => <div className="kyc-admin-governance-row" key={row.code}>
            <span className="kyc-admin-pill neutral">{row.code}</span>
            <span className="kyc-admin-governance-name">{row.name}</span>
            <input className="kyc-admin-depends-input" aria-label={`${row.code} dependencies`} placeholder="depends on (e.g. EMAIL)" value={row.dependsOn} onChange={event => updateStage(index, { dependsOn: event.target.value })} />
            <label className={`kyc-admin-toggle compact ${row.enabled ? "on" : "off"}`}><input type="checkbox" checked={row.enabled} onChange={event => updateStage(index, { enabled: event.target.checked })} /><span>{row.enabled ? "Active" : "Off"}</span></label>
          </div>)}
        </div>
      </section>
      <section className="kyc-admin-panel">
        <div className="kyc-admin-panel-head"><div><span className="kyc-admin-kicker">Provider strategies</span><h2>Per-capability providers</h2><p>Choose which provider serves each capability and the priority order. Lower priority numbers are tried first.</p></div><button className="kyc-admin-primary" onClick={submitProviders} disabled={saveProviders.isPending}><Save size={14} />{saveProviders.isPending ? "Saving…" : "Save provider strategies"}</button></div>
        <div className="kyc-admin-governance-list">
          {providersDraft.length === 0 && <div className="kyc-admin-empty">No provider strategies configured yet.</div>}
          {providersDraft.map((row, index) => <div className="kyc-admin-governance-row" key={`${row.capability}-${row.provider}-${index}`}>
            <select aria-label="Capability" value={row.capability} onChange={event => updateProvider(index, { capability: event.target.value })}>{KYC_CAPABILITIES.map(capability => <option key={capability} value={capability}>{capability}</option>)}</select>
            <input aria-label="Provider" className="kyc-admin-provider-input" value={row.provider} maxLength={120} onChange={event => updateProvider(index, { provider: event.target.value })} />
            <input aria-label="Priority" type="number" min={1} value={row.priority} onChange={event => updateProvider(index, { priority: Number(event.target.value) })} />
            <label className={`kyc-admin-toggle compact ${row.enabled ? "on" : "off"}`}><input type="checkbox" checked={row.enabled} onChange={event => updateProvider(index, { enabled: event.target.checked })} /><span>{row.enabled ? "On" : "Off"}</span></label>
            <button className="kyc-admin-icon-button danger" aria-label="Remove provider" onClick={() => removeProvider(index)}><Trash2 size={14} /></button>
          </div>)}
        </div>
        <div className="kyc-admin-limits-add">
          <select aria-label="New provider capability" value={newProviderCapability} onChange={event => setNewProviderCapability(event.target.value)}>{KYC_CAPABILITIES.map(capability => <option key={capability} value={capability}>{capability}</option>)}</select>
          <input aria-label="New provider name" value={newProviderName} maxLength={120} placeholder="provider name" onChange={event => setNewProviderName(event.target.value)} />
          <button className="kyc-admin-secondary" onClick={addProvider}><Plus size={14} />Add provider</button>
        </div>
      </section>
      <section className="kyc-admin-panel">
        <div className="kyc-admin-panel-head"><div><span className="kyc-admin-kicker">Risk scoring</span><h2>Risk rule weights</h2><p>Each enabled rule contributes its weight (0–1) to a profile&apos;s risk score during screening.</p></div><button className="kyc-admin-primary" onClick={submitRisk} disabled={saveRisk.isPending}><Save size={14} />{saveRisk.isPending ? "Saving…" : "Save risk weights"}</button></div>
        <div className="kyc-admin-governance-list">
          {riskDraft.map((row, index) => <div className="kyc-admin-governance-row" key={row.ruleCode}>
            <span className="kyc-admin-pill neutral">{row.ruleCode}</span>
            <span className="kyc-admin-governance-name">{row.description}</span>
            <input aria-label="Weight" type="number" min={0} max={1} step={0.05} value={row.weight} onChange={event => updateRisk(index, { weight: Number(event.target.value) })} />
            <label className={`kyc-admin-toggle compact ${row.enabled ? "on" : "off"}`}><input type="checkbox" checked={row.enabled} onChange={event => updateRisk(index, { enabled: event.target.checked })} /><span>{row.enabled ? "On" : "Off"}</span></label>
          </div>)}
        </div>
      </section>
      <section className="kyc-admin-panel">
        <div className="kyc-admin-panel-head"><div><span className="kyc-admin-kicker">Rejection reasons</span><h2>Reviewer reason catalogue</h2><p>Labels shown to reviewers and customers when a stage is rejected.</p></div><button className="kyc-admin-primary" onClick={submitReasons} disabled={saveReasons.isPending}><Save size={14} />{saveReasons.isPending ? "Saving…" : "Save rejection reasons"}</button></div>
        <div className="kyc-admin-governance-list">
          {reasonsDraft.map((row, index) => <div className="kyc-admin-governance-row" key={row.code}>
            <span className="kyc-admin-pill neutral">{row.code}</span>
            <input aria-label="Label" className="kyc-admin-reason-input" value={row.label} maxLength={160} onChange={event => updateReason(index, { label: event.target.value })} />
            <label className={`kyc-admin-toggle compact ${row.enabled ? "on" : "off"}`}><input type="checkbox" checked={row.enabled} onChange={event => updateReason(index, { enabled: event.target.checked })} /><span>{row.enabled ? "On" : "Off"}</span></label>
          </div>)}
        </div>
      </section>
    </>}
  </>;

  const renderScreening = () => <>
    <div className="kyc-admin-safety-note"><ShieldAlert size={17} /><div><strong>Screening &amp; risk scoring</strong><span>Screening runs offline against the administrator-imported public watchlist. The risk score is a transparent sum of the enabled rule weights — no external API, quota or licence is required.</span></div></div>
    {screeningMessage && <div className="kyc-admin-message" role="status">{screeningMessage}</div>}
    <section className="kyc-admin-panel">
      <div className="kyc-admin-panel-head"><div><span className="kyc-admin-kicker">Manual screening</span><h2>Screen a profile now</h2><p>Re-run screening and risk scoring for a profile. Each run appends a new, explainable result rather than overwriting history.</p></div>
        <div className="kyc-admin-limits-add"><input aria-label="KYC profile ID" type="number" min={1} placeholder="profile ID" value={runProfileId} onChange={event => setRunProfileId(event.target.value)} /><button className="kyc-admin-primary" onClick={submitRunScreening} disabled={runScreening.isPending}><ShieldAlert size={14} />{runScreening.isPending ? "Screening…" : "Run screening"}</button></div>
      </div>
    </section>
    <section className="kyc-admin-panel">
      <div className="kyc-admin-panel-head"><div><span className="kyc-admin-kicker">Watchlist entries</span><h2>Imported public lists</h2><p>Rows imported from public government lists (for example OFAC SDN, EU consolidated, UN). Names are matched on a normalised, order-insensitive basis.</p></div><span className="kyc-admin-count">{screeningDraft.filter(row => row.enabled).length} / {screeningDraft.length} active</span></div>
      {screeningConfig.isLoading ? <div className="kyc-admin-empty">Loading watchlist entries…</div> : screeningConfig.isError ? <div className="kyc-admin-error">The screening configuration could not be loaded.</div> : <>
        <div className="kyc-admin-governance-list">
          {screeningDraft.length === 0 && <div className="kyc-admin-empty">No watchlist entries imported yet.</div>}
          {screeningDraft.map((row, index) => <div className="kyc-admin-governance-row" key={index}>
            <input aria-label="List code" className="kyc-admin-depends-input" value={row.listCode} maxLength={80} placeholder="list code" onChange={event => updateScreeningRow(index, { listCode: event.target.value })} />
            <input aria-label="Full name" className="kyc-admin-provider-input" value={row.name} maxLength={255} placeholder="full name" onChange={event => updateScreeningRow(index, { name: event.target.value })} />
            <input aria-label="Date of birth" value={row.dateOfBirth} maxLength={16} placeholder="YYYY-MM-DD" onChange={event => updateScreeningRow(index, { dateOfBirth: event.target.value })} />
            <input aria-label="Country code" value={row.countryCode} maxLength={8} placeholder="country" onChange={event => updateScreeningRow(index, { countryCode: event.target.value })} />
            <input aria-label="Source" className="kyc-admin-provider-input" value={row.source} maxLength={255} placeholder="source" onChange={event => updateScreeningRow(index, { source: event.target.value })} />
            <label className={`kyc-admin-toggle compact ${row.enabled ? "on" : "off"}`}><input type="checkbox" checked={row.enabled} onChange={event => updateScreeningRow(index, { enabled: event.target.checked })} /><span>{row.enabled ? "On" : "Off"}</span></label>
            <button className="kyc-admin-icon-button danger" aria-label="Remove entry" onClick={() => removeScreeningRow(index)}><Trash2 size={14} /></button>
          </div>)}
        </div>
        <div className="kyc-admin-limits-add">
          <button className="kyc-admin-secondary" onClick={addScreeningRow}><Plus size={14} />Add entry</button>
          <span className="kyc-admin-action-spacer" />
          <button className="kyc-admin-primary" onClick={submitScreening} disabled={saveScreening.isPending}><Save size={14} />{saveScreening.isPending ? "Saving…" : "Save watchlist"}</button>
        </div>
      </>}
    </section>
    <section className="kyc-admin-panel">
      <div className="kyc-admin-panel-head"><div><span className="kyc-admin-kicker">Recent screening results</span><h2>Explainable outcomes</h2><p>Each row records the outcome and the matched list entry. A score is never stored without its named factors, so a reviewer can always see why a profile was flagged.</p></div><span className="kyc-admin-count">{screeningConfig.data?.results?.length || 0} results</span></div>
      {!screeningConfig.data?.results?.length ? <div className="kyc-admin-empty"><ShieldAlert size={20} /><strong>No screening results yet</strong><span>Run screening against a profile to record the first outcome.</span></div> : <div className="kyc-admin-table-wrap"><table className="kyc-admin-table"><thead><tr><th>Time</th><th>Customer</th><th>Outcome</th><th>Matches</th><th>Provider</th></tr></thead><tbody>
        {screeningConfig.data.results.map((result: any) => <tr key={result.id}><td>{dateLabel(result.createdAt)}</td><td><strong>{result.customerName || "Customer"}</strong><small>{result.email || `Profile ${result.profileId}`}</small></td><td><span className={`kyc-admin-pill ${statusClass(result.outcome)}`}>{result.outcome}</span></td><td>{Array.isArray(result.matches) ? result.matches.length : 0}</td><td>{result.provider}</td></tr>)}
      </tbody></table></div>}
    </section>
  </>;

  const renderCustomers = () => <section className="kyc-admin-panel">
    <div className="kyc-admin-panel-head"><div><span className="kyc-admin-kicker">Customer KYC directory</span><h2>Stage-by-stage completion</h2><p>Only the minimum account and stage-status information is shown here. No document numbers or raw identity data.</p></div><span className="kyc-admin-count">{Number(customers.data?.total || 0).toLocaleString()} customers</span></div>
    <div className="kyc-admin-directory-tools"><label className="kyc-admin-search"><Search size={15} /><input aria-label="Search customers" value={search} onChange={event => setSearch(event.target.value)} placeholder="Search name or email" /></label><select aria-label="Filter by KYC status" value={statusFilter} onChange={event => setStatusFilter(event.target.value)}><option value="ALL">All KYC statuses</option><option value="NOT_STARTED">Not started</option><option value="IN_PROGRESS">In progress</option><option value="REVIEW_REQUIRED">In review</option><option value="VERIFIED">Verified</option><option value="RETRY_AVAILABLE">Retry required</option><option value="REJECTED">Rejected</option></select><button className="kyc-admin-icon-button" onClick={() => void customers.refetch()} disabled={customers.isFetching} aria-label="Refresh customers"><RefreshCw size={14} /></button></div>
    {customers.isLoading ? <div className="kyc-admin-empty">Loading customer records…</div> : customers.isError ? <div className="kyc-admin-error">The KYC customer directory could not be loaded.</div> : !currentCustomers.length ? <div className="kyc-admin-empty"><Users size={21} /><strong>No customers match this view</strong><span>Clear the search or status filter to see more accounts.</span></div> : <div className="kyc-admin-table-wrap"><table className="kyc-admin-table"><thead><tr><th>Customer</th><th>KYC status</th><th>Core stages complete</th><th>Stage detail</th><th>Level</th><th>Last updated</th></tr></thead><tbody>
      {currentCustomers.map((customer: any) => <tr key={customer.customerId}><td><strong>{customer.name || "Customer"}</strong><small>{customer.email || `Account ${customer.customerId}`}</small></td><td><span className={`kyc-admin-pill ${statusClass(customer.overallStatus)}`}>{statusLabel(customer.overallStatus)}</span></td><td><strong>{customer.coreCompleted} / {customer.coreRequired}</strong><small>{customer.coreCompleted === customer.coreRequired ? "All core stages verified" : customer.nextStage ? `Next: ${CORE_STAGES.find(stage => stage.code === customer.nextStage)?.title || customer.nextStage}` : "Core journey pending"}</small></td><td><div className="kyc-admin-stage-chips">{customer.stages.filter((stage: any) => stage.required).map((stage: any) => <span key={stage.stageCode} className={`kyc-admin-stage-chip ${statusClass(stage.state)}`} title={`${stage.name}: ${statusLabel(stage.state)}`}><i />{stage.name.replace(" verification", "").replace("ID document verification", "ID document")}</span>)}</div></td><td>{customer.currentLevel}</td><td>{dateLabel(customer.updatedAt)}</td></tr>)}
    </tbody></table></div>}
    <div className="kyc-admin-pagination"><span>Page {customers.data?.page || page} of {customers.data?.pages || 1}</span><div><button className="kyc-admin-secondary" onClick={() => setPage(value => Math.max(1, value - 1))} disabled={page <= 1 || customers.isFetching}><ChevronLeft size={14} />Previous</button><button className="kyc-admin-secondary" onClick={() => setPage(value => Math.min(customers.data?.pages || 1, value + 1))} disabled={page >= (customers.data?.pages || 1) || customers.isFetching}>Next<ChevronRight size={14} /></button></div></div>
  </section>;

  const renderReviews = () => <section className="kyc-admin-panel">
    <div className="kyc-admin-panel-head"><div><span className="kyc-admin-kicker">Human decision queue</span><h2>Evidence-led stage reviews</h2><p>Approvals and rejections require stage evidence and a reason. Decisions are audited.</p></div><span className="kyc-admin-count">{reviewItems.length} pending</span></div>
    {queue.isLoading ? <div className="kyc-admin-empty">Loading review queue…</div> : queue.isError ? <div className="kyc-admin-error">The KYC review queue could not be loaded.</div> : !reviewItems.length ? <div className="kyc-admin-empty"><ClipboardCheck size={22} /><strong>No stages awaiting manual review</strong><span>New customer submissions that require a human decision will appear here.</span></div> : <div className="kyc-admin-review-list">
      {reviewItems.map((item: any) => {
        const key = `${item.profileId}-${item.stageCode}`;
        const reason = reasons[key] || "";
        const evidence = item.reviewEvidence;
        const evidenceText = item.stageCode === "ADDRESS" && evidence ? [evidence.city, evidence.stateProvince, evidence.countryCode].filter(Boolean).join(", ") || "Address evidence recorded" : item.stageCode === "IDENTITY_DOCUMENT" && evidence ? `${evidence.documentType} · ${evidence.countryCode} · ${statusLabel(evidence.status)}` : item.stageCode === "FACE_LIVENESS" && evidence ? `${evidence.outcome} · ${evidence.provider}` : "No review evidence is available";
        const canDecide = Boolean(evidence) && reason.trim().length >= 5 && !decide.isPending;
        return <article className="kyc-admin-review-card" key={key}>
          <div className="kyc-admin-review-top"><div><span className="kyc-admin-pill attention">{item.stageName} · In review</span><h3>{item.name || "Customer"}</h3><p>{item.email}</p></div><span className="kyc-admin-review-risk">{item.riskLevel || "LOW_RISK"}</span></div>
          <div className="kyc-admin-evidence"><FileCheck2 size={15} /><div><strong>Available evidence summary</strong><span>{evidenceText}</span><small>Restricted summary only; no document number, full address, image, or storage key is exposed.</small></div></div>
          <label className="kyc-admin-reason">Decision rationale <textarea value={reason} maxLength={2000} onChange={event => setReasons(current => ({ ...current, [key]: event.target.value }))} placeholder="Record the evidence reviewed and the reason for this decision (5–2000 characters). Do not include document numbers or unnecessary sensitive details." /></label>
          <div className="kyc-admin-review-actions"><button className="kyc-admin-secondary" onClick={() => { setRegion("customers"); setSearch(item.email || ""); }}><Search size={13} />View customer</button><span className="kyc-admin-action-spacer" /><button className="kyc-admin-danger" onClick={() => submitDecision(item, "REJECT")} disabled={!canDecide}>Reject</button><button className="kyc-admin-primary" onClick={() => submitDecision(item, "APPROVE")} disabled={!canDecide}><Check size={14} />Approve stage</button></div>
        </article>;
      })}
    </div>}
  </section>;

  const renderAudit = () => <>
    <section className="kyc-admin-audit-banner"><span className={`kyc-admin-audit-mark ${auditChain.data?.valid ? "valid" : "invalid"}`}><ShieldCheck size={22} /></span><div><span className="kyc-admin-kicker">Integrity verification</span><h2>{auditChain.isLoading ? "Checking hash chain…" : auditChain.data?.valid ? "KYC audit chain is valid" : "Audit chain needs investigation"}</h2><p>{auditChain.data?.valid ? `${Number(auditChain.data?.records || 0).toLocaleString()} records verified in sequence.` : auditChain.data?.brokenAt ? `Chain check failed at record ${auditChain.data.brokenAt}.` : "Audit validation is unavailable."}</p></div><button className="kyc-admin-secondary" onClick={() => { void auditChain.refetch(); void auditEvents.refetch(); }} disabled={auditChain.isFetching}><RefreshCw size={14} />Recheck</button></section>
    <section className="kyc-admin-panel"><div className="kyc-admin-panel-head"><div><span className="kyc-admin-kicker">Append-only activity</span><h2>Recent KYC events</h2><p>Latest 100 actions. Sensitive payload fields are excluded from this view.</p></div><span className="kyc-admin-count">{auditEvents.data?.length || 0} events</span></div>
      {auditEvents.isLoading ? <div className="kyc-admin-empty">Loading audit events…</div> : auditEvents.isError ? <div className="kyc-admin-error">Audit events could not be loaded.</div> : !auditEvents.data?.length ? <div className="kyc-admin-empty"><FileText size={20} /><strong>No KYC events recorded yet</strong><span>Journey and reviewer events will be listed here.</span></div> : <div className="kyc-admin-table-wrap"><table className="kyc-admin-table kyc-admin-audit-table"><thead><tr><th>Time</th><th>Event</th><th>Customer</th><th>Actor</th><th>Result</th><th>Reason</th></tr></thead><tbody>{auditEvents.data.map((event: any) => <tr key={event.id}><td>{dateLabel(event.createdAt)}</td><td><strong>{event.event}</strong><small>Profile {event.profileId ?? "—"}</small></td><td>{event.customerEmail || (event.customerId ? `Customer ${event.customerId}` : "—")}</td><td>{event.actorType}{event.actorEmail ? <small>{event.actorEmail}</small> : null}</td><td><span className={`kyc-admin-pill ${statusClass(event.result)}`}>{event.result || "—"}</span></td><td className="kyc-admin-audit-reason">{event.reason || "—"}</td></tr>)}</tbody></table></div>}
    </section>
  </>;

  const activeRegion = REGIONS.find(item => item.id === region)!;
  const ActiveIcon = activeRegion.icon;
  return <div className="portal-page kyc-admin-page arb-page">
    <header className="kyc-admin-header"><div><div className="kyc-admin-overline"><ShieldCheck size={14} /> Compliance operations · Administrator <span className="kyc-admin-header-divider">/</span> control plane 02</div><h1>KYC Control Center</h1><p>Configure the staged verification policy, review customer progress, and record evidence-based decisions from one workspace.</p></div><div className="kyc-admin-header-status"><span className={`kyc-admin-pill ${auditChain.data?.valid ? "verified" : "neutral"}`}><span className="kyc-admin-status-dot" />{auditChain.data?.valid ? "Audit chain valid" : "Audit check pending"}</span><span className={`kyc-admin-pill ${enforcementEnabled ? "verified" : "neutral"}`}>Withdrawal limits {enforcementEnabled ? "enforced" : "off"}</span><span className="kyc-admin-header-meta"><span>REFRESH</span> 15s · minimal-data view</span></div></header>
    <nav className="kyc-admin-tabs" aria-label="KYC control regions">{REGIONS.map(item => { const Icon = item.icon; return <button key={item.id} type="button" className={region === item.id ? "active" : ""} aria-current={region === item.id ? "page" : undefined} onClick={() => setRegion(item.id)}><Icon size={15} />{item.label}{item.id === "reviews" && reviewItems.length > 0 ? <span className="kyc-admin-tab-count">{reviewItems.length}</span> : null}</button>; })}</nav>
    <div className="kyc-admin-region-heading"><span className="kyc-admin-region-icon"><ActiveIcon size={17} /></span><div><span className="kyc-admin-kicker">KYC Control Center</span><h2>{activeRegion.label}</h2></div></div>
    {region === "overview" && renderOverview()}
    {region === "workflow" && renderWorkflow()}
    {region === "access" && renderAccess()}
    {region === "capture" && renderCapture()}
    {region === "governance" && renderGovernance()}
    {region === "screening" && renderScreening()}
    {region === "customers" && renderCustomers()}
    {region === "reviews" && renderReviews()}
    {region === "audit" && renderAudit()}
  </div>;
}
