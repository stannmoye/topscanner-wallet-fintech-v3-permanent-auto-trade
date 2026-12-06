import { useId, useMemo, useState } from "react";
import { trpc } from "@/lib/trpc";
import {
  Activity, AlertTriangle, ArrowUpRight, Banknote, BarChart3, Building2, CalendarClock, Check,
  ChevronRight, Coins, Gauge, Gavel, HandCoins, HeartPulse, Info, Landmark, Layers3, Leaf,
  LayoutGrid, Music, Percent, PieChart, RefreshCw, Scale, ShieldCheck, Sparkles, Sprout,
  TrendingUp, Zap, type LucideIcon,
} from "lucide-react";
import { formatCompactCurrency, formatPercent, projectCompoundGrowth } from "@/lib/power-tools";
import "./customer-portfolio-intelligence.css";

type Push = (message: string) => void;
type ViewId = "overview" | "allocation" | "rebalance" | "desks" | "compare" | "yield" | "distributions" | "currencies" | "signals" | "timeline" | "activity" | "health" | "risk" | "projection";

type DeskMeta = { id: string; label: string; section: string; icon: LucideIcon };
type Tone = "mint" | "blue" | "amber" | "coral" | "violet";

const DESKS: DeskMeta[] = [
  { id: "treasury", label: "Treasury Bond", section: "treasury-bond", icon: Landmark },
  { id: "cooperate", label: "Cooperate Dept", section: "cooperate-dept", icon: Building2 },
  { id: "litigation", label: "Litigation Funds", section: "litigation-funds", icon: Scale },
  { id: "ip", label: "IP Royalties", section: "ip-royalties", icon: Layers3 },
  { id: "music", label: "Music Royalties", section: "music-royalties", icon: Music },
  { id: "agro", label: "Agro Investment", section: "agro-investment", icon: Sprout },
  { id: "carbon", label: "Carbon Credit", section: "carbon-credit", icon: Leaf },
  { id: "green", label: "Green Energy", section: "green-energy", icon: Zap },
  { id: "lending", label: "Lending", section: "lending", icon: HandCoins },
  { id: "mining", label: "Crypto Mining", section: "crypto-mining", icon: Coins },
  { id: "stake", label: "Stake & Earn", section: "yield", icon: Sparkles },
  { id: "tender", label: "Tender Bid", section: "tender-bid", icon: Gavel },
];

const VIEWS: Array<{ id: ViewId; label: string; blurb: string; icon: LucideIcon }> = [
  { id: "overview", label: "Overview", blurb: "Whole portfolio in one view", icon: Gauge },
  { id: "allocation", label: "Allocation", blurb: "Capital split across the desks", icon: PieChart },
  { id: "rebalance", label: "Rebalance", blurb: "Target vs actual across desks", icon: Scale },
  { id: "desks", label: "Desk board", blurb: "Every main menu desk", icon: LayoutGrid },
  { id: "compare", label: "Compare", blurb: "Desks ranked side by side", icon: BarChart3 },
  { id: "yield", label: "Returns", blurb: "Return on deployed capital", icon: Percent },
  { id: "distributions", label: "Income", blurb: "Realised & expected income", icon: Banknote },
  { id: "currencies", label: "Currencies", blurb: "Currency exposure in USD", icon: Coins },
  { id: "signals", label: "Signals", blurb: "Opportunity quality & capture", icon: Activity },
  { id: "timeline", label: "Timeline", blurb: "Maturities and settlements", icon: CalendarClock },
  { id: "activity", label: "Activity", blurb: "Recent trading activity", icon: RefreshCw },
  { id: "health", label: "Health", blurb: "Diversification score", icon: HeartPulse },
  { id: "risk", label: "Risk radar", blurb: "Desk feed & loss signals", icon: AlertTriangle },
  { id: "projection", label: "Projection", blurb: "Blended-yield growth", icon: TrendingUp },
];

const num = (value: unknown): number => { const n = Number(value); return Number.isFinite(n) ? n : 0; };
const usd = (value: number, digits = 0): string => `$${(Number.isFinite(value) ? value : 0).toLocaleString(undefined, { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
const nav = (id: string) => { window.dispatchEvent(new CustomEvent("arbitrade:customer-navigate", { detail: id })); };
const asArray = (value: unknown): any[] => (Array.isArray(value) ? value : []);
const dateMs = (value: unknown): number => { if (!value) return 0; const t = new Date(value as string).getTime(); return Number.isFinite(t) ? t : 0; };

function usePersistentState<T>(key: string, initial: T): [T, (value: T) => void] {
  const [state, setState] = useState<T>(() => {
    if (typeof window === "undefined") return initial;
    try { const stored = window.localStorage.getItem(key); return stored ? (JSON.parse(stored) as T) : initial; } catch { return initial; }
  });
  const update = (value: T) => { setState(value); try { window.localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage unavailable — keep in-memory value only */ } };
  return [state, update];
}

type DeskView = {
  meta: DeskMeta; committedUsd: number; activeCount: number; returnUsd: number;
  returnKind: "realised" | "expected" | "none"; positions: any[]; isLoading: boolean; isError: boolean;
  writtenOff: number; degraded: boolean; warning: string;
};

/* --------------------------------- Shell helpers --------------------------------- */
function Stat({ label, value, tone = "mint", detail }: { label: string; value: string; tone?: Tone; detail?: string }) {
  return <div className={`pi-stat pi-stat--${tone}`}><span>{label}</span><strong>{value}</strong>{detail && <small>{detail}</small>}</div>;
}

function Panel({ icon: Icon, kicker, title, description, children, actions }: {
  icon: LucideIcon; kicker: string; title: string; description: string; children: React.ReactNode; actions?: React.ReactNode;
}) {
  return <section className="pi-panel">
    <div className="pi-panel-head">
      <span className="pi-panel-icon"><Icon size={18} /></span>
      <div className="pi-panel-copy"><div className="pi-kicker">{kicker}</div><h2>{title}</h2><p>{description}</p></div>
      {actions && <div className="pi-panel-actions">{actions}</div>}
    </div>
    <div className="pi-panel-body">{children}</div>
  </section>;
}

function Bars({ rows }: { rows: Array<{ label: string; value: number; display: string; tone?: Tone; sub?: string }> }) {
  const max = Math.max(1, ...rows.map((row) => row.value));
  if (!rows.length) return <div className="pi-empty"><Bars3 /><strong>Nothing to chart yet</strong><span>Fund a desk and its weight appears here.</span></div>;
  return <div className="pi-bars">
    {rows.map((row) => <div className="pi-bar-row" key={row.label}>
      <div className="pi-bar-head"><span>{row.label}</span>{row.sub && <em>{row.sub}</em>}<b>{row.display}</b></div>
      <div className="pi-bar-track"><i className={`pi-bar-fill pi-bar-fill--${row.tone ?? "mint"}`} style={{ width: `${Math.max(2, Math.round((row.value / max) * 100))}%` }} /></div>
    </div>)}
  </div>;
}

function Bars3() { return <BarChart3 size={22} />; }

function AreaChart({ series, color = "#21e8bd", currency = "USD" }: { series: Array<{ label: string; value: number }>; color?: string; currency?: string }) {
  const gradientId = useId().replace(/[:]/g, "");
  const width = 560; const height = 168; const pad = { top: 14, right: 12, bottom: 24, left: 12 };
  const innerW = width - pad.left - pad.right; const innerH = height - pad.top - pad.bottom;
  const values = series.map((point) => point.value);
  const max = Math.max(1, ...values); const min = Math.min(0, ...values); const span = max - min || 1;
  const stepX = series.length > 1 ? innerW / (series.length - 1) : innerW;
  const coords = series.map((point, index) => ({ x: pad.left + index * stepX, y: pad.top + innerH - ((point.value - min) / span) * innerH }));
  const line = coords.map((coord, index) => `${index === 0 ? "M" : "L"} ${coord.x.toFixed(1)} ${coord.y.toFixed(1)}`).join(" ");
  const area = `${line} L ${coords[coords.length - 1]?.x.toFixed(1) ?? width} ${pad.top + innerH} L ${coords[0]?.x.toFixed(1) ?? 0} ${pad.top + innerH} Z`;
  const ticks = [0, 0.5, 1].map((ratio) => ({ y: pad.top + innerH * ratio, value: max - span * ratio }));
  return <div className="pi-chart">
    <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" role="img" aria-label="Projected portfolio value">
      <defs><linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={color} stopOpacity="0.4" /><stop offset="100%" stopColor={color} stopOpacity="0" /></linearGradient></defs>
      {ticks.map((tick) => <g key={tick.y}><line x1={pad.left} x2={width - pad.right} y1={tick.y} y2={tick.y} stroke="rgba(120,170,205,0.18)" strokeDasharray="3 5" /><text x={width - pad.right} y={tick.y - 4} textAnchor="end" className="pi-chart-tick">{formatCompactCurrency(tick.value, currency)}</text></g>)}
      {coords.length > 1 && <path d={area} fill={`url(#${gradientId})`} />}
      {coords.length > 1 && <path d={line} fill="none" stroke={color} strokeWidth="2.4" strokeLinejoin="round" strokeLinecap="round" />}
      {coords.length > 1 && <circle cx={coords[coords.length - 1].x} cy={coords[coords.length - 1].y} r="3.6" fill={color} />}
    </svg>
    <div className="pi-chart-axis"><span>{series[0]?.label}</span><span>{series[Math.floor(series.length / 2)]?.label}</span><span>{series[series.length - 1]?.label}</span></div>
  </div>;
}

function Histogram({ buckets, color = "#21e8bd" }: { buckets: Array<{ label: string; count: number }>; color?: string }) {
  const max = Math.max(1, ...buckets.map((b) => b.count));
  return <div className="pi-hist">
    {buckets.map((bucket) => <div className="pi-hist-col" key={bucket.label}>
      <div className="pi-hist-track"><i style={{ height: `${Math.max(3, Math.round((bucket.count / max) * 100))}%`, background: color }} /></div>
      <b>{bucket.count}</b><span>{bucket.label}</span>
    </div>)}
  </div>;
}

function Ring({ value, label, sublabel, tone = "mint" }: { value: number; label: string; sublabel?: string; tone?: "mint" | "coral" | "amber" }) {
  const pct = Math.max(0, Math.min(100, value)); const radius = 48; const circ = 2 * Math.PI * radius; const dash = (pct / 100) * circ;
  return <div className={`pi-ring pi-ring--${tone}`}><svg viewBox="0 0 120 120" aria-hidden="true"><circle cx="60" cy="60" r={radius} fill="none" stroke="rgba(120,170,205,0.2)" strokeWidth="11" /><circle cx="60" cy="60" r={radius} fill="none" stroke="currentColor" strokeWidth="11" strokeLinecap="round" strokeDasharray={`${dash} ${circ}`} transform="rotate(-90 60 60)" /></svg><div className="pi-ring-copy"><strong>{label}</strong>{sublabel && <small>{sublabel}</small>}</div></div>;
}

/* --------------------------------- Data hook --------------------------------- */
function usePortfolio() {
  const balances = trpc.customer.balances.useQuery(undefined, { refetchInterval: 15_000, staleTime: 10_000 });
  const fx = trpc.customer.fxRates.useQuery(undefined, { refetchInterval: 60_000, staleTime: 45_000 });
  const tradesQ = trpc.customer.trades.useQuery(undefined, { staleTime: 30_000 });
  const opportunitiesQ = trpc.customer.opportunities.useQuery(undefined, { staleTime: 30_000 });
  const ledgerQ = trpc.customer.walletLedger.useQuery(undefined, { staleTime: 30_000 });
  const stakeQ = trpc.customer.stakeEarn.dashboard.useQuery(undefined, { staleTime: 30_000 });
  const miningQ = trpc.customer.mining.dashboard.useQuery(undefined, { staleTime: 30_000 });
  const tenderQ = trpc.customer.tender.bidContext.useQuery(undefined, { staleTime: 30_000 });
  const treasuryQ = trpc.customer.treasuryBonds.market.useQuery(undefined, { staleTime: 30_000 });
  const cooperateQ = trpc.customer.cooperateDept.market.useQuery(undefined, { staleTime: 30_000 });
  const litigationQ = trpc.customer.litigationFunds.market.useQuery(undefined, { staleTime: 30_000 });
  const ipQ = trpc.customer.ipRoyalties.market.useQuery(undefined, { staleTime: 30_000 });
  const musicQ = trpc.customer.musicRoyalties.market.useQuery(undefined, { staleTime: 30_000 });
  const agroQ = trpc.customer.agroInvestment.market.useQuery(undefined, { staleTime: 30_000 });
  const carbonQ = trpc.customer.carbonCredit.market.useQuery(undefined, { staleTime: 30_000 });
  const greenQ = trpc.customer.greenEnergy.market.useQuery(undefined, { staleTime: 30_000 });
  const lendingQ = trpc.customer.lending.desk.useQuery(undefined, { staleTime: 30_000 });

  const balanceData: any = balances.data;
  const fxData: any = fx.data;

  const fxMap = useMemo(() => {
    const map = new Map<string, { scale: number; usdPerUnit: number }>();
    map.set("USD", { scale: 2, usdPerUnit: 1 });
    for (const rate of asArray(fxData?.rates)) {
      const code = String(rate?.code ?? "").toUpperCase();
      if (!code) continue;
      map.set(code, { scale: num(rate?.scale || 2), usdPerUnit: num(rate?.usdPerUnit) });
    }
    return map;
  }, [fxData]);

  const toUsd = useMemo(() => (minor: number, currency: string) => {
    const code = String(currency || "USD").toUpperCase();
    const rate = fxMap.get(code);
    const scale = rate?.scale ?? 2;
    const usdPerUnit = rate?.usdPerUnit ?? (code === "USD" ? 1 : 0);
    return (num(minor) / Math.pow(10, scale)) * usdPerUnit;
  }, [fxMap]);

  const walletSummary: any = balanceData?.summary;
  const walletTotal = num(walletSummary?.totalUsd);
  const walletAvailable = num(walletSummary?.availableUsd);
  const walletLocked = num(walletSummary?.lockedUsd);
  const ratesUnavailable = Boolean(walletSummary?.ratesUnavailable);

  const desks: DeskView[] = useMemo(() => {
    const summaryOf = (query: any) => (query?.data?.summary ?? {}) as any;
    const positionsOf = (query: any) => asArray(query?.data?.positions);
    const simple = (meta: DeskMeta, query: any, opts: { committedKeys: string[]; returnKey?: string; returnKind: "realised" | "expected" | "none"; activeKeys: string[]; writtenOffKey?: string }): DeskView => {
      const summary = summaryOf(query);
      const data: any = query?.data;
      const committedMinor = opts.committedKeys.reduce((found, key) => found || num(summary[key]), 0);
      return {
        meta, committedUsd: committedMinor / 100, activeCount: opts.activeKeys.reduce((found, key) => found || num(summary[key]), 0),
        returnUsd: opts.returnKey ? num(summary[opts.returnKey]) / 100 : 0, returnKind: opts.returnKind,
        positions: positionsOf(query), isLoading: Boolean(query?.isLoading), isError: Boolean(query?.isError),
        writtenOff: opts.writtenOffKey ? num(summary[opts.writtenOffKey]) : 0,
        degraded: Boolean(data?.degraded), warning: String(data?.storeWarning || ""),
      };
    };

    const stakeData: any = stakeQ.data;
    const stakePositions = asArray(stakeData?.positions);
    const stakeOpen = stakePositions.filter((p) => ["ACTIVE", "REWARD_ACCRUING", "PROCESSING", "PENDING"].includes(String(p.status)));
    const stakeCommitted = stakeOpen.reduce((sum, p) => sum + toUsd(num(p.principalMinor), String(p.asset || "USD")), 0);
    const stakeRewards = toUsd(num(stakeData?.summary?.rewardsMinor), "USD");

    const miningData: any = miningQ.data;
    const miningValue = num(miningData?.tokenBalance) * num(miningData?.usdPerToken);

    const tenderData: any = tenderQ.data;

    return [
      simple(DESKS[0], treasuryQ, { committedKeys: ["investedMinor"], returnKey: "expectedProfitMinor", returnKind: "expected", activeKeys: ["activePositions"] }),
      simple(DESKS[1], cooperateQ, { committedKeys: ["purchasedMinor"], returnKind: "none", activeKeys: ["activePurchases"] }),
      simple(DESKS[2], litigationQ, { committedKeys: ["committedMinor"], returnKey: "realisedMinor", returnKind: "realised", activeKeys: ["activePositions"], writtenOffKey: "writtenOffPositions" }),
      simple(DESKS[3], ipQ, { committedKeys: ["committedMinor"], returnKey: "realisedMinor", returnKind: "realised", activeKeys: ["activePositions"], writtenOffKey: "writtenOffPositions" }),
      simple(DESKS[4], musicQ, { committedKeys: ["committedMinor"], returnKey: "realisedMinor", returnKind: "realised", activeKeys: ["activePositions"], writtenOffKey: "writtenOffPositions" }),
      simple(DESKS[5], agroQ, { committedKeys: ["committedMinor"], returnKey: "realisedMinor", returnKind: "realised", activeKeys: ["activePositions"], writtenOffKey: "writtenOffPositions" }),
      simple(DESKS[6], carbonQ, { committedKeys: ["committedMinor"], returnKey: "realisedMinor", returnKind: "realised", activeKeys: ["activePositions"], writtenOffKey: "writtenOffPositions" }),
      simple(DESKS[7], greenQ, { committedKeys: ["committedMinor"], returnKey: "realisedMinor", returnKind: "realised", activeKeys: ["activePositions"], writtenOffKey: "writtenOffPositions" }),
      simple(DESKS[8], lendingQ, { committedKeys: ["committedMinor"], returnKey: "realisedMinor", returnKind: "realised", activeKeys: ["activePositions"] }),
      { meta: DESKS[9], committedUsd: miningValue, activeCount: asArray(miningData?.packages).length, returnUsd: 0, returnKind: "none", positions: [], isLoading: Boolean(miningQ.isLoading), isError: Boolean(miningQ.isError), writtenOff: 0, degraded: false, warning: "" },
      { meta: DESKS[10], committedUsd: stakeCommitted, activeCount: num(stakeData?.summary?.activePositions), returnUsd: stakeRewards, returnKind: "realised", positions: stakePositions, isLoading: Boolean(stakeQ.isLoading), isError: Boolean(stakeQ.isError), writtenOff: 0, degraded: false, warning: "" },
      { meta: DESKS[11], committedUsd: 0, activeCount: asArray(tenderData?.bids).length, returnUsd: 0, returnKind: "none", positions: [], isLoading: Boolean(tenderQ.isLoading), isError: Boolean(tenderQ.isError), writtenOff: 0, degraded: false, warning: "" },
    ];
  }, [treasuryQ, cooperateQ, litigationQ, ipQ, musicQ, agroQ, carbonQ, greenQ, lendingQ, miningQ, stakeQ, tenderQ, toUsd]);

  const investmentDesks = desks.filter((desk) => desk.meta.id !== "tender");
  const deployedUsd = investmentDesks.reduce((sum, desk) => sum + Math.max(0, desk.committedUsd), 0);
  const realisedUsd = desks.reduce((sum, desk) => sum + (desk.returnKind === "realised" ? desk.returnUsd : 0), 0);
  const expectedUsd = desks.reduce((sum, desk) => sum + (desk.returnKind === "expected" ? desk.returnUsd : 0), 0);
  const totalPortfolioUsd = deployedUsd + walletTotal;
  const fundedDesks = investmentDesks.filter((desk) => desk.committedUsd > 0.5);
  const desksLoading = investmentDesks.some((desk) => desk.isLoading);

  return {
    balances, fx, tradesQ, opportunitiesQ, ledgerQ, stakeQ, miningQ, tenderQ,
    desks, investmentDesks, fundedDesks, deployedUsd, realisedUsd, expectedUsd, walletTotal, walletAvailable,
    walletLocked, totalPortfolioUsd, ratesUnavailable, desksLoading, fxMap, toUsd,
    refetchAll: () => { void balances.refetch(); void fx.refetch(); void tradesQ.refetch(); void opportunitiesQ.refetch(); void stakeQ.refetch(); void miningQ.refetch(); void treasuryQ.refetch(); void carbonQ.refetch(); void lendingQ.refetch(); },
  };
}

type Portfolio = ReturnType<typeof usePortfolio>;

/* --------------------------------- Views --------------------------------- */
function Overview({ data, onOpen }: { data: Portfolio; onOpen: (id: ViewId) => void }) {
  const top = [...data.investmentDesks].filter((desk) => desk.committedUsd > 0).sort((a, b) => b.committedUsd - a.committedUsd).slice(0, 4);
  return <div className="pi-grid-stack">
    <div className="pi-stat-row">
      <Stat label="Total portfolio" value={usd(data.totalPortfolioUsd)} tone="mint" detail="Wallets + deployed desks" />
      <Stat label="Deployed capital" value={usd(data.deployedUsd)} tone="blue" detail={`${data.fundedDesks.length} funded desk${data.fundedDesks.length === 1 ? "" : "s"}`} />
      <Stat label="Liquid wallets" value={usd(data.walletAvailable)} tone="violet" detail={`${usd(data.walletLocked)} locked`} />
      <Stat label="Recorded return" value={usd(data.realisedUsd)} tone="amber" detail={data.expectedUsd > 0 ? `${usd(data.expectedUsd)} expected` : "Realised only"} />
    </div>
    <div className="pi-card-grid">
      {[
        { id: "allocation" as ViewId, icon: PieChart, title: "Allocation map", copy: "See how capital is split across the desks." },
        { id: "rebalance" as ViewId, icon: Scale, title: "Rebalance", copy: "Target vs actual allocation across your desks." },
        { id: "desks" as ViewId, icon: LayoutGrid, title: "Desk board", copy: "Every main menu desk, measured and one tap away." },
        { id: "compare" as ViewId, icon: BarChart3, title: "Compare desks", copy: "Rank every desk by capital, positions or return." },
        { id: "yield" as ViewId, icon: Percent, title: "Return on capital", copy: "Realised and expected return per desk." },
        { id: "distributions" as ViewId, icon: Banknote, title: "Income", copy: "Realised and expected income by desk." },
        { id: "currencies" as ViewId, icon: Coins, title: "Currency exposure", copy: "Your value in USD by currency." },
        { id: "signals" as ViewId, icon: Activity, title: "Signal quality", copy: "Live opportunity quality and capture." },
        { id: "activity" as ViewId, icon: RefreshCw, title: "Activity", copy: "Recent trading activity." },
        { id: "health" as ViewId, icon: HeartPulse, title: "Health score", copy: "Diversification and concentration read-out." },
        { id: "risk" as ViewId, icon: AlertTriangle, title: "Risk radar", copy: "Feed health and written-off positions." },
      ].map((item) => { const Icon = item.icon; return <button type="button" className="pi-card" key={item.id} onClick={() => onOpen(item.id)}><span className="pi-card-icon"><Icon size={18} /></span><span className="pi-card-copy"><strong>{item.title}</strong><small>{item.copy}</small></span><ChevronRight size={16} className="pi-card-arrow" /></button>; })}
    </div>
    {top.length > 0 && <Panel icon={TrendingUp} kicker="Largest exposures" title="Where your capital sits" description="The desks carrying the most weight right now.">
      <Bars rows={top.map((desk) => ({ label: desk.meta.label, value: desk.committedUsd, display: usd(desk.committedUsd), sub: `${desk.activeCount} active`, tone: "blue" }))} />
    </Panel>}
  </div>;
}

function Allocation({ data }: { data: Portfolio }) {
  const rows = [...data.investmentDesks].sort((a, b) => b.committedUsd - a.committedUsd).map((desk) => ({ label: desk.meta.label, value: desk.committedUsd, display: usd(desk.committedUsd), sub: data.deployedUsd > 0 ? `${Math.round((desk.committedUsd / data.deployedUsd) * 100)}% of deployed` : undefined, tone: "mint" as Tone }));
  const liquidPct = data.totalPortfolioUsd > 0 ? (data.walletTotal / data.totalPortfolioUsd) * 100 : 0;
  return <div className="pi-grid-stack">
    <div className="pi-stat-row">
      <Stat label="Deployed across desks" value={usd(data.deployedUsd)} tone="blue" />
      <Stat label="Idle in wallets" value={usd(data.walletTotal)} tone="violet" detail={`${Math.round(liquidPct)}% of portfolio`} />
      <Stat label="Desks in use" value={String(data.fundedDesks.length)} tone="mint" detail={`of ${data.investmentDesks.length}`} />
    </div>
    <Panel icon={PieChart} kicker="Allocation" title="Capital by desk" description="Every funded main-menu desk, ranked by USD committed.">
      <Bars rows={rows} />
    </Panel>
  </div>;
}

function DeskBoard({ data, push }: { data: Portfolio; push: Push }) {
  return <Panel icon={LayoutGrid} kicker="Desk board" title="Every main menu desk" description="One row per desk. Open any desk to act on it."
    actions={<button type="button" className="pi-ghost" onClick={() => data.refetchAll()}><RefreshCw size={14} /> Refresh</button>}>
    <div className="pi-table" role="table" aria-label="Desk board">
      <div className="pi-table-head" role="row"><span>Desk</span><span>Committed</span><span>Positions</span><span>Return</span><span>Status</span><span /></div>
      {data.desks.map((desk) => { const Icon = desk.meta.icon; return <div className="pi-table-row" role="row" key={desk.meta.id}>
        <span className="pi-desk-cell"><i><Icon size={15} /></i><strong>{desk.meta.label}</strong></span>
        <span><b>{desk.isLoading ? "…" : usd(desk.committedUsd)}</b></span>
        <span>{desk.isLoading ? "…" : desk.activeCount}</span>
        <span>{desk.returnKind === "none" || desk.returnUsd <= 0 ? "—" : <em className={desk.returnKind === "expected" ? "pi-tone-amber" : "pi-tone-mint"}>{desk.returnKind === "expected" ? "~" : ""}{usd(desk.returnUsd)}</em>}</span>
        <span>{desk.isError ? <b className="pi-badge pi-badge--warn">Unavailable</b> : desk.committedUsd > 0 ? <b className="pi-badge pi-badge--live">Active</b> : <b className="pi-badge">Idle</b>}</span>
        <span><button type="button" className="pi-ghost pi-ghost--sm" onClick={() => { nav(desk.meta.section); push(`Opening ${desk.meta.label}`); }}>Open <ArrowUpRight size={13} /></button></span>
      </div>; })}
    </div>
    <div className="pi-note"><Info size={13} /> Return figures are the desk's own recorded realised or expected profit, shown exactly as stored. "—" means the desk reports no return figure.</div>
  </Panel>;
}

function Returns({ data }: { data: Portfolio }) {
  const rows = [...data.desks].filter((desk) => desk.committedUsd > 0).map((desk) => {
    const pct = desk.committedUsd > 0 ? (desk.returnUsd / desk.committedUsd) * 100 : 0;
    return { label: desk.meta.label, pct, value: pct, display: formatPercent(pct, 1), sub: `${desk.returnKind === "expected" ? "expected" : "realised"} · ${usd(desk.returnUsd)}`, tone: "mint" as Tone, kind: desk.returnKind, ret: desk.returnUsd, committed: desk.committedUsd };
  }).filter((row) => row.kind !== "none").sort((a, b) => b.ret - a.ret);
  const blended = data.deployedUsd > 0 ? ((data.realisedUsd + data.expectedUsd) / data.deployedUsd) * 100 : 0;
  return <div className="pi-grid-stack">
    <div className="pi-stat-row">
      <Stat label="Blended return" value={formatPercent(blended, 2)} tone="mint" detail="Return / deployed capital" />
      <Stat label="Realised" value={usd(data.realisedUsd)} tone="blue" />
      <Stat label="Expected" value={usd(data.expectedUsd)} tone="amber" />
    </div>
    <Panel icon={Percent} kicker="Returns" title="Return on deployed capital" description="Ranked by the profit each desk has recorded against the capital you committed.">
      {rows.length ? <Bars rows={rows.map((row) => ({ label: row.label, value: Math.max(0, row.value), display: row.display, sub: row.sub, tone: row.kind === "expected" ? "amber" : "mint" }))} /> : <div className="pi-empty"><Percent size={22} /><strong>No return recorded yet</strong><span>Returns appear once a desk reports realised or expected profit.</span></div>}
    </Panel>
  </div>;
}

function Currencies({ data }: { data: Portfolio }) {
  const rows = asArray(data.balances.data?.balances).map((balance) => {
    const code = String(balance.currency || "").toUpperCase();
    const value = data.toUsd(num(balance.availableMinor) + num(balance.lockedMinor), code);
    return { code, value };
  }).filter((row) => row.value > 0).sort((a, b) => b.value - a.value);
  const total = rows.reduce((sum, row) => sum + row.value, 0);
  return <div className="pi-grid-stack">
    {data.ratesUnavailable && <div className="pi-notice pi-notice--warn"><AlertTriangle size={15} /><span>One or more wallet currencies could not be valued against a live rate, so the USD total may be incomplete.</span></div>}
    <div className="pi-stat-row">
      <Stat label="Wallets valued" value={String(rows.length)} tone="violet" />
      <Stat label="Total in USD" value={usd(total)} tone="mint" />
      <Stat label="Base currency" value="USD" tone="blue" detail="Conversion target" />
    </div>
    <Panel icon={Coins} kicker="Currencies" title="Currency exposure" description="Your wallet balances converted to USD using the platform's live provider rates.">
      <Bars rows={rows.map((row) => ({ label: row.code, value: row.value, display: usd(row.value), sub: total > 0 ? `${Math.round((row.value / total) * 100)}%` : undefined, tone: "violet" }))} />
    </Panel>
  </div>;
}

function Signals({ data }: { data: Portfolio }) {
  const offers = asArray(data.opportunitiesQ.data?.offers);
  const trades = asArray(data.tradesQ.data);
  const missed = asArray((data.opportunitiesQ.data as any)?.missed);
  const settled = trades.filter((trade) => String(trade.status) === "settled").length;
  const capture = trades.length + missed.length > 0 ? (trades.length / (trades.length + missed.length)) * 100 : 0;
  const buckets = useMemo(() => {
    const edges = [0, 50, 100, 150, 200, 300, Infinity];
    const labels = ["<0.5%", "0.5-1%", "1-1.5%", "1.5-2%", "2-3%", "3%+"];
    const counts = new Array(labels.length).fill(0) as number[];
    for (const offer of offers) {
      const bps = num(offer.expectedRewardBps);
      const index = edges.findIndex((edge, i) => i > 0 && bps < edge) - 1;
      counts[Math.max(0, Math.min(labels.length - 1, index))] += 1;
    }
    return labels.map((label, i) => ({ label, count: counts[i] }));
  }, [offers]);
  const avgBps = offers.length ? offers.reduce((sum, offer) => sum + num(offer.expectedRewardBps), 0) / offers.length : 0;
  const pipelineMinor = trades.reduce((sum, trade) => sum + num(trade.expectedRewardMinor), 0);
  return <div className="pi-grid-stack">
    <div className="pi-stat-row">
      <Stat label="Open signals" value={String(offers.length)} tone="mint" detail="Published now" />
      <Stat label="Average reward" value={formatPercent(avgBps / 100, 2)} tone="blue" />
      <Stat label="Captured trades" value={String(trades.length)} tone="violet" detail={`${settled} settled`} />
      <Stat label="Reward pipeline" value={usd(pipelineMinor / 100)} tone="amber" detail="Recorded estimates" />
    </div>
    <Panel icon={Activity} kicker="Signals" title="Opportunity reward distribution" description="How the live opportunity feed's expected reward is spread across open signals.">
      {offers.length ? <Histogram buckets={buckets} /> : <div className="pi-empty"><Activity size={22} /><strong>No live signals</strong><span>Eligible opportunities appear here as they publish.</span></div>}
    </Panel>
    <Panel icon={Activity} kicker="Capture" title="Captured vs missed" description="How much of the published signal flow your account acted on.">
      <div className="pi-split">
        <Ring value={capture} label={`${Math.round(capture)}%`} sublabel="captured" tone={capture >= 60 ? "mint" : capture >= 30 ? "amber" : "coral"} />
        <div className="pi-grid-stack">
          <Stat label="Trades recorded" value={String(trades.length)} tone="mint" />
          <Stat label="Missed opportunities" value={String(missed.length)} tone="coral" detail="Insufficient balance at the time" />
          <div className="pi-note"><Info size={13} /> Capture counts real trades against missed signals recorded by the platform. It is descriptive, not a performance guarantee.</div>
        </div>
      </div>
    </Panel>
  </div>;
}

function Timeline({ data }: { data: Portfolio }) {
  const now = Date.now();
  const events = useMemo(() => {
    const out: Array<{ at: number; label: string; detail: string; amount: string; tone: Tone }> = [];
    for (const trade of asArray(data.tradesQ.data)) {
      const at = dateMs(trade.settlesAt);
      if (at && String(trade.status) !== "settled") out.push({ at, label: trade.symbol || "Trade", detail: "Trade settlement", amount: usd(num(trade.principalMinor) / 100), tone: "blue" });
    }
    for (const position of asArray(data.stakeQ.data?.positions)) {
      const at = dateMs(position.maturityAt);
      if (at && ["ACTIVE", "REWARD_ACCRUING", "PROCESSING"].includes(String(position.status))) out.push({ at, label: position.productName || "Stake position", detail: "Stake maturity", amount: usd(num(position.principalMinor) / 100), tone: "violet" });
    }
    for (const pkg of asArray(data.miningQ.data?.packages)) {
      const at = dateMs(pkg.expiresAt);
      if (at) out.push({ at, label: pkg.packageName || "Mining package", detail: "Package expiry", amount: `${num(pkg.effectiveDailyRewardCki).toFixed(2)} CKI/day`, tone: "amber" });
    }
    for (const desk of data.desks) {
      for (const position of asArray(desk.positions)) {
        const at = dateMs(position.maturityAt || position.expiresAt || position.settlementAt || position.expectedSettlementAt || position.unlocksAt);
        if (!at) continue;
        const label = position.instrumentName || position.caseName || position.companyName || position.loanTitle || desk.meta.label;
        out.push({ at, label: String(label), detail: `${desk.meta.label} · maturity`, amount: usd(num(position.amountMinor || position.principalMinor) / 100), tone: "mint" });
      }
    }
    return out.sort((a, b) => a.at - b.at);
  }, [data]);
  const upcoming = events.filter((event) => event.at > now).slice(0, 10);
  const recent = events.filter((event) => event.at <= now).slice(-6).reverse();
  const renderRow = (event: { at: number; label: string; detail: string; amount: string; tone: Tone }, past: boolean) => <div className={`pi-timeline-item${past ? " is-past" : ""}`} key={`${event.at}-${event.label}-${event.detail}`}>
    <span className={`pi-timeline-dot pi-timeline-dot--${event.tone}`} />
    <div className="pi-timeline-body"><strong>{event.label}</strong><small>{event.detail}</small></div>
    <div className="pi-timeline-meta"><b>{event.amount}</b><em>{new Date(event.at).toLocaleDateString(undefined, { day: "2-digit", month: "short", year: "numeric" })}</em></div>
  </div>;
  return <Panel icon={CalendarClock} kicker="Timeline" title="Maturities &amp; settlements" description="Upcoming events across your trades, stake positions, mining packages and funded desks.">
    {!events.length ? <div className="pi-empty"><CalendarClock size={22} /><strong>No scheduled events</strong><span>Maturities and settlements appear as soon as your positions carry a date.</span></div> : <div className="pi-timeline">
      {upcoming.length > 0 && <div className="pi-timeline-group"><span className="pi-timeline-label">Upcoming</span>{upcoming.map((event) => renderRow(event, false))}</div>}
      {recent.length > 0 && <div className="pi-timeline-group"><span className="pi-timeline-label">Recently matured</span>{recent.map((event) => renderRow(event, true))}</div>}
    </div>}
  </Panel>;
}

function Health({ data }: { data: Portfolio }) {
  const liquidPct = data.totalPortfolioUsd > 0 ? (data.walletTotal / data.totalPortfolioUsd) * 100 : 0;
  const shares = data.fundedDesks.map((desk) => desk.committedUsd / (data.deployedUsd || 1));
  const hhi = shares.reduce((sum, share) => sum + share * share, 0);
  const concentration = data.deployedUsd > 0 ? Math.round((1 - hhi) * 100) : 0;
  const deskSpread = Math.round(Math.min(1, data.fundedDesks.length / 5) * 100);
  const currencyCodes = new Set(asArray(data.balances.data?.balances).filter((balance) => num(balance.availableMinor) + num(balance.lockedMinor) > 0).map((balance) => String(balance.currency).toUpperCase()));
  const currencySpread = Math.round(Math.min(1, currencyCodes.size / 4) * 100);
  const liquidity = Math.round(Math.max(0, 100 - Math.abs(liquidPct - 25) * 2.4));
  const score = Math.round(concentration * 0.4 + deskSpread * 0.2 + currencySpread * 0.2 + liquidity * 0.2);
  const verdict = score >= 70 ? { label: "Resilient", tone: "mint" as const, copy: "Capital is spread across several desks with a healthy liquid buffer." } : score >= 45 ? { label: "Balanced", tone: "amber" as const, copy: "A workable spread — one or two areas could be broadened." } : { label: "Concentrated", tone: "coral" as const, copy: "Most of your capital sits in few places; broadening it would reduce single-desk risk." };
  const suggestions: string[] = [];
  if (concentration < 55 && data.deployedUsd > 0) suggestions.push("Capital is concentrated in a small number of desks — spreading across more main-menu desks lowers single-desk risk.");
  if (currencySpread < 50 && currencyCodes.size > 1) suggestions.push("Your wallet value is largely in one currency — currency spread is thin.");
  if (liquidPct < 12 && data.totalPortfolioUsd > 0) suggestions.push("Very little is left liquid — consider keeping a working balance in the wallets.");
  if (liquidPct > 60 && data.totalPortfolioUsd > 0) suggestions.push("A large share is idle in wallets — deploying it would put the capital to work.");
  if (!suggestions.length) suggestions.push("No obvious concentration issues detected across desks, currencies or liquidity.");
  return <div className="pi-grid-stack">
    <Panel icon={HeartPulse} kicker="Health" title="Diversification score" description="A descriptive read-out of how spread your capital is across desks, currencies and liquidity.">
      <div className="pi-health">
        <Ring value={score} label={String(score)} sublabel="health" tone={verdict.tone} />
        <div className="pi-health-side">
          <div className={`pi-verdict pi-verdict--${verdict.tone === "mint" ? "ok" : verdict.tone === "amber" ? "warn" : "info"}`}><HeartPulse size={15} /><span><b>{verdict.label}.</b> {verdict.copy}</span></div>
          {[{ label: "Diversification", value: concentration }, { label: "Desk spread", value: deskSpread }, { label: "Currency spread", value: currencySpread }, { label: "Liquidity", value: liquidity }].map((row) => <div className="pi-subscore" key={row.label}><div className="pi-bar-head"><span>{row.label}</span><b>{row.value}</b></div><div className="pi-bar-track"><i className="pi-bar-fill pi-bar-fill--mint" style={{ width: `${row.value}%` }} /></div></div>)}
        </div>
      </div>
    </Panel>
    <Panel icon={LayoutGrid} kicker="Read-out" title="What the score reflects" description="Plain-language notes derived from your live allocation.">
      <ul className="pi-list">{suggestions.map((item) => <li key={item}><Check size={14} /><span>{item}</span></li>)}</ul>
      <div className="pi-note"><Info size={13} /> The health score is descriptive only and is not investment advice or a guarantee of outcomes.</div>
    </Panel>
  </div>;
}

function Projection({ data }: { data: Portfolio }) {
  const blended = data.deployedUsd > 0 ? ((data.realisedUsd + data.expectedUsd) / data.deployedUsd) * 100 : 0;
  const assumed = Math.max(0, Math.min(30, blended > 0 ? blended : 6));
  const series = useMemo(() => {
    const points: Array<{ label: string; value: number }> = [];
    for (let year = 0; year <= 10; year += 1) {
      const result = projectCompoundGrowth({ principal: Math.max(data.totalPortfolioUsd, 1), contribution: 0, frequency: "monthly", annualRatePct: assumed, years: year });
      points.push({ label: `Y${year}`, value: result.finalBalance });
    }
    return points;
  }, [data.totalPortfolioUsd, assumed]);
  const end = series[series.length - 1]?.value ?? 0;
  return <div className="pi-grid-stack">
    <div className="pi-stat-row">
      <Stat label="Assumed blended yield" value={formatPercent(assumed, 2)} tone="mint" detail={blended > 0 ? "From recorded returns" : "Illustrative default"} />
      <Stat label="Value today" value={usd(data.totalPortfolioUsd)} tone="blue" />
      <Stat label="Projected in 10 years" value={usd(end)} tone="amber" detail="No further contributions" />
      <Stat label="Growth" value={usd(end - data.totalPortfolioUsd)} tone="violet" />
    </div>
    <Panel icon={TrendingUp} kicker="Projection" title="Blended-yield growth" description="Compounding your current portfolio value at the blended yield recorded across your desks.">
      <AreaChart series={series} />
      <div className="pi-note"><Info size={13} /> A planning illustration that compounds today's value at a flat rate. It is not a forecast, and market conditions will differ.</div>
    </Panel>
  </div>;
}

/* -------- Distributions (income) -------- */
function Distributions({ data }: { data: Portfolio }) {
  const rows = data.desks
    .filter((desk) => desk.returnKind !== "none" && desk.returnUsd > 0)
    .map((desk) => ({
      label: desk.meta.label,
      value: desk.returnUsd,
      display: usd(desk.returnUsd),
      sub: desk.returnKind === "expected" ? "Expected" : "Recorded",
      tone: (desk.returnKind === "expected" ? "amber" : "mint") as Tone,
    }))
    .sort((a, b) => b.value - a.value);
  const realised = data.realisedUsd;
  const expected = data.expectedUsd;
  const income = realised + expected;
  const payers = data.desks.filter((desk) => desk.returnKind === "realised" && desk.returnUsd > 0).length;
  const realisedShare = income > 0 ? (realised / income) * 100 : 0;
  return <div className="pi-grid-stack">
    <div className="pi-stat-row">
      <Stat label="Recorded income" value={usd(realised)} tone="mint" detail="Realised across desks" />
      <Stat label="Expected income" value={usd(expected)} tone="amber" detail="Not yet settled" />
      <Stat label="Income desks" value={String(payers)} tone="blue" detail={`of ${data.investmentDesks.length}`} />
      <Stat label="Total pipeline" value={usd(income)} tone="violet" />
    </div>
    <Panel icon={Banknote} kicker="Income" title="Income by desk" description="The profit each main-menu desk has recorded against the capital you committed.">
      {rows.length ? <Bars rows={rows} /> : <div className="pi-empty"><Banknote size={22} /><strong>No income recorded yet</strong><span>Desk income appears as soon as a position reports realised or expected profit.</span></div>}
    </Panel>
    <Panel icon={PieChart} kicker="Quality" title="Recorded vs expected" description="How much of your desk income is already realised rather than still expected.">
      <div className="pi-split">
        <Ring value={realisedShare} label={`${Math.round(realisedShare)}%`} sublabel="realised" tone={realisedShare >= 60 ? "mint" : realisedShare >= 30 ? "amber" : "coral"} />
        <div className="pi-grid-stack">
          <Stat label="Realised income" value={usd(realised)} tone="mint" />
          <Stat label="Expected income" value={usd(expected)} tone="amber" />
          <div className="pi-note"><Info size={13} /> Income reflects the profit each desk itself records. Expected amounts are not guaranteed and may change before settlement.</div>
        </div>
      </div>
    </Panel>
  </div>;
}

/* -------- Compare -------- */
type CompareMetric = "capital" | "positions" | "return" | "income";
function Compare({ data }: { data: Portfolio }) {
  const [metric, setMetric] = useState<CompareMetric>("capital");
  const options: Array<{ id: CompareMetric; label: string }> = [
    { id: "capital", label: "Capital" },
    { id: "positions", label: "Positions" },
    { id: "return", label: "Return %" },
    { id: "income", label: "Income" },
  ];
  const rows = data.desks.map((desk) => {
    const value = metric === "capital" ? desk.committedUsd
      : metric === "positions" ? desk.activeCount
        : metric === "return" ? (desk.committedUsd > 0 ? (desk.returnUsd / desk.committedUsd) * 100 : 0)
          : desk.returnUsd;
    const display = metric === "positions" ? String(Math.round(value))
      : metric === "return" ? formatPercent(value, 1)
        : usd(value);
    const sub = metric === "return"
      ? (desk.returnKind === "expected" ? "expected" : desk.returnKind === "realised" ? "realised" : "no return")
      : `${desk.activeCount} active`;
    return { label: desk.meta.label, value, display, sub };
  }).sort((a, b) => b.value - a.value);
  const tone: Tone = metric === "return" ? "mint" : metric === "positions" ? "violet" : "blue";
  return <div className="pi-grid-stack">
    <Panel icon={BarChart3} kicker="Compare" title="Desks side by side" description="Rank every main-menu desk by the measure you care about."
      actions={<div className="pi-segmented">{options.map((option) => <button type="button" key={option.id} className={metric === option.id ? "is-active" : ""} onClick={() => setMetric(option.id)}>{option.label}</button>)}</div>}>
      {rows.some((row) => row.value > 0) ? <Bars rows={rows.map((row) => ({ ...row, tone }))} /> : <div className="pi-empty"><BarChart3 size={22} /><strong>No desk activity yet</strong><span>Fund a desk and it will appear in the comparison.</span></div>}
      <div className="pi-note"><Info size={13} /> Bars are scaled relative to the largest desk for the selected measure, so the longest bar is the leader in this view.</div>
    </Panel>
  </div>;
}

/* -------- Rebalance -------- */
function Rebalance({ data }: { data: Portfolio }) {
  const desks = data.investmentDesks;
  const [targets, setTargets] = usePersistentState<Record<string, number>>("pi:rebalance:targets", {});
  const equal = desks.length ? Math.round(100 / desks.length) : 0;
  const targetOf = (id: string) => { const value = targets[id]; return Number.isFinite(value) ? value : equal; };
  const targetSum = desks.reduce((sum, desk) => sum + targetOf(desk.meta.id), 0);
  const rows = desks.map((desk) => {
    const current = data.deployedUsd > 0 ? (desk.committedUsd / data.deployedUsd) * 100 : 0;
    const target = targetOf(desk.meta.id);
    return { desk, current, target, drift: current - target };
  }).sort((a, b) => Math.abs(b.drift) - Math.abs(a.drift));
  const setTarget = (id: string, value: number) => setTargets({ ...targets, [id]: Math.max(0, Math.min(100, Math.round(Number.isFinite(value) ? value : 0))) });
  const onTarget = rows.filter((row) => Math.abs(row.drift) <= 5).length;
  return <div className="pi-grid-stack">
    <div className="pi-stat-row">
      <Stat label="Planned target" value={`${Math.round(targetSum)}%`} tone={Math.abs(targetSum - 100) <= 2 ? "mint" : "amber"} detail={Math.abs(targetSum - 100) <= 2 ? "Balanced" : "Aim for 100%"} />
      <Stat label="On target" value={`${onTarget}/${rows.length}`} tone="blue" detail="Within ±5%" />
      <Stat label="Largest drift" value={rows.length ? `${Math.round(Math.abs(rows[0].drift))}%` : "0%"} tone="violet" detail={rows[0]?.desk.meta.label ?? "—"} />
    </div>
    <Panel icon={Scale} kicker="Rebalance" title="Target vs actual" description="Set a target weight per main-menu desk and see how far your live allocation has drifted."
      actions={<button type="button" className="pi-ghost" onClick={() => setTargets({})}><RefreshCw size={14} /> Reset to equal</button>}>
      <div className="pi-rebalance-grid">
        {rows.map((row) => {
          const Icon = row.desk.meta.icon;
          const action = row.drift > 5 ? { label: `Trim ~${Math.round(row.drift)}%`, tone: "coral" as const }
            : row.drift < -5 ? { label: `Add ~${Math.round(-row.drift)}%`, tone: "mint" as const }
              : { label: "On target", tone: "muted" as const };
          return <div className="pi-rebalance-row" key={row.desk.meta.id}>
            <span className="pi-desk-cell"><i><Icon size={15} /></i><strong>{row.desk.meta.label}</strong></span>
            <span className="pi-rebalance-actual"><b>{formatPercent(row.current, 1)}</b><small>current</small></span>
            <label className="pi-field"><span>Target</span><span className="pi-input"><input type="number" min={0} max={100} step={1} value={Math.round(row.target)} onChange={(event) => setTarget(row.desk.meta.id, Number(event.target.value))} /><i>%</i></span></label>
            <span className={action.tone === "muted" ? "pi-badge" : `pi-badge pi-badge--${action.tone}`}>{action.label}</span>
          </div>;
        })}
      </div>
      <div className="pi-note"><Info size={13} /> Rebalance figures are guidance based on your own live allocation — they never move funds. Adjust a desk directly from the desk board.</div>
    </Panel>
  </div>;
}

/* -------- Risk radar -------- */
function Risk({ data }: { data: Portfolio }) {
  const flagged = data.desks.map((desk) => {
    const flags: Array<{ label: string; tone: "coral" | "amber" }> = [];
    if (desk.isError) flags.push({ label: "Feed unavailable", tone: "coral" });
    if (!desk.isError && desk.degraded) flags.push({ label: "Feed degraded", tone: "amber" });
    if (desk.warning) flags.push({ label: desk.warning, tone: "amber" });
    if (desk.writtenOff > 0) flags.push({ label: `${desk.writtenOff} written off`, tone: "coral" });
    return { desk, flags };
  });
  const withFlags = flagged.filter((item) => item.flags.length > 0);
  const clean = flagged.filter((item) => item.flags.length === 0);
  const score = flagged.length ? Math.round((clean.length / flagged.length) * 100) : 100;
  return <div className="pi-grid-stack">
    <Panel icon={AlertTriangle} kicker="Risk radar" title="Desk risk signals" description="Feed health and written-off positions reported by each of your main-menu desks.">
      <div className="pi-split">
        <Ring value={score} label={String(score)} sublabel="clean desks" tone={score >= 80 ? "mint" : score >= 50 ? "amber" : "coral"} />
        <div className="pi-grid-stack">
          <Stat label="Desks clear" value={String(clean.length)} tone="mint" detail={`of ${flagged.length}`} />
          <Stat label="Desks flagged" value={String(withFlags.length)} tone={withFlags.length ? "coral" : "mint"} />
          <div className="pi-note"><Info size={13} /> Flags describe the desk's own reported state — a written-off position is a loss already recorded, not a prediction.</div>
        </div>
      </div>
    </Panel>
    <Panel icon={AlertTriangle} kicker="Watchlist" title="Flagged desks" description="Desks reporting a feed problem or a written-off position.">
      {withFlags.length ? <ul className="pi-list">{withFlags.map((item) => { const Icon = item.desk.meta.icon; return <li key={item.desk.meta.id}><Icon size={14} /><span className="pi-flag-list"><b>{item.desk.meta.label}</b>{item.flags.map((flag) => <em key={flag.label} className={`pi-badge pi-badge--${flag.tone}`}>{flag.label}</em>)}</span></li>; })}</ul>
        : <div className="pi-empty"><ShieldCheck size={22} /><strong>No risk flags</strong><span>Every desk you invest in is reporting a clean feed with no written-off positions.</span></div>}
    </Panel>
  </div>;
}

/* -------- Activity -------- */
function ActivityFeed({ data }: { data: Portfolio }) {
  const entries = useMemo(() => {
    const rows = asArray(data.ledgerQ.data).map((entry) => ({
      id: String(entry.id ?? `${entry.createdAt}-${entry.entryType}-${entry.amountMinor}`),
      at: dateMs(entry.createdAt),
      label: String(entry.entryType || "Trading entry").replace(/_/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase()),
      currency: String(entry.currency || "USD").toUpperCase(),
      amountMinor: num(entry.amountMinor),
    }));
    return rows.sort((a, b) => b.at - a.at).slice(0, 30);
  }, [data.ledgerQ.data]);
  const credits = entries.filter((entry) => entry.amountMinor > 0).length;
  const debits = entries.filter((entry) => entry.amountMinor < 0).length;
  const fmt = (entry: { amountMinor: number; currency: string }) => {
    const scale = data.fxMap.get(entry.currency)?.scale ?? 2;
    const amount = entry.amountMinor / Math.pow(10, scale);
    const sign = amount > 0 ? "+" : amount < 0 ? "-" : "";
    return `${sign}${Math.abs(amount).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: scale })} ${entry.currency}`;
  };
  return <div className="pi-grid-stack">
    <div className="pi-stat-row">
      <Stat label="Trading entries" value={String(entries.length)} tone="blue" detail="Most recent 30" />
      <Stat label="Credits" value={String(credits)} tone="mint" />
      <Stat label="Debits" value={String(debits)} tone="coral" />
      <Stat label="Settled trades" value={String(asArray(data.tradesQ.data).filter((trade) => String(trade.status) === "settled").length)} tone="violet" />
    </div>
    <Panel icon={Activity} kicker="Activity" title="Recent trading activity" description="Your most recent trading activity across every currency you hold.">
      {entries.length ? <div className="pi-timeline">
        <div className="pi-timeline-group">
          {entries.map((entry) => <div className="pi-timeline-item" key={entry.id}>
            <span className={`pi-timeline-dot pi-timeline-dot--${entry.amountMinor >= 0 ? "mint" : "coral"}`} />
            <div className="pi-timeline-body"><strong>{entry.label}</strong><small>{entry.currency}</small></div>
            <div className="pi-timeline-meta"><b className={entry.amountMinor >= 0 ? "pi-tone-mint" : "pi-tone-coral"}>{fmt(entry)}</b><em>{entry.at ? new Date(entry.at).toLocaleDateString(undefined, { day: "2-digit", month: "short", year: "numeric" }) : "—"}</em></div>
          </div>)}
        </div>
      </div> : <div className="pi-empty"><Activity size={22} /><strong>No trading activity</strong><span>Wallet movements appear here as soon as your account records its first entry.</span></div>}
      <div className="pi-note"><Info size={13} /> Amounts are shown in their native wallet currency, exactly as recorded in your trading activity.</div>
    </Panel>
  </div>;
}

/* --------------------------------- Shell --------------------------------- */
export function CustomerPortfolioIntelligence({ push }: { push: Push }) {
  const [view, setView] = useState<ViewId>("overview");
  const data = usePortfolio();

  const renderView = () => {
    switch (view) {
      case "allocation": return <Allocation data={data} />;
      case "rebalance": return <Rebalance data={data} />;
      case "desks": return <DeskBoard data={data} push={push} />;
      case "compare": return <Compare data={data} />;
      case "yield": return <Returns data={data} />;
      case "distributions": return <Distributions data={data} />;
      case "currencies": return <Currencies data={data} />;
      case "signals": return <Signals data={data} />;
      case "timeline": return <Timeline data={data} />;
      case "activity": return <ActivityFeed data={data} />;
      case "health": return <Health data={data} />;
      case "risk": return <Risk data={data} />;
      case "projection": return <Projection data={data} />;
      default: return <Overview data={data} onOpen={setView} />;
    }
  };

  return <div className="arb-page portal-page pi-page">
    <header className="pi-hero">
      <div className="pi-hero-copy">
        <div className="pi-hero-eyebrow"><BarChart3 size={13} /> PORTFOLIO INTELLIGENCE · LIVE TRADING ACTIVITY VIEW</div>
        <h1>Portfolio intelligence</h1>
        <p>One cockpit over every desk you invest in — allocation, returns, currency exposure, signal quality, upcoming maturities and a diversification read-out, all drawn from your own wallet, trade and desk records.</p>
        <div className="pi-hero-chips"><span><ShieldCheck size={12} /> Read-only</span><span><LayoutGrid size={12} /> {data.investmentDesks.length} desks</span><span><Activity size={12} /> Live records</span></div>
      </div>
      <div className="pi-hero-art" aria-hidden="true"><div className="pi-hero-orbit"><PieChart size={26} /><i /><i /><i /></div><div className="pi-hero-bars"><span /><span /><span /><span /><span /></div></div>
    </header>

    <nav className="pi-rail" aria-label="Portfolio intelligence views">
      {VIEWS.map((item) => { const Icon = item.icon; return <button type="button" key={item.id} className={view === item.id ? "is-active" : ""} onClick={() => setView(item.id)} aria-current={view === item.id ? "page" : undefined} title={item.blurb}><Icon size={15} /><span>{item.label}</span></button>; })}
    </nav>

    <div className="pi-content">
      {data.desksLoading && view !== "overview" ? <div className="pi-skeleton-grid">{Array.from({ length: 4 }).map((_, index) => <div className="pi-skeleton" key={index} />)}</div> : renderView()}
    </div>

    <div className="pi-footnote"><Info size={14} /><span>Portfolio intelligence is a read-only view of your own persisted records. It never places, funds or settles anything, and it is not financial advice. Figures depend on the platform's live provider feeds being configured.</span></div>
  </div>;
}

export default CustomerPortfolioIntelligence;
