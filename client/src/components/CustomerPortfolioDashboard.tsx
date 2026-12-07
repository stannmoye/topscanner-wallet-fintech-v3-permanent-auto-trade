import { useMemo } from "react";
import { trpc } from "@/lib/trpc";
import { ArrowUpRight, PieChart, TrendingDown, TrendingUp, Wallet } from "lucide-react";
import { Pie, PieChart as RePieChart, Cell, ResponsiveContainer } from "recharts";
import { AnimatedNumber, Reveal } from "@/components/MotionFeedback";
import "./customer-portfolio.css";

/*
 * Item 1 — Customer live portfolio dashboard.
 *
 * A compact, dashboard-embedded companion to the full Portfolio Intelligence
 * desk: total balance, an allocation donut and ledger-derived net-flow tiles
 * for 24h / 7d / 30d. Every figure is derived from the authenticated
 * `customer.balances` and `customer.walletLedger` queries — nothing is
 * synthesised, and the flow tiles are explicitly labelled as wallet flow
 * (deposits + withdrawals + rewards), never as market-earned profit.
 */

type Push = (message: string) => void;

const ALLOCATION_COLORS = [
  "#34d399", "#60a5fa", "#a78bfa", "#fbbf24", "#2dd4bf", "#fb7185", "#94a3b8",
];
const WINDOWS: Array<{ id: "24h" | "7d" | "30d"; label: string; hours: number }> = [
  { id: "24h", label: "24 hours", hours: 24 },
  { id: "7d", label: "7 days", hours: 24 * 7 },
  { id: "30d", label: "30 days", hours: 24 * 30 },
];

const usd = (value: number, digits = 2): string =>
  `$${(Number.isFinite(value) ? value : 0).toLocaleString(undefined, {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })}`;

export function CustomerPortfolioDashboard({ push }: { push: Push }) {
  const balances = trpc.customer.balances.useQuery(undefined, { refetchOnWindowFocus: true });
  const ledger = trpc.customer.walletLedger.useQuery(undefined, { refetchOnWindowFocus: true });

  const currencies = (balances.data?.currencies || []) as any[];
  const rows = (balances.data?.balances || []) as any[];
  const summary = balances.data?.summary as any;

  const scaleOf = (code: string): number => {
    const value = Number(currencies.find((c) => c.code === code)?.scale);
    return Number.isFinite(value) ? value : code === "BTC" || code === "ETH" ? 8 : 2;
  };
  const rateOf = (code: string): number => Number(currencies.find((c) => c.code === code)?.usdRate || 0);
  const toUsd = (minor: number, code: string): number => (Number(minor || 0) / Math.pow(10, scaleOf(code))) * rateOf(code);

  const allocation = useMemo(() => {
    const slices = rows
      .map((row) => ({ code: String(row.currency), value: toUsd(row.availableMinor, row.currency) }))
      .filter((slice) => slice.value > 0)
      .sort((a, b) => b.value - a.value);
    const head = slices.slice(0, 5);
    const rest = slices.slice(5).reduce((sum, slice) => sum + slice.value, 0);
    const withOther = rest > 0 ? [...head, { code: "Other", value: rest }] : head;
    const total = withOther.reduce((sum, slice) => sum + slice.value, 0);
    return { slices: withOther, total };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [balances.data]);

  const flow = useMemo(() => {
    const entries = (ledger.data || []) as Array<{ amountMinor: number; currency: string; createdAt: string | Date }>;
    const now = Date.now();
    return WINDOWS.map((window) => {
      const cutoff = now - window.hours * 3600_000;
      const value = entries
        .filter((entry) => {
          const at = new Date(entry.createdAt).getTime();
          return Number.isFinite(at) && at >= cutoff;
        })
        .reduce((sum, entry) => sum + toUsd(entry.amountMinor, entry.currency), 0);
      return { ...window, value };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ledger.data, balances.data]);

  const totalUsd = Number(summary?.totalUsd || allocation.total || 0);
  const isLoading = balances.isLoading;

  return (
    <Reveal className="cpd">
      <header className="cpd-head">
        <div className="cpd-head-main">
          <span className="cpd-icon"><Wallet size={18} /></span>
          <div>
            <div className="cpd-eyebrow">Live portfolio</div>
            <h2>Portfolio overview</h2>
          </div>
        </div>
        <button type="button" className="secondary-button cpd-more" onClick={() => { push("Opening portfolio intelligence"); window.dispatchEvent(new CustomEvent("arbitrade:customer-navigate", { detail: "intelligence" })); }}>
          Full intelligence <ArrowUpRight size={14} />
        </button>
      </header>

      <div className="cpd-grid">
        <div className="cpd-total-card">
          <span className="cpd-total-label">Total balance</span>
          <strong className="cpd-total-value">
            {isLoading ? "—" : <AnimatedNumber value={totalUsd} format={(n) => usd(n)} />}
          </strong>
          <small className="cpd-total-note">USD reference valuation across enabled wallets</small>
          <div className="cpd-total-split">
            <span><b>{usd(Number(summary?.availableUsd || 0))}</b>Available</span>
            <span><b>{usd(Math.max(0, Number(summary?.lockedUsd || 0) - Number(summary?.withdrawingUsd || 0)))}</b>Locked</span>
            <span><b>{usd(Number(summary?.withdrawingUsd || 0))}</b>Withdrawing</span>
          </div>
        </div>

        <div className="cpd-donut-card">
          <div className="cpd-card-title"><PieChart size={15} /> Allocation</div>
          {allocation.slices.length === 0 ? (
            <div className="cpd-empty">No funded wallets yet.</div>
          ) : (
            <div className="cpd-donut-wrap">
              <div className="cpd-donut">
                <ResponsiveContainer width="100%" height={168}>
                  <RePieChart>
                    <Pie
                      data={allocation.slices}
                      dataKey="value"
                      nameKey="code"
                      innerRadius={54}
                      outerRadius={78}
                      paddingAngle={2}
                      stroke="none"
                      isAnimationActive={false}
                    >
                      {allocation.slices.map((slice, index) => (
                        <Cell key={slice.code} fill={ALLOCATION_COLORS[index % ALLOCATION_COLORS.length]} />
                      ))}
                    </Pie>
                  </RePieChart>
                </ResponsiveContainer>
                <div className="cpd-donut-center">
                  <small>Assets</small>
                  <strong>{allocation.slices.length}</strong>
                </div>
              </div>
              <ul className="cpd-legend">
                {allocation.slices.map((slice, index) => (
                  <li key={slice.code}>
                    <i style={{ background: ALLOCATION_COLORS[index % ALLOCATION_COLORS.length] }} />
                    <span>{slice.code}</span>
                    <b>{allocation.total > 0 ? `${Math.round((slice.value / allocation.total) * 100)}%` : "0%"}</b>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </div>

      <div className="cpd-flow">
        <div className="cpd-flow-head">
          <span>Net wallet flow</span>
          <small>Ledger activity (credits &amp; debits) — not market performance</small>
        </div>
        <div className="cpd-flow-tiles">
          {flow.map((tile) => {
            const positive = tile.value >= 0;
            const Icon = positive ? TrendingUp : TrendingDown;
            return (
              <div className={`cpd-flow-tile${positive ? " is-up" : " is-down"}`} key={tile.id}>
                <span>{tile.label}</span>
                <strong><Icon size={14} />{positive ? "+" : "−"}{usd(Math.abs(tile.value))}</strong>
              </div>
            );
          })}
        </div>
      </div>
    </Reveal>
  );
}
