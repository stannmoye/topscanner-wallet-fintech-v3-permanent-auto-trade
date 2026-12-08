import { KeyRound, ListChecks, ScrollText, ShieldCheck, Users } from "lucide-react";
import { useMemo, useState } from "react";
import { trpc } from "@/lib/trpc";
import { visibilityAwareRefetchInterval } from "@/visibility-aware-polling";
import { AnimatedNumber, Reveal } from "@/components/MotionFeedback";
import { adminNavigationGroups } from "@/admin-navigation";
import "./admin-permissions-matrix.css";

/*
 * Item 14 — admin RBAC permissions matrix + audit timeline.
 *
 * This screen documents the permission model that is ACTUALLY enforced in code,
 * and shows the stored administrator audit trail. Each top-level admin menu is a
 * permission unit: the server `adminProcedure` gate requires both the account
 * role (`admin`) and the caller's stored per-menu permission for the invoked
 * section. Every administrator is created with the full menu set and the
 * first-created (main) administrator always keeps full access, so a denial only
 * happens after the main administrator deliberately removes a menu. The matrix is
 * built from the canonical admin navigation registry so the surface list can
 * never drift from what the portal offers.
 *
 * Every value is derived from an EXISTING administrator tRPC query
 * (`adminOperations.adminAccounts`, `adminOperations.audit`) or from the shared
 * client navigation registry. Nothing is fabricated: any query that errors
 * renders an explicit "Unavailable" state instead of a made-up value.
 *
 * Both queries poll every 30s and pause while the tab is hidden via the shared
 * `visibilityAwareRefetchInterval` helper.
 */

const LIVE_POLL_MS = 30_000;
const ADMIN_ROLE_LABEL = "Administrator";
const GATE_LABEL = "adminProcedure · role + menu unit";

type AuditRow = {
  id: number;
  actorUserId: number | null;
  action: string;
  entityType: string;
  entityId: string;
  reason: string | null;
  reference: string | null;
  createdAt: Date | string | number | null;
};

function formatTimestamp(value: AuditRow["createdAt"]): string {
  if (value === null || value === undefined) return "Unavailable";
  const ms = value instanceof Date ? value.getTime() : new Date(value).getTime();
  if (!Number.isFinite(ms)) return "Unavailable";
  return new Date(ms).toLocaleString();
}

function readRows(data: unknown): any[] {
  if (Array.isArray(data)) return data;
  if (data && Array.isArray((data as { items?: unknown }).items)) return (data as { items: any[] }).items;
  return [];
}

type MatrixRow = { group: string; groupDetail: string; surface: string; target: string; surfaceDetail: string };

/** Builds the surface → role matrix from the canonical admin navigation registry. */
function buildMatrixRows(): MatrixRow[] {
  return adminNavigationGroups.flatMap((group) =>
    group.items.map((item) => ({
      group: group.label,
      groupDetail: group.detail,
      surface: item.label,
      target: item.target,
      surfaceDetail: item.detail,
    })),
  );
}

/** Shared primitive — the per-surface permission grid, filtered by a free-text query. */
export function PermissionMatrixGrid({ rows, query }: { rows: MatrixRow[]; query: string }) {
  const needle = query.trim().toLowerCase();
  const filtered = needle
    ? rows.filter((row) =>
        [row.group, row.surface, row.target, row.surfaceDetail].some((value) => value.toLowerCase().includes(needle)),
      )
    : rows;
  if (filtered.length === 0) {
    return (
      <p className="apm-empty" role="status">
        No admin surface matches “{query}”.
      </p>
    );
  }
  return (
    <div className="apm-table-wrap">
      <table className="apm-table">
        <thead>
          <tr>
            <th scope="col">Menu</th>
            <th scope="col">Surface</th>
            <th scope="col">Destination</th>
            <th scope="col">Required role</th>
            <th scope="col">Enforcing gate</th>
          </tr>
        </thead>
        <tbody>
          {filtered.map((row) => (
            <tr key={row.target}>
              <th scope="row">{row.group}</th>
              <td title={row.surfaceDetail}>{row.surface}</td>
              <td>
                <code>{row.target}</code>
              </td>
              <td>
                <span className="apm-role-badge">{ADMIN_ROLE_LABEL}</span>
              </td>
              <td className="apm-gate">{GATE_LABEL}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Shared primitive — the read-only list of administrator accounts holding the role. */
export function AdminAccountsPanel({ accounts, isError, isLoading }: { accounts: any[]; isError: boolean; isLoading: boolean }) {
  return (
    <section className="apm-panel" aria-label="Administrator accounts">
      <div className="apm-panel-head">
        <Users size={16} aria-hidden="true" />
        <div>
          <h2>Administrator accounts</h2>
          <p>Every account that holds the administrator role and the menu units it may open.</p>
        </div>
      </div>
      {isError ? (
        <p className="apm-unavailable" role="status">Unavailable — the administrator account list could not be read.</p>
      ) : isLoading ? (
        <p className="apm-empty" role="status">Loading administrator accounts…</p>
      ) : accounts.length === 0 ? (
        <p className="apm-empty" role="status">No accounts currently hold the administrator role.</p>
      ) : (
        <ul className="apm-accounts">
          {accounts.map((account) => (
            <li key={account.id}>
              <ShieldCheck size={14} aria-hidden="true" />
              <span>
                <strong>{account.name || account.email || `Administrator #${account.id}`}</strong>
                <small>{account.email || "Email unavailable"}</small>
              </span>
              <time>{formatTimestamp(account.createdAt)}</time>
            </li>
          ))}
        </ul>
      )}
      <span className="apm-source">Source: adminOperations.adminAccounts</span>
    </section>
  );
}

/** Shared primitive — the ordered, read-only administrator audit trail. */
export function AuditTimeline({ events, actorLabel, isError }: { events: AuditRow[]; actorLabel: (id: number | null) => string; isError: boolean }) {
  return (
    <section className="apm-panel" aria-label="Administrator audit timeline">
      <div className="apm-panel-head">
        <ScrollText size={16} aria-hidden="true" />
        <div>
          <h2>Audit timeline</h2>
          <p>Stored audit events, newest first. Reasons and references are shown exactly as recorded — never paraphrased.</p>
        </div>
      </div>
      {isError ? (
        <p className="apm-unavailable" role="status">Unavailable — the audit events could not be read.</p>
      ) : events.length === 0 ? (
        <p className="apm-empty" role="status">No audit events have been recorded yet.</p>
      ) : (
        <ol className="apm-timeline">
          {events.map((event) => (
            <li key={event.id} className="apm-timeline-row">
              <span className="apm-timeline-dot" aria-hidden="true" />
              <div className="apm-timeline-body">
                <div className="apm-timeline-top">
                  <strong>{event.action}</strong>
                  <time>{formatTimestamp(event.createdAt)}</time>
                </div>
                <div className="apm-timeline-meta">
                  <span className="apm-chip">{event.entityType}{event.entityId ? ` · ${event.entityId}` : ""}</span>
                  <span className="apm-chip">Actor: {actorLabel(event.actorUserId)}</span>
                  {event.reference ? <span className="apm-chip">Ref: {event.reference}</span> : null}
                </div>
                {event.reason ? <p className="apm-timeline-reason">{event.reason}</p> : null}
              </div>
            </li>
          ))}
        </ol>
      )}
      <span className="apm-source">Source: adminOperations.audit</span>
    </section>
  );
}

export function AdminPermissionsMatrix() {
  const accounts = trpc.adminOperations.adminAccounts.useQuery(undefined, {
    refetchInterval: (query) => visibilityAwareRefetchInterval(LIVE_POLL_MS, query.state.fetchFailureCount),
  });
  const audit = trpc.adminOperations.audit.useQuery(undefined, {
    refetchInterval: (query) => visibilityAwareRefetchInterval(LIVE_POLL_MS, query.state.fetchFailureCount),
  });

  const [query, setQuery] = useState("");

  const matrixRows = useMemo(() => buildMatrixRows(), []);
  const accountRows = readRows(accounts.data);
  const auditRows: AuditRow[] = readRows(audit.data) as AuditRow[];

  const actorMap = useMemo(() => {
    const map = new Map<number, string>();
    for (const account of accountRows) {
      const id = Number(account?.id);
      if (Number.isSafeInteger(id)) map.set(id, account?.email || account?.name || `Administrator #${id}`);
    }
    return map;
  }, [accountRows]);

  const actorLabel = (id: number | null) => {
    if (id === null || id === undefined) return "System";
    return actorMap.get(Number(id)) ?? `Administrator #${id}`;
  };

  return (
    <Reveal className="apm">
      <header className="apm-head">
        <div>
          <div className="eyebrow">Access control · Super admin</div>
          <h1>Permissions &amp; Audit</h1>
          <p>
            A read-only view of the permission model that is actually enforced, plus the stored administrator audit
            trail. Every admin surface in the navigation registry requires the administrator role and the caller&apos;s
            per-menu permission for that section; the first-created (main) administrator always keeps full access and
            can grant or revoke each other administrator&apos;s menus from the Administrators page. Values come only
            from existing administrator queries and the shared navigation registry.
          </p>
          <span className="apm-live">
            <i aria-hidden="true" /> Live · polling every 30s (paused while this tab is hidden)
          </span>
        </div>
        <div className="apm-head-stats">
          <div className="apm-head-stat">
            <span>Admin surfaces</span>
            <strong>
              <AnimatedNumber value={matrixRows.length} />
            </strong>
            <small>Source: admin navigation registry</small>
          </div>
          <div className="apm-head-stat">
            <span>Administrators</span>
            <strong>
              {accounts.isLoading ? "—" : accounts.isError ? "Unavailable" : <AnimatedNumber value={accountRows.length} />}
            </strong>
            <small>Source: adminOperations.adminAccounts</small>
          </div>
          <div className="apm-head-stat">
            <span>Audit events</span>
            <strong>
              {audit.isLoading ? "—" : audit.isError ? "Unavailable" : <AnimatedNumber value={auditRows.length} />}
            </strong>
            <small>Source: adminOperations.audit</small>
          </div>
        </div>
      </header>

      <div className="apm-disclaimer" role="note">
        <KeyRound size={16} aria-hidden="true" />
        <span>
          <strong>How access is enforced:</strong> the server gates every administrator operation with{" "}
          <code>adminProcedure</code>, which requires <code>role === "admin"</code> and the caller&apos;s stored
          per-menu permission for the invoked section. Every administrator is created with the full menu set and the
          main administrator always keeps full access, so this grid reports the real gate. Customer surfaces are gated
          separately by customer sessions and are outside this admin matrix.
        </span>
      </div>

      <section className="apm-panel" aria-label="Permission matrix">
        <div className="apm-panel-head">
          <ListChecks size={16} aria-hidden="true" />
          <div>
            <h2>Per-surface permission matrix</h2>
            <p>Every admin destination and the role required to reach it, read from the canonical navigation registry.</p>
          </div>
          <label className="apm-search">
            <span className="apm-search-label">Filter surfaces</span>
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Filter by menu, surface or destination"
            />
          </label>
        </div>
        <PermissionMatrixGrid rows={matrixRows} query={query} />
        <span className="apm-source">Source: client/src/admin-navigation.ts registry ({matrixRows.length} surfaces)</span>
      </section>

      <div className="apm-two-col">
        <AdminAccountsPanel accounts={accountRows} isError={accounts.isError} isLoading={accounts.isLoading} />
        <AuditTimeline events={auditRows} actorLabel={actorLabel} isError={audit.isError} />
      </div>
    </Reveal>
  );
}
