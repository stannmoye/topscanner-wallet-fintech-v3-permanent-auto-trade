import { Activity, ArrowUpRight, BellRing, CircleDollarSign, Landmark, LifeBuoy, TrendingUp, Users } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { visibilityAwareRefetchInterval } from "@/visibility-aware-polling";
import { AnimatedNumber, Reveal } from "@/components/MotionFeedback";
import "./admin-operations-command-center.css";

/*
 * Item 9 — admin real-time operations command centre.
 *
 * A read-only operations screen: a live KPI grid and an actionable alert rail.
 * Every figure is read from EXISTING administrator tRPC queries (no new endpoint,
 * no schema change, no fabricated numbers). All figures are OPERATIONAL COUNTS —
 * they are never market-earned profit or a configured return. Each tile names the
 * query it reads from, and any query that errors renders an explicit
 * "Unavailable" state instead of a made-up value.
 *
 * Queries poll every 10s and pause while the tab is hidden via the shared
 * `visibilityAwareRefetchInterval` helper (which also backs off on failures).
 */

const LIVE_POLL_MS = 10_000;

// Bank-transfer deposits are "open" (awaiting review) in these states.
const BANK_OPEN_STATUSES = ["submitted", "processing", "awaiting_approval"];
// Detected or confirmed crypto payments are pending until they are credited.
const CRYPTO_OPEN_STATUSES = ["detected", "confirmed"];
// Manual payouts stay open (reserved, not yet resolved) in these states.
const PAYOUT_OPEN_STATUSES = ["confirming", "processing"];
// A support ticket is still open while it is unanswered or being handled.
const TICKET_OPEN_STATUSES = ["open", "answered"];

/** Reads a list from any of the observed query shapes: array, {items} or {rows}. */
function pageItems(data: unknown): any[] {
  if (Array.isArray(data)) return data;
  if (data && Array.isArray((data as { items?: unknown }).items)) return (data as { items: any[] }).items;
  if (data && Array.isArray((data as { rows?: unknown }).rows)) return (data as { rows: any[] }).rows;
  return [];
}

function navigateToAdminSection(target: string): void {
  window.dispatchEvent(new CustomEvent("admin-navigate", { detail: target }));
}

type KpiTile = {
  key: string;
  label: string;
  value: number | null;
  loading: boolean;
  detail: string;
  source: string;
  icon: typeof Activity;
};

function KpiTileView({ tile }: { tile: KpiTile }) {
  const Icon = tile.icon;
  return (
    <article className="aocc-tile">
      <span className="aocc-tile-label">
        <Icon size={14} aria-hidden="true" /> {tile.label}
      </span>
      {tile.loading ? (
        <span className="aocc-tile-value">—</span>
      ) : tile.value === null ? (
        <span className="aocc-tile-value is-unavailable" role="status">Unavailable</span>
      ) : (
        <span className="aocc-tile-value">
          <AnimatedNumber value={tile.value} />
        </span>
      )}
      <span className="aocc-tile-detail">{tile.detail}</span>
      <span className="aocc-tile-source">Source: {tile.source}</span>
    </article>
  );
}

type AlertItem = {
  id: string;
  title: string;
  detail: string;
  count: number;
  target: string;
};

export function AdminOperationsCommandCenter() {
  const customers = trpc.adminOperations.customers.useQuery(undefined, {
    refetchInterval: (query) => visibilityAwareRefetchInterval(LIVE_POLL_MS, query.state.fetchFailureCount),
  });
  const analytics = trpc.adminOperations.visitorAnalytics.useQuery({ days: 30 }, {
    refetchInterval: (query) => visibilityAwareRefetchInterval(LIVE_POLL_MS, query.state.fetchFailureCount),
  });
  const bank = trpc.adminOperations.bankDeposits.useQuery({ pageSize: 100 }, {
    refetchInterval: (query) => visibilityAwareRefetchInterval(LIVE_POLL_MS, query.state.fetchFailureCount),
  });
  const crypto = trpc.adminOperations.cryptoDeposits.useQuery({ pageSize: 100 }, {
    refetchInterval: (query) => visibilityAwareRefetchInterval(LIVE_POLL_MS, query.state.fetchFailureCount),
  });
  const payouts = trpc.adminOperations.payoutRequests.useQuery({ pageSize: 100 }, {
    refetchInterval: (query) => visibilityAwareRefetchInterval(LIVE_POLL_MS, query.state.fetchFailureCount),
  });
  const tickets = trpc.adminOperations.tickets.useQuery(undefined, {
    refetchInterval: (query) => visibilityAwareRefetchInterval(LIVE_POLL_MS, query.state.fetchFailureCount),
  });
  const trades = trpc.adminOperations.tradingHistory.useQuery({ status: "pending", scanLimit: 250 }, {
    refetchInterval: (query) => visibilityAwareRefetchInterval(LIVE_POLL_MS, query.state.fetchFailureCount),
  });
  const worker = trpc.adminOperations.workerHealth.useQuery(undefined, {
    refetchInterval: (query) => visibilityAwareRefetchInterval(LIVE_POLL_MS, query.state.fetchFailureCount),
  });

  const customerCount = Array.isArray(customers.data) ? customers.data.length : null;

  const analyticsSourceUnavailable = analytics.isError || analytics.data?.sourceAvailable === false;
  const signups = analyticsSourceUnavailable ? null : analytics.data?.totals?.signups ?? 0;

  const bankRows = pageItems(bank.data);
  const cryptoRows = pageItems(crypto.data);
  const bankPending = bank.isError ? null : bankRows.filter((row) => BANK_OPEN_STATUSES.includes(String(row.status))).length;
  const cryptoPending = crypto.isError ? null : cryptoRows.filter((row) => CRYPTO_OPEN_STATUSES.includes(String(row.status))).length;
  const pendingDeposits = bankPending === null || cryptoPending === null ? null : bankPending + cryptoPending;

  const payoutRows = pageItems(payouts.data);
  const pendingPayouts = payouts.isError ? null : payoutRows.filter((row) => PAYOUT_OPEN_STATUSES.includes(String(row.status))).length;

  const ticketRows = pageItems(tickets.data);
  const openTickets = tickets.isError ? null : ticketRows.filter((row) => TICKET_OPEN_STATUSES.includes(String(row.status))).length;

  const tradeRows = pageItems(trades.data);
  const activeTrades = trades.isError ? null : tradeRows.length;

  const workerRows = Array.isArray(worker.data?.workers) ? worker.data?.workers ?? [] : [];
  const degradedWorkers = worker.isError
    ? null
    : workerRows.filter((row) => row.isCurrentInstance && (row.status === "degraded" || row.status === "stale")).length;

  const tiles: KpiTile[] = [
    {
      key: "signups",
      label: "New sign-ups",
      value: signups,
      loading: analytics.isLoading,
      detail: "Sign-ups recorded over the last 30 UTC days",
      source: "adminOperations.visitorAnalytics",
      icon: Users,
    },
    {
      key: "deposits",
      label: "Pending deposits",
      value: pendingDeposits,
      loading: bank.isLoading || crypto.isLoading,
      detail: "Bank transfers awaiting review plus crypto payments not yet credited",
      source: "adminOperations.bankDeposits + cryptoDeposits",
      icon: Landmark,
    },
    {
      key: "payouts",
      label: "Pending payouts",
      value: pendingPayouts,
      loading: payouts.isLoading,
      detail: "Manual payout requests reserved but not yet resolved",
      source: "adminOperations.payoutRequests",
      icon: CircleDollarSign,
    },
    {
      key: "tickets",
      label: "Open tickets",
      value: openTickets,
      loading: tickets.isLoading,
      detail: "Support conversations open or answered",
      source: "adminOperations.tickets",
      icon: LifeBuoy,
    },
    {
      key: "trades",
      label: "Active trades",
      value: activeTrades,
      loading: trades.isLoading,
      detail: "Trades currently in the pending state within the scanned window",
      source: "adminOperations.tradingHistory",
      icon: TrendingUp,
    },
  ];

  const alerts: AlertItem[] = [
    {
      id: "payouts",
      title: "Manual payouts awaiting review",
      detail: "Reserved withdrawals that still need an administrator decision",
      count: pendingPayouts ?? 0,
      target: "manualPayouts",
    },
    {
      id: "bank-deposits",
      title: "Bank deposits awaiting review",
      detail: "Submitted, processing or awaiting-approval transfers",
      count: bankPending ?? 0,
      target: "bankDeposits",
    },
    {
      id: "crypto-deposits",
      title: "Crypto deposits awaiting credit",
      detail: "Detected or confirmed payments not yet credited to a wallet",
      count: cryptoPending ?? 0,
      target: "cryptoDeposits",
    },
    {
      id: "tickets",
      title: "Open support tickets",
      detail: "Customer conversations that are open or answered",
      count: openTickets ?? 0,
      target: "suiteTickets",
    },
    {
      id: "trades",
      title: "Active pending trades",
      detail: "Trades awaiting confirmation or settlement",
      count: activeTrades ?? 0,
      target: "tradeHistory",
    },
    {
      id: "workers",
      title: "Workers needing attention",
      detail: "Current-instance background workers that are degraded or stale",
      count: degradedWorkers ?? 0,
      target: "tradeWorkerHealth",
    },
  ].filter((alert) => alert.count > 0);

  return (
    <Reveal className="aocc">
      <header className="aocc-head">
        <div>
          <div className="eyebrow">Operations control · Super admin</div>
          <h1>Live Command Centre</h1>
          <p>
            Operational counts read live from existing administrator queries. Every figure is an operational total,
            not financial performance or a configured return, and each tile names the query it reads from.
          </p>
          <span className="aocc-live">
            <i aria-hidden="true" /> Live · polling every 10s (paused while this tab is hidden)
          </span>
        </div>
        <div className="aocc-head-stats">
          <div className="aocc-head-stat">
            <span>Customer accounts</span>
            <strong>
              {customers.isLoading ? "—" : customerCount === null ? "Unavailable" : <AnimatedNumber value={customerCount} />}
            </strong>
            <small>Source: adminOperations.customers</small>
          </div>
        </div>
      </header>

      <section className="aocc-grid" aria-label="Live operations KPIs">
        {tiles.map((tile) => (
          <KpiTileView tile={tile} key={tile.key} />
        ))}
      </section>

      <section className="aocc-rail" aria-label="Actionable alerts">
        <div className="aocc-rail-head">
          <BellRing size={15} aria-hidden="true" /> Alert rail
        </div>
        {alerts.length === 0 ? (
          <p className="aocc-rail-empty">
            {pendingPayouts === null && bankPending === null && cryptoPending === null && openTickets === null && activeTrades === null
              ? "Alerts unavailable — the live operations queries could not be read."
              : "No actionable items right now."}
          </p>
        ) : (
          alerts.map((alert) => (
            <div className="aocc-alert" key={alert.id}>
              <div className="aocc-alert-copy">
                <strong>{alert.title}</strong>
                <small>{alert.detail}</small>
              </div>
              <span className="aocc-alert-count">{alert.count}</span>
              <button type="button" className="secondary-button" onClick={() => navigateToAdminSection(alert.target)}>
                Open <ArrowUpRight size={13} aria-hidden="true" />
              </button>
            </div>
          ))
        )}
      </section>
    </Reveal>
  );
}
