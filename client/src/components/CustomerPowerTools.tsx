import { useEffect, useId, useMemo, useState } from "react";
import { trpc } from "@/lib/trpc";
import { consumePendingPowerTool } from "../power-tool-navigation";
import {
  Activity, AlertTriangle, ArrowRightLeft, ArrowUpRight, BarChart3, Banknote, Calculator,
  Check, ChevronRight, CircleDollarSign, Clock, Coins, Flame, Gauge, GraduationCap, Home,
  Info, Landmark, Layers3, LifeBuoy, LineChart, Percent, PiggyBank, Plus, RefreshCw, Scale,
  Send, ShieldCheck, Smartphone, Sparkles, Target, Trash2, TrendingUp, Wallet, Zap,
  type LucideIcon,
} from "lucide-react";
import {
  CONTRIBUTION_FREQUENCY_LABELS,
  formatCompactCurrency,
  formatCurrency,
  formatPercent,
  monthsUntil,
  projectCompoundGrowth,
  projectFire,
  projectGoal,
  projectInflation,
  projectLoan,
  projectPositionSize,
  projectRetirement,
  type ContributionFrequency,
} from "@/lib/power-tools";
import "./customer-power-tools.css";

type Push = (message: string) => void;
type ToolId =
  | "overview" | "heatmap" | "currency" | "wallet" | "retirement" | "compound"
  | "goals" | "loan" | "position" | "inflation" | "fire" | "account";

type ToolMeta = { id: ToolId; label: string; blurb: string; icon: LucideIcon; group: string };

const TOOLS: ToolMeta[] = [
  { id: "overview", label: "Overview", blurb: "Every tool in one dock", icon: Gauge, group: "Hub" },
  { id: "heatmap", label: "Sector heatmap", blurb: "Live sector & industry intensity", icon: BarChart3, group: "Market" },
  { id: "currency", label: "Currency converter", blurb: "Live FX across your currencies", icon: ArrowRightLeft, group: "Market" },
  { id: "wallet", label: "Wallet snapshot", blurb: "Balances valued in USD", icon: Wallet, group: "Market" },
  { id: "retirement", label: "Retirement planner", blurb: "Will your pot last?", icon: PiggyBank, group: "Plan" },
  { id: "compound", label: "Compound & DCA", blurb: "Growth with regular investing", icon: TrendingUp, group: "Plan" },
  { id: "goals", label: "Goal tracker", blurb: "House, college & FIRE goals", icon: Target, group: "Plan" },
  { id: "fire", label: "FIRE calculator", blurb: "Your financial-independence number", icon: Flame, group: "Plan" },
  { id: "loan", label: "Loan & mortgage", blurb: "Payoff and interest saved", icon: Landmark, group: "Borrow & risk" },
  { id: "position", label: "Position sizing", blurb: "Risk-based trade sizing", icon: Scale, group: "Borrow & risk" },
  { id: "inflation", label: "Inflation impact", blurb: "Purchasing power over time", icon: Percent, group: "Borrow & risk" },
  { id: "account", label: "Account toolkit", blurb: "Risk report & support", icon: LifeBuoy, group: "Account" },
];

function usePersistentState<T>(key: string, initial: T): [T, (value: T) => void] {
  const [state, setState] = useState<T>(() => {
    if (typeof window === "undefined") return initial;
    try {
      const stored = window.localStorage.getItem(key);
      return stored ? (JSON.parse(stored) as T) : initial;
    } catch {
      return initial;
    }
  });
  const update = (value: T) => {
    setState(value);
    try {
      window.localStorage.setItem(key, JSON.stringify(value));
    } catch {
      /* storage unavailable — keep in-memory value only */
    }
  };
  return [state, update];
}

function NumberField({ label, value, onChange, min = 0, max = 100_000_000, step = 1, prefix, suffix, hint }: {
  label: string; value: number; onChange: (value: number) => void;
  min?: number; max?: number; step?: number; prefix?: string; suffix?: string; hint?: string;
}) {
  const safe = Number.isFinite(value) ? value : 0;
  return <label className="pt-field"><span>{label}</span><span className="pt-input">{prefix && <i>{prefix}</i>}<input type="number" inputMode="decimal" value={safe} min={min} max={max} step={step} onChange={(event) => { const next = Number(event.target.value); onChange(Number.isFinite(next) ? next : 0); }} />{suffix && <i>{suffix}</i>}</span>{hint && <small className="pt-hint">{hint}</small>}</label>;
}

function SelectField<T extends string>({ label, value, onChange, options }: {
  label: string; value: T; onChange: (value: T) => void; options: Array<{ value: T; label: string }>;
}) {
  return <label className="pt-field"><span>{label}</span><span className="pt-input pt-input--select"><select value={value} onChange={(event) => onChange(event.target.value as T)}>{options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select></span></label>;
}

function Stat({ label, value, tone = "mint", detail }: { label: string; value: string; tone?: "mint" | "blue" | "amber" | "coral" | "violet"; detail?: string }) {
  return <div className={`pt-stat pt-stat--${tone}`}><span>{label}</span><strong>{value}</strong>{detail && <small>{detail}</small>}</div>;
}

function TrendChart({ series, height = 150, currency = "USD", color = "#21e8bd" }: {
  series: Array<{ label: string; value: number }>; height?: number; currency?: string; color?: string;
}) {
  const gradientId = useId().replace(/[:]/g, "");
  const width = 520;
  const padding = { top: 12, right: 10, bottom: 22, left: 10 };
  const innerW = width - padding.left - padding.right;
  const innerH = height - padding.top - padding.bottom;
  const values = series.map((point) => point.value);
  const max = Math.max(1, ...values);
  const min = Math.min(0, ...values);
  const span = max - min || 1;
  const stepX = series.length > 1 ? innerW / (series.length - 1) : innerW;
  const coords = series.map((point, index) => ({
    x: padding.left + index * stepX,
    y: padding.top + innerH - ((point.value - min) / span) * innerH,
    point,
  }));
  const line = coords.map((coord, index) => `${index === 0 ? "M" : "L"} ${coord.x.toFixed(1)} ${coord.y.toFixed(1)}`).join(" ");
  const area = `${line} L ${coords[coords.length - 1]?.x.toFixed(1) ?? width} ${padding.top + innerH} L ${coords[0]?.x.toFixed(1) ?? 0} ${padding.top + innerH} Z`;
  const ticks = [0, 0.5, 1].map((ratio) => ({ y: padding.top + innerH * ratio, value: max - span * ratio }));
  return <div className="pt-chart" role="img" aria-label={`Target chart ending at ${formatCurrency(series[series.length - 1]?.value ?? 0, currency)}`}>
    <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none">
      <defs><linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={color} stopOpacity="0.42" /><stop offset="100%" stopColor={color} stopOpacity="0" /></linearGradient></defs>
      {ticks.map((tick) => <g key={tick.y}>{<line x1={padding.left} x2={width - padding.right} y1={tick.y} y2={tick.y} stroke="rgba(120,170,205,0.18)" strokeDasharray="3 5" />}<text x={width - padding.right} y={tick.y - 3} textAnchor="end" className="pt-chart-tick">{formatCompactCurrency(tick.value, currency)}</text></g>)}
      {coords.length > 1 && <path d={area} fill={`url(#${gradientId})`} />}
      {coords.length > 1 && <path d={line} fill="none" stroke={color} strokeWidth="2.4" strokeLinejoin="round" strokeLinecap="round" />}
      {coords.length > 1 && <circle cx={coords[coords.length - 1].x} cy={coords[coords.length - 1].y} r="3.6" fill={color} />}
    </svg>
    <div className="pt-chart-axis"><span>{series[0]?.label}</span><span>{series[Math.floor(series.length / 2)]?.label}</span><span>{series[series.length - 1]?.label}</span></div>
  </div>;
}

function Ring({ value, label, sublabel, tone = "mint" }: { value: number; label: string; sublabel?: string; tone?: "mint" | "coral" | "amber" }) {
  const pct = Math.max(0, Math.min(100, value));
  const radius = 46;
  const circumference = 2 * Math.PI * radius;
  const dash = (pct / 100) * circumference;
  return <div className={`pt-ring pt-ring--${tone}`}><svg viewBox="0 0 120 120" aria-hidden="true"><circle cx="60" cy="60" r={radius} fill="none" stroke="rgba(120,170,205,0.2)" strokeWidth="11" /><circle cx="60" cy="60" r={radius} fill="none" stroke="currentColor" strokeWidth="11" strokeLinecap="round" strokeDasharray={`${dash} ${circumference}`} transform="rotate(-90 60 60)" /></svg><div className="pt-ring-copy"><strong>{label}</strong>{sublabel && <small>{sublabel}</small>}</div></div>;
}

function ProgressBar({ value, tone = "mint" }: { value: number; tone?: "mint" | "blue" | "amber" | "coral" }) {
  return <div className={`pt-progress pt-progress--${tone}`} role="progressbar" aria-valuenow={Math.round(Math.max(0, Math.min(100, value)))} aria-valuemin={0} aria-valuemax={100}><i style={{ width: `${Math.max(0, Math.min(100, value))}%` }} /></div>;
}

function ToolPanel({ icon: Icon, kicker, title, description, children }: {
  icon: LucideIcon; kicker: string; title: string; description: string; children: React.ReactNode;
}) {
  return <section className="pt-panel">
    <div className="pt-panel-head"><span className="pt-panel-icon"><Icon size={18} /></span><div><div className="pt-kicker">{kicker}</div><h2>{title}</h2><p>{description}</p></div></div>
    <div className="pt-panel-body">{children}</div>
  </section>;
}

type GoalKind = "house" | "college" | "fire" | "custom";
type Goal = { id: string; kind: GoalKind; name: string; target: number; saved: number; monthly: number; ratePct: number; targetDate: string };

const GOAL_PRESETS: Record<GoalKind, { name: string; target: number; icon: LucideIcon }> = {
  house: { name: "House deposit", target: 60000, icon: Home },
  college: { name: "College fund", target: 80000, icon: GraduationCap },
  fire: { name: "FIRE fund", target: 750000, icon: Flame },
  custom: { name: "Custom goal", target: 25000, icon: Target },
};

const ISO_DATE = (date: Date) => date.toISOString().slice(0, 10);
const DEFAULT_GOALS: Goal[] = [
  { id: "g-house", kind: "house", name: "House deposit", target: 60000, saved: 12000, monthly: 900, ratePct: 5, targetDate: ISO_DATE(new Date(new Date().getFullYear() + 4, 0, 1)) },
  { id: "g-college", kind: "college", name: "College fund", target: 80000, saved: 4500, monthly: 350, ratePct: 6, targetDate: ISO_DATE(new Date(new Date().getFullYear() + 15, 0, 1)) },
  { id: "g-fire", kind: "fire", name: "FIRE fund", target: 750000, saved: 40000, monthly: 1500, ratePct: 7, targetDate: ISO_DATE(new Date(new Date().getFullYear() + 20, 0, 1)) },
];

/* ------------------------------- Heatmap ------------------------------- */
function HeatmapTool() {
  const opportunities = trpc.customer.opportunities.useQuery(undefined, { refetchInterval: 30_000, staleTime: 20_000 });
  const [metric, setMetric] = useState<"count" | "reward">("reward");
  const [expanded, setExpanded] = useState<string | null>(null);

  const offers = useMemo(() => (opportunities.data?.offers ?? []) as any[], [opportunities.data]);

  const sectors = useMemo(() => {
    const map = new Map<string, { sector: string; count: number; rewardSum: number; industries: Map<string, { count: number; rewardSum: number }> }>();
    for (const offer of offers) {
      const sector = String(offer.sector || "Unclassified");
      const industry = String(offer.industry || "General");
      const reward = Number(offer.expectedRewardBps || 0) / 100;
      const entry = map.get(sector) ?? { sector, count: 0, rewardSum: 0, industries: new Map() };
      entry.count += 1;
      entry.rewardSum += reward;
      const industryEntry = entry.industries.get(industry) ?? { count: 0, rewardSum: 0 };
      industryEntry.count += 1;
      industryEntry.rewardSum += reward;
      entry.industries.set(industry, industryEntry);
      map.set(sector, entry);
    }
    return Array.from(map.values()).map((entry) => ({
      sector: entry.sector,
      count: entry.count,
      avgReward: entry.count ? entry.rewardSum / entry.count : 0,
      industries: Array.from(entry.industries.entries()).map(([name, stats]) => ({ name, count: stats.count, avgReward: stats.count ? stats.rewardSum / stats.count : 0 })).sort((a, b) => b.count - a.count),
    })).sort((a, b) => (metric === "count" ? b.count - a.count : b.avgReward - a.avgReward));
  }, [offers, metric]);

  const valueFor = (cell: { count: number; avgReward: number }) => (metric === "count" ? cell.count : cell.avgReward);
  const maxValue = Math.max(1, ...sectors.map(valueFor));

  const colorFor = (value: number) => {
    const t = Math.max(0, Math.min(1, value / maxValue));
    // Deep navy → neon mint heat scale.
    const from = [8, 34, 61];
    const to = [33, 232, 189];
    const mix = from.map((channel, index) => Math.round(channel + (to[index] - channel) * t));
    return `rgb(${mix[0]}, ${mix[1]}, ${mix[2]})`;
  };

  return <ToolPanel icon={BarChart3} kicker="Market intelligence" title="Sector & industry heatmap" description="Live intensity across the sectors and industries currently publishing opportunities to your account. Darker cells carry less activity.">
    <div className="pt-toolbar">
      <div className="pt-segmented" role="group" aria-label="Heatmap metric">
        <button type="button" className={metric === "reward" ? "is-active" : ""} onClick={() => setMetric("reward")}>Avg reward</button>
        <button type="button" className={metric === "count" ? "is-active" : ""} onClick={() => setMetric("count")}>Deal count</button>
      </div>
      <button type="button" className="pt-ghost" onClick={() => void opportunities.refetch()} disabled={opportunities.isFetching}><RefreshCw size={14} className={opportunities.isFetching ? "pt-spin" : ""} /> Refresh</button>
    </div>
    {opportunities.isLoading && <div className="pt-skeleton-grid">{Array.from({ length: 8 }).map((_, index) => <span key={index} className="pt-skeleton" />)}</div>}
    {opportunities.isError && <div className="pt-notice pt-notice--warn"><AlertTriangle size={15} /> The opportunity feed could not be loaded. The heatmap refreshes automatically; try again shortly.</div>}
    {!opportunities.isLoading && !opportunities.isError && !sectors.length && <div className="pt-empty"><BarChart3 size={22} /><strong>No live opportunities yet</strong><span>As the engine publishes opportunities to your account, sectors and industries will light up here.</span></div>}
    {sectors.length > 0 && <>
      <div className="pt-heatgrid">
        {sectors.map((sector) => <button key={sector.sector} type="button" className={`pt-heatcell${expanded === sector.sector ? " is-open" : ""}`} style={{ background: colorFor(valueFor(sector)) }} onClick={() => setExpanded((current) => (current === sector.sector ? null : sector.sector))} aria-expanded={expanded === sector.sector}>
          <strong>{sector.sector.replace(/_/g, " ")}</strong>
          <span>{metric === "count" ? `${sector.count} deal${sector.count === 1 ? "" : "s"}` : formatPercent(sector.avgReward, 2)}</span>
          <small>{sector.industries.length} industri{sector.industries.length === 1 ? "y" : "ies"}</small>
        </button>)}
      </div>
      {expanded && (() => {
        const sector = sectors.find((entry) => entry.sector === expanded);
        if (!sector) return null;
        return <div className="pt-industry-list">
          <div className="pt-industry-head"><span>{sector.sector.replace(/_/g, " ")} industries</span><small>Tap a sector again to collapse</small></div>
          {sector.industries.map((industry) => <div className="pt-industry-row" key={industry.name}><span>{industry.name}</span><div><ProgressBar value={(valueFor(industry) / maxValue) * 100} /></div><b>{metric === "count" ? industry.count : formatPercent(industry.avgReward, 2)}</b></div>)}
        </div>;
      })()}
    </>}
    <div className="pt-note"><Info size={13} /> Intensities are derived from the opportunities delivered to your account. These figures are indicative and are never a promise of a result.</div>
  </ToolPanel>;
}

/* --------------------------- Currency converter --------------------------- */
function CurrencyTool() {
  const fx = trpc.customer.fxRates.useQuery(undefined, { refetchInterval: 60_000, staleTime: 45_000 });
  const rates = useMemo(() => (fx.data?.rates ?? []) as Array<{ code: string; name: string; symbol: string; scale: number; assetType: string; usdPerUnit: string; provider: string; sourceDate: string | null; updatedAt: string | null }>, [fx.data]);
  const byCode = useMemo(() => new Map(rates.map((rate) => [rate.code, rate])), [rates]);
  const codes = rates.map((rate) => rate.code);

  const [from, setFrom] = useState("USD");
  const [to, setTo] = useState("EUR");
  const [amount, setAmount] = useState(1000);

  const effectiveFrom = byCode.has(from) ? from : codes[0] ?? "USD";
  const effectiveTo = byCode.has(to) ? to : codes.find((code) => code !== effectiveFrom) ?? "USD";

  const rateOf = (code: string) => {
    const rate = byCode.get(code);
    const value = rate ? Number(rate.usdPerUnit) : code === "USD" ? 1 : 0;
    return Number.isFinite(value) && value > 0 ? value : 0;
  };
  const fromRate = rateOf(effectiveFrom);
  const toRate = rateOf(effectiveTo);
  const pairRate = fromRate > 0 && toRate > 0 ? fromRate / toRate : 0;
  const converted = amount * pairRate;
  const decimals = byCode.get(effectiveTo)?.scale ?? 2;

  const stale = rates.length > 0 && rates.every((rate) => !rate.updatedAt);
  const updatedAt = byCode.get(effectiveFrom)?.updatedAt ?? byCode.get(effectiveTo)?.updatedAt;

  return <ToolPanel icon={ArrowRightLeft} kicker="Market intelligence" title="Live currency converter" description="Convert between every currency your wallet supports, priced with the platform's live provider feed.">
    {fx.isLoading && <div className="pt-notice"><RefreshCw size={14} className="pt-spin" /> Loading live rates…</div>}
    {fx.isError && <div className="pt-notice pt-notice--warn"><AlertTriangle size={14} /> Live rates are temporarily unavailable. The converter will recover automatically once the provider responds.</div>}
    {!fx.isLoading && !fx.isError && !rates.length && <div className="pt-empty"><Coins size={22} /><strong>No currencies configured</strong><span>An administrator has not enabled any wallet currencies yet.</span></div>}
    {rates.length > 0 && <div className="pt-converter">
      <div className="pt-converter-card">
        <NumberField label="You send" value={amount} onChange={setAmount} min={0} step={50} prefix={byCode.get(effectiveFrom)?.symbol || effectiveFrom} />
        <SelectField label="From" value={effectiveFrom as string} onChange={setFrom} options={codes.map((code) => ({ value: code, label: `${code} · ${byCode.get(code)?.name ?? ""}` }))} />
      </div>
      <button type="button" className="pt-swap" aria-label="Swap currencies" onClick={() => { setFrom(effectiveTo); setTo(effectiveFrom); }}><ArrowRightLeft size={18} /></button>
      <div className="pt-converter-card pt-converter-out">
        <div className="pt-field"><span>You receive</span><output className="pt-output">{converted.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: Math.min(decimals, 6) })}</output></div>
        <SelectField label="To" value={effectiveTo as string} onChange={setTo} options={codes.map((code) => ({ value: code, label: `${code} · ${byCode.get(code)?.name ?? ""}` }))} />
      </div>
    </div>}
    {rates.length > 0 && <div className="pt-converter-meta">
      <div><span>Rate</span><strong>1 {effectiveFrom} = {pairRate > 0 ? pairRate.toFixed(Math.min(Math.max(decimals, 2), 8)) : "—"} {effectiveTo}</strong></div>
      <div><span>Inverse</span><strong>{pairRate > 0 ? `1 ${effectiveTo} = ${(1 / pairRate).toFixed(Math.min(Math.max(decimals, 2), 8))} ${effectiveFrom}` : "—"}</strong></div>
      <div><span>Provider</span><strong>{byCode.get(effectiveFrom)?.provider || byCode.get(effectiveTo)?.provider || "—"}</strong></div>
      <div><span>Updated</span><strong>{updatedAt ? new Date(updatedAt).toLocaleTimeString() : stale ? "Awaiting feed" : "—"}</strong></div>
    </div>}
    {rates.length > 0 && <div className="pt-rate-strip">{rates.map((rate) => <span key={rate.code} className={`pt-rate-chip${rate.assetType === "crypto" ? " is-crypto" : ""}`}><b>{rate.code}</b><small>{Number(rate.usdPerUnit) > 0 ? `$${Number(rate.usdPerUnit).toLocaleString(undefined, { maximumFractionDigits: 6 })}` : "unavailable"}</small></span>)}</div>}
    <div className="pt-note"><Info size={13} /> Indicative conversion only. Rates come from the platform's live FX provider and exclude any provider spread or wallet conversion fee.</div>
  </ToolPanel>;
}

/* ----------------------------- Wallet snapshot ----------------------------- */
function WalletTool() {
  const balances = trpc.customer.balances.useQuery(undefined, { refetchInterval: 15_000, staleTime: 10_000 });
  const fx = trpc.customer.fxRates.useQuery(undefined, { refetchInterval: 60_000, staleTime: 45_000 });
  const rateMap = useMemo(() => new Map(((fx.data?.rates ?? []) as any[]).map((rate) => [String(rate.code).toUpperCase(), Number(rate.usdPerUnit)])), [fx.data]);
  const currencies = useMemo(() => new Map(((balances.data?.currencies ?? []) as any[]).map((currency) => [String(currency.code).toUpperCase(), Number(currency.scale) || 2])), [balances.data]);
  const rows = useMemo(() => {
    const list = ((balances.data?.balances ?? []) as any[]).map((balance) => {
      const code = String(balance.currency).toUpperCase();
      const scale = currencies.get(code) ?? 2;
      const factor = Math.pow(10, scale);
      const available = Number(balance.availableMinor || 0) / factor;
      const locked = Number(balance.lockedMinor || 0) / factor;
      const earned = Number(balance.earnedMinor || 0) / factor;
      const total = available + locked;
      const usd = code === "USD" ? 1 : (rateMap.get(code) ?? 0);
      return { code, available, locked, earned, total, usdRate: usd, usdValue: total * usd, priced: usd > 0 };
    }).filter((row) => row.total !== 0);
    return list.sort((a, b) => b.usdValue - a.usdValue);
  }, [balances.data, currencies, rateMap]);
  const totalUsd = rows.reduce((sum, row) => sum + row.usdValue, 0);
  const maxUsd = Math.max(1, ...rows.map((row) => row.usdValue));

  return <ToolPanel icon={Wallet} kicker="Market intelligence" title="Wallet snapshot" description="Every wallet you hold, valued in USD with the same live rates used for your balance summary.">
    <div className="pt-stat-row">
      <Stat label="Total valued" value={formatCurrency(totalUsd, "USD", 2)} tone="mint" detail="Available + locked" />
      <Stat label="Wallets held" value={String(rows.length)} tone="blue" />
      <Stat label="Live rates" value={String(rateMap.size || 0)} tone="violet" detail={fx.data ? `Base ${fx.data.base}` : ""} />
    </div>
    {balances.isLoading && <div className="pt-notice"><RefreshCw size={14} className="pt-spin" /> Loading balances…</div>}
    {!balances.isLoading && !rows.length && <div className="pt-empty"><Wallet size={22} /><strong>No funded wallets yet</strong><span>Fund a wallet to see its value and share of your portfolio here.</span></div>}
    {rows.map((row) => <div className="pt-wallet-row" key={row.code}>
      <div className="pt-wallet-id"><span className="pt-wallet-badge">{row.code}</span><div><strong>{formatCurrency(row.total, row.code, 2)}</strong><small>{row.priced ? `${formatCurrency(row.usdValue, "USD", 2)} · ${row.usdRate.toLocaleString(undefined, { maximumFractionDigits: 6 })} USD/unit` : "Rate unavailable"}{row.locked > 0 ? " · includes locked" : ""}</small></div></div>
      <div className="pt-wallet-bar"><ProgressBar value={(row.usdValue / maxUsd) * 100} tone={row.code === "USD" ? "mint" : "blue"} /></div>
      <b className="pt-wallet-share">{totalUsd > 0 ? `${((row.usdValue / totalUsd) * 100).toFixed(1)}%` : "0%"}</b>
    </div>)}
    <div className="pt-note"><Info size={13} /> Valuations use live provider rates at the moment of viewing and can move between refreshes.</div>
  </ToolPanel>;
}

/* ---------------------------- Retirement planner ---------------------------- */
function RetirementTool() {
  const [state, setState] = usePersistentState("wisebond:power:retirement", {
    currentAge: 35, retirementAge: 65, lifeExpectancy: 90, currentSavings: 45000,
    monthlyContribution: 800, annualReturnPct: 6.5, inflationPct: 2.5, annualRetirementIncome: 45000,
  });
  const set = <K extends keyof typeof state>(key: K, value: number) => setState({ ...state, [key]: value });
  const result = projectRetirement(state);
  const series = result.schedule.map((point) => ({ label: `Age ${state.currentAge + point.year}`, value: point.balance }));

  return <ToolPanel icon={PiggyBank} kicker="Plan" title="Retirement planner" description="See how your savings grow to retirement, and whether the pot can fund an inflation-adjusted income for life.">
    <div className="pt-split">
      <div className="pt-form-grid">
        <NumberField label="Current age" value={state.currentAge} onChange={(v) => set("currentAge", v)} min={16} max={90} suffix="yrs" />
        <NumberField label="Retirement age" value={state.retirementAge} onChange={(v) => set("retirementAge", v)} min={state.currentAge + 1} max={100} suffix="yrs" />
        <NumberField label="Life expectancy" value={state.lifeExpectancy} onChange={(v) => set("lifeExpectancy", v)} min={state.retirementAge + 1} max={120} suffix="yrs" />
        <NumberField label="Current savings" value={state.currentSavings} onChange={(v) => set("currentSavings", v)} prefix="$" step={1000} />
        <NumberField label="Monthly contribution" value={state.monthlyContribution} onChange={(v) => set("monthlyContribution", v)} prefix="$" step={50} />
        <NumberField label="Annual income needed" value={state.annualRetirementIncome} onChange={(v) => set("annualRetirementIncome", v)} prefix="$" step={1000} hint="In today's money" />
        <NumberField label="Expected return" value={state.annualReturnPct} onChange={(v) => set("annualReturnPct", v)} max={20} step={0.5} suffix="%" />
        <NumberField label="Inflation" value={state.inflationPct} onChange={(v) => set("inflationPct", v)} max={15} step={0.25} suffix="%" />
      </div>
      <div className="pt-results">
        <Ring value={(result.projectedPot / Math.max(1, result.requiredPot)) * 100} label={formatCompactCurrency(result.projectedPot)} sublabel="Target pot" tone={result.sustainable ? "mint" : "coral"} />
        <div className="pt-stat-row">
          <Stat label="Required pot" value={formatCompactCurrency(result.requiredPot)} tone="blue" detail={`${result.yearsInRetirement} yrs income`} />
          <Stat label={result.gap >= 0 ? "Surplus" : "Shortfall"} value={formatCompactCurrency(Math.abs(result.gap))} tone={result.gap >= 0 ? "mint" : "coral"} />
          <Stat label="Sustainable income" value={formatCurrency(result.projectedAnnualIncome)} tone="amber" detail="per year" />
        </div>
        <TrendChart series={series} color={result.sustainable ? "#21e8bd" : "#fa8c87"} />
        <div className={`pt-verdict pt-verdict--${result.sustainable ? "ok" : "warn"}`}>{result.sustainable ? <Check size={14} /> : <AlertTriangle size={14} />}<span>{result.sustainable ? `On track — you could retire at ${state.retirementAge}.` : `Short by ${formatCompactCurrency(Math.abs(result.gap))}. Consider saving more or retiring later.`}</span></div>
      </div>
    </div>
  </ToolPanel>;
}

/* --------------------------- Compound & DCA tool --------------------------- */
function CompoundTool() {
  const [state, setState] = usePersistentState("wisebond:power:compound", { principal: 5000, contribution: 500, frequency: "monthly" as ContributionFrequency, annualRatePct: 7, years: 20 });
  const set = <K extends keyof typeof state>(key: K, value: typeof state[K]) => setState({ ...state, [key]: value });
  const result = projectCompoundGrowth(state);
  const series = result.schedule.map((point) => ({ label: `Year ${point.year}`, value: point.balance }));
  const contributionShare = result.finalBalance > 0 ? (result.totalContributed / result.finalBalance) * 100 : 0;

  return <ToolPanel icon={TrendingUp} kicker="Plan" title="Compound interest & DCA" description="See what regular dollar-cost-averaging contributions grow into, and how much of the result is growth rather than money in.">
    <div className="pt-split">
      <div className="pt-form-grid">
        <NumberField label="Starting amount" value={state.principal} onChange={(v) => set("principal", v)} prefix="$" step={500} />
        <NumberField label="Regular contribution" value={state.contribution} onChange={(v) => set("contribution", v)} prefix="$" step={50} />
        <SelectField label="Contribution frequency" value={state.frequency} onChange={(v) => set("frequency", v)} options={(Object.keys(CONTRIBUTION_FREQUENCY_LABELS) as ContributionFrequency[]).map((key) => ({ value: key, label: CONTRIBUTION_FREQUENCY_LABELS[key] }))} />
        <NumberField label="Expected annual return" value={state.annualRatePct} onChange={(v) => set("annualRatePct", v)} max={30} step={0.5} suffix="%" />
        <NumberField label="Time horizon" value={state.years} onChange={(v) => set("years", v)} max={60} step={1} suffix="yrs" />
      </div>
      <div className="pt-results">
        <div className="pt-stat-row">
          <Stat label="Final balance" value={formatCurrency(result.finalBalance)} tone="mint" />
          <Stat label="Total contributed" value={formatCurrency(result.totalContributed)} tone="blue" />
          <Stat label="Growth earned" value={formatCurrency(result.totalGrowth)} tone="violet" detail={`${contributionShare.toFixed(0)}% money in`} />
        </div>
        <div className="pt-contrib-mix">
          <div className="pt-contrib-bar"><i className="pt-contrib-in" style={{ width: `${contributionShare}%` }} /><i className="pt-contrib-growth" style={{ width: `${100 - contributionShare}%` }} /></div>
          <div className="pt-legend"><span><i className="pt-dot pt-dot--in" /> Contributions {formatCompactCurrency(result.totalContributed)}</span><span><i className="pt-dot pt-dot--growth" /> Growth {formatCompactCurrency(result.totalGrowth)}</span></div>
        </div>
        <TrendChart series={series} />
      </div>
    </div>
  </ToolPanel>;
}

/* ------------------------------ Goal tracker ------------------------------ */
function GoalsTool({ push }: { push: Push }) {
  const [goals, setGoals] = usePersistentState<Goal[]>("wisebond:power:goals", DEFAULT_GOALS);
  const [draft, setDraft] = useState<Goal>({ id: "", kind: "custom", name: "Custom goal", target: 25000, saved: 1000, monthly: 250, ratePct: 5, targetDate: ISO_DATE(new Date(new Date().getFullYear() + 5, 0, 1)) });

  const updateGoal = (id: string, patch: Partial<Goal>) => setGoals(goals.map((goal) => (goal.id === id ? { ...goal, ...patch } : goal)));
  const removeGoal = (id: string) => setGoals(goals.filter((goal) => goal.id !== id));
  const addGoal = () => {
    const preset = GOAL_PRESETS[draft.kind];
    const goal: Goal = { ...draft, id: `g-${Date.now()}`, name: preset.name === "Custom goal" ? draft.name || preset.name : preset.name, target: draft.target || preset.target };
    setGoals([...goals, goal]);
    push(`${goal.name} goal added to your tracker`);
  };

  const totals = goals.reduce((acc, goal) => {
    const projection = projectGoal({ target: goal.target, saved: goal.saved, monthlyContribution: goal.monthly, annualReturnPct: goal.ratePct, monthsRemaining: monthsUntil(goal.targetDate) });
    acc.target += goal.target; acc.saved += goal.saved; acc.onTrack += projection.onTrack ? 1 : 0; return acc;
  }, { target: 0, saved: 0, onTrack: 0 });

  return <ToolPanel icon={Target} kicker="Plan" title="Goal tracker" description="Track a house, college or FIRE goal — or any custom target. Goals are saved on this device and grown with compounding.">
    <div className="pt-stat-row">
      <Stat label="Total target" value={formatCompactCurrency(totals.target)} tone="blue" />
      <Stat label="Saved so far" value={formatCompactCurrency(totals.saved)} tone="mint" detail={`${totals.target > 0 ? ((totals.saved / totals.target) * 100).toFixed(0) : 0}% of target`} />
      <Stat label="On track" value={`${totals.onTrack}/${goals.length}`} tone={totals.onTrack === goals.length ? "mint" : "amber"} detail="of goals" />
    </div>
    <div className="pt-goal-grid">
      {goals.map((goal) => {
        const projection = projectGoal({ target: goal.target, saved: goal.saved, monthlyContribution: goal.monthly, annualReturnPct: goal.ratePct, monthsRemaining: monthsUntil(goal.targetDate) });
        const Icon = GOAL_PRESETS[goal.kind].icon;
        return <article className="pt-goal-card" key={goal.id}>
          <header><span className="pt-goal-icon"><Icon size={16} /></span><strong>{goal.name}</strong><button type="button" className="pt-icon-btn" aria-label={`Remove ${goal.name}`} onClick={() => removeGoal(goal.id)}><Trash2 size={14} /></button></header>
          <ProgressBar value={projection.progressPct} tone={projection.onTrack ? "mint" : "amber"} />
          <div className="pt-goal-meta"><span>{formatCompactCurrency(goal.saved)} of {formatCompactCurrency(goal.target)}</span><b>{projection.progressPct.toFixed(0)}%</b></div>
          <div className="pt-goal-fields">
            <NumberField label="Target" value={goal.target} onChange={(v) => updateGoal(goal.id, { target: v })} prefix="$" step={1000} />
            <NumberField label="Saved" value={goal.saved} onChange={(v) => updateGoal(goal.id, { saved: v })} prefix="$" step={500} />
            <NumberField label="Monthly" value={goal.monthly} onChange={(v) => updateGoal(goal.id, { monthly: v })} prefix="$" step={50} />
            <NumberField label="Return" value={goal.ratePct} onChange={(v) => updateGoal(goal.id, { ratePct: v })} max={20} step={0.5} suffix="%" />
          </div>
          <label className="pt-field"><span>Target date</span><span className="pt-input pt-input--select"><input type="date" value={goal.targetDate} onChange={(event) => updateGoal(goal.id, { targetDate: event.target.value })} /></span></label>
          <div className={`pt-goal-status pt-goal-status--${projection.onTrack ? "ok" : "warn"}`}>{projection.onTrack ? <Check size={13} /> : <AlertTriangle size={13} />}<span>{projection.onTrack ? `On track · on course for ${formatCompactCurrency(projection.projectedValue)}` : `Need ${formatCurrency(projection.requiredMonthly)}/mo to hit target`}</span></div>
        </article>;
      })}
    </div>
    <div className="pt-add-goal">
      <div className="pt-add-goal-row">
        <SelectField label="Goal type" value={draft.kind} onChange={(kind) => { const preset = GOAL_PRESETS[kind]; setDraft({ ...draft, kind, name: preset.name, target: preset.target }); }} options={(Object.keys(GOAL_PRESETS) as GoalKind[]).map((key) => ({ value: key, label: GOAL_PRESETS[key].name }))} />
        <NumberField label="Target" value={draft.target} onChange={(v) => setDraft({ ...draft, target: v })} prefix="$" step={1000} />
        <NumberField label="Monthly" value={draft.monthly} onChange={(v) => setDraft({ ...draft, monthly: v })} prefix="$" step={50} />
        <button type="button" className="pt-primary" onClick={addGoal}><Plus size={15} /> Add goal</button>
      </div>
    </div>
    <div className="pt-note"><Info size={13} /> Goals are stored locally in this browser. They do not create a wallet hold, debit or balance change.</div>
  </ToolPanel>;
}

/* ------------------------------- FIRE tool ------------------------------- */
function FireTool() {
  const [state, setState] = usePersistentState("wisebond:power:fire", { currentAge: 32, annualSpend: 42000, withdrawalRatePct: 4, currentSavings: 60000, monthlyContribution: 1400, annualReturnPct: 7, retirementAge: 55 });
  const set = <K extends keyof typeof state>(key: K, value: number) => setState({ ...state, [key]: value });
  const result = projectFire(state);

  return <ToolPanel icon={Flame} kicker="Plan" title="FIRE calculator" description="Find your financial-independence number from your spending and a safe withdrawal rate, then see how far and how long it takes to get there.">
    <div className="pt-split">
      <div className="pt-form-grid">
        <NumberField label="Current age" value={state.currentAge} onChange={(v) => set("currentAge", v)} min={16} max={90} suffix="yrs" />
        <NumberField label="Annual spending" value={state.annualSpend} onChange={(v) => set("annualSpend", v)} prefix="$" step={1000} hint="Your lifestyle cost per year" />
        <NumberField label="Withdrawal rate" value={state.withdrawalRatePct} onChange={(v) => set("withdrawalRatePct", v)} min={1} max={10} step={0.25} suffix="%" hint="4% is the classic rule" />
        <NumberField label="Current savings" value={state.currentSavings} onChange={(v) => set("currentSavings", v)} prefix="$" step={1000} />
        <NumberField label="Monthly savings" value={state.monthlyContribution} onChange={(v) => set("monthlyContribution", v)} prefix="$" step={100} />
        <NumberField label="Expected return" value={state.annualReturnPct} onChange={(v) => set("annualReturnPct", v)} max={20} step={0.5} suffix="%" />
      </div>
      <div className="pt-results">
        <Ring value={result.progressPct} label={formatCompactCurrency(result.fireNumber)} sublabel="FIRE number" tone="amber" />
        <div className="pt-stat-row">
          <Stat label="Already saved" value={formatCompactCurrency(state.currentSavings)} tone="mint" detail={`${result.progressPct.toFixed(0)}% of goal`} />
          <Stat label="Time to FIRE" value={result.yearsToFi === null ? "Not within 100 yrs" : `${result.yearsToFi.toFixed(1)} yrs`} tone="blue" detail={result.fireAge === null ? "" : `Age ${result.fireAge.toFixed(0)}`} />
          <Stat label="Coast-FIRE number" value={formatCompactCurrency(result.coastFireNumber)} tone="violet" detail={result.alreadyCoasting ? "You are already coasting" : `to coast from age ${state.currentAge}`} />
        </div>
        <div className={`pt-verdict pt-verdict--${result.alreadyCoasting ? "ok" : "info"}`}>{result.alreadyCoasting ? <Check size={14} /> : <Info size={14} />}<span>{result.alreadyCoasting ? "Your current savings can grow into your FIRE number without further contributions." : `Coast-FIRE: save ${formatCompactCurrency(result.coastFireNumber)} now and you can stop contributing and let it grow.`}</span></div>
      </div>
    </div>
  </ToolPanel>;
}

/* ------------------------------- Loan tool ------------------------------- */
function LoanTool() {
  const [state, setState] = usePersistentState("wisebond:power:loan", { principal: 320000, annualRatePct: 5.25, termYears: 30, extraMonthlyPayment: 200 });
  const set = <K extends keyof typeof state>(key: K, value: number) => setState({ ...state, [key]: value });
  const result = projectLoan(state);
  const series = result.schedule.map((point) => ({ label: `Yr ${point.year}`, value: point.balance }));
  const fmtMonths = (months: number) => (Number.isFinite(months) ? `${Math.floor(months / 12)}y ${months % 12}m` : "—");

  return <ToolPanel icon={Landmark} kicker="Borrow & risk" title="Loan & mortgage payoff" description="Work out your payment, total interest and how much faster an extra monthly payment clears the balance.">
    <div className="pt-split">
      <div className="pt-form-grid">
        <NumberField label="Loan amount" value={state.principal} onChange={(v) => set("principal", v)} prefix="$" step={5000} />
        <NumberField label="Interest rate (APR)" value={state.annualRatePct} onChange={(v) => set("annualRatePct", v)} max={30} step={0.05} suffix="%" />
        <NumberField label="Term" value={state.termYears} onChange={(v) => set("termYears", v)} min={1} max={40} suffix="yrs" />
        <NumberField label="Extra monthly payment" value={state.extraMonthlyPayment} onChange={(v) => set("extraMonthlyPayment", v)} prefix="$" step={25} />
      </div>
      <div className="pt-results">
        <div className="pt-stat-row">
          <Stat label="Monthly payment" value={formatCurrency(result.monthlyPayment, "USD", 2)} tone="mint" />
          <Stat label="Payoff time" value={fmtMonths(result.months)} tone="blue" detail={result.payoffMonthsSaved > 0 ? `${result.payoffMonthsSaved} months earlier` : "baseline"} />
          <Stat label="Interest saved" value={formatCurrency(result.interestSaved)} tone="violet" />
        </div>
        <div className="pt-stat-row">
          <Stat label="Total interest" value={formatCurrency(result.totalInterest)} tone="coral" />
          <Stat label="Baseline interest" value={formatCurrency(result.baselineInterest)} tone="amber" />
        </div>
        <TrendChart series={series} color="#8eb7ff" />
        <div className="pt-note"><Info size={13} /> Indicative amortisation. Real loans may include fees, insurance and variable rates.</div>
      </div>
    </div>
  </ToolPanel>;
}

/* ---------------------------- Position sizing ---------------------------- */
function PositionTool() {
  const [state, setState] = usePersistentState("wisebond:power:position", { accountSize: 25000, riskPct: 1.5, entry: 1.085, stop: 1.078, target: 1.104 });
  const set = <K extends keyof typeof state>(key: K, value: number) => setState({ ...state, [key]: value });
  const result = projectPositionSize(state);

  return <ToolPanel icon={Scale} kicker="Borrow & risk" title="Position size & risk" description="Size a position from a fixed slice of your account, so a stop-out always risks the same amount.">
    <div className="pt-split">
      <div className="pt-form-grid">
        <NumberField label="Account size" value={state.accountSize} onChange={(v) => set("accountSize", v)} prefix="$" step={1000} />
        <NumberField label="Risk per trade" value={state.riskPct} onChange={(v) => set("riskPct", v)} max={100} step={0.25} suffix="%" />
        <NumberField label="Entry price" value={state.entry} onChange={(v) => set("entry", v)} step={0.001} />
        <NumberField label="Stop price" value={state.stop} onChange={(v) => set("stop", v)} step={0.001} />
        <NumberField label="Target price" value={state.target} onChange={(v) => set("target", v)} step={0.001} hint="Optional" />
      </div>
      <div className="pt-results">
        <div className="pt-stat-row">
          <Stat label="Risk on trade" value={formatCurrency(result.riskAmount, "USD", 2)} tone="coral" detail={`${state.riskPct}% of account`} />
          <Stat label="Position size" value={result.positionUnits.toLocaleString(undefined, { maximumFractionDigits: 4 })} tone="mint" detail={result.direction === "long" ? "Long" : "Short"} />
          <Stat label="Position value" value={formatCurrency(result.positionValue, "USD", 2)} tone="blue" />
        </div>
        <div className="pt-stat-row">
          <Stat label="Risk per unit" value={formatCurrency(result.perUnitRisk, "USD", 4)} tone="amber" />
          <Stat label="Reward : risk" value={result.rewardRiskRatio === null ? "—" : `${result.rewardRiskRatio.toFixed(2)} : 1`} tone="violet" />
          <Stat label="Profit at target" value={result.potentialProfit === null ? "—" : formatCurrency(result.potentialProfit, "USD", 2)} tone="mint" />
        </div>
        <div className={`pt-verdict pt-verdict--${result.rewardRiskRatio === null ? "info" : result.rewardRiskRatio >= 2 ? "ok" : "warn"}`}>{result.rewardRiskRatio === null ? <Info size={14} /> : result.rewardRiskRatio >= 2 ? <Check size={14} /> : <AlertTriangle size={14} />}<span>{result.rewardRiskRatio === null ? "Add a target price to see your reward-to-risk ratio." : result.rewardRiskRatio >= 2 ? "Healthy reward-to-risk of 2:1 or better." : "Tight reward-to-risk — consider a nearer stop or higher target."}</span></div>
        <div className="pt-note"><Info size={13} /> A planning aid only. It does not place, size or execute any trade on the platform.</div>
      </div>
    </div>
  </ToolPanel>;
}

/* ------------------------------ Inflation tool ------------------------------ */
function InflationTool() {
  const [state, setState] = usePersistentState("wisebond:power:inflation", { amount: 50000, years: 20, inflationPct: 3 });
  const set = <K extends keyof typeof state>(key: K, value: number) => setState({ ...state, [key]: value });
  const result = projectInflation(state);
  const series = Array.from({ length: Math.min(state.years, 60) + 1 }, (_, index) => ({ label: `Yr ${index}`, value: state.amount * Math.pow(1 + state.inflationPct / 100, index) }));

  return <ToolPanel icon={Percent} kicker="Borrow & risk" title="Inflation & purchasing power" description="Understand what inflation does to the value of money over time, and what today's amount will cost in the future.">
    <div className="pt-split">
      <div className="pt-form-grid">
        <NumberField label="Amount today" value={state.amount} onChange={(v) => set("amount", v)} prefix="$" step={1000} />
        <NumberField label="Years ahead" value={state.years} onChange={(v) => set("years", v)} max={60} suffix="yrs" />
        <NumberField label="Inflation rate" value={state.inflationPct} onChange={(v) => set("inflationPct", v)} max={25} step={0.25} suffix="%" />
      </div>
      <div className="pt-results">
        <div className="pt-stat-row">
          <Stat label="Future cost" value={formatCurrency(result.futureCost)} tone="coral" detail={`in ${state.years} years`} />
          <Stat label="Real value today" value={formatCurrency(result.realValue)} tone="blue" />
          <Stat label="Power lost" value={formatPercent(result.purchasingPowerLossPct, 1)} tone="amber" />
        </div>
        <TrendChart series={series} color="#f5c56b" />
      </div>
    </div>
  </ToolPanel>;
}

/* ----------------------------- Account toolkit ----------------------------- */
function AccountTool({ push }: { push: Push }) {
  const risks = trpc.customer.riskReports.useQuery();
  const request = trpc.customer.requestRiskReport.useMutation();
  const [showForm, setShowForm] = useState(false);
  const [title, setTitle] = useState("Portfolio risk review");
  const [scope, setScope] = useState("Current customer portfolio");

  const nav = (id: string) => window.dispatchEvent(new CustomEvent("arbitrade:customer-navigate", { detail: id }));
  const submit = async () => {
    if (request.isPending) return;
    await request.mutateAsync({ title, requestedFor: scope });
    setShowForm(false);
    await risks.refetch();
    push("Risk report request submitted to compliance");
  };

  return <ToolPanel icon={LifeBuoy} kicker="Account" title="Account toolkit" description="Server-linked account actions that sit alongside your power tools.">
    <div className="pt-account-grid">
      <div className="pt-account-card">
        <span className="pt-account-icon pt-account-icon--violet"><ShieldCheck size={17} /></span>
        <strong>Request a risk report</strong>
        <p>Ask compliance for an account-linked report on your portfolio. Requests are stored and answered from the operations queue.</p>
        <div className="pt-account-metric"><b>{risks.data?.length ?? 0}</b><span>persisted requests</span></div>
        <button type="button" className="pt-primary" onClick={() => setShowForm(true)}>Open request form <ArrowUpRight size={14} /></button>
      </div>
      <div className="pt-account-card">
        <span className="pt-account-icon pt-account-icon--mint"><LifeBuoy size={17} /></span>
        <strong>Support &amp; case centre</strong>
        <p>Open a ticket, select a priority and follow replies in the linked thread.</p>
        <button type="button" className="pt-ghost" onClick={() => nav("support")}>Open support centre <ChevronRight size={14} /></button>
      </div>
      <div className="pt-account-card">
        <span className="pt-account-icon pt-account-icon--blue"><Smartphone size={17} /></span>
        <strong>Devices &amp; sessions</strong>
        <p>Review the devices that can reach your workspace and block anything unfamiliar.</p>
        <button type="button" className="pt-ghost" onClick={() => nav("devices-sessions")}>Manage devices <ChevronRight size={14} /></button>
      </div>
    </div>
    {showForm && <div className="pt-inline-form">
      <label className="pt-field"><span>Report title</span><span className="pt-input"><input value={title} maxLength={200} onChange={(event) => setTitle(event.target.value)} /></span></label>
      <label className="pt-field"><span>Requested scope</span><span className="pt-input"><input value={scope} maxLength={200} onChange={(event) => setScope(event.target.value)} /></span></label>
      <div className="pt-inline-actions"><button type="button" className="pt-ghost" onClick={() => setShowForm(false)}>Cancel</button><button type="button" className="pt-primary" disabled={request.isPending || title.trim().length < 3} onClick={submit}>{request.isPending ? "Submitting…" : "Submit request"} <Send size={14} /></button></div>
    </div>}
    <div className="pt-note"><Info size={13} /> This submits a compliance request only. It never moves funds or creates a balance change.</div>
  </ToolPanel>;
}

/* ------------------------------- Overview hub ------------------------------- */
function Overview({ onOpen }: { onOpen: (id: ToolId) => void }) {
  const fx = trpc.customer.fxRates.useQuery(undefined, { refetchInterval: 60_000, staleTime: 45_000 });
  const balances = trpc.customer.balances.useQuery(undefined, { refetchInterval: 30_000, staleTime: 20_000 });
  const liveRates = (fx.data?.rates ?? []).filter((rate: any) => Number(rate.usdPerUnit) > 0).length;
  const funded = ((balances.data?.balances ?? []) as any[]).filter((balance) => Number(balance.availableMinor || 0) + Number(balance.lockedMinor || 0) !== 0).length;

  return <div className="pt-overview">
    <div className="pt-overview-stats">
      <Stat label="Power tools" value={String(TOOLS.length - 1)} tone="mint" detail="All calculators included" />
      <Stat label="Live FX pairs" value={String(liveRates)} tone="blue" detail={fx.data ? `Base ${fx.data.base}` : "Loading rates"} />
      <Stat label="Funded wallets" value={String(funded)} tone="violet" />
    </div>
    {(["Market", "Plan", "Borrow & risk", "Account"] as const).map((group) => <div className="pt-overview-group" key={group}>
      <div className="pt-overview-group-head"><span>{group}</span><i /></div>
      <div className="pt-overview-cards">
        {TOOLS.filter((tool) => tool.group === group).map((tool) => {
          const Icon = tool.icon;
          return <button type="button" className="pt-overview-card" key={tool.id} onClick={() => onOpen(tool.id)}>
            <span className="pt-overview-icon"><Icon size={18} /></span>
            <span className="pt-overview-copy"><strong>{tool.label}</strong><small>{tool.blurb}</small></span>
            <ChevronRight size={16} className="pt-overview-arrow" />
          </button>;
        })}
      </div>
    </div>)}
  </div>;
}

/* --------------------------------- Shell --------------------------------- */
export function CustomerPowerTools({ push }: { push: Push }) {
  const [active, setActive] = useState<ToolId>(() => {
    const requested = consumePendingPowerTool();
    return TOOLS.some((tool) => tool.id === requested) ? (requested as ToolId) : "overview";
  });
  // A wallet tile's Swap action can be pressed while this section is already
  // open, so honour the same request live as well as on mount.
  useEffect(() => {
    const onOpen = (event: Event) => {
      const requested = (event as CustomEvent<string>).detail;
      if (TOOLS.some((tool) => tool.id === requested)) setActive(requested as ToolId);
      consumePendingPowerTool();
    };
    window.addEventListener("arbitrade:open-power-tool", onOpen);
    return () => window.removeEventListener("arbitrade:open-power-tool", onOpen);
  }, []);

  const renderTool = () => {
    switch (active) {
      case "heatmap": return <HeatmapTool />;
      case "currency": return <CurrencyTool />;
      case "wallet": return <WalletTool />;
      case "retirement": return <RetirementTool />;
      case "compound": return <CompoundTool />;
      case "goals": return <GoalsTool push={push} />;
      case "fire": return <FireTool />;
      case "loan": return <LoanTool />;
      case "position": return <PositionTool />;
      case "inflation": return <InflationTool />;
      case "account": return <AccountTool push={push} />;
      default: return <Overview onOpen={setActive} />;
    }
  };

  return <div className="arb-page portal-page pt-page">
    <header className="pt-hero">
      <div className="pt-hero-copy">
        <div className="pt-hero-eyebrow"><Sparkles size={13} /> POWER TOOLS · CUSTOMER WORKSPACE</div>
        <h1>Power tools</h1>
        <p>A premium planning cockpit for your money — live market intelligence, currency conversion and the calculators that turn goals into numbers. Everything runs against your own account or opens instantly in the browser.</p>
        <div className="pt-hero-chips"><span><Zap size={12} /> Live data</span><span><Calculator size={12} /> 11 tools</span><span><ShieldCheck size={12} /> Non-transactional</span></div>
      </div>
      <div className="pt-hero-art" aria-hidden="true"><div className="pt-hero-orbit"><LineChart size={26} /><i /><i /><i /></div><div className="pt-hero-bars"><span /><span /><span /><span /><span /></div></div>
    </header>

    <nav className="pt-rail" aria-label="Power tools">
      {TOOLS.map((tool) => { const Icon = tool.icon; return <button type="button" key={tool.id} className={active === tool.id ? "is-active" : ""} onClick={() => setActive(tool.id)} aria-current={active === tool.id ? "page" : undefined}><Icon size={15} /><span>{tool.label}</span></button>; })}
    </nav>

    <div className="pt-content">{renderTool()}</div>

    <div className="pt-footnote"><ShieldCheck size={14} /><span>Indicative planning figures only. Power tools never debit, credit or hold a wallet, and are not financial advice. Live figures depend on the platform's provider feeds being configured.</span></div>
  </div>;
}

export default CustomerPowerTools;
