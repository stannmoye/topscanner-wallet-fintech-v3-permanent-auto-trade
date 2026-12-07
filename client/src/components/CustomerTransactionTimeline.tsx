import { useMemo, useState } from "react";
import { trpc } from "@/lib/trpc";
import { ArrowDownLeft, ArrowUpRight, ChevronRight, Filter, History } from "lucide-react";
import { Reveal } from "@/components/MotionFeedback";
import "./customer-timeline.css";

/*
 * Item 5 — Customer transaction timeline.
 *
 * A filterable, day-grouped, expandable feed over the authenticated
 * `customer.walletLedger` (the same persisted credits/debits the statements
 * centre reads). Credits and debits are distinguished by sign and colour;
 * expanding a row reveals its ledger reference. No figure is invented.
 */

type Push = (message: string) => void;
type LedgerEntry = { id: number; entryType: string; currency: string; amountMinor: number; createdAt: string | Date };
type Filter = "all" | "credit" | "debit";

const PAGE = 12;

function labelOf(value: string): string {
  return String(value || "")
    .replace(/_/g, " ")
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function dayKey(value: string | Date): string {
  const date = new Date(value);
  return date.toLocaleDateString(undefined, { weekday: "long", year: "numeric", month: "short", day: "numeric" });
}

export function CustomerTransactionTimeline({ push }: { push: Push }) {
  const ledger = trpc.customer.walletLedger.useQuery(undefined, { refetchOnWindowFocus: true });
  const balances = trpc.customer.balances.useQuery(undefined);
  const [filter, setFilter] = useState<Filter>("all");
  const [expanded, setExpanded] = useState<number | null>(null);
  const [visible, setVisible] = useState(PAGE);

  const currencies = (balances.data?.currencies || []) as any[];
  const scaleOf = (code: string): number => {
    const value = Number(currencies.find((c) => c.code === code)?.scale);
    return Number.isFinite(value) ? value : code === "BTC" || code === "ETH" ? 8 : 2;
  };
  const symbolOf = (code: string): string => currencies.find((c) => c.code === code)?.symbol || code;
  const money = (minor: number, code: string): string => {
    const scale = Math.max(0, Math.min(scaleOf(code), 8));
    const value = Math.abs(Number(minor || 0)) / Math.pow(10, scale);
    return `${symbolOf(code)}${value.toLocaleString(undefined, {
      minimumFractionDigits: Math.min(2, scale),
      maximumFractionDigits: scale,
    })}`;
  };

  const entries = (ledger.data || []) as LedgerEntry[];
  const filtered = useMemo(
    () =>
      entries.filter((entry) => {
        if (filter === "credit") return Number(entry.amountMinor) >= 0;
        if (filter === "debit") return Number(entry.amountMinor) < 0;
        return true;
      }),
    [entries, filter],
  );

  const groups = useMemo(() => {
    const map = new Map<string, LedgerEntry[]>();
    for (const entry of filtered) {
      const key = dayKey(entry.createdAt);
      const list = map.get(key);
      if (list) list.push(entry);
      else map.set(key, [entry]);
    }
    return Array.from(map.entries());
  }, [filtered]);

  const shown = filtered.slice(0, visible);

  return (
    <Reveal className="ctt">
      <header className="ctt-head">
        <div className="ctt-head-main">
          <span className="ctt-icon"><History size={18} /></span>
          <div>
            <div className="ctt-eyebrow">Ledger activity</div>
            <h2>Transaction timeline</h2>
          </div>
        </div>
        <div className="ctt-filter" role="group" aria-label="Filter transactions">
          <Filter size={14} />
          {(["all", "credit", "debit"] as Filter[]).map((option) => (
            <button
              key={option}
              type="button"
              className={filter === option ? "active" : ""}
              aria-pressed={filter === option}
              onClick={() => { setFilter(option); setVisible(PAGE); }}
            >
              {option === "all" ? "All" : option === "credit" ? "Credits" : "Debits"}
            </button>
          ))}
        </div>
      </header>

      {ledger.isLoading ? (
        <div className="ctt-empty">Loading ledger activity…</div>
      ) : ledger.isError ? (
        <div className="auth-error" role="alert">
          Ledger activity could not load. <button onClick={() => ledger.refetch()}>Retry</button>
        </div>
      ) : shown.length === 0 ? (
        <div className="ctt-empty">No {filter === "all" ? "" : `${filter} `}transactions recorded yet.</div>
      ) : (
        <ol className="ctt-list">
          {groups.map(([day, dayEntries]) => {
            const items = dayEntries.filter((entry) => shown.includes(entry));
            if (items.length === 0) return null;
            return (
              <li className="ctt-day" key={day}>
                <div className="ctt-day-label">{day}</div>
                <ol className="ctt-items">
                  {items.map((entry) => {
                    const credit = Number(entry.amountMinor) >= 0;
                    const open = expanded === entry.id;
                    return (
                      <li className={`ctt-item${credit ? " is-credit" : " is-debit"}${open ? " is-open" : ""}`} key={entry.id}>
                        <button
                          type="button"
                          className="ctt-row"
                          aria-expanded={open}
                          onClick={() => {
                            setExpanded(open ? null : entry.id);
                            if (!open) push(`Ledger activity #${entry.id} · ${labelOf(entry.entryType)}`);
                          }}
                        >
                          <span className="ctt-marker">{credit ? <ArrowDownLeft size={14} /> : <ArrowUpRight size={14} />}</span>
                          <span className="ctt-row-main">
                            <strong>{labelOf(entry.entryType)}</strong>
                            <small>{entry.currency} · {new Date(entry.createdAt).toLocaleTimeString()}</small>
                          </span>
                          <b className="ctt-amount">{credit ? "+" : "−"}{money(entry.amountMinor, entry.currency)}</b>
                          <ChevronRight size={14} className="ctt-chevron" />
                        </button>
                        {open && (
                          <div className="ctt-detail">
                            <div><span>Reference</span><b>Ledger #{entry.id}</b></div>
                            <div><span>Type</span><b>{labelOf(entry.entryType)}</b></div>
                            <div><span>Currency</span><b>{entry.currency}</b></div>
                            <div><span>Direction</span><b>{credit ? "Credit" : "Debit"}</b></div>
                            <div><span>Recorded</span><b>{new Date(entry.createdAt).toLocaleString()}</b></div>
                            <p>Wallet movements are internal ledger entries. Balances always reconcile to the ledger, and historical entries are never edited.</p>
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ol>
              </li>
            );
          })}
        </ol>
      )}

      {filtered.length > visible && (
        <button type="button" className="secondary-button ctt-more" onClick={() => setVisible((count) => count + PAGE)}>
          Show more ({filtered.length - visible} remaining)
        </button>
      )}
    </Reveal>
  );
}
