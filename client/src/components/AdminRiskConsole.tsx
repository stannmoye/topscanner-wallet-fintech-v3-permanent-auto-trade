import { AlertTriangle, Clock3, RefreshCw, ShieldAlert, Smartphone, Users } from "lucide-react";
import type { ReactNode } from "react";
import { trpc } from "@/lib/trpc";
import { AnimatedNumber, Reveal } from "@/components/MotionFeedback";
import { visibilityAwareRefetchInterval } from "@/visibility-aware-polling";
import "./admin-risk-console.css";

/*
 * Item 10 — admin fraud/risk console.
 *
 * Rule-based, ADVISORY risk scoring computed CLIENT-SIDE from EXISTING
 * administrator queries. There is no administrator query for `riskReports` or
 * `customerSessions`, so every figure here is derived from the persisted
 * account controls and device/sign-in records already readable through
 * `adminOperations.customers` / `devices` / `deviceOversightSummary` /
 * `signInActivity`. No new endpoint, no schema change, and no fabricated value:
 * every rule is disclosed with its label, its weight and the exact stored field
 * it read. This is an advisory heuristic — not a credit score, not suitability,
 * and it never performs an automatic account action.
 */

const POLL_MS = 15_000;

// States that mean an administrator has already restricted the account.
const RESTRICTED_STATES = ["suspended", "restricted", "deactivated"];
// The stored risk-tier vocabulary and its ordering.
const TIER_RANK: Record<string, number> = { standard: 0, elevated: 1, high: 2, critical: 3 };

type RiskCustomer = {
  id: number;
  name?: string | null;
  email?: string | null;
  riskTier?: string | null;
  accountState?: string | null;
  status?: string | null;
  emailVerified?: boolean;
  withdrawals?: boolean;
  createdAt?: string | Date | null;
};

type DeviceRow = {
  id: number;
  userId: number;
  deviceName?: string | null;
  lastIpAddress?: string | null;
  status?: string | null;
  blockedReason?: string | null;
  customerName?: string | null;
  customerEmail?: string | null;
};

type DeviceOversightSummary = {
  total?: number;
  blocked?: number;
  pending?: number;
  trusted?: number;
  customersWithBlockedDevices?: number;
};

type SignInEntry = {
  id: number;
  userName?: string | null;
  userEmail?: string | null;
  eventType?: string | null;
  countryCode?: string | null;
  createdAt?: string | null;
};

type SignInReport = {
  sourceAvailable?: boolean;
  generatedAt?: string;
  retentionDays?: number;
  windowStart?: string;
  entries?: SignInEntry[];
};

type RiskFlag = { label: string; weight: number; evidence: string };
type RiskBand = { label: string; tone: string };

function tierRank(tier: string): number {
  return TIER_RANK[tier.toLowerCase()] ?? 0;
}

function bandFor(score: number): RiskBand {
  if (score >= 80) return { label: "Critical", tone: "critical" };
  if (score >= 60) return { label: "High", tone: "high" };
  if (score >= 40) return { label: "Elevated", tone: "elevated" };
  if (score >= 20) return { label: "Watch", tone: "watch" };
  return { label: "Low", tone: "low" };
}

function accountState(customer: RiskCustomer): string {
  return (customer.accountState || customer.status || "active").toLowerCase();
}

/** Deterministic, disclosed rule set. Each rule names the stored field it read. */
function scoreCustomer(customer: RiskCustomer, devices: DeviceRow[]): { score: number; flags: RiskFlag[] } {
  const flags: RiskFlag[] = [];
  const tier = (customer.riskTier || "standard").toLowerCase();
  const rank = tierRank(tier);
  const state = accountState(customer);

  if (tier === "high" || tier === "critical") {
    flags.push({ label: "Elevated stored risk tier", weight: 40, evidence: `riskTier=${tier}` });
  } else if (tier === "elevated") {
    flags.push({ label: "Elevated stored risk tier", weight: 20, evidence: `riskTier=${tier}` });
  }

  if (RESTRICTED_STATES.includes(state)) {
    flags.push({ label: "Restricted account state", weight: 30, evidence: `accountState=${state}` });
  }

  const customerDevices = devices.filter((device) => Number(device.userId) === Number(customer.id));
  const blocked = customerDevices.filter((device) => device.status === "blocked");
  if (blocked.length >= 1) {
    const reason = blocked[0]?.blockedReason ? ` · ${blocked[0].blockedReason}` : "";
    flags.push({ label: "Blocked device on record", weight: 25, evidence: `${blocked.length} blocked device${blocked.length === 1 ? "" : "s"}${reason}` });
  }

  const pending = customerDevices.filter((device) => device.status === "pending");
  if (pending.length >= 2) {
    flags.push({ label: "Multiple untrusted devices", weight: 10, evidence: `${pending.length} pending devices` });
  }

  const distinctIps = [...new Set(customerDevices.map((device) => (device.lastIpAddress || "").trim()).filter(Boolean))];
  if (distinctIps.length >= 3) {
    flags.push({ label: "Multiple device IP addresses", weight: 15, evidence: `${distinctIps.length} distinct lastIpAddress values` });
  }

  if (customer.emailVerified === false && rank >= 1) {
    flags.push({ label: "Unverified email on an elevated account", weight: 10, evidence: `emailVerified=false · riskTier=${tier}` });
  }

  if (customer.withdrawals === false && state === "active") {
    flags.push({ label: "Withdrawals disabled on an active account (informational)", weight: 5, evidence: `withdrawals=false · accountState=${state}` });
  }

  const score = Math.max(0, Math.min(100, flags.reduce((total, flag) => total + flag.weight, 0)));
  return { score, flags };
}

function timestamp(value: string | Date | null | undefined): string {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : date.toLocaleString();
}

function Pill({ tone, children }: { tone: string; children: ReactNode }) {
  return <span className={`arc-pill ${tone}`}>{children}</span>;
}

function Metric({ label, value, detail }: { label: string; value: number | null; detail: string }) {
  return (
    <article className="arc-metric">
      <span className="arc-metric-label">{label}</span>
      {value === null ? (
        <strong className="arc-metric-value is-unavailable" role="status">Unavailable</strong>
      ) : (
        <strong className="arc-metric-value"><AnimatedNumber value={value} /></strong>
      )}
      <small className="arc-metric-detail">{detail}</small>
    </article>
  );
}

export function AdminRiskConsole() {
  const customersQuery = trpc.adminOperations.customers.useQuery(undefined, {
    refetchInterval: (query) => visibilityAwareRefetchInterval(POLL_MS, query.state.fetchFailureCount),
  });
  const devicesQuery = trpc.adminOperations.devices.useQuery({ limit: 500 }, {
    refetchInterval: (query) => visibilityAwareRefetchInterval(POLL_MS, query.state.fetchFailureCount),
  });
  const summaryQuery = trpc.adminOperations.deviceOversightSummary.useQuery(undefined, {
    refetchInterval: (query) => visibilityAwareRefetchInterval(POLL_MS, query.state.fetchFailureCount),
  });
  const signInQuery = trpc.adminOperations.signInActivity.useQuery({ limit: 200 }, {
    refetchInterval: (query) => visibilityAwareRefetchInterval(POLL_MS, query.state.fetchFailureCount),
  });

  const customers = Array.isArray(customersQuery.data) ? (customersQuery.data as unknown as RiskCustomer[]) : [];
  const devices = Array.isArray(devicesQuery.data) ? (devicesQuery.data as unknown as DeviceRow[]) : [];
  const summary = (summaryQuery.data ?? undefined) as DeviceOversightSummary | undefined;
  const signIn = (signInQuery.data ?? undefined) as SignInReport | undefined;
  const signInEntries = Array.isArray(signIn?.entries) ? (signIn?.entries ?? []) : [];

  const scored = customers
    .map((customer) => ({ customer, ...scoreCustomer(customer, devices) }))
    .sort((a, b) => b.score - a.score);
  const reviewQueue = scored.filter((entry) => entry.score >= 20);

  const elevatedOrHigher = customers.filter((customer) => tierRank(customer.riskTier || "") >= 1).length;
  const restrictedAccounts = customers.filter((customer) => RESTRICTED_STATES.includes(accountState(customer))).length;
  const blockedDevicesTotal = summaryQuery.isError
    ? null
    : typeof summary?.blocked === "number"
      ? summary.blocked
      : devicesQuery.isError
        ? null
        : devices.filter((device) => device.status === "blocked").length;

  const blockedDevices = devices.filter((device) => device.status === "blocked");

  const refreshAll = () => {
    customersQuery.refetch();
    devicesQuery.refetch();
    summaryQuery.refetch();
    signInQuery.refetch();
  };

  return (
    <Reveal className="arc">
      <header className="arc-head">
        <div>
          <div className="eyebrow">Advisory risk heuristic · Super admin</div>
          <h1>Fraud &amp; Risk Console</h1>
          <p>
            A rule-based, advisory risk score computed in the browser from stored account controls and device/sign-in
            records already readable through existing administrator queries. Every rule discloses its label, its weight
            and the exact stored field it read. No value is fabricated.
          </p>
          <span className="arc-live"><i aria-hidden="true" /> Advisory · recomputed every 15s (paused while this tab is hidden)</span>
        </div>
        <button type="button" className="arc-button" onClick={refreshAll} disabled={customersQuery.isFetching || devicesQuery.isFetching}>
          <RefreshCw size={14} aria-hidden="true" /> Refresh
        </button>
      </header>

      <div className="arc-disclaimer" role="note">
        <ShieldAlert size={16} aria-hidden="true" />
        <span>
          <strong>Advisory only.</strong> This console derives a deterministic, rule-based risk score from stored account
          controls and device/sign-in records. It is a heuristic overlay — not a credit score, not a suitability score, and
          it never changes an account or triggers an automatic action.
        </span>
      </div>

      <section className="arc-metrics" aria-label="Risk scoring summary">
        <Metric label="Customers scored" value={customersQuery.isError ? null : scored.length} detail="Accounts scored client-side from adminOperations.customers" />
        <Metric label="Elevated or higher tier" value={customersQuery.isError ? null : elevatedOrHigher} detail="Stored riskTier of elevated, high or critical" />
        <Metric label="Restricted accounts" value={customersQuery.isError ? null : restrictedAccounts} detail="Account state suspended, restricted or deactivated" />
        <Metric label="Blocked devices" value={blockedDevicesTotal} detail="Blocked devices from deviceOversightSummary" />
      </section>

      <section className="arc-panel" aria-label="Risk review queue">
        <div className="arc-panel-head">
          <div>
            <span className="arc-kicker">Review queue</span>
            <h2>Accounts scoring 20 or higher</h2>
          </div>
          <span className="arc-subtle">{customersQuery.isError ? "Unavailable" : `${reviewQueue.length} accounts`}</span>
        </div>
        {customersQuery.isLoading ? (
          <div className="arc-empty"><Clock3 size={16} aria-hidden="true" />Loading scored accounts…</div>
        ) : customersQuery.isError ? (
          <div className="arc-empty is-error" role="alert">The customer controls could not be read, so no score is available.</div>
        ) : (
          <div className="arc-table-wrap" role="region" tabIndex={0} aria-label="Scored accounts">
            <table className="arc-table">
              <thead>
                <tr><th>Customer</th><th>Score</th><th>Band</th><th>Flags (label · weight · evidence)</th></tr>
              </thead>
              <tbody>
                {reviewQueue.map((entry) => {
                  const currentBand = bandFor(entry.score);
                  return (
                    <tr key={entry.customer.id}>
                      <td>
                        <strong>{entry.customer.name || "Customer"}</strong>
                        <small>{entry.customer.email || `Account ${entry.customer.id}`} · created {timestamp(entry.customer.createdAt)}</small>
                      </td>
                      <td><span className="arc-score">{entry.score}</span></td>
                      <td><Pill tone={currentBand.tone}>{currentBand.label}</Pill></td>
                      <td>
                        <ul className="arc-flags">
                          {entry.flags.map((flag) => (
                            <li key={flag.label}>
                              <span className="arc-flag-label">{flag.label}</span>
                              <span className="arc-flag-weight">+{flag.weight}</span>
                              <span className="arc-flag-evidence">{flag.evidence}</span>
                            </li>
                          ))}
                        </ul>
                      </td>
                    </tr>
                  );
                })}
                {!reviewQueue.length && (
                  <tr><td colSpan={4} className="arc-table-empty">No account currently scores 20 or higher on the stored controls.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="arc-panel" aria-label="Device risk">
        <div className="arc-panel-head">
          <div>
            <span className="arc-kicker"><Smartphone size={14} aria-hidden="true" /> Device risk</span>
            <h2>Blocked devices</h2>
          </div>
          <span className="arc-subtle">{devicesQuery.isError ? "Unavailable" : `${blockedDevices.length} devices`}</span>
        </div>
        {devicesQuery.isLoading ? (
          <div className="arc-empty"><Clock3 size={16} aria-hidden="true" />Loading devices…</div>
        ) : devicesQuery.isError ? (
          <div className="arc-empty is-error" role="alert">The device register could not be read, so blocked devices are unavailable.</div>
        ) : (
          <div className="arc-table-wrap" role="region" tabIndex={0} aria-label="Blocked devices">
            <table className="arc-table">
              <thead><tr><th>Customer</th><th>Device</th><th>Last IP</th><th>Reason</th></tr></thead>
              <tbody>
                {blockedDevices.map((device) => (
                  <tr key={device.id}>
                    <td><strong>{device.customerName || "Customer"}</strong><small>{device.customerEmail || `Account ${device.userId}`}</small></td>
                    <td>{device.deviceName || "Device"}</td>
                    <td>{device.lastIpAddress || "—"}</td>
                    <td>{device.blockedReason || "No reason on file"}</td>
                  </tr>
                ))}
                {!blockedDevices.length && <tr><td colSpan={4} className="arc-table-empty">No blocked devices are recorded.</td></tr>}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="arc-panel" aria-label="Recent sign-in activity">
        <div className="arc-panel-head">
          <div>
            <span className="arc-kicker">Recent sign-in activity</span>
            <h2>Sign-in records (context)</h2>
          </div>
          <span className="arc-subtle">
            {signIn?.sourceAvailable === false ? "Source unavailable" : signInQuery.isError ? "Unavailable" : `${signInEntries.length} entries`}
          </span>
        </div>
        {signInQuery.isLoading ? (
          <div className="arc-empty"><Clock3 size={16} aria-hidden="true" />Loading sign-in records…</div>
        ) : signInQuery.isError || signIn?.sourceAvailable === false ? (
          <div className="arc-empty is-error" role="alert">The sign-in activity source is unavailable; no rows are shown.</div>
        ) : (
          <div className="arc-table-wrap" role="region" tabIndex={0} aria-label="Recent sign-in records">
            <table className="arc-table">
              <thead><tr><th>User</th><th>Event</th><th>Country</th><th>When</th></tr></thead>
              <tbody>
                {signInEntries.slice(0, 25).map((entry) => (
                  <tr key={entry.id}>
                    <td><strong>{entry.userName || "User"}</strong><small>{entry.userEmail || "—"}</small></td>
                    <td>{entry.eventType || "—"}</td>
                    <td>{entry.countryCode || "—"}</td>
                    <td>{timestamp(entry.createdAt)}</td>
                  </tr>
                ))}
                {!signInEntries.length && <tr><td colSpan={4} className="arc-table-empty">No sign-in records in the current window.</td></tr>}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <div className="arc-note">
        <AlertTriangle size={16} aria-hidden="true" />
        <span>
          The score, bands and flags above are an advisory heuristic over stored account controls and device/sign-in
          records. They are not a credit score and are not a decision: reviewing an account is always a human action, and
          no account is ever changed automatically here.
        </span>
      </div>
      <p className="arc-source">Sources: adminOperations.customers · devices · deviceOversightSummary · signInActivity</p>
    </Reveal>
  );
}
