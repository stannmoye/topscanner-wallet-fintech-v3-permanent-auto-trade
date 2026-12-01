import { useEffect, useMemo, useState } from "react";
import {
  CalendarClock,
  Coins,
  Layers,
  Plus,
  Save,
  Sparkles,
  Trash2,
  Wand2,
} from "lucide-react";
import { trpc } from "@/lib/trpc";
import {
  BONUS_CAMPAIGN_TYPES,
  BONUS_TYPE_CATALOGUE,
  MAX_BULK_BONUS_BATCH,
  type BonusCampaign,
  type BonusCampaignType,
  type BonusCreditBucket,
  type BonusRedemptionScope,
  type BonusValueType,
} from "@shared/bonuses";

const CRYPTO_CURRENCIES = new Set(["BTC", "ETH", "USDT", "USDC", "SOL"]);

function scaleFor(currency: string): number {
  return CRYPTO_CURRENCIES.has(currency.toUpperCase()) ? 8 : 2;
}

function toMinor(amount: number, currency: string): number {
  const scale = scaleFor(currency);
  return Math.round((Number.isFinite(amount) ? amount : 0) * Math.pow(10, scale));
}

function fromMinor(amountMinor: number | null, currency: string): number {
  if (amountMinor === null || amountMinor === undefined) return 0;
  return Number(amountMinor) / Math.pow(10, scaleFor(currency));
}

function formatMoney(amountMinor: number | null, currency: string): string {
  const scale = scaleFor(currency);
  const value = fromMinor(amountMinor, currency);
  return `${value.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: scale })} ${currency.toUpperCase()}`;
}

function formatPercent(bps: number | null): string {
  if (!bps) return "0%";
  return `${(bps / 100).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%`;
}

function toLocalInput(iso: string | null | undefined): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return "";
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function fromLocalInput(value: string): string | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

type CampaignDraft = {
  id?: number;
  code: string;
  name: string;
  description: string;
  bonusType: BonusCampaignType;
  redemptionScope: BonusRedemptionScope;
  valueType: BonusValueType;
  currency: string;
  /** Displayed as a major-unit amount; converted to minor units on submit. */
  amount: number;
  /** Displayed as a percentage; converted to basis points on submit. */
  percent: number;
  percentageBase: number;
  maxCredit: number;
  creditBucket: BonusCreditBucket;
  minBalance: number;
  perCustomerLimit: number;
  maxRedemptions: number | null;
  startsAt: string;
  expiresAt: string;
  isActive: boolean;
  bannerText: string;
};

const EMPTY_DRAFT: CampaignDraft = {
  code: "",
  name: "",
  description: "",
  bonusType: "universal",
  redemptionScope: "universal",
  valueType: "credit",
  currency: "USD",
  amount: 10,
  percent: 5,
  percentageBase: 100,
  maxCredit: 0,
  creditBucket: "promotional",
  minBalance: 0,
  perCustomerLimit: 1,
  maxRedemptions: null,
  startsAt: "",
  expiresAt: "",
  isActive: true,
  bannerText: "",
};

function toDraft(campaign: BonusCampaign): CampaignDraft {
  return {
    id: campaign.id,
    code: campaign.code,
    name: campaign.name,
    description: campaign.description,
    bonusType: campaign.bonusType,
    redemptionScope: campaign.redemptionScope,
    valueType: campaign.valueType,
    currency: campaign.currency,
    amount: campaign.valueType === "credit" ? fromMinor(campaign.valueMinor, campaign.currency) : 0,
    percent: campaign.valueType === "percentage" ? (campaign.valuePercentBps ?? 0) / 100 : 0,
    percentageBase: fromMinor(campaign.percentageBaseMinor, campaign.currency),
    maxCredit: fromMinor(campaign.maxCreditMinor, campaign.currency),
    creditBucket: campaign.creditBucket,
    minBalance: fromMinor(campaign.minBalanceMinor, campaign.currency),
    perCustomerLimit: campaign.perCustomerLimit,
    maxRedemptions: campaign.maxRedemptions,
    startsAt: toLocalInput(campaign.startsAt),
    expiresAt: toLocalInput(campaign.expiresAt),
    isActive: campaign.isActive,
    bannerText: campaign.bannerText,
  };
}

const STATUS_LABEL: Record<string, string> = {
  active: "Active",
  scheduled: "Scheduled",
  expired: "Expired",
  exhausted: "Fully claimed",
  inactive: "Paused",
};

type Props = { focus?: string };

/**
 * The Bonus & Promo Code control room. Administrators design the whole
 * programme here: the customer-banner policy, the eleven bonus types, universal
 * or single-use scope, fixed-credit or capped-percentage rewards, eligibility
 * gates, open/expiry windows, bulk code minting and the redemption ledger. Every
 * value the customer rail shows comes from this screen.
 */
export function AdminBonuses({ focus }: Props) {
  const state = trpc.bonuses.state.useQuery();
  const utils = trpc.useUtils();
  const saveSettings = trpc.bonuses.saveSettings.useMutation();
  const saveCampaign = trpc.bonuses.saveCampaign.useMutation();
  const deleteCampaign = trpc.bonuses.deleteCampaign.useMutation();
  const generateBulk = trpc.bonuses.generateBulk.useMutation();

  const [enabled, setEnabled] = useState(true);
  const [headline, setHeadline] = useState("Your bonus rewards");
  const [subheading, setSubheading] = useState("");
  const [revealCodes, setRevealCodes] = useState(true);

  const [draft, setDraft] = useState<CampaignDraft>(EMPTY_DRAFT);
  const [bulkCount, setBulkCount] = useState(10);
  const [bulkLabel, setBulkLabel] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    const settings = state.data?.settings;
    if (!settings) return;
    setEnabled(settings.enabled);
    setHeadline(settings.headline);
    setSubheading(settings.subheading);
    setRevealCodes(settings.revealCodes);
  }, [state.data]);

  const campaigns = useMemo(() => state.data?.campaigns ?? [], [state.data]);
  const summary = state.data?.summary;
  const redemptions = state.data?.redemptions ?? [];
  const catalogue = state.data?.typeCatalogue ?? BONUS_TYPE_CATALOGUE;
  const busy = saveSettings.isPending || saveCampaign.isPending || deleteCampaign.isPending || generateBulk.isPending;
  const disabled = state.isLoading || state.isError || busy;

  const setField = <K extends keyof CampaignDraft>(key: K, value: CampaignDraft[K]) =>
    setDraft((current) => ({ ...current, [key]: value }));

  const specPayload = () => ({
    name: draft.name.trim(),
    description: draft.description.trim(),
    bonusType: draft.bonusType,
    redemptionScope: draft.redemptionScope,
    valueType: draft.valueType,
    currency: draft.currency.trim().toUpperCase() || "USD",
    valueMinor: draft.valueType === "credit" ? toMinor(draft.amount, draft.currency) : null,
    valuePercentBps: draft.valueType === "percentage" ? Math.round(draft.percent * 100) : null,
    percentageBaseMinor: draft.valueType === "percentage" ? toMinor(draft.percentageBase, draft.currency) : null,
    maxCreditMinor: draft.valueType === "percentage" && draft.maxCredit > 0 ? toMinor(draft.maxCredit, draft.currency) : null,
    creditBucket: draft.creditBucket,
    minBalanceMinor: draft.minBalance > 0 ? toMinor(draft.minBalance, draft.currency) : null,
    perCustomerLimit: draft.perCustomerLimit,
    maxRedemptions: draft.redemptionScope === "single_use" ? 1 : draft.maxRedemptions,
    startsAt: fromLocalInput(draft.startsAt),
    expiresAt: fromLocalInput(draft.expiresAt),
    isActive: draft.isActive,
    bannerText: draft.bannerText.trim(),
  });

  const persistSettings = async () => {
    setNotice("");
    setError("");
    try {
      await saveSettings.mutateAsync({ enabled, headline: headline.trim(), subheading: subheading.trim(), revealCodes });
      await utils.bonuses.state.invalidate();
      setNotice("Banner policy saved. The customer rail reflects it on the next load.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save the banner policy.");
    }
  };

  const previewCode = async () => {
    setError("");
    try {
      const result = await utils.bonuses.previewCode.fetch({ bonusType: draft.bonusType });
      setField("code", result.code);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not generate a code.");
    }
  };

  const persistCampaign = async () => {
    setNotice("");
    setError("");
    try {
      await saveCampaign.mutateAsync({ id: draft.id, code: draft.code.trim().toUpperCase(), ...specPayload() });
      await utils.bonuses.state.invalidate();
      setNotice(draft.id ? "Bonus updated." : "Bonus created and ready to publish.");
      setDraft(EMPTY_DRAFT);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save the bonus.");
    }
  };

  const removeCampaign = async (campaign: BonusCampaign) => {
    setNotice("");
    setError("");
    try {
      await deleteCampaign.mutateAsync({ id: campaign.id });
      await utils.bonuses.state.invalidate();
      if (draft.id === campaign.id) setDraft(EMPTY_DRAFT);
      setNotice("Bonus deleted.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not delete the bonus.");
    }
  };

  const runBulk = async () => {
    setNotice("");
    setError("");
    try {
      const result = await generateBulk.mutateAsync({
        count: bulkCount,
        batchLabel: bulkLabel.trim() || draft.name.trim(),
        ...specPayload(),
        // Bulk batches are stacks of independent single-use codes unless the
        // administrator explicitly builds a universal code.
        redemptionScope: draft.redemptionScope,
      });
      await utils.bonuses.state.invalidate();
      setNotice(`Generated ${result.count} unique codes under batch "${result.batchLabel}".`);
      setBulkLabel("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not generate the bulk batch.");
    }
  };

  const toggleActive = async (campaign: BonusCampaign) => {
    setNotice("");
    setError("");
    try {
      await saveCampaign.mutateAsync({
        id: campaign.id,
        code: campaign.code,
        name: campaign.name,
        description: campaign.description,
        bonusType: campaign.bonusType,
        redemptionScope: campaign.redemptionScope,
        valueType: campaign.valueType,
        currency: campaign.currency,
        valueMinor: campaign.valueMinor,
        valuePercentBps: campaign.valuePercentBps,
        percentageBaseMinor: campaign.percentageBaseMinor,
        maxCreditMinor: campaign.maxCreditMinor,
        creditBucket: campaign.creditBucket,
        minBalanceMinor: campaign.minBalanceMinor,
        perCustomerLimit: campaign.perCustomerLimit,
        maxRedemptions: campaign.maxRedemptions,
        startsAt: campaign.startsAt,
        expiresAt: campaign.expiresAt,
        isActive: !campaign.isActive,
        bannerText: campaign.bannerText,
      });
      await utils.bonuses.state.invalidate();
      setNotice(campaign.isActive ? "Bonus paused." : "Bonus activated.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not change the bonus state.");
    }
  };

  return (
    <div className="portal-page arb-page arb-stack arb-bonuses-admin">
      <div className="portal-page-top">
        <div>
          <div className="eyebrow">Platform configuration · Bonus &amp; promo codes</div>
          <h1>Bonus &amp; promo codes</h1>
          <p>Mint universal or single-use promo codes, pay a fixed credit or a capped percentage, set expiry and budgets, generate bulk batches and control the customer bonus banner.</p>
        </div>
        <span className="admin-live-chip"><span className="pulse" /> {summary?.activeCampaigns ?? 0} active · {campaigns.length} total</span>
      </div>

      {state.isLoading && <div className="settings-card" role="status">Loading the bonus programme…</div>}
      {state.isError && (
        <div className="settings-card" role="alert">
          <p>The bonus programme could not be loaded. Retry before making changes.</p>
          <button type="button" className="primary-button" disabled={state.isFetching} onClick={() => void state.refetch()}>
            {state.isFetching ? "Retrying…" : "Retry loading"}
          </button>
        </div>
      )}

      {summary && (
        <div className="admin-kpi-grid" data-focus={focus}>
          <div><span>Total codes</span><strong>{summary.totalCampaigns}</strong><b>Stored in the programme</b></div>
          <div><span>Active</span><strong>{summary.activeCampaigns}</strong><b>Live and claimable now</b></div>
          <div><span>Expired</span><strong>{summary.expiredCampaigns}</strong><b>Past their expiry window</b></div>
          <div><span>Redemptions</span><strong>{summary.totalRedemptions}</strong><b>Codes claimed by customers</b></div>
          <div><span>Credited</span><strong>{formatMoney(summary.totalCreditedMinor, "USD")}</strong><b>Across all currencies (USD shown)</b></div>
        </div>
      )}

      <section className="settings-card">
        <div className="eyebrow">Banner policy</div>
        <h2>How the customer bonus banner behaves</h2>
        <p>Switch the programme on or off, choose the wording customers see on their rail, and decide whether claimable codes are shown openly or customers must enter them.</p>
        <div className="arb-promo-settings-grid">
          <label className="arb-appearance-field">
            <span>Bonus programme</span>
            <select value={enabled ? "on" : "off"} disabled={disabled} onChange={(event) => setEnabled(event.target.value === "on")}>
              <option value="on">Enabled — visible on the customer rail</option>
              <option value="off">Disabled — hidden from customers</option>
            </select>
          </label>
          <label className="arb-appearance-field">
            <span>Reveal claimable codes</span>
            <select value={revealCodes ? "on" : "off"} disabled={disabled} onChange={(event) => setRevealCodes(event.target.value === "on")}>
              <option value="on">Show the code with a Claim button</option>
              <option value="off">Require the customer to type the code</option>
            </select>
          </label>
          <label className="arb-appearance-field">
            <span>Banner headline</span>
            <input type="text" maxLength={120} value={headline} disabled={disabled} onChange={(event) => setHeadline(event.target.value)} />
          </label>
          <label className="arb-appearance-field">
            <span>Banner subheading</span>
            <input type="text" maxLength={240} value={subheading} disabled={disabled} onChange={(event) => setSubheading(event.target.value)} />
          </label>
        </div>
        <div className="arb-appearance-actions">
          <button type="button" className="primary-button" disabled={disabled} onClick={() => void persistSettings()}>
            <Save size={15} /> {saveSettings.isPending ? "Saving…" : "Save banner policy"}
          </button>
        </div>
      </section>

      <section className="settings-card">
        <div className="eyebrow">{draft.id ? `Edit bonus #${draft.id}` : "Create a bonus"}</div>
        <h2>Bonus designer</h2>
        <p>Pick a bonus type, choose whether every customer can use it or it is claimed only once, set the reward as a fixed credit or a capped percentage of a reference amount, then add eligibility, budgets and an expiry window.</p>

        <div className="arb-bonus-type-grid" role="radiogroup" aria-label="Bonus type">
          {BONUS_CAMPAIGN_TYPES.map((type) => {
            const meta = catalogue[type];
            const active = draft.bonusType === type;
            return (
              <button
                key={type}
                type="button"
                role="radio"
                aria-checked={active}
                className={`arb-bonus-type${active ? " is-active" : ""}`}
                disabled={disabled}
                onClick={() => setDraft((current) => ({
                  ...current,
                  bonusType: type,
                  redemptionScope: meta?.defaultScope ?? current.redemptionScope,
                }))}
              >
                <strong>{meta?.label ?? type}{meta?.newIdea ? <em className="arb-bonus-new">New</em> : null}</strong>
                <small>{meta?.detail ?? ""}</small>
              </button>
            );
          })}
        </div>

        <div className="arb-promo-settings-grid">
          <label className="arb-appearance-field">
            <span>Bonus name</span>
            <input type="text" maxLength={160} value={draft.name} disabled={disabled} onChange={(event) => setField("name", event.target.value)} placeholder="e.g. December Flash Drop" />
          </label>
          <label className="arb-appearance-field">
            <span>Promo code</span>
            <div className="arb-bonus-code-row">
              <input
                type="text"
                maxLength={40}
                value={draft.code}
                disabled={disabled}
                onChange={(event) => setField("code", event.target.value.toUpperCase())}
                placeholder="Leave blank to generate"
              />
              <button type="button" className="secondary-button" disabled={disabled} onClick={() => void previewCode()}>
                <Wand2 size={14} /> Generate
              </button>
            </div>
          </label>
          <label className="arb-appearance-field">
            <span>Redemption scope</span>
            <select value={draft.redemptionScope} disabled={disabled} onChange={(event) => setField("redemptionScope", event.target.value as BonusRedemptionScope)}>
              <option value="universal">Universal — every customer may claim</option>
              <option value="single_use">Single use — claimed once only</option>
            </select>
          </label>
          <label className="arb-appearance-field">
            <span>Reward type</span>
            <select value={draft.valueType} disabled={disabled} onChange={(event) => setField("valueType", event.target.value as BonusValueType)}>
              <option value="credit">Fixed credit amount</option>
              <option value="percentage">Percentage of a reference amount</option>
            </select>
          </label>
          <label className="arb-appearance-field">
            <span>Currency</span>
            <input type="text" maxLength={12} value={draft.currency} disabled={disabled} onChange={(event) => setField("currency", event.target.value.toUpperCase())} placeholder="USD" />
          </label>
          <label className="arb-appearance-field">
            <span>Credit lands in</span>
            <select value={draft.creditBucket} disabled={disabled} onChange={(event) => setField("creditBucket", event.target.value as BonusCreditBucket)}>
              <option value="promotional">Promotional balance (non-withdrawable)</option>
              <option value="available">Available balance (withdrawable)</option>
            </select>
          </label>
        </div>

        {draft.valueType === "credit" ? (
          <div className="arb-promo-settings-grid">
            <label className="arb-appearance-field">
              <span>Credit amount ({draft.currency.toUpperCase()})</span>
              <input type="number" min={0} step={scaleFor(draft.currency) > 2 ? 0.00000001 : 0.01} value={draft.amount} disabled={disabled} onChange={(event) => setField("amount", Number(event.target.value))} />
            </label>
          </div>
        ) : (
          <div className="arb-promo-settings-grid">
            <label className="arb-appearance-field">
              <span>Percentage (%)</span>
              <input type="number" min={0.01} max={100} step={0.01} value={draft.percent} disabled={disabled} onChange={(event) => setField("percent", Number(event.target.value))} />
            </label>
            <label className="arb-appearance-field">
              <span>Reference amount ({draft.currency.toUpperCase()})</span>
              <input type="number" min={0} step={scaleFor(draft.currency) > 2 ? 0.00000001 : 0.01} value={draft.percentageBase} disabled={disabled} onChange={(event) => setField("percentageBase", Number(event.target.value))} />
            </label>
            <label className="arb-appearance-field">
              <span>Maximum credit cap (0 = no cap)</span>
              <input type="number" min={0} step={scaleFor(draft.currency) > 2 ? 0.00000001 : 0.01} value={draft.maxCredit} disabled={disabled} onChange={(event) => setField("maxCredit", Number(event.target.value))} />
            </label>
          </div>
        )}

        <div className="arb-promo-settings-grid">
          <label className="arb-appearance-field">
            <span>Minimum funded balance to unlock (0 = none)</span>
            <input type="number" min={0} step={scaleFor(draft.currency) > 2 ? 0.00000001 : 0.01} value={draft.minBalance} disabled={disabled} onChange={(event) => setField("minBalance", Number(event.target.value))} />
          </label>
          <label className="arb-appearance-field">
            <span>Per-customer limit</span>
            <input type="number" min={1} value={draft.perCustomerLimit} disabled={disabled} onChange={(event) => setField("perCustomerLimit", Number(event.target.value))} />
          </label>
          <label className="arb-appearance-field">
            <span>Global claim cap (blank = unlimited)</span>
            <input
              type="number"
              min={1}
              value={draft.redemptionScope === "single_use" ? 1 : draft.maxRedemptions ?? ""}
              disabled={disabled || draft.redemptionScope === "single_use"}
              placeholder="Unlimited"
              onChange={(event) => setField("maxRedemptions", event.target.value ? Number(event.target.value) : null)}
            />
          </label>
          <label className="arb-appearance-field">
            <span>Opens at (optional)</span>
            <input type="datetime-local" value={draft.startsAt} disabled={disabled} onChange={(event) => setField("startsAt", event.target.value)} />
          </label>
          <label className="arb-appearance-field">
            <span>Expires at (optional)</span>
            <input type="datetime-local" value={draft.expiresAt} disabled={disabled} onChange={(event) => setField("expiresAt", event.target.value)} />
          </label>
          <label className="arb-appearance-field arb-promo-checkbox">
            <span>Status</span>
            <span className="arb-promo-checkbox-row">
              <input type="checkbox" checked={draft.isActive} disabled={disabled} onChange={(event) => setField("isActive", event.target.checked)} />
              <span>Active and visible to customers</span>
            </span>
          </label>
        </div>

        <label className="arb-appearance-field">
          <span>Description</span>
          <textarea rows={2} maxLength={600} value={draft.description} disabled={disabled} onChange={(event) => setField("description", event.target.value)} />
        </label>
        <label className="arb-appearance-field">
          <span>Banner note (optional, shown on the customer rail)</span>
          <input type="text" maxLength={300} value={draft.bannerText} disabled={disabled} onChange={(event) => setField("bannerText", event.target.value)} />
        </label>

        <div className="arb-appearance-actions">
          <button type="button" className="primary-button" disabled={disabled || !draft.name.trim()} onClick={() => void persistCampaign()}>
            {draft.id ? <Save size={15} /> : <Plus size={15} />} {saveCampaign.isPending ? "Saving…" : draft.id ? "Save bonus" : "Create bonus"}
          </button>
          {draft.id && <button type="button" className="secondary-button" disabled={disabled} onClick={() => setDraft(EMPTY_DRAFT)}>Cancel edit</button>}
        </div>
      </section>

      <section className="settings-card">
        <div className="eyebrow"><Layers size={14} /> Bulk generation</div>
        <h2>Mint a stack of unique codes</h2>
        <p>Generate many independent, professional codes that share the designer above. Each code is uniquely generated server-side; a bulk run uses single-use codes unless you switch the scope to universal. Up to {MAX_BULK_BONUS_BATCH} codes per batch.</p>
        <div className="arb-promo-settings-grid">
          <label className="arb-appearance-field">
            <span>How many codes (1–{MAX_BULK_BONUS_BATCH})</span>
            <input type="number" min={1} max={MAX_BULK_BONUS_BATCH} value={bulkCount} disabled={disabled} onChange={(event) => setBulkCount(Number(event.target.value))} />
          </label>
          <label className="arb-appearance-field">
            <span>Batch label</span>
            <input type="text" maxLength={120} value={bulkLabel} disabled={disabled} onChange={(event) => setBulkLabel(event.target.value)} placeholder="e.g. December campaign" />
          </label>
        </div>
        <div className="arb-appearance-actions">
          <button type="button" className="secondary-button" disabled={disabled || !draft.name.trim()} onClick={() => void runBulk()}>
            <Layers size={15} /> {generateBulk.isPending ? "Generating…" : `Generate ${bulkCount} ${bulkCount === 1 ? "code" : "codes"}`}
          </button>
        </div>
      </section>

      <section className="settings-card">
        <div className="eyebrow">Campaign library</div>
        <h2>Published and stored bonuses</h2>
        <p>Every code with its live status, reward, scope, claim count and expiry. Pause a code to hide it from customers without deleting it.</p>
        {campaigns.length === 0 && <div className="empty-state" role="status"><strong>No bonus codes yet</strong><span>Create your first bonus or generate a batch above.</span></div>}
        <div className="arb-bonus-library">
          {campaigns.map((campaign) => {
            const meta = catalogue[campaign.bonusType];
            const status = resolveStatusLabel(campaign);
            return (
              <article key={campaign.id} className={`arb-bonus-card${campaign.isActive ? "" : " is-inactive"}`}>
                <div className="arb-bonus-card-top">
                  <code>{campaign.code}</code>
                  <span className={`arb-bonus-status is-${status.key}`}>{status.label}</span>
                </div>
                <strong>{campaign.name}</strong>
                <div className="arb-bonus-card-meta">
                  <span>{meta?.label ?? campaign.bonusType}</span>
                  <span>{campaign.redemptionScope === "single_use" ? "Single use" : "Universal"}</span>
                  <span>
                    {campaign.valueType === "credit"
                      ? formatMoney(campaign.valueMinor, campaign.currency)
                      : `${formatPercent(campaign.valuePercentBps)} of ${formatMoney(campaign.percentageBaseMinor, campaign.currency)}`}
                  </span>
                  {campaign.maxCreditMinor ? <span>Cap {formatMoney(campaign.maxCreditMinor, campaign.currency)}</span> : null}
                  <span>{campaign.creditBucket === "available" ? "Withdrawable" : "Promotional"}</span>
                  <span>{campaign.usedCount} claimed{campaign.maxRedemptions ? ` / ${campaign.maxRedemptions}` : ""}</span>
                  {campaign.minBalanceMinor ? <span>Min {formatMoney(campaign.minBalanceMinor, campaign.currency)}</span> : null}
                  {campaign.batchLabel ? <span>Batch: {campaign.batchLabel}</span> : null}
                </div>
                <div className="arb-bonus-card-expiry">
                  <CalendarClock size={13} />
                  <span>{campaign.expiresAt ? `Expires ${new Date(campaign.expiresAt).toLocaleString()}` : "No expiry"}</span>
                </div>
                <div className="arb-promo-card-actions">
                  <button type="button" className="secondary-button" disabled={busy} onClick={() => setDraft(toDraft(campaign))}>Edit</button>
                  <button type="button" className="secondary-button" disabled={busy} onClick={() => void toggleActive(campaign)}>
                    {campaign.isActive ? "Pause" : "Activate"}
                  </button>
                  <button type="button" className="secondary-button" disabled={busy} onClick={() => void removeCampaign(campaign)}>
                    <Trash2 size={14} /> Delete
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      </section>

      <section className="settings-card">
        <div className="eyebrow"><Coins size={14} /> Redemption ledger</div>
        <h2>Recent claims</h2>
        <p>Every redemption with the customer, the code, the credit granted and where it landed. This is the auditable record behind each bonus credit.</p>
        {redemptions.length === 0 && <div className="empty-state" role="status"><strong>No redemptions yet</strong><span>Claims appear here as soon as a customer redeems a code.</span></div>}
        {redemptions.length > 0 && (
          <div className="arb-bonus-ledger">
            <div className="arb-bonus-ledger-head">
              <span>Customer</span><span>Code</span><span>Credit</span><span>Bucket</span><span>When</span>
            </div>
            {redemptions.map((row) => (
              <div className="arb-bonus-ledger-row" key={row.id}>
                <span><strong>{row.customerName ?? `User #${row.userId}`}</strong><small>{row.customerEmail ?? ""}</small></span>
                <code>{row.code}</code>
                <span>{formatMoney(row.creditedMinor, row.currency)}</span>
                <span>{row.creditBucket === "available" ? "Withdrawable" : "Promotional"}</span>
                <span>{row.createdAt ? new Date(row.createdAt).toLocaleString() : "—"}</span>
              </div>
            ))}
          </div>
        )}
      </section>

      {notice && <p role="status" className="arb-promo-notice"><Sparkles size={13} /> {notice}</p>}
      {error && <p role="alert" className="arb-promo-error">{error}</p>}
    </div>
  );
}

function resolveStatusLabel(campaign: BonusCampaign): { key: string; label: string } {
  const now = Date.now();
  if (!campaign.isActive) return { key: "inactive", label: STATUS_LABEL.inactive };
  if (campaign.startsAt && now < new Date(campaign.startsAt).getTime()) return { key: "scheduled", label: STATUS_LABEL.scheduled };
  if (campaign.expiresAt && now >= new Date(campaign.expiresAt).getTime()) return { key: "expired", label: STATUS_LABEL.expired };
  if (campaign.maxRedemptions !== null && campaign.usedCount >= campaign.maxRedemptions) return { key: "exhausted", label: STATUS_LABEL.exhausted };
  return { key: "active", label: STATUS_LABEL.active };
}

export default AdminBonuses;
