// Global command palette (roadmap item 19, Stage 2).
//
// A keyboard-first (⌘K / Ctrl+K) search, mounted inside the administrator
// portal header so it is only reachable by authenticated administrators — it is
// never rendered on the customer workspace, registration or login screens. It
// resolves results from two sources:
//
//   1. Destinations — every administrator navigation item, or a curated set of
//      customer destinations. These never touch the network.
//   2. Live records — customers, support tickets and manual payouts. These are
//      queried only while the palette is open AND the signed-in portal is the
//      administrator console, so a customer session never fires an
//      admin-procedure request (which would otherwise log UNAUTHORIZED errors).
//
// Navigation reuses the URL-backed portal route: it pushes the target section
// into the query string and dispatches a `popstate` event, which both portals
// already listen for (`client/src/lib/portal-route.ts`). This keeps the palette
// fully decoupled from the portal components and avoids changing the frozen
// navigation registries.

import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { createPortal } from "react-dom";
import {
  ArrowRight,
  CircleDollarSign,
  CornerDownLeft,
  LayoutGrid,
  Search,
  TicketCheck,
  Users,
  type LucideIcon,
} from "lucide-react";
import { trpc } from "@/lib/trpc";
import { pushPortalRoute } from "@/lib/portal-route";
import { adminNavigationGroups, filterAdminNavigationGroups } from "@/admin-navigation";
import { useAdminPermissions } from "@/admin-permission-session";
import "./command-palette.css";

const ADMIN_PATH_PREFIX = "/ops-console-7f3a";
const MAX_RESULTS = 40;
const PER_GROUP = 8;

/** Detects the active portal from the URL. */
function isAdminPortal(): boolean {
  return typeof window !== "undefined" && window.location.pathname.startsWith(ADMIN_PATH_PREFIX);
}

/** Navigates the active portal to a section, mirroring the drawer/deep-link behaviour. */
function navigateToSection(section: string, focus?: string): void {
  if (typeof window === "undefined") return;
  const defaultSection = isAdminPortal() ? "overview" : "dashboard";
  pushPortalRoute(section, focus ?? null, defaultSection);
  // `pushState` does not emit `popstate`; the portals rely on it to pick up the
  // new route, so emit it explicitly (PopStateEvent where supported).
  try {
    window.dispatchEvent(new PopStateEvent("popstate"));
  } catch {
    window.dispatchEvent(new Event("popstate"));
  }
}

type CommandKind = "Navigation" | "Customer" | "Ticket" | "Payout";

type PaletteCommand = {
  id: string;
  kind: CommandKind;
  title: string;
  subtitle: string;
  badge: string;
  icon: LucideIcon;
  haystack: string;
  run: () => void;
};

type CustomerDestination = { label: string; detail: string; target: string };

// Curated customer destinations. The customer drawer itself is frozen by
// contract, so these are palette-only shortcuts into existing sections.
const CUSTOMER_DESTINATIONS: CustomerDestination[] = [
  { label: "Dashboard", detail: "Balance, portfolio and activity overview", target: "dashboard" },
  { label: "Portfolio Intelligence", detail: "Allocation and performance analytics", target: "intelligence" },
  { label: "Opportunities", detail: "Live and upcoming trade opportunities", target: "opportunities" },
  { label: "Wallet", detail: "Balances across every currency", target: "wallet" },
  { label: "Deposit Funds", detail: "Bank and crypto deposit routes", target: "deposit" },
  { label: "Withdraw Funds", detail: "Request a manual payout", target: "withdraw" },
  { label: "Activity & History", detail: "Ledger and transaction timeline", target: "activity" },
  { label: "Notifications", detail: "Account and money-movement alerts", target: "notifications" },
  { label: "Account Settings", detail: "Profile, preferences and sessions", target: "account" },
  { label: "Security", detail: "Password, 2FA and device controls", target: "security" },
  { label: "Verification (KYC)", detail: "Identity verification status", target: "kyc" },
  { label: "Privacy Centre", detail: "Privacy notice and data requests", target: "privacy" },
  { label: "Support", detail: "Open and track support tickets", target: "support" },
  { label: "Tender Bid", detail: "Public-tender bidding desk", target: "tender-bid" },
  { label: "Power Tools", detail: "Advanced customer tooling", target: "advanced" },
];

/** Normalised multi-term contains-match used to rank every result source. */
function matches(haystack: string, terms: string[]): boolean {
  return terms.every((term) => haystack.includes(term));
}

export function CommandPalette() {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const adminMode = isAdminPortal();
  const recordsEnabled = open && adminMode;
  // Per-menu permissions: a restricted administrator only sees the destinations
  // the server will actually allow (a `null` summary means full access).
  const adminPermissionSummary = useAdminPermissions();

  // Live administrator record sources — only fetched while the palette is open
  // on the administrator console.
  const customersQuery = trpc.adminOperations.customers.useQuery(undefined, {
    enabled: recordsEnabled,
    staleTime: 30_000,
  });
  const ticketsQuery = trpc.adminOperations.tickets.useQuery(undefined, {
    enabled: recordsEnabled,
    staleTime: 15_000,
  });
  const payoutsQuery = trpc.adminOperations.payoutRequests.useQuery(
    { pageSize: 50 },
    { enabled: recordsEnabled, staleTime: 15_000 },
  );

  // Global keyboard shortcuts: ⌘K / Ctrl+K toggles, Escape closes.
  useEffect(() => {
    const handleKeydown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setOpen((current) => !current);
        return;
      }
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", handleKeydown);
    return () => window.removeEventListener("keydown", handleKeydown);
  }, []);

  useEffect(() => {
    if (open) {
      setQuery("");
      setActive(0);
      // Focus after mount so the input receives keystrokes immediately.
      window.setTimeout(() => inputRef.current?.focus(), 0);
    }
  }, [open]);

  const destinations = useMemo<PaletteCommand[]>(() => {
    if (adminMode) {
      return filterAdminNavigationGroups(adminNavigationGroups, adminPermissionSummary).flatMap((group) =>
        group.items.map((item) => ({
          id: `nav-${item.id}`,
          kind: "Navigation" as const,
          title: item.label,
          subtitle: item.detail,
          badge: group.label,
          icon: item.icon,
          haystack: `${item.label} ${item.detail} ${group.label} ${item.target} ${item.focus ?? ""}`.toLowerCase(),
          run: () => navigateToSection(item.target, item.focus),
        })),
      );
    }
    return CUSTOMER_DESTINATIONS.map((item) => ({
      id: `nav-${item.target}`,
      kind: "Navigation" as const,
      title: item.label,
      subtitle: item.detail,
      badge: "Customer",
      icon: LayoutGrid,
      haystack: `${item.label} ${item.detail} ${item.target}`.toLowerCase(),
      run: () => navigateToSection(item.target),
    }));
  }, [adminMode, adminPermissionSummary]);

  const recordCommands = useMemo<PaletteCommand[]>(() => {
    if (!recordsEnabled) return [];
    const commands: PaletteCommand[] = [];
    for (const customer of (customersQuery.data ?? []) as Array<{ id: number; name: string | null; email: string | null }>) {
      const name = customer.name || customer.email || `Customer #${customer.id}`;
      commands.push({
        id: `customer-${customer.id}`,
        kind: "Customer",
        title: name,
        subtitle: customer.email || `Customer #${customer.id}`,
        badge: "Customer",
        icon: Users,
        haystack: `${name} ${customer.email ?? ""} customer account`.toLowerCase(),
        run: () => navigateToSection("customers"),
      });
    }
    for (const ticket of (ticketsQuery.data ?? []) as Array<{ id: number; ticketNumber: string; subject: string; status: string; customerName?: string | null; customerEmail?: string | null }>) {
      commands.push({
        id: `ticket-${ticket.id}`,
        kind: "Ticket",
        title: `${ticket.ticketNumber} · ${ticket.subject}`,
        subtitle: `${ticket.customerName || ticket.customerEmail || "Customer"} · ${ticket.status}`,
        badge: "Ticket",
        icon: TicketCheck,
        haystack: `${ticket.ticketNumber} ${ticket.subject} ${ticket.status} ${ticket.customerName ?? ""} ${ticket.customerEmail ?? ""} ticket support`.toLowerCase(),
        run: () => navigateToSection("suiteTickets"),
      });
    }
    const payoutItems = (payoutsQuery.data as { items?: Array<Record<string, unknown>> } | undefined)?.items ?? [];
    for (const payout of payoutItems) {
      const reference = String(payout.requestReference ?? `#${payout.id}`);
      const amountMinor = Number(payout.amountMinor ?? 0);
      const currency = String(payout.currency ?? "");
      const status = String(payout.status ?? "");
      commands.push({
        id: `payout-${String(payout.id)}`,
        kind: "Payout",
        title: `${reference} · ${currency} ${(amountMinor / 100).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
        subtitle: `${String(payout.customerName || payout.customerEmail || "Customer")} · ${status}`,
        badge: "Payout",
        icon: CircleDollarSign,
        haystack: `${reference} ${currency} ${status} ${String(payout.customerName ?? "")} ${String(payout.customerEmail ?? "")} payout withdrawal`.toLowerCase(),
        run: () => navigateToSection("manualPayouts"),
      });
    }
    return commands;
  }, [recordsEnabled, customersQuery.data, ticketsQuery.data, payoutsQuery.data]);

  const results = useMemo<PaletteCommand[]>(() => {
    const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const all = [...destinations, ...recordCommands];
    const filtered = terms.length ? all.filter((command) => matches(command.haystack, terms)) : all;
    // Cap each kind so one large source (e.g. customers) cannot crowd out the
    // others, then cap the total.
    const perKind = new Map<CommandKind, number>();
    const capped: PaletteCommand[] = [];
    for (const command of filtered) {
      const count = perKind.get(command.kind) ?? 0;
      if (count >= PER_GROUP) continue;
      perKind.set(command.kind, count + 1);
      capped.push(command);
      if (capped.length >= MAX_RESULTS) break;
    }
    return capped;
  }, [query, destinations, recordCommands]);

  useEffect(() => {
    setActive((current) => (current >= results.length ? 0 : current));
  }, [results.length]);

  const runCommand = useCallback((command: PaletteCommand | undefined) => {
    if (!command) return;
    command.run();
    setOpen(false);
  }, []);

  const handleInputKeydown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActive((current) => (results.length ? (current + 1) % results.length : 0));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActive((current) => (results.length ? (current - 1 + results.length) % results.length : 0));
    } else if (event.key === "Enter") {
      event.preventDefault();
      runCommand(results[active]);
    }
  };

  const loadingRecords =
    recordsEnabled && (customersQuery.isFetching || ticketsQuery.isFetching || payoutsQuery.isFetching);

  return (
    <>
      <button
        type="button"
        className="command-palette-trigger"
        onClick={() => setOpen(true)}
        aria-label="Open command palette (Ctrl or Command + K)"
        title="Search (⌘K)"
      >
        <Search size={15} aria-hidden="true" />
        <span>{adminMode ? "Search console" : "Search"}</span>
        <kbd aria-hidden="true">⌘K</kbd>
      </button>

      {open && createPortal(
        <div
          className="command-palette-layer"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setOpen(false);
          }}
        >
          <section className="command-palette" role="dialog" aria-modal="true" aria-label="Command palette">
            <div className="command-palette-input-row">
              <Search size={17} aria-hidden="true" className="command-palette-input-icon" />
              <input
                ref={inputRef}
                type="text"
                role="combobox"
                aria-expanded="true"
                aria-controls="command-palette-results"
                aria-activedescendant={results[active] ? `command-palette-option-${results[active].id}` : undefined}
                value={query}
                placeholder={adminMode ? "Search customers, tickets, payouts, settings…" : "Search destinations…"}
                onChange={(event) => {
                  setQuery(event.target.value);
                  setActive(0);
                }}
                onKeyDown={handleInputKeydown}
              />
              <kbd className="command-palette-esc">Esc</kbd>
            </div>

            <div className="command-palette-results" id="command-palette-results" role="listbox" aria-label="Results">
              {results.length === 0 ? (
                <p className="command-palette-empty" role="status">
                  {loadingRecords ? "Searching…" : "No matches found."}
                </p>
              ) : (
                results.map((command, index) => {
                  const Icon = command.icon;
                  return (
                    <button
                      type="button"
                      key={command.id}
                      id={`command-palette-option-${command.id}`}
                      role="option"
                      aria-selected={index === active}
                      className={`command-palette-option${index === active ? " is-active" : ""}`}
                      onMouseEnter={() => setActive(index)}
                      onClick={() => runCommand(command)}
                    >
                      <span className="command-palette-option-icon" aria-hidden="true">
                        <Icon size={16} />
                      </span>
                      <span className="command-palette-option-copy">
                        <strong>{command.title}</strong>
                        <small>{command.subtitle}</small>
                      </span>
                      <span className="command-palette-option-badge">{command.badge}</span>
                    </button>
                  );
                })
              )}
            </div>

            <footer className="command-palette-footer">
              <span><kbd>↑</kbd><kbd>↓</kbd> Navigate</span>
              <span><CornerDownLeft size={12} aria-hidden="true" /> Open</span>
              <span><kbd>Esc</kbd> Close</span>
              <span className="command-palette-footer-kind">
                <ArrowRight size={12} aria-hidden="true" /> {results.length} result{results.length === 1 ? "" : "s"}
              </span>
            </footer>
          </section>
        </div>,
        document.body
      )}
    </>
  );
}

export default CommandPalette;
