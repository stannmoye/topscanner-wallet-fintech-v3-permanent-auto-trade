import { Activity, BarChart3, Filter, Layers3 } from "lucide-react";
import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { trpc } from "@/lib/trpc";
import { visibilityAwareRefetchInterval } from "@/visibility-aware-polling";
import { AnimatedNumber, Reveal } from "@/components/MotionFeedback";
import "./admin-analytics-charts.css";

/*
 * Item 13 — admin charting / analytics layer.
 *
 * A read-only administrator analytics screen built from ONE shared chart set
 * (trend line, funnel, cohort grid). Every figure is derived from EXISTING
 * administrator tRPC queries — no new endpoint, no schema change, no fabricated
 * data. All values are OPERATIONAL COUNTS over stored records; they are never
 * market-earned profit, a configured return, or a performance claim. Any query
 * that errors renders an explicit "Unavailable" state instead of a made-up value.
 *
 * Queries poll every 30s and pause while the tab is hidden via the shared
 * `visibilityAwareRefetchInterval` helper.
 */

const LIVE_POLL_MS = 30_000;
const TREND_DAYS = 30;
const DAY_MS = 86_400_000;

/** Reads a list from any of the observed query shapes: array, {items} or {rows}. */
function pageItems(data: unknown): any[] {
  if (Array.isArray(data)) return data;
  if (data && Array.isArray((data as { items?: unknown }).items)) return (data as { items: any[] }).items;
  if (data && Array.isArray((data as { rows?: unknown }).rows)) return (data as { rows: any[] }).rows;
  return [];
}

function utcDayKey(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/** UTC week (Monday) start key for a timestamp. */
function utcWeekStartKey(ms: number): string {
  const date = new Date(ms);
  const weekday = date.getUTCDay();
  const sinceMonday = (weekday + 6) % 7;
  const monday = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() - sinceMonday);
  return new Date(monday).toISOString().slice(0, 10);
}

/** Reads the first finite timestamp from the common stored date fields. */
function readTimestampMs(row: any): number | null {
  const candidates = [row?.confirmedAt, row?.createdAt, row?.detectedAt, row?.submittedAt, row?.requestedAt];
  for (const candidate of candidates) {
    if (candidate === null || candidate === undefined) continue;
    const ms = candidate instanceof Date ? candidate.getTime() : new Date(candidate).getTime();
    if (Number.isFinite(ms)) return ms;
  }
  return null;
}

function lastNDayKeys(days: number): string[] {
  const now = Date.now();
  const keys: string[] = [];
  for (let i = days - 1; i >= 0; i -= 1) keys.push(utcDayKey(now - i * DAY_MS));
  return keys;
}

function countByDay(rows: any[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const row of rows) {
    const ms = readTimestampMs(row);
    if (ms === null) continue;
    const key = utcDayKey(ms);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

function uniqueUserIds(rows: any[]): Set<number> {
  const ids = new Set<number>();
  for (const row of rows) {
    const id = Number(row?.userId);
    if (Number.isSafeInteger(id) && id > 0) ids.add(id);
  }
  return ids;
}

type TrendPoint = { day: string; deposits: number; withdrawals: number; trades: number };

/** Shared chart primitive — a multi-series daily trend line. */
export function AnalyticsTrendChart({ data }: { data: TrendPoint[] }) {
  return (
    <div className="aac-chart" role="img" aria-label="Daily deposits, withdrawals and trades over the last 30 UTC days">
      <ResponsiveContainer width="100%" height={260}>
        <LineChart data={data} margin={{ top: 8, right: 12, bottom: 4, left: -8 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="var(--arb-color-border, #24314a)" />
          <XAxis dataKey="day" tick={{ fontSize: 11 }} tickFormatter={(value: string) => value.slice(5)} minTickGap={24} />
          <YAxis allowDecimals={false} tick={{ fontSize: 11 }} width={36} />
          <Tooltip />
          <Legend />
          <Line type="monotone" dataKey="deposits" name="Deposits" stroke="var(--arb-color-accent, #7ce7c2)" strokeWidth={2} dot={false} />
          <Line type="monotone" dataKey="withdrawals" name="Withdrawals" stroke="var(--arb-color-warning, #f5c268)" strokeWidth={2} dot={false} />
          <Line type="monotone" dataKey="trades" name="Confirmed trades" stroke="var(--arb-color-danger, #ef7b7b)" strokeWidth={2} dot={false} />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

type FunnelStage = { key: string; label: string; detail: string; value: number | null };

/** Shared chart primitive — a horizontal funnel from stored lifecycle records. */
export function AnalyticsFunnel({ stages }: { stages: FunnelStage[] }) {
  const base = stages.find((stage) => stage.value !== null && stage.value > 0)?.value ?? null;
  return (
    <div className="aac-funnel">
      {stages.map((stage) => {
        const pct = base === null || stage.value === null ? null : Math.round((stage.value / base) * 100);
        return (
          <div className="aac-funnel-row" key={stage.key}>
            <div className="aac-funnel-head">
              <strong>{stage.label}</strong>
              <span>
                {stage.value === null ? "Unavailable" : <AnimatedNumber value={stage.value} />}
                {pct !== null ? <em className="aac-funnel-pct"> · {pct}%</em> : null}
              </span>
            </div>
            <div className="aac-funnel-track" aria-hidden="true">
              <span className="aac-funnel-fill" style={{ width: pct === null ? "0%" : `${Math.min(100, pct)}%` }} />
            </div>
            <small className="aac-funnel-detail">{stage.detail}</small>
          </div>
        );
      })}
    </div>
  );
}

type CohortRow = { week: string; size: number; active: number };

/** Shared chart primitive — a sign-up cohort grid built from stored accounts. */
export function AnalyticsCohortGrid({ cohorts }: { cohorts: CohortRow[] }) {
  return (
    <div className="aac-cohort-wrap">
      <table className="aac-cohort">
        <thead>
          <tr>
            <th scope="col">Sign-up week (UTC)</th>
            <th scope="col">Cohort size</th>
            <th scope="col">Active now</th>
            <th scope="col">Active rate</th>
          </tr>
        </thead>
        <tbody>
          {cohorts.map((cohort) => {
            const rate = cohort.size > 0 ? Math.round((cohort.active / cohort.size) * 100) : 0;
            return (
              <tr key={cohort.week}>
                <th scope="row">{cohort.week}</th>
                <td>{cohort.size}</td>
                <td>{cohort.active}</td>
                <td>
                  <span className="aac-cohort-bar" aria-hidden="true">
                    <span className="aac-cohort-bar-fill" style={{ width: `${rate}%` }} />
                  </span>
                  {rate}%
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function AdminAnalyticsCharts() {
  const customers = trpc.adminOperations.customers.useQuery(undefined, {
    refetchInterval: (query) => visibilityAwareRefetchInterval(LIVE_POLL_MS, query.state.fetchFailureCount),
  });
  const analytics = trpc.adminOperations.visitorAnalytics.useQuery({ days: TREND_DAYS }, {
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
  const trades = trpc.adminOperations.tradingHistory.useQuery({ scanLimit: 250 }, {
    refetchInterval: (query) => visibilityAwareRefetchInterval(LIVE_POLL_MS, query.state.fetchFailureCount),
  });

  const customerRows = Array.isArray(customers.data) ? (customers.data as any[]) : [];
  const bankRows = pageItems(bank.data);
  const cryptoRows = pageItems(crypto.data);
  const payoutRows = pageItems(payouts.data);
  const tradeRows = pageItems(trades.data);

  const depositRows = [...bankRows, ...cryptoRows];
  const depositsUnavailable = bank.isError || crypto.isError;
  const withdrawalsUnavailable = payouts.isError;
  const tradesUnavailable = trades.isError;

  // --- Trend: daily deposits / withdrawals / confirmed trades over 30 UTC days.
  const dayKeys = lastNDayKeys(TREND_DAYS);
  const depositCounts = countByDay(depositRows);
  const withdrawalCounts = countByDay(payoutRows);
  const tradeCounts = countByDay(tradeRows);
  const trend: TrendPoint[] = dayKeys.map((day) => ({
    day,
    deposits: depositsUnavailable ? 0 : depositCounts.get(day) ?? 0,
    withdrawals: withdrawalsUnavailable ? 0 : withdrawalCounts.get(day) ?? 0,
    trades: tradesUnavailable ? 0 : tradeCounts.get(day) ?? 0,
  }));
  const trendUnavailable = depositsUnavailable || withdrawalsUnavailable || tradesUnavailable;

  // --- Funnel: stored lifecycle counts (sign-up → verified → funded → withdrew → traded).
  const emailVerifiedCount = customers.isError ? null : customerRows.filter((row) => row.emailVerified === true).length;
  const fundedUsers = depositsUnavailable ? null : uniqueUserIds(depositRows).size;
  const withdrewUsers = withdrawalsUnavailable ? null : uniqueUserIds(payoutRows).size;
  const tradedUsers = tradesUnavailable ? null : uniqueUserIds(tradeRows).size;
  const funnelStages: FunnelStage[] = [
    {
      key: "signup",
      label: "Signed up",
      detail: "Stored customer accounts in the directory",
      value: customers.isError ? null : customerRows.length,
    },
    {
      key: "verified",
      label: "Email verified",
      detail: "Accounts whose stored email is verified",
      value: emailVerifiedCount,
    },
    {
      key: "funded",
      label: "Funded (≥1 deposit)",
      detail: "Distinct customers with at least one bank or crypto deposit record",
      value: fundedUsers,
    },
    {
      key: "withdrew",
      label: "Requested a payout",
      detail: "Distinct customers with at least one manual payout request",
      value: withdrewUsers,
    },
    {
      key: "traded",
      label: "Traded",
      detail: "Distinct customers with at least one recorded trade",
      value: tradedUsers,
    },
  ];

  // --- Cohort retention: sign-up week cohorts and their current account state.
  const cohortMap = new Map<string, { size: number; active: number }>();
  if (!customers.isError) {
    for (const row of customerRows) {
      const ms = readTimestampMs(row);
      if (ms === null) continue;
      const week = utcWeekStartKey(ms);
      const entry = cohortMap.get(week) ?? { size: 0, active: 0 };
      entry.size += 1;
      const state = String(row.accountState ?? row.status ?? "active");
      if (state === "active") entry.active += 1;
      cohortMap.set(week, entry);
    }
  }
  const cohorts: CohortRow[] = [...cohortMap.entries()]
    .map(([week, entry]) => ({ week, size: entry.size, active: entry.active }))
    .sort((a, b) => (a.week < b.week ? 1 : -1));

  const analyticsUnavailable = analytics.isError || analytics.data?.sourceAvailable === false;
  const signupsInWindow = analyticsUnavailable ? null : analytics.data?.totals?.signups ?? 0;
  const visitsInWindow = analyticsUnavailable ? null : analytics.data?.totals?.visits ?? 0;

  return (
    <Reveal className="aac">
      <header className="aac-head">
        <div>
          <div className="eyebrow">Analytics · Super admin</div>
          <h1>Analytics &amp; Trends</h1>
          <p>
            Operational counts derived from existing administrator records: a 30-day activity trend, a stored
            lifecycle funnel and sign-up cohort retention. Every figure is an operational total, not
            market-earned profit or a configured return, and each panel names the query it reads from. No value
            is fabricated — any query that fails shows Unavailable.
          </p>
          <span className="aac-live">
            <i aria-hidden="true" /> Live · polling every 30s (paused while this tab is hidden)
          </span>
        </div>
        <div className="aac-head-stats">
          <div className="aac-head-stat">
            <span>Sign-ups · 30d</span>
            <strong>{analytics.isLoading ? "—" : signupsInWindow === null ? "Unavailable" : <AnimatedNumber value={signupsInWindow} />}</strong>
            <small>Source: adminOperations.visitorAnalytics</small>
          </div>
          <div className="aac-head-stat">
            <span>Visits · 30d</span>
            <strong>{analytics.isLoading ? "—" : visitsInWindow === null ? "Unavailable" : <AnimatedNumber value={visitsInWindow} />}</strong>
            <small>Source: adminOperations.visitorAnalytics</small>
          </div>
        </div>
      </header>

      <section className="aac-panel" aria-label="Activity trend">
        <div className="aac-panel-head">
          <BarChart3 size={16} aria-hidden="true" />
          <div>
            <h2>Activity trend · last 30 UTC days</h2>
            <p>Daily counts of recorded deposits, payout requests and confirmed trades.</p>
          </div>
        </div>
        {trendUnavailable ? (
          <p className="aac-unavailable" role="status">Unavailable — one or more activity queries could not be read.</p>
        ) : (
          <AnalyticsTrendChart data={trend} />
        )}
        <span className="aac-source">Source: adminOperations.bankDeposits + cryptoDeposits + payoutRequests + tradingHistory</span>
      </section>

      <div className="aac-two-col">
        <section className="aac-panel" aria-label="Lifecycle funnel">
          <div className="aac-panel-head">
            <Filter size={16} aria-hidden="true" />
            <div>
              <h2>Lifecycle funnel</h2>
              <p>Stored lifecycle counts from sign-up through to trading.</p>
            </div>
          </div>
          {customers.isError && fundedUsers === null && withdrewUsers === null && tradedUsers === null ? (
            <p className="aac-unavailable" role="status">Unavailable — the lifecycle queries could not be read.</p>
          ) : (
            <AnalyticsFunnel stages={funnelStages} />
          )}
          <span className="aac-source">Source: adminOperations.customers + bankDeposits + cryptoDeposits + payoutRequests + tradingHistory</span>
        </section>

        <section className="aac-panel" aria-label="Sign-up cohort retention">
          <div className="aac-panel-head">
            <Layers3 size={16} aria-hidden="true" />
            <div>
              <h2>Sign-up cohort retention</h2>
              <p>
                Accounts grouped by the UTC week they were created, with the share still in the active account
                state. This is a stored account-control measure, not measured return visits.
              </p>
            </div>
          </div>
          {customers.isError ? (
            <p className="aac-unavailable" role="status">Unavailable — the customer directory could not be read.</p>
          ) : cohorts.length === 0 ? (
            <p className="aac-empty" role="status">No stored sign-up dates to group into cohorts yet.</p>
          ) : (
            <AnalyticsCohortGrid cohorts={cohorts} />
          )}
          <span className="aac-source">Source: adminOperations.customers</span>
        </section>
      </div>

      <section className="aac-panel aac-note-panel" aria-label="How to read this screen">
        <div className="aac-panel-head">
          <Activity size={16} aria-hidden="true" />
          <div>
            <h2>How to read this screen</h2>
            <p>
              Every series is a count of stored records over a bounded window (deposits/payouts: newest 100
              records; trades: newest 250). Cards are not financial performance and no figure is invented; where a
              source is unavailable the panel says so instead of showing a number.
            </p>
          </div>
        </div>
      </section>
    </Reveal>
  );
}
