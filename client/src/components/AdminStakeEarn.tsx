import { useState } from "react";
import { Check, Coins, HandCoins, PauseCircle, PlayCircle, RefreshCw, ShieldCheck, Trash2 } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { visibilityAwareRefetchInterval } from "../visibility-aware-polling";

const CATEGORY_OPTIONS = ["CORE_STAKING", "LIQUIDITY", "LENDING", "RESTAKING", "YIELD", "RWA"] as const;
const FREQUENCY_OPTIONS = ["DAILY", "WEEKLY", "MONTHLY"] as const;
const RISK_OPTIONS = ["LOW", "MODERATE", "ELEVATED", "HIGH"] as const;
const STATUS_FILTERS = ["ALL", "PENDING", "PROCESSING", "ACTIVE", "REWARD_ACCRUING", "SETTLING", "COMPLETED", "CANCELLED"] as const;

const label = (value: string) =>
  value.replace(/_/g, " ").toLowerCase().replace(/\b\w/g, (character) => character.toUpperCase());

const money = (minor: number | null | undefined, asset = "USD") => {
  const value = Number(minor || 0) / 100;
  try {
    return new Intl.NumberFormat(undefined, { style: "currency", currency: asset, maximumFractionDigits: 2 }).format(value);
  } catch {
    return `${asset} ${value.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  }
};

const percent = (bps: number | null | undefined) =>
  bps === null || bps === undefined ? "—" : `${(Number(bps) / 100).toFixed(Number(bps) % 100 === 0 ? 0 : 2)}%`;

type ProductForm = {
  name: string;
  category: string;
  asset: string;
  annualRatePct: string;
  durationDays: string;
  minMajor: string;
  maxMajor: string;
  rewardFrequency: string;
  lockDays: string;
  riskLevel: string;
  supportsCompounding: boolean;
  capacityMajor: string;
  status: "AVAILABLE" | "PAUSED";
  reason: string;
};

const emptyProduct = (): ProductForm => ({
  name: "",
  category: "CORE_STAKING",
  asset: "USD",
  annualRatePct: "",
  durationDays: "30",
  minMajor: "100",
  maxMajor: "1000000",
  rewardFrequency: "DAILY",
  lockDays: "0",
  riskLevel: "MODERATE",
  supportsCompounding: false,
  capacityMajor: "0",
  status: "AVAILABLE",
  reason: "",
});

type VolumeTierForm = { minMajor: string; bonusPct: string };

type SettingsForm = {
  enabled: boolean;
  defaultCompounding: boolean;
  autoCompoundEligible: boolean;
  maxActivePositionsPerCustomer: string;
  minAllocationMajor: string;
  announcement: string;
  earlyExitPenaltyPct: string;
  boostRatePct: string;
  boostDurationDays: string;
  boostEndsAt: string;
  referralProgramEnabled: boolean;
  referralCommissionPct: string;
  lockBonusPct: string;
  lockBonusMinDays: string;
  volumeTiers: VolumeTierForm[];
  topUpEnabled: boolean;
  goalsEnabled: boolean;
  achievementsEnabled: boolean;
  maturityDefaultAction: "SETTLE" | "ROLLOVER";
  gracePeriodDays: string;
};

const emptySettings = (): SettingsForm => ({
  enabled: true,
  defaultCompounding: false,
  autoCompoundEligible: true,
  maxActivePositionsPerCustomer: "25",
  minAllocationMajor: "1",
  announcement: "",
  earlyExitPenaltyPct: "0",
  boostRatePct: "0",
  boostDurationDays: "0",
  boostEndsAt: "",
  referralProgramEnabled: false,
  referralCommissionPct: "0",
  lockBonusPct: "0",
  lockBonusMinDays: "0",
  volumeTiers: [],
  topUpEnabled: true,
  goalsEnabled: true,
  achievementsEnabled: true,
  maturityDefaultAction: "SETTLE",
  gracePeriodDays: "3",
});

/**
 * Dedicated administrator console for Stake & Earn. Products published here are
 * the exact rows the customer portal sells from, so publishing a product makes
 * it immediately purchasable; pausing removes it from the customer desk without
 * disturbing existing positions. Settings control the desk-wide staking rules.
 */
export function AdminStakeEarn({ view }: { view: "products" | "positions" | "settings" | "audit" | "referrals" | "waitlist" }) {
  const utils = trpc.useUtils();
  const [message, setMessage] = useState("");
  const [messageKind, setMessageKind] = useState<"success" | "error">("success");
  const notify = (text: string, kind: "success" | "error" = "success") => {
    setMessage(text);
    setMessageKind(kind);
  };

  const products = trpc.adminOperations.stakeEarn.products.useQuery(undefined, {
    refetchInterval: (query) => visibilityAwareRefetchInterval(20000, query.state.fetchFailureCount),
  });
  const overview = trpc.adminOperations.stakeEarn.overview.useQuery(undefined, {
    refetchInterval: (query) => visibilityAwareRefetchInterval(20000, query.state.fetchFailureCount),
  });

  const [editingId, setEditingId] = useState<number | null>(null);
  const [form, setForm] = useState<ProductForm>(emptyProduct);
  const [showForm, setShowForm] = useState(false);

  const invalidateProducts = () => {
    utils.adminOperations.stakeEarn.products.invalidate();
    utils.adminOperations.stakeEarn.overview.invalidate();
    utils.adminOperations.stakeEarn.positions.invalidate();
    utils.adminOperations.stakeEarn.audit.invalidate();
  };

  const createProduct = trpc.adminOperations.stakeEarn.createProduct.useMutation({
    onSuccess: () => { invalidateProducts(); setShowForm(false); setForm(emptyProduct()); notify("Stake product published and now purchasable by customers."); },
    onError: (error) => notify(error.message, "error"),
  });
  const updateProduct = trpc.adminOperations.stakeEarn.updateProduct.useMutation({
    onSuccess: () => { invalidateProducts(); setEditingId(null); setShowForm(false); setForm(emptyProduct()); notify("Stake product updated."); },
    onError: (error) => notify(error.message, "error"),
  });
  const setStatus = trpc.adminOperations.stakeEarn.setProductStatus.useMutation({
    onSuccess: (row) => { invalidateProducts(); notify(`${row.name} is now ${row.status === "AVAILABLE" ? "published" : "paused"}.`); },
    onError: (error) => notify(error.message, "error"),
  });
  const removeProduct = trpc.adminOperations.stakeEarn.deleteProduct.useMutation({
    onSuccess: () => { invalidateProducts(); notify("Stake product deleted."); },
    onError: (error) => notify(error.message, "error"),
  });

  const beginEdit = (row: any) => {
    setEditingId(Number(row.id));
    setShowForm(true);
    setForm({
      name: String(row.name),
      category: String(row.category),
      asset: String(row.asset),
      annualRatePct: String(Number(row.annualRateBps) / 100),
      durationDays: String(row.durationDays),
      minMajor: String(Number(row.minMinor) / 100),
      maxMajor: String(Number(row.maxMinor) / 100),
      rewardFrequency: String(row.rewardFrequency),
      lockDays: String(row.lockDays),
      riskLevel: String(row.riskLevel),
      supportsCompounding: Boolean(row.supportsCompounding),
      capacityMajor: String(Number(row.capacityMinor || 0) / 100),
      status: row.status === "PAUSED" ? "PAUSED" : "AVAILABLE",
      reason: "",
    });
  };

  const submitProduct = () => {
    const payload = {
      name: form.name.trim(),
      category: form.category as any,
      asset: form.asset.trim().toUpperCase(),
      annualRateBps: Math.round(Number(form.annualRatePct) * 100),
      durationDays: Math.trunc(Number(form.durationDays)),
      minMinor: Math.round(Number(form.minMajor) * 100),
      maxMinor: Math.round(Number(form.maxMajor) * 100),
      rewardFrequency: form.rewardFrequency as any,
      lockDays: Math.trunc(Number(form.lockDays)),
      riskLevel: form.riskLevel as any,
      supportsCompounding: form.supportsCompounding,
      capacityMinor: Math.max(0, Math.round(Number(form.capacityMajor) * 100)),
      status: form.status,
      reason: form.reason.trim() || undefined,
    };
    if (editingId) updateProduct.mutate({ productId: editingId, ...payload });
    else createProduct.mutate(payload);
  };

  const confirmDelete = (row: any) => {
    const reason = window.prompt(`Delete stake product "${row.name}"? Enter a reason (products with customer positions cannot be deleted).`);
    if (reason === null) return;
    removeProduct.mutate({ productId: Number(row.id), reason: reason.trim() || undefined });
  };

  return (
    <div className="arb-page portal-page">
      <div className="portal-page-top">
        <div>
          <div className="eyebrow">Stake &amp; Earn · administrator console</div>
          <h1>{view === "products" ? "Stake Products" : view === "positions" ? "Customer Positions" : view === "settings" ? "Stake & Earn Settings" : view === "referrals" ? "Stake Referral Commissions" : view === "waitlist" ? "Stake Waitlist" : "Stake Audit Trail"}</h1>
          <p>Everything published here is the exact catalogue customers buy from — publishing a product makes it immediately purchasable.</p>
        </div>
      </div>

      {message && (
        <div className={messageKind === "error" ? "auth-error" : "test-notice"}>
          <ShieldCheck size={14} />
          <span>{message}</span>
        </div>
      )}

      {view === "products" && (
        <>
          {overview.data && (
            <div className="admin-kpi-grid">
              <div><span>Published products</span><strong>{overview.data.products.available}</strong><b>{overview.data.products.paused} paused · {overview.data.products.total} total</b></div>
              <div><span>Active positions</span><strong>{overview.data.positions.active}</strong><b>{money(overview.data.positions.allocatedMinor)} allocated</b></div>
              <div><span>Rewards posted</span><strong>{money(overview.data.rewards.rewardsMinor)}</strong><b>{overview.data.rewards.posted} reward entries</b></div>
            </div>
          )}

          <div className="settings-card">
            <div className="eyebrow">{editingId ? `Edit product #${editingId}` : "Publish a new stake product"}</div>
            <button className="secondary-button" type="button" onClick={() => { setShowForm((open) => !open); if (showForm) { setEditingId(null); setForm(emptyProduct()); } }}>
              {showForm ? "Hide editor" : "New stake product"} <Coins size={14} />
            </button>
            {showForm && (
              <div>
                <div className="form-two">
                  <label>Product name<input value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} placeholder="e.g. Premium Core Staking" /></label>
                  <label>Category<select value={form.category} onChange={(event) => setForm({ ...form, category: event.target.value })}>{CATEGORY_OPTIONS.map((option) => <option key={option} value={option}>{label(option)}</option>)}</select></label>
                </div>
                <div className="form-two">
                  <label>Wallet / asset code<input value={form.asset} onChange={(event) => setForm({ ...form, asset: event.target.value.toUpperCase() })} placeholder="USD" /></label>
                  <label>Annual rate (%)<input type="number" min="0" step="0.01" value={form.annualRatePct} onChange={(event) => setForm({ ...form, annualRatePct: event.target.value })} placeholder="6.20" /></label>
                </div>
                <div className="form-two">
                  <label>Duration (days)<input type="number" min="1" step="1" value={form.durationDays} onChange={(event) => setForm({ ...form, durationDays: event.target.value })} /></label>
                  <label>Lock period (days)<input type="number" min="0" step="1" value={form.lockDays} onChange={(event) => setForm({ ...form, lockDays: event.target.value })} /></label>
                </div>
                <div className="form-two">
                  <label>Minimum allocation<input type="number" min="1" step="0.01" value={form.minMajor} onChange={(event) => setForm({ ...form, minMajor: event.target.value })} /></label>
                  <label>Maximum allocation<input type="number" min="1" step="0.01" value={form.maxMajor} onChange={(event) => setForm({ ...form, maxMajor: event.target.value })} /></label>
                </div>
                <div className="form-two">
                  <label>Product capacity (0 = unlimited)<input type="number" min="0" step="0.01" value={form.capacityMajor} onChange={(event) => setForm({ ...form, capacityMajor: event.target.value })} /></label>
                  <label>Reward frequency<select value={form.rewardFrequency} onChange={(event) => setForm({ ...form, rewardFrequency: event.target.value })}>{FREQUENCY_OPTIONS.map((option) => <option key={option} value={option}>{label(option)}</option>)}</select></label>
                </div>
                <div className="form-two">
                  <label>Risk level<select value={form.riskLevel} onChange={(event) => setForm({ ...form, riskLevel: event.target.value })}>{RISK_OPTIONS.map((option) => <option key={option} value={option}>{label(option)}</option>)}</select></label>
                  <label>Status<select value={form.status} onChange={(event) => setForm({ ...form, status: event.target.value as "AVAILABLE" | "PAUSED" })}><option value="AVAILABLE">Published (purchasable)</option><option value="PAUSED">Paused (hidden from customers)</option></select></label>
                </div>
                <label className="admin-checkbox-label"><input type="checkbox" checked={form.supportsCompounding} onChange={(event) => setForm({ ...form, supportsCompounding: event.target.checked })} /> Supports compounding</label>
                <label>Reason / note (recorded in the audit trail)<textarea value={form.reason} onChange={(event) => setForm({ ...form, reason: event.target.value })} placeholder="Why this product is being published or changed" /></label>
                <button className="primary-button" disabled={createProduct.isPending || updateProduct.isPending} onClick={submitProduct}>
                  {editingId ? "Save product" : "Publish product"} <Check size={14} />
                </button>
              </div>
            )}
          </div>

          <div className="admin-table-card">
            <div className="customer-table-head"><span>Product</span><span>Rate / term</span><span>Limits</span><span>Status</span><span>Positions</span><span>Actions</span></div>
            {(products.data || []).map((row: any) => (
              <div className="customer-table-row" key={row.id}>
                <div><strong>{row.name}</strong><span>{label(row.category)} · {row.asset} · {label(row.rewardFrequency)} · {label(row.riskLevel)}</span></div>
                <span>{percent(row.annualRateBps)} · {row.durationDays}d{row.lockDays ? ` (lock ${row.lockDays}d)` : ""}</span>
                <span>{money(row.minMinor, row.asset)} – {money(row.maxMinor, row.asset)}<br />{Number(row.capacityMinor) > 0 ? `Capacity ${money(row.capacityMinor, row.asset)} · ${money(Math.max(0, Number(row.capacityMinor) - Number(row.principalActiveMinor)), row.asset)} left` : "Unlimited capacity"}</span>
                <span className="customer-status">{row.status === "AVAILABLE" ? "Published" : "Paused"}</span>
                <span>{row.positionsActive} active / {row.positionsTotal} total · {money(row.principalActiveMinor, row.asset)} held</span>
                <div className="admin-nav-item-wrap">
                  <button type="button" onClick={() => beginEdit(row)}>Edit</button>
                  <button type="button" disabled={setStatus.isPending} onClick={() => setStatus.mutate({ productId: Number(row.id), status: row.status === "AVAILABLE" ? "PAUSED" : "AVAILABLE", reason: "Status changed from Stake Products console" })}>
                    {row.status === "AVAILABLE" ? <><PauseCircle size={14} /> Pause</> : <><PlayCircle size={14} /> Publish</>}
                  </button>
                  <button type="button" disabled={removeProduct.isPending} onClick={() => confirmDelete(row)}><Trash2 size={14} /> Delete</button>
                </div>
              </div>
            ))}
            {!products.isLoading && !(products.data || []).length && <div className="empty-state"><Coins size={24} /><strong>No stake products yet.</strong><span>Publish a product to make it purchasable by customers.</span></div>}
          </div>
        </>
      )}

      {view === "positions" && <StakePositions onNotify={notify} />}
      {view === "settings" && <StakeSettings onNotify={notify} />}
      {view === "audit" && <StakeAudit />}
      {view === "referrals" && <StakeReferrals />}
      {view === "waitlist" && <StakeWaitlist />}
    </div>
  );
}

function StakeReferrals() {
  const referrals = trpc.adminOperations.stakeEarn.referrals.useQuery({ limit: 200 }, {
    refetchInterval: (query) => visibilityAwareRefetchInterval(30000, query.state.fetchFailureCount),
  });
  return (
    <div className="admin-table-card">
      {referrals.data && (
        <div className="admin-kpi-grid">
          <div><span>Referral positions</span><strong>{referrals.data.total}</strong><b>Referred customers who staked</b></div>
          <div><span>Commission paid</span><strong>{money(referrals.data.commissionMinor)}</strong><b>Across the desk</b></div>
        </div>
      )}
      <div className="customer-table-head"><span>When</span><span>Referrer</span><span>Referred customer</span><span>Principal</span><span>Commission</span></div>
      {(referrals.data?.referrals || []).map((row: any) => (
        <div className="customer-table-row" key={row.id}>
          <span>{new Date(row.createdAt).toLocaleString()}</span>
          <span>{row.referrerEmail || `User #${row.referrerUserId}`}</span>
          <span>{row.referredEmail || `User #${row.referredUserId}`} · position #{row.positionId}</span>
          <span>{money(row.principalMinor, row.asset)}</span>
          <span>{money(row.commissionMinor, row.asset)}</span>
        </div>
      ))}
      {!referrals.isLoading && !(referrals.data?.referrals || []).length && <div className="empty-state"><HandCoins size={24} /><strong>No referral commissions yet.</strong><span>Enable the referral programme in settings; commissions appear here when a referred customer opens a position.</span></div>}
    </div>
  );
}

function StakeWaitlist() {
  const waitlist = trpc.adminOperations.stakeEarn.waitlist.useQuery({ limit: 200 }, {
    refetchInterval: (query) => visibilityAwareRefetchInterval(30000, query.state.fetchFailureCount),
  });
  return (
    <div className="admin-table-card">
      <div className="customer-table-head"><span>When</span><span>Customer</span><span>Product</span><span>Status</span></div>
      {(waitlist.data || []).map((row: any) => (
        <div className="customer-table-row" key={row.id}>
          <span>{new Date(row.createdAt).toLocaleString()}</span>
          <span>{row.customerName || `User #${row.userId}`}<br />{row.customerEmail || "—"}</span>
          <span>{row.productName}</span>
          <span className="customer-status">{label(row.status)}</span>
        </div>
      ))}
      {!waitlist.isLoading && !(waitlist.data || []).length && <div className="empty-state"><HandCoins size={24} /><strong>No customers are waiting.</strong><span>Customers can join a waitlist for paused or sold-out products.</span></div>}
    </div>
  );
}

function StakePositions({ onNotify }: { onNotify: (text: string, kind?: "success" | "error") => void }) {
  const [status, setStatus] = useState<string>("ALL");
  const [search, setSearch] = useState("");
  const positions = trpc.adminOperations.stakeEarn.positions.useQuery(
    { status: status === "ALL" ? undefined : status, search: search.trim() || undefined, limit: 200 },
    { refetchInterval: (query) => visibilityAwareRefetchInterval(20000, query.state.fetchFailureCount) },
  );
  return (
    <div className="admin-table-card">
      <div className="form-two">
        <label>Status filter<select value={status} onChange={(event) => { setStatus(event.target.value); onNotify(""); }}>{STATUS_FILTERS.map((option) => <option key={option} value={option}>{option === "ALL" ? "All statuses" : label(option)}</option>)}</select></label>
        <label>Search<input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Position code, product, customer name or email" /></label>
      </div>
      <div className="customer-table-head"><span>Position</span><span>Customer</span><span>Product</span><span>Principal</span><span>Rewards</span><span>Status</span></div>
      {(positions.data?.positions || []).map((row: any) => (
        <div className="customer-table-row" key={row.id}>
          <div><strong>{row.positionCode}</strong><span>{new Date(row.openedAt).toLocaleDateString()} → {new Date(row.maturityAt).toLocaleDateString()}</span></div>
          <div><strong>{row.customerName || `User #${row.userId}`}</strong><span>{row.customerEmail || "—"}</span></div>
          <span>{row.productName}<br />{percent(row.annualRateBps)} · {label(row.rewardFrequency)}</span>
          <span>{money(row.principalMinor, row.asset)}</span>
          <span>{money(row.rewardMinor, row.asset)} · {row.rewardCount} entries</span>
          <span className="customer-status">{label(row.status)}</span>
        </div>
      ))}
      {!positions.isLoading && !(positions.data?.positions || []).length && <div className="empty-state"><HandCoins size={24} /><strong>No positions found.</strong><span>Customer stake positions will appear here as they are opened.</span></div>}
      <p className="admin-note" role="note">Showing {positions.data?.positions?.length || 0} of {positions.data?.total || 0} positions.</p>
    </div>
  );
}

function StakeSettings({ onNotify }: { onNotify: (text: string, kind?: "success" | "error") => void }) {
  const utils = trpc.useUtils();
  const settings = trpc.adminOperations.stakeEarn.settings.useQuery();
  const [draft, setDraft] = useState<SettingsForm | null>(null);
  const update = trpc.adminOperations.stakeEarn.updateSettings.useMutation({
    onSuccess: () => { utils.adminOperations.stakeEarn.settings.invalidate(); onNotify("Stake & Earn settings saved."); },
    onError: (error) => onNotify(error.message, "error"),
  });
  const current: SettingsForm = draft ?? (settings.data
    ? {
        enabled: settings.data.enabled,
        defaultCompounding: settings.data.defaultCompounding,
        autoCompoundEligible: settings.data.autoCompoundEligible,
        maxActivePositionsPerCustomer: String(settings.data.maxActivePositionsPerCustomer),
        minAllocationMajor: String(settings.data.minAllocationMinor / 100),
        announcement: settings.data.announcement,
        earlyExitPenaltyPct: String(settings.data.earlyExitPenaltyBps / 100),
        boostRatePct: String(settings.data.boostRateBps / 100),
        boostDurationDays: String(settings.data.boostDurationDays),
        boostEndsAt: String((settings.data as any).boostEndsAt || ""),
        referralProgramEnabled: Boolean((settings.data as any).referralProgramEnabled),
        referralCommissionPct: String(settings.data.referralCommissionBps / 100),
        lockBonusPct: String(Number((settings.data as any).lockBonusBps || 0) / 100),
        lockBonusMinDays: String(Number((settings.data as any).lockBonusMinDays || 0)),
        volumeTiers: (((settings.data as any).volumeTiers || []) as any[]).map((tier) => ({ minMajor: String(Number(tier.minMinor) / 100), bonusPct: String(Number(tier.bonusBps) / 100) })),
        topUpEnabled: (settings.data as any).topUpEnabled !== false,
        goalsEnabled: (settings.data as any).goalsEnabled !== false,
        achievementsEnabled: (settings.data as any).achievementsEnabled !== false,
        maturityDefaultAction: ((settings.data as any).maturityDefaultAction === "ROLLOVER" ? "ROLLOVER" : "SETTLE"),
        gracePeriodDays: String(settings.data.gracePeriodDays),
      }
    : emptySettings());
  const set = (patch: Partial<SettingsForm>) => setDraft({ ...current, ...patch });
  const save = () => {
    update.mutate({
      enabled: current.enabled,
      defaultCompounding: current.defaultCompounding,
      autoCompoundEligible: current.autoCompoundEligible,
      maxActivePositionsPerCustomer: Math.trunc(Number(current.maxActivePositionsPerCustomer)),
      minAllocationMinor: Math.round(Number(current.minAllocationMajor) * 100),
      announcement: current.announcement,
      earlyExitPenaltyBps: Math.round(Number(current.earlyExitPenaltyPct) * 100),
      boostRateBps: Math.round(Number(current.boostRatePct) * 100),
      boostDurationDays: Math.trunc(Number(current.boostDurationDays)),
      boostEndsAt: current.boostEndsAt.trim(),
      referralProgramEnabled: current.referralProgramEnabled,
      referralCommissionBps: Math.round(Number(current.referralCommissionPct) * 100),
      lockBonusBps: Math.round(Number(current.lockBonusPct) * 100),
      lockBonusMinDays: Math.trunc(Number(current.lockBonusMinDays)),
      volumeTiers: current.volumeTiers
        .map((tier) => ({ minMinor: Math.round(Number(tier.minMajor) * 100), bonusBps: Math.round(Number(tier.bonusPct) * 100) }))
        .filter((tier) => Number.isFinite(tier.minMinor) && tier.minMinor >= 0 && Number.isFinite(tier.bonusBps) && tier.bonusBps >= 0),
      topUpEnabled: current.topUpEnabled,
      goalsEnabled: current.goalsEnabled,
      achievementsEnabled: current.achievementsEnabled,
      maturityDefaultAction: current.maturityDefaultAction,
      gracePeriodDays: Math.trunc(Number(current.gracePeriodDays)),
    });
  };
  const setTier = (index: number, patch: Partial<VolumeTierForm>) =>
    set({ volumeTiers: current.volumeTiers.map((tier, i) => (i === index ? { ...tier, ...patch } : tier)) });
  return (
    <div className="settings-card">
      <div className="eyebrow">Desk-wide staking rules</div>
      <h2>Stake &amp; Earn settings</h2>
      <div className="form-two">
        <label className="admin-checkbox-label"><input type="checkbox" checked={current.enabled} onChange={(event) => set({ enabled: event.target.checked })} /> Stake &amp; Earn enabled for customers</label>
        <label className="admin-checkbox-label"><input type="checkbox" checked={current.defaultCompounding} onChange={(event) => set({ defaultCompounding: event.target.checked })} /> Default compounding on</label>
      </div>
      <div className="form-two">
        <label className="admin-checkbox-label"><input type="checkbox" checked={current.autoCompoundEligible} onChange={(event) => set({ autoCompoundEligible: event.target.checked })} /> Auto-compound eligible products</label>
        <label>Max active positions per customer<input type="number" min="1" step="1" value={current.maxActivePositionsPerCustomer} onChange={(event) => set({ maxActivePositionsPerCustomer: event.target.value })} /></label>
      </div>
      <div className="form-two">
        <label>Minimum allocation<input type="number" min="0" step="0.01" value={current.minAllocationMajor} onChange={(event) => set({ minAllocationMajor: event.target.value })} /></label>
        <label>Grace period (days)<input type="number" min="0" step="1" value={current.gracePeriodDays} onChange={(event) => set({ gracePeriodDays: event.target.value })} /></label>
      </div>
      <div className="form-two">
        <label>Rate boost (%)<input type="number" min="0" step="0.01" value={current.boostRatePct} onChange={(event) => set({ boostRatePct: event.target.value })} /></label>
        <label>Boost duration (days)<input type="number" min="0" step="1" value={current.boostDurationDays} onChange={(event) => set({ boostDurationDays: event.target.value })} /></label>
      </div>
      <div className="form-two">
        <label>Boost ends at (blank = no expiry)<input type="datetime-local" value={current.boostEndsAt.slice(0, 16)} onChange={(event) => set({ boostEndsAt: event.target.value })} /></label>
        <label>Maturity default action<select value={current.maturityDefaultAction} onChange={(event) => set({ maturityDefaultAction: event.target.value as "SETTLE" | "ROLLOVER" })}><option value="SETTLE">Release principal at maturity</option><option value="ROLLOVER">Auto-roll into a new term</option></select></label>
      </div>
      <div className="form-two">
        <label className="admin-checkbox-label"><input type="checkbox" checked={current.referralProgramEnabled} onChange={(event) => set({ referralProgramEnabled: event.target.checked })} /> Referral programme enabled</label>
        <label>Referral commission (%)<input type="number" min="0" step="0.01" value={current.referralCommissionPct} onChange={(event) => set({ referralCommissionPct: event.target.value })} /></label>
      </div>
      <div className="form-two">
        <label>Lock-loyalty bonus (%)<input type="number" min="0" step="0.01" value={current.lockBonusPct} onChange={(event) => set({ lockBonusPct: event.target.value })} /></label>
        <label>Lock-loyalty minimum days<input type="number" min="0" step="1" value={current.lockBonusMinDays} onChange={(event) => set({ lockBonusMinDays: event.target.value })} /></label>
      </div>
      <div className="form-two">
        <label>Early-exit penalty (%)<input type="number" min="0" step="0.01" value={current.earlyExitPenaltyPct} onChange={(event) => set({ earlyExitPenaltyPct: event.target.value })} /></label>
      </div>
      <div className="form-two">
        <label className="admin-checkbox-label"><input type="checkbox" checked={current.topUpEnabled} onChange={(event) => set({ topUpEnabled: event.target.checked })} /> Position top-ups enabled</label>
        <label className="admin-checkbox-label"><input type="checkbox" checked={current.goalsEnabled} onChange={(event) => set({ goalsEnabled: event.target.checked })} /> Savings goals enabled</label>
      </div>
      <div className="form-two">
        <label className="admin-checkbox-label"><input type="checkbox" checked={current.achievementsEnabled} onChange={(event) => set({ achievementsEnabled: event.target.checked })} /> Achievement badges enabled</label>
      </div>
      <div className="settings-card">
        <div className="eyebrow">Volume-tier rate bonuses</div>
        <p className="admin-note">Larger allocations earn a higher effective rate. The highest qualifying bonus applies.</p>
        {current.volumeTiers.map((tier, index) => (
          <div className="form-two" key={index}>
            <label>Minimum allocation for bonus<input type="number" min="0" step="0.01" value={tier.minMajor} onChange={(event) => setTier(index, { minMajor: event.target.value })} /></label>
            <label>Bonus rate (%)<input type="number" min="0" step="0.01" value={tier.bonusPct} onChange={(event) => setTier(index, { bonusPct: event.target.value })} /></label>
            <button className="secondary-button" type="button" onClick={() => set({ volumeTiers: current.volumeTiers.filter((_, i) => i !== index) })}><Trash2 size={14} /> Remove tier</button>
          </div>
        ))}
        <button className="secondary-button" type="button" disabled={current.volumeTiers.length >= 20} onClick={() => set({ volumeTiers: [...current.volumeTiers, { minMajor: "0", bonusPct: "0" }] })}>Add volume tier <Coins size={14} /></button>
      </div>
      <label>Customer announcement<textarea value={current.announcement} onChange={(event) => set({ announcement: event.target.value })} placeholder="Optional message shown at the top of the customer Stake & Earn page" /></label>
      <button className="primary-button" disabled={update.isPending} onClick={save}>Save settings <Check size={14} /></button>
    </div>
  );
}

function StakeAudit() {
  const audit = trpc.adminOperations.stakeEarn.audit.useQuery({ limit: 100 }, {
    refetchInterval: (query) => visibilityAwareRefetchInterval(30000, query.state.fetchFailureCount),
  });
  return (
    <div className="admin-table-card">
      <div className="customer-table-head"><span>When</span><span>Actor</span><span>Action</span><span>Product</span><span>Reason</span></div>
      {(audit.data || []).map((row: any) => (
        <div className="customer-table-row" key={row.id}>
          <span>{new Date(row.createdAt).toLocaleString()}</span>
          <span>{row.actorEmail || (row.actorUserId ? `Admin #${row.actorUserId}` : "System")}</span>
          <span>{label(row.action)}</span>
          <span>#{row.entityId}</span>
          <span>{row.reason || "—"}</span>
        </div>
      ))}
      {!audit.isLoading && !(audit.data || []).length && <div className="empty-state"><RefreshCw size={24} /><strong>No stake-product changes recorded yet.</strong><span>Publishing, editing, pausing or deleting a product is recorded here.</span></div>}
    </div>
  );
}
