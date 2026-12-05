import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { trpc } from "@/lib/trpc";
import { startTenderLiveRefresh } from "@/lib/tender-live-refresh";
import { readTenderDeskHead } from "@/lib/tender-desk-session";
import { readTenderCatalogueWindow, writeTenderCatalogueWindow } from "@/lib/tender-catalogue-store";
import "./tender-bid.css";
import { SectorArt } from "./SectorArt";
import { countryName, flagFor } from "@shared/country-options";
import { getPageCount, paginateItems } from "@/trading-catalogue-pagination";
import {
  Banknote, Building2, Calendar, Check, ChevronRight, Clock, ExternalLink, FileText,
  Filter, Gavel, Info, Landmark, RefreshCw, Search, ShieldCheck, Tag, Wallet, X,
} from "lucide-react";

/**
 * Customer Tender Bid desk.
 *
 * Renders only real tenders recorded by the ingestion worker (`customer.tender`
 * endpoints) — never a placeholder or a synthesised row. The catalogue is
 * narrowable by country, industry, tender type, status, closing-soon and
 * contract-value band, and each tender opens a pop-up holding the full record
 * (long description scrolls inside the pop-up) plus every source link.
 *
 * Stage 4 adds the bid panel: the qualification amount and the customer's
 * combined eligible balance (all wallets, USD, fresh FX) for context, and a
 * Commit button. Committing moves no money, so any customer can commit while the
 * window is open; the qualification charge is applied later by an administrator.
 * A placed bid is shown as a status chip driven by the server's
 * `tender_bids.status`.
 *
 * Every amount is shown as a configured/contractual value; nothing implies an
 * external-market execution or a guaranteed award.
 */

const STATUS_LABELS: Record<string, string> = {
  upcoming: "Upcoming", open: "Open for bidding", closing: "Closing soon",
  closed: "Closed", awarded: "Awarded",
};

const BID_STATUS_LABELS: Record<string, string> = {
  placed: "Bid placed", charge_pending: "Charge pending", charged: "Charged",
  won: "Won", lost: "Lost", cancelled: "Cancelled",
};

const CONTRACT_BANDS: { id: string; label: string; min: number; max: number }[] = [
  { id: "any", label: "Any contract value", min: 0, max: Number.MAX_SAFE_INTEGER },
  { id: "under-1m", label: "Under $1M", min: 0, max: 1_000_000 * 100 - 1 },
  { id: "1m-10m", label: "$1M – $10M", min: 1_000_000 * 100, max: 10_000_000 * 100 },
  { id: "10m-50m", label: "$10M – $50M", min: 10_000_000 * 100, max: 50_000_000 * 100 },
  { id: "over-50m", label: "$50M and above", min: 50_000_000 * 100, max: Number.MAX_SAFE_INTEGER },
];

/**
 * The country name for a stored ISO alpha-2 code. A code is completed to its
 * full English name from the shared ISO 3166-1 reference, so a tender never
 * shows a bare abbreviation (e.g. "PY") in its country label.
 */
const countryLabel = (code: string) => countryName(code);

/** Rows painted per page. The catalogue never renders the whole feed at once. */
const TENDER_PAGE_SIZE = 6;

/**
 * How long a catalogue walk may go without advancing before it is considered
 * frozen — a mobile browser that suspends the hidden tab stops its in-flight
 * fetch mid-flight, so the walk never resolves on its own. Once it has gone
 * quiet for this long the walk is abandoned and resumed from its last offset.
 */
const CATALOGUE_STALL_MS = 30_000;

/**
 * How long the desk may go without a full per-country coverage refresh while
 * the catalogue data itself is unchanged. The catalogue version tells the desk
 * when a tender has been added or edited, so an unchanged catalogue needs no
 * heavy re-read on every beat — but a tender's status is derived from the clock
 * server-side, so this ceiling forces a periodic refresh to keep statuses from
 * going stale. It is only the bound; an actual data change refreshes sooner.
 */
const CATALOGUE_REFRESH_MS = 5 * 60_000;

function usd(minor: number | null | undefined): string {
  if (minor == null || !Number.isFinite(Number(minor))) return "Not available";
  return `$${(Number(minor) / 100).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function native(minor: number | null | undefined, currency: string | null | undefined): string {
  if (minor == null || !currency) return "";
  return `${(Number(minor) / 100).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${currency}`;
}

function dateText(value: string | null | undefined): string {
  if (!value) return "Not stated";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Not stated" : date.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

/** A fresh, non-guessable bid idempotency key (the server dedupes on it). */
function newIdempotencyKey(): string {
  const uuid = typeof globalThis.crypto?.randomUUID === "function" ? globalThis.crypto.randomUUID() : "";
  return uuid || `bid-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

type Tender = any;
type MyBid = any;

/**
 * The catalogue's closing-range segments. Each is a fixed window measured from
 * "now", so selecting one narrows the grid to every tender whose bidding window
 * ends within that horizon — never a guessed or drifting range.
 */
const HOUR_MS = 60 * 60 * 1000;
const CLOSING_WINDOWS = { hours24: 24 * HOUR_MS, days7: 7 * 24 * HOUR_MS, days30: 30 * 24 * HOUR_MS } as const;

type DeskSegment = "all" | "open" | "closing24h" | "closing7d" | "closing1m" | "myBids";

/** True when the tender's bidding window ends in the future, within `windowMs`. */
function closesWithin(tender: Tender, windowMs: number, nowMs: number): boolean {
  if (!tender.bidCloseAt) return false;
  const closeMs = Date.parse(tender.bidCloseAt);
  return Number.isFinite(closeMs) && closeMs > nowMs && closeMs - nowMs <= windowMs;
}

/** Distinct, sorted, non-empty values from a nullable string column. */
function distinctStrings(values: (string | null | undefined)[]): string[] {
  const set = new Set<string>();
  for (const value of values) {
    const trimmed = value?.trim();
    if (trimmed) set.add(trimmed);
  }
  return Array.from(set).sort((a, b) => a.localeCompare(b));
}

/**
 * Newest-first ordering, matching the server's `publishedAt DESC, id DESC`. The
 * desk merges the coverage rows and every streamed page in this order, so the
 * grid stays stable as each page arrives (a missing publication instant sorts
 * last, exactly as the server's `desc` places a SQL NULL).
 */
function sortCatalogue(rows: Tender[]): Tender[] {
  const time = (value: string | null | undefined) => {
    const ms = value ? Date.parse(value) : Number.NaN;
    return Number.isFinite(ms) ? ms : Number.NEGATIVE_INFINITY;
  };
  return [...rows].sort((a, b) => {
    const delta = time(b.publishedAt) - time(a.publishedAt);
    if (delta !== 0) return delta;
    return Number(b.id) - Number(a.id);
  });
}

export function CustomerTenderBid({ push }: { push: (message: string) => void }) {
  // The catalogue streams in on open and then keeps refreshing in the background
  // for as long as the tab stays open — even while the customer has switched to
  // another application — so the grid and the summary counts stay current without
  // a manual Refresh.
  const utils = trpc.useUtils();
  const bidContext = trpc.customer.tender.bidContext.useQuery();
  const placeBid = trpc.customer.tender.placeBid.useMutation();
  const [search, setSearch] = useState("");
  const [country, setCountry] = useState("");
  const [industry, setIndustry] = useState("");
  const [tenderType, setTenderType] = useState("");
  const [status, setStatus] = useState("");
  const [closingSoon, setClosingSoon] = useState(false);
  const [band, setBand] = useState("any");
  // The closing-range segment chosen in the summary tiles. "all" shows the whole
  // catalogue; every other value narrows the grid to that closing window (or the
  // customer's own bids) while the filter bar still applies on top.
  const [summaryFilter, setSummaryFilter] = useState<DeskSegment>("all");
  const [page, setPage] = useState(0);
  const [openId, setOpenId] = useState<number | null>(null);
  const [biddingId, setBiddingId] = useState<number | null>(null);
  const [bidFeedback, setBidFeedback] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  // Guards a single in-flight bid so a double-click cannot fire two requests.
  const bidLock = useRef(false);

  // The head of the catalogue the browser session preloaded at sign-in (see
  // `tender-desk-session`). These rows paint the instant the tab is opened —
  // before the live catalogue has been read — so switching to Tender Bid no
  // longer waits on a round-trip. Read once, on mount; the stream below
  // reconciles them with the live catalogue immediately after.
  const sessionHead = useMemo<Tender[]>(() => readTenderDeskHead<Tender>() ?? [], []);
  const sessionGroups = useMemo(
    () => new Map<string, Tender>(sessionHead.map((row) => [row.groupId || `t:${row.id}`, row])),
    [sessionHead],
  );

  // The catalogue is read incrementally instead of all at once: the per-country
  // coverage paints first, then every remaining page is fetched back to back and
  // merged the moment it arrives — so the grid fills continuously and the summary
  // counts climb while the rest is still being fetched. Rows are held in a ref so
  // a background refresh can merge new tenders in additively (the counts only
  // climb) without clearing the grid the customer is reading.
  const [tenders, setTenders] = useState<Tender[]>(sessionHead);
  const [catalogueLoading, setCatalogueLoading] = useState(true);
  const [catalogueComplete, setCatalogueComplete] = useState(false);
  const [catalogueError, setCatalogueError] = useState(false);
  const byGroup = useRef<Map<string, Tender>>(sessionGroups);
  // Bumped on every full (re)load so a superseded run stops painting.
  const catalogueRun = useRef(0);
  // True while a catalogue read is in flight, so the background heartbeat and the
  // full stream never overlap.
  const catalogueBusy = useRef(false);
  // The next page offset still to walk; `null` once the whole catalogue is in.
  // Held in a ref (not local state) so a walk that a suspended tab froze mid-fetch
  // can be resumed from exactly where it stopped instead of stalling forever.
  const catalogueOffset = useRef<number | null>(0);
  // Wall-clock of the last time a fetch advanced the catalogue. A walk whose
  // heartbeat has gone quiet for longer than `CATALOGUE_STALL_MS` was frozen (the
  // browser suspended the hidden tab mid-fetch), so it is abandoned and resumed.
  const catalogueProgressAt = useRef(0);
  // The catalogue version the browser-memory window belongs to, and when the
  // catalogue was last fully refreshed. Together they let the background beat
  // skip the heavy coverage re-read while the catalogue is unchanged.
  const catalogueVersion = useRef<string | null>(null);
  const catalogueRefreshedAt = useRef(0);

  // Merge freshly fetched rows into the painted catalogue. First-write wins by
  // default (pages arrive newest-first, so the first row for a dedupe group is the
  // newest); `overwrite` lets a background coverage refresh replace an existing
  // row so status/sync changes are picked up too.
  const mergeRows = useCallback((rows: Tender[], overwrite = false) => {
    const map = byGroup.current;
    let changed = false;
    for (const row of rows) {
      const key = row.groupId || `t:${row.id}`;
      if (map.has(key) && !overwrite) continue;
      map.set(key, row);
      changed = true;
    }
    // Stamp progress even when every row was already known: a page that came back
    // proves the walk is alive, which is what the stall watchdog watches.
    catalogueProgressAt.current = Date.now();
    if (changed) setTenders(sortCatalogue(Array.from(map.values())));
  }, []);

  // Walk the catalogue a page at a time from the saved offset, painting as each
  // page lands. Safe to call again after a stall: it resumes from the last offset
  // rather than re-fetching everything already held.
  const walkCatalogue = useCallback(async (run: number) => {
    while (catalogueOffset.current != null) {
      const page = await utils.customer.tender.deskPage.fetch({ offset: catalogueOffset.current });
      if (run !== catalogueRun.current) return;
      mergeRows(page.tenders);
      catalogueOffset.current = page.nextOffset;
    }
    if (run === catalogueRun.current) setCatalogueComplete(true);
  }, [utils, mergeRows]);

  // The full incremental stream (open / manual Refresh): every country's newest
  // tenders first, then every remaining page back to back — painting (and
  // climbing the counts) as it goes. Resets the walk so the grid starts from
  // `seed` and refills from scratch; a manual Refresh passes no seed, so the grid
  // clears, while opening the tab seeds the session head for an instant first
  // paint.
  const streamCatalogue = useCallback(async (seed: Tender[] = []) => {
    const run = ++catalogueRun.current;
    catalogueBusy.current = true;
    const seeded = new Map<string, Tender>();
    for (const row of seed) seeded.set(row.groupId || `t:${row.id}`, row);
    byGroup.current = seeded;
    catalogueOffset.current = 0;
    catalogueProgressAt.current = Date.now();
    setTenders(sortCatalogue(Array.from(seeded.values())));
    setCatalogueError(false);
    setCatalogueLoading(true);
    setCatalogueComplete(false);
    try {
      // Every country's newest tenders first, so the desk is populated at once.
      const coverage = await utils.customer.tender.deskCoverage.fetch();
      if (run !== catalogueRun.current) return;
      mergeRows(coverage.tenders, true);
      catalogueRefreshedAt.current = Date.now();
      await walkCatalogue(run);
    } catch {
      if (run === catalogueRun.current) setCatalogueError(true);
    } finally {
      if (run === catalogueRun.current) {
        setCatalogueLoading(false);
        catalogueBusy.current = false;
      }
    }
  }, [utils, mergeRows, walkCatalogue]);

  // Reconcile the browser-memory window with the server's catalogue version. The
  // desk painted the stored window (if any) on open; this checks whether it is
  // still current. A `notModified` reply means it is, and nothing more is fetched
  // for the window; a newer version is merged (so brand-new tenders appear at
  // once) and stored so the next open paints it instantly. Optimisation only —
  // a failure leaves the live stream to fill the grid.
  const reconcileWindow = useCallback(async (knownVersion: string | undefined, run: number) => {
    try {
      const snapshot = await utils.customer.tender.deskSnapshot.fetch({ version: knownVersion });
      if (run !== catalogueRun.current) return;
      catalogueVersion.current = snapshot.version;
      if (snapshot.notModified || !snapshot.tenders.length) return;
      await writeTenderCatalogueWindow(snapshot.version, snapshot.tenders);
      if (run !== catalogueRun.current) return;
      mergeRows(snapshot.tenders, true);
    } catch {
      // The window is a first-paint optimisation; never let it break the desk.
    }
  }, [utils, mergeRows]);

  // The background beat, run by the heartbeat and again the moment the tab
  // returns or connectivity is restored. It reconciles the catalogue in three
  // ways depending on where the last read got to:
  //   * a walk is still running — leave it be, unless it has gone quiet so long
  //     that the tab must have been suspended mid-fetch, in which case it is
  //     superseded and resumed below;
  //   * the whole catalogue is in — check the catalogue version first: while it
  //     is unchanged the grid already holds everything current, so the heavy
  //     per-country coverage re-read is skipped, and only when the data moved (or
  //     the refresh ceiling is due, to keep clock-derived statuses fresh) is the
  //     coverage re-read and merged;
  //   * the walk never finished — resume it from the saved offset, so a returning
  //     customer's counts carry on climbing instead of freezing.
  const keepCatalogueLive = useCallback(async (force = false) => {
    if (catalogueBusy.current) {
      const stale = Date.now() - catalogueProgressAt.current >= CATALOGUE_STALL_MS;
      // `force` is set when the tab has just come back: a suspended tab can leave
      // an in-flight read hung, so `catalogueBusy` never clears on its own, and
      // waiting out the staleness window would leave the customer staring at a
      // frozen count. A forced resume supersedes that stuck read immediately.
      if (!force && !stale) return;
      // Supersede the stuck run so it stops painting, then resume from the last
      // offset it reached.
      catalogueRun.current += 1;
      catalogueBusy.current = false;
    }
    const run = catalogueRun.current;
    catalogueBusy.current = true;
    catalogueProgressAt.current = Date.now();
    try {
      if (catalogueOffset.current == null) {
        // Probe the version first — it is a cheap, memoised read. While the
        // catalogue is unchanged and the refresh ceiling is not yet due, the grid
        // we already hold is current, so the heavy coverage read is skipped
        // entirely: this is the server-load saving the browser window buys.
        const dueForCoverage = Date.now() - catalogueRefreshedAt.current >= CATALOGUE_REFRESH_MS;
        const probe = await utils.customer.tender.deskSnapshot.fetch({ version: catalogueVersion.current ?? undefined });
        if (run !== catalogueRun.current) return;
        catalogueVersion.current = probe.version;
        if (probe.notModified && !dueForCoverage) return;
        if (!probe.notModified && probe.tenders.length) {
          // The data moved: adopt the fresh window (new tenders surface at once)
          // and store it so the next open paints it instantly.
          mergeRows(probe.tenders, true);
          void writeTenderCatalogueWindow(probe.version, probe.tenders);
        }
        if (dueForCoverage) {
          const coverage = await utils.customer.tender.deskCoverage.fetch();
          if (run === catalogueRun.current) {
            mergeRows(coverage.tenders, true);
            catalogueRefreshedAt.current = Date.now();
          }
        }
      } else {
        await walkCatalogue(run);
      }
    } catch {
      // A background refresh must never replace a good grid with an error state;
      // an incomplete walk keeps its offset and resumes on the next beat.
    } finally {
      if (run === catalogueRun.current) {
        catalogueBusy.current = false;
        // A resumed walk paints rows without the initial load's loading flag, so
        // clear it here too — otherwise a frozen-then-resumed desk would spin.
        if (byGroup.current.size > 0) setCatalogueLoading(false);
      }
    }
  }, [utils, mergeRows, walkCatalogue]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      // Paint the instant first frame from the browser-memory window — an async
      // IndexedDB read that never blocks the main thread — falling back to the
      // small session head the primer stored at sign-in when there is no window.
      const cached = await readTenderCatalogueWindow();
      if (cancelled) return;
      const cachedRows = (cached?.rows as Tender[]) ?? [];
      void streamCatalogue(cachedRows.length ? cachedRows : sessionHead);
      // Then reconcile the stored window against the server's catalogue version
      // in the background: a `notModified` reply means it is still current.
      void reconcileWindow(cached?.version, catalogueRun.current);
    })();
    // Stop an in-flight stream the moment the menu is left.
    return () => { cancelled = true; catalogueRun.current += 1; };
  }, [streamCatalogue, reconcileWindow, sessionHead]);

  // Keep the desk live for as long as the tab is open — including when the
  // customer has switched to another application — through a Worker heartbeat
  // that is not throttled the way a hidden tab's main-thread timers are. The
  // moment the tab returns, regains focus, is restored from the back/forward
  // cache, or reconnects, the catalogue is reconciled immediately: a walk the
  // device suspended mid-stream resumes from where it stopped, so the counts
  // start climbing again instead of staying frozen until the tab is re-opened.
  const refetchBids = bidContext.refetch;
  // Whether the page has actually been hidden at some point. A "wake" forces an
  // immediate resume only when it follows a real disappearance, so the initial
  // load (which also fires `focus`/`pageshow`) cannot interrupt the first stream.
  const wasHidden = useRef(false);
  useEffect(() => {
    const stopHeartbeat = startTenderLiveRefresh(() => {
      void keepCatalogueLive();
      void refetchBids();
    });
    // A real return / back-forward-cache restore / reconnect forces an immediate
    // resume of an unfinished walk rather than waiting for the next heartbeat.
    const resumeNow = () => { wasHidden.current = false; void keepCatalogueLive(true); };
    const onVisible = () => {
      if (document.visibilityState === "visible") { if (wasHidden.current) resumeNow(); }
      else wasHidden.current = true;
    };
    const onFocus = () => { if (wasHidden.current) resumeNow(); };
    const onOnline = () => { void keepCatalogueLive(true); };
    const onPageShow = (event: PageTransitionEvent) => { if (event.persisted) resumeNow(); };
    window.addEventListener("online", onOnline);
    window.addEventListener("focus", onFocus);
    window.addEventListener("pageshow", onPageShow);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      stopHeartbeat();
      window.removeEventListener("online", onOnline);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("pageshow", onPageShow);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [keepCatalogueLive, refetchBids]);

  // Facets grow with the catalogue, so the filter lists fill in as pages arrive.
  const facets = useMemo(() => ({
    countries: distinctStrings(tenders.map((tender) => tender.countryCode)),
    industries: distinctStrings(tenders.map((tender) => tender.industry)),
    tenderTypes: distinctStrings(tenders.map((tender) => tender.tenderType)),
  }), [tenders]);

  const eligibleUsdMinor = bidContext.data?.eligibleUsdMinor ?? null;
  const valuationAvailable = bidContext.data?.valuationAvailable ?? false;
  const isRefreshing = catalogueLoading || bidContext.isFetching;
  // Rows have already painted but the rest of the catalogue is still streaming in.
  const loadingFullInBackground = !catalogueComplete && tenders.length > 0;
  const refreshAll = () => {
    void streamCatalogue();
    void bidContext.refetch();
  };

  const bidsByTender = useMemo(() => {
    const map: Record<number, MyBid> = {};
    for (const bid of bidContext.data?.bids || []) map[Number(bid.tenderId)] = bid;
    return map;
  }, [bidContext.data?.bids]);

  const requestBid = (tender: Tender) => {
    // One in-flight bid at a time: a double-click or a retry cannot place two.
    if (bidLock.current) return;
    bidLock.current = true;
    setBiddingId(tender.id);
    setBidFeedback(null);
    placeBid.mutate({ tenderId: tender.id, idempotencyKey: newIdempotencyKey() }, {
      onSuccess: (result: any) => {
        bidLock.current = false;
        setBiddingId(null);
        void bidContext.refetch();
        // A commitment moves no money, so it is never refused for a balance
        // shortfall; the only non-fresh outcome is a duplicate commitment.
        const text = result?.alreadyPlaced ? "Your bid on this tender is already recorded." : "Bid placed. The administrator will review it and apply the charge or decline it.";
        setBidFeedback({ kind: "success", text });
        push(text);
      },
      onError: (error: any) => {
        bidLock.current = false;
        setBiddingId(null);
        const text = error?.message || "Your bid could not be placed. Please try again.";
        setBidFeedback({ kind: "error", text });
        push(text);
      },
    });
  };

  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase();
    const selectedBand = CONTRACT_BANDS.find((entry) => entry.id === band) || CONTRACT_BANDS[0];
    const nowMs = Date.now();
    return tenders.filter((tender) => {
      // The summary segment narrows the grid first: a chosen closing window or
      // "Your bids" decides the row set, and the filter bar then refines it.
      if (summaryFilter === "open" && tender.status !== "open" && tender.status !== "closing") return false;
      if (summaryFilter === "closing24h" && !closesWithin(tender, CLOSING_WINDOWS.hours24, nowMs)) return false;
      if (summaryFilter === "closing7d" && !closesWithin(tender, CLOSING_WINDOWS.days7, nowMs)) return false;
      if (summaryFilter === "closing1m" && !closesWithin(tender, CLOSING_WINDOWS.days30, nowMs)) return false;
      if (summaryFilter === "myBids" && !bidsByTender[tender.id]) return false;
      if (country && tender.countryCode !== country) return false;
      if (industry && tender.industry !== industry) return false;
      if (tenderType && tender.tenderType !== tenderType) return false;
      if (status && tender.status !== status) return false;
      if (closingSoon && tender.status !== "closing") return false;
      if (selectedBand.id !== "any") {
        // A tender whose USD value is unavailable is excluded from a band filter, never guessed.
        if (tender.contractAmountUsdMinor == null) return false;
        if (tender.contractAmountUsdMinor < selectedBand.min || tender.contractAmountUsdMinor > selectedBand.max) return false;
      }
      if (query) {
        const haystack = `${tender.title || ""} ${tender.buyer || ""} ${tender.industry || ""} ${tender.countryCode || ""}`.toLowerCase();
        if (!haystack.includes(query)) return false;
      }
      return true;
    });
  }, [tenders, search, country, industry, tenderType, status, closingSoon, band, summaryFilter, bidsByTender]);

  // A filter change invalidates the current page, so the pager returns to page 1
  // rather than showing a stale (possibly empty) window.
  useEffect(() => { setPage(0); }, [search, country, industry, tenderType, status, closingSoon, band, summaryFilter]);

  // Page the results six at a time: the desk never paints the whole feed at once.
  const pageCount = getPageCount(filtered.length, TENDER_PAGE_SIZE);
  const currentPage = Math.min(page, pageCount - 1);
  const visible = paginateItems(filtered, currentPage, TENDER_PAGE_SIZE);
  const goToPage = (next: number) => setPage(Math.min(Math.max(0, next), pageCount - 1));

  // The summary segments double as tabs: each carries the count it would show and
  // the predicate it applies, computed from the same catalogue the grid renders.
  const segments = useMemo(() => {
    const nowMs = Date.now();
    const isOpen = (tender: Tender) => tender.status === "open" || tender.status === "closing";
    return [
      { key: "all" as const, label: "Published tenders", icon: Landmark, count: tenders.length },
      { key: "open" as const, label: "Open for bidding", icon: Clock, count: tenders.filter(isOpen).length },
      { key: "closing24h" as const, label: "Closing within 24 hours", icon: Clock, count: tenders.filter((tender) => closesWithin(tender, CLOSING_WINDOWS.hours24, nowMs)).length },
      { key: "closing7d" as const, label: "Closing within 7 days", icon: Calendar, count: tenders.filter((tender) => closesWithin(tender, CLOSING_WINDOWS.days7, nowMs)).length },
      { key: "closing1m" as const, label: "Closing within 1 month", icon: Calendar, count: tenders.filter((tender) => closesWithin(tender, CLOSING_WINDOWS.days30, nowMs)).length },
      { key: "myBids" as const, label: "Your bids", icon: Wallet, count: tenders.filter((tender) => Boolean(bidsByTender[tender.id])).length },
    ];
  }, [tenders, bidsByTender]);

  const filtersActive = Boolean(search || country || industry || tenderType || status || closingSoon || band !== "any" || summaryFilter !== "all");

  const resetFilters = () => {
    setSearch(""); setCountry(""); setIndustry(""); setTenderType("");
    setStatus(""); setClosingSoon(false); setBand("any"); setSummaryFilter("all");
  };

  const openDetail = (tender: Tender) => { setBidFeedback(null); setOpenId(tender.id); };

  return <div className="arb-page portal-page tb-desk">
    <div className="portal-page-top">
      <div>
        <div className="eyebrow">Competitive allocations</div>
        <h1>Tender Bid</h1>
        <p>Browse live government and private-sector tenders collected from official procurement portals and published sources, with the contract value, bidding window and expected payment date for each.</p>
      </div>
      <span className="admin-live-chip"><span className="pulse"/> Live tender feeds</span>
    </div>

    <section className="tb-summary" aria-label="Tender catalogue ranges" role="group">
      {segments.map((segment) => {
        const Icon = segment.icon;
        const selected = summaryFilter === segment.key;
        return <button
          key={segment.key}
          type="button"
          className={`tb-summary-tile tb-summary-select${selected ? " is-selected" : ""}`}
          aria-pressed={selected}
          onClick={() => setSummaryFilter(segment.key)}
        >
          <span className="tb-summary-icon"><Icon size={17}/></span>
          <div><small>{segment.label}</small><strong>{catalogueLoading && tenders.length === 0 ? "…" : segment.count}</strong></div>
        </button>;
      })}
    </section>

    <section className="tb-filters" aria-label="Filter tenders">
      <label className="tb-search"><Search size={15}/><input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search by title, buyer or industry…" aria-label="Search tenders"/></label>
      <label className="tb-field"><span>Country</span><select value={country} onChange={(event) => setCountry(event.target.value)} aria-label="Filter by country"><option value="">All countries</option>{(facets.countries || []).map((code: string) => <option key={code} value={code}>{`${flagFor(code)} ${countryLabel(code)}`}</option>)}</select></label>
      <label className="tb-field"><span>Industry</span><select value={industry} onChange={(event) => setIndustry(event.target.value)} aria-label="Filter by industry"><option value="">All industries</option>{(facets.industries || []).map((value: string) => <option key={value} value={value}>{value}</option>)}</select></label>
      <label className="tb-field"><span>Tender type</span><select value={tenderType} onChange={(event) => setTenderType(event.target.value)} aria-label="Filter by tender type"><option value="">All types</option>{(facets.tenderTypes || []).map((value: string) => <option key={value} value={value}>{value}</option>)}</select></label>
      <label className="tb-field"><span>Status</span><select value={status} onChange={(event) => setStatus(event.target.value)} aria-label="Filter by status"><option value="">All statuses</option>{Object.entries(STATUS_LABELS).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
      <label className="tb-field"><span>Contract value</span><select value={band} onChange={(event) => setBand(event.target.value)} aria-label="Filter by contract value">{CONTRACT_BANDS.map((entry) => <option key={entry.id} value={entry.id}>{entry.label}</option>)}</select></label>
      <button type="button" className={`tb-toggle${closingSoon ? " is-on" : ""}`} aria-pressed={closingSoon} onClick={() => setClosingSoon((value) => !value)}><Filter size={14}/> Closing soon</button>
      <button type="button" className="tb-refresh" onClick={refreshAll} aria-label="Refresh tenders" title="Refresh tenders" aria-busy={isRefreshing}>{isRefreshing ? <span className="tb-spinner" aria-hidden="true"/> : <RefreshCw size={15}/>}</button>
      {filtersActive && <button type="button" className="tb-reset" onClick={resetFilters}>Reset filters</button>}
    </section>

    {catalogueError && !tenders.length && <div className="tb-state" role="status">Tenders could not be loaded right now. Use Refresh to try again.</div>}
    {catalogueLoading && !tenders.length && <div className="tb-state" role="status">Loading live tenders…</div>}
    {loadingFullInBackground && <div className="tb-state tb-loading-more" role="status"><span className="tb-spinner" aria-hidden="true"/>Showing tenders as they arrive while the rest of the catalogue loads…</div>}

    {catalogueComplete && !tenders.length && <div className="tb-state tb-empty">
      <ShieldCheck size={20}/>
      <strong>No tenders to display yet</strong>
      <span>Tenders appear here once the platform has ingested them from the enabled official and private sources. Nothing is shown until a real tender has been collected.</span>
    </div>}

    {catalogueComplete && tenders.length > 0 && !filtered.length && <div className="tb-state" role="status">No tenders match the current filters. <button type="button" className="tb-link" onClick={resetFilters}>Reset filters</button>.</div>}

    {filtered.length > 0 && <section className="tb-grid" aria-label="Tender results">
      {visible.map((tender) => {
        const source = tender.sources?.[0];
        const myBid: MyBid | undefined = bidsByTender[tender.id];
        return <article className={`tb-card tb-card-${tender.status}${myBid ? ` tb-card-bid-${myBid.status}` : ""}`} key={tender.id}>
          <span className="tb-card-rail" aria-hidden="true"/>
          <div className="sector-art-frame"><SectorArt industry={tender.industry} seed={tender.id} country={tender.countryCode}/></div>
          <header className="tb-card-head">
            <span className={`tb-source-badge ${source?.kind === "private" ? "is-private" : "is-government"}`}>{source?.kind === "private" ? "Private source" : "Government source"}</span>
            <span className={`tb-status tb-status-${tender.status}`}>{STATUS_LABELS[tender.status] || tender.status}</span>
          </header>
          <h2 className="tb-card-title"><span className="tb-flag" aria-hidden="true">{flagFor(tender.countryCode)}</span>{tender.title}</h2>
          <div className="tb-card-meta">
            <span><Building2 size={13}/>{tender.buyer || "Buyer not stated"}</span>
            <span className="tb-country"><span className="tb-flag" aria-hidden="true">{flagFor(tender.countryCode)}</span>{countryLabel(tender.countryCode)}</span>
            {tender.industry && <span><Tag size={13}/>{tender.industry}</span>}
          </div>
          <div className="tb-card-figures">
            <div><small>Contract value</small><strong>{usd(tender.contractAmountUsdMinor)}</strong>{tender.contractCurrency && tender.contractCurrency !== "USD" && tender.contractAmountMinor != null && <em>{native(tender.contractAmountMinor, tender.contractCurrency)}</em>}</div>
            <div><small>Qualification amount</small><strong>{tender.qualificationConfigured ? usd(tender.qualificationAmountUsdMinor) : "Not yet configured"}</strong></div>
          </div>
          <div className="tb-card-dates">
            <span><Calendar size={13}/>Opens {dateText(tender.bidOpenAt)}</span>
            <span><Clock size={13}/>Expires {dateText(tender.bidCloseAt)}</span>
            <span><Banknote size={13}/>Expected payout {tender.payoutTerms || dateText(tender.payoutAt)}</span>
          </div>
          <footer className="tb-card-foot">
            <div className="tb-card-foot-tags">
              {tender.sourceCount > 1 && <span className="tb-multi-source">{tender.sourceCount} sources</span>}
            </div>
            <div className="tb-card-foot-actions">
              <CommitButton tender={tender} myBid={myBid} bidding={biddingId === tender.id} onCommit={requestBid}/>
              <button type="button" className="tb-view" onClick={() => openDetail(tender)}>View details<ChevronRight size={14}/></button>
            </div>
          </footer>
        </article>;
      })}
    </section>}

    <TenderPagination page={currentPage} pageCount={pageCount} total={filtered.length} pageSize={TENDER_PAGE_SIZE} onPage={goToPage}/>

    <p className="tb-disclaimer"><Info size={14}/><span>Contract and qualification amounts are configured/contractual values taken from each tender's published source record. They are not a market quote and do not guarantee an award. Every tender links to its original source.</span></p>

    {openId != null && <TenderDetailModal
      tenderId={openId}
      myBid={bidsByTender[openId]}
      eligibleUsdMinor={eligibleUsdMinor}
      valuationAvailable={valuationAvailable}
      bidding={biddingId === openId}
      bidFeedback={bidFeedback}
      onBid={requestBid}
      onClose={() => setOpenId(null)}
    />}
  </div>;
}

/**
 * Previous/Next pager for the tender catalogue. Rendered after the grid so the
 * customer walks the results six cards at a time instead of one long page.
 */
function TenderPagination({ page, pageCount, total, pageSize, onPage }: {
  page: number;
  pageCount: number;
  total: number;
  pageSize: number;
  onPage: (next: number) => void;
}) {
  if (total <= pageSize) return null;
  const start = page * pageSize + 1;
  const end = Math.min(total, (page + 1) * pageSize);
  return <nav className="tb-pagination" aria-label="Tender results pages">
    <button type="button" className="tb-page-btn" onClick={() => onPage(page - 1)} disabled={page <= 0} aria-label="Previous page">Previous</button>
    <span className="tb-page-status" aria-current="page">Page {page + 1} of {pageCount} · {start}–{end} of {total}</span>
    <button type="button" className="tb-page-btn" onClick={() => onPage(page + 1)} disabled={page >= pageCount - 1} aria-label="Next page">Next</button>
  </nav>;
}

/**
 * The per-catalogue commitment button.
 *
 * Committing places the customer's bid on the tender through the same server
 * path as the pop-up bid button (`placeTenderBid`), so a commitment is a real,
 * recorded bid — never a synthesised browser state. It therefore reaches the
 * administrator desk as a bid-queue row plus a support ticket and a
 * notification. It is rendered on every card: an in-flight state while
 * committing, disabled only when the bidding window is not open, and settled
 * into a non-interactive status pill once a bid exists. The server stays the
 * authority on the qualification amount and balance: a short balance returns a
 * clear, fail-closed message, and a commitment is only rejected on a
 * closed/awarded tender or a duplicate.
 */
function CommitButton({ tender, myBid, bidding, onCommit }: {
  tender: Tender;
  myBid?: MyBid;
  bidding: boolean;
  onCommit: (tender: Tender) => void;
}) {
  if (myBid) {
    return <span className={`tb-commit tb-commit-done tb-commit-done-${myBid.status}`} title="Your commitment is recorded">
      <Check size={14}/>{BID_STATUS_LABELS[myBid.status] || "Committed"}
    </span>;
  }
  // A commitment moves no money, so the only client-side gate is the bidding
  // window. The qualification amount and any balance requirement are enforced
  // server-side when an amount is configured; the charge itself fails closed.
  const canCommit = tender.status === "open" || tender.status === "closing";
  return <button
    type="button"
    className="tb-commit"
    onClick={() => onCommit(tender)}
    disabled={!canCommit || bidding}
    aria-busy={bidding}
    title={canCommit ? "Commit to bid on this tender" : "Bidding is not open on this tender"}
  >
    {bidding ? <span className="tb-spinner" aria-hidden="true"/> : <Gavel size={14}/>}
    {bidding ? "Committing…" : "Commit"}
  </button>;
}

function TenderDetailModal({ tenderId, myBid, eligibleUsdMinor, valuationAvailable, bidding, bidFeedback, onBid, onClose }: {
  tenderId: number;
  myBid?: MyBid;
  eligibleUsdMinor: number | null;
  valuationAvailable: boolean;
  bidding: boolean;
  bidFeedback: { kind: "success" | "error"; text: string } | null;
  onBid: (tender: Tender) => void;
  onClose: () => void;
}) {
  const detail = trpc.customer.tender.detail.useQuery({ tenderId }, { enabled: Number.isFinite(tenderId) });
  const tender: Tender | null | undefined = detail.data;
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  // The pop-up is a real dialog: focus the close control on open and let Escape dismiss it.
  useEffect(() => {
    closeButtonRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);
  const canBid = tender?.status === "open" || tender?.status === "closing";
  return <div className="tb-modal-backdrop" role="presentation" onClick={onClose}>
    <div className="tb-modal" role="dialog" aria-modal="true" aria-label="Tender details" onClick={(event) => event.stopPropagation()}>
      <header className="tb-modal-head">
        <div>
          <span className="eyebrow">Tender details</span>
          <h2>{tender?.title || (detail.isLoading ? "Loading…" : "Tender unavailable")}</h2>
          {tender && <div className="tb-modal-sub"><span className="tb-flag" aria-hidden="true">{flagFor(tender.countryCode)}</span>{countryLabel(tender.countryCode)} · {tender.buyer || "Buyer not stated"}{tender.tenderType ? ` · ${tender.tenderType}` : ""}</div>}
        </div>
        <button type="button" className="tb-modal-close" ref={closeButtonRef} onClick={onClose} aria-label="Close tender details"><X size={18}/></button>
      </header>

      <div className="tb-modal-body">
        {detail.isLoading && <div className="tb-state" role="status">Loading tender…</div>}
        {detail.isError && <div className="tb-state" role="status">This tender could not be loaded. Close and try again.</div>}
        {detail.data === null && <div className="tb-state" role="status">This tender is no longer available.</div>}

        {tender && <>
          <div className={`tb-modal-status tb-status-${tender.status}`}>{STATUS_LABELS[tender.status] || tender.status}</div>

          <section className="tb-modal-figures">
            <div><small>Contract value</small><strong>{usd(tender.contractAmountUsdMinor)}</strong>{tender.contractCurrency && tender.contractAmountMinor != null && <em>Published as {native(tender.contractAmountMinor, tender.contractCurrency)}</em>}</div>
            <div><small>Qualification amount</small><strong>{tender.qualificationConfigured ? usd(tender.qualificationAmountUsdMinor) : "Not yet configured"}</strong><em>{tender.qualificationConfigured ? "Configured/contractual value" : "Set by the administrator before bidding opens"}</em></div>
          </section>

          {bidFeedback && <p className={`tb-bid-feedback tb-bid-feedback-${bidFeedback.kind}`} role={bidFeedback.kind === "error" ? "alert" : "status"}>
            <span className="tb-bid-feedback-dot" aria-hidden="true"/>{bidFeedback.text}
          </p>}

          <BidPanel
            tender={tender}
            myBid={myBid}
            eligibleUsdMinor={eligibleUsdMinor}
            valuationAvailable={valuationAvailable}
            canBid={Boolean(canBid)}
            bidding={bidding}
            onBid={() => onBid(tender)}
          />

          <section className="tb-modal-block">
            <h3>Key facts</h3>
            <dl className="tb-modal-facts">
              <div><dt>Country</dt><dd><span className="tb-flag" aria-hidden="true">{flagFor(tender.countryCode)}</span>{countryLabel(tender.countryCode)}</dd></div>
              <div><dt>Buyer</dt><dd>{tender.buyer || "Not stated"}</dd></div>
              {tender.buyerType && <div><dt>Buyer type</dt><dd>{tender.buyerType}</dd></div>}
              <div><dt>Industry</dt><dd>{tender.industry || "Not stated"}</dd></div>
              <div><dt>Tender type</dt><dd>{tender.tenderType || "Not stated"}</dd></div>
              <div><dt>Procedure</dt><dd>{tender.procedure || "Not stated"}</dd></div>
              <div><dt>Bidding opens</dt><dd>{dateText(tender.bidOpenAt)}</dd></div>
              <div><dt>Bidding expires</dt><dd>{dateText(tender.bidCloseAt)}</dd></div>
              <div><dt>Expected payout</dt><dd>{tender.payoutTerms || dateText(tender.payoutAt)}</dd></div>
              <div><dt>Published</dt><dd>{dateText(tender.publishedAt)}</dd></div>
              <div><dt>Last synced</dt><dd>{dateText(tender.lastSyncedAt)}</dd></div>
            </dl>
          </section>

          {(tender.summary || tender.descriptionText) && <section className="tb-modal-block">
            <h3>Tender information</h3>
            {tender.summary && <p className="tb-modal-summary">{tender.summary}</p>}
            {tender.descriptionText && <div className="tb-modal-description">{tender.descriptionText}</div>}
          </section>}

          {tender.documents?.length > 0 && <section className="tb-modal-block">
            <h3>Documents</h3>
            <ul className="tb-modal-docs">{tender.documents.map((document: any, index: number) => <li key={`${document.url}-${index}`}><FileText size={14}/><a href={document.url} target="_blank" rel="noopener noreferrer">{document.label || document.url}<ExternalLink size={12}/></a></li>)}</ul>
          </section>}

          <section className="tb-modal-block">
            <h3>Source and attribution</h3>
            <ul className="tb-modal-sources">{tender.sources.map((source: any, index: number) => <li key={`${source.key || source.url}-${index}`}><span className={`tb-source-badge ${source.kind === "private" ? "is-private" : "is-government"}`}>{source.kind === "private" ? "Private" : "Government"}</span><a href={source.url} target="_blank" rel="noopener noreferrer">{source.label}<ExternalLink size={12}/></a></li>)}</ul>
          </section>

          <p className="tb-modal-note"><Info size={14}/><span>Amounts are configured/contractual values from the tender's source record. Review the source link before acting; no award is guaranteed.</span></p>
        </>}
      </div>
    </div>
  </div>;
}

/**
 * The bid panel. Shows the qualification amount (or "Not yet configured") and
 * the customer's eligible balance for context. Every customer can commit while
 * the bidding window is open — a commitment moves no money, so no balance is
 * required. Once a bid exists it shows the server-driven status chip instead.
 */
function BidPanel({ tender, myBid, eligibleUsdMinor, valuationAvailable, canBid, bidding, onBid }: {
  tender: Tender;
  myBid?: MyBid;
  eligibleUsdMinor: number | null;
  valuationAvailable: boolean;
  canBid: boolean;
  bidding: boolean;
  onBid: () => void;
}) {
  if (myBid) {
    return <section className="tb-bid-panel">
      <h3>Place a bid</h3>
      <div className="tb-bid-status">
        <span className={`tb-bid-chip tb-bid-chip-${myBid.status}`}>{BID_STATUS_LABELS[myBid.status] || myBid.status}</span>
        <small>Your bid is recorded. It moves through Placed → Charge pending → Charged → Won/Lost as the administrator reviews it.</small>
      </div>
      <div className="tb-bid-figures">
        <div><small>Qualification amount</small><strong>{tender.qualificationConfigured ? usd(tender.qualificationAmountUsdMinor) : "Not yet configured"}</strong></div>
        <div><small>Charge applied</small><strong>{myBid.chargeAmountUsdMinor != null ? usd(myBid.chargeAmountUsdMinor) : "Not yet applied"}</strong></div>
      </div>
      <BidDocumentsPanel bidId={Number(myBid.id)}/>
      <p className="tb-bid-note"><Info size={14}/>Placing a bid records your interest only. No funds leave your wallet until an administrator applies the charge, and no award is guaranteed.</p>
    </section>;
  }

  if (!canBid) {
    return <section className="tb-bid-panel tb-bid-idle">
      <h3>Place a bid</h3>
      <p className="tb-bid-message"><Info size={14}/>Bidding is not open on this tender.</p>
    </section>;
  }

  // Every customer can commit while the window is open: a commitment moves no
  // money, so the qualification amount and the eligible balance are shown for
  // context only and never block the bid.
  return <section className="tb-bid-panel">
    <h3>Place a bid</h3>
    <div className="tb-bid-figures">
      <div><small>Qualification amount</small><strong>{tender.qualificationConfigured ? usd(tender.qualificationAmountUsdMinor) : "Not yet configured"}</strong></div>
      <div><small>Your eligible balance</small><strong>{valuationAvailable && eligibleUsdMinor != null ? usd(eligibleUsdMinor) : "Valuation unavailable"}</strong></div>
    </div>
    <button type="button" className="tb-bid-button" onClick={onBid} disabled={bidding} aria-busy={bidding}>{bidding && <span className="tb-spinner" aria-hidden="true"/>}{bidding ? "Committing…" : "Commit"}</button>
    <p className="tb-bid-note"><Info size={14}/>Placing a bid records your interest only. No funds leave your wallet until an administrator applies the charge, and no award is guaranteed.</p>
  </section>;
}

/**
 * Optional PDF supporting documents for a placed bid.
 *
 * The customer may attach a proposal report, company licence, company bank
 * statement or any other document. Nothing here is required: a customer who does
 * not yet have a document commits anyway and adds it later whenever it becomes
 * available — attaching never blocks or changes the bid. Only PDFs are accepted
 * (the server re-validates the bytes) and every document the customer uploads is
 * stored server-side and shown to the administrator, who can download it.
 */
type TenderBidDocumentType = "proposal" | "company_license" | "bank_statement" | "other";

function BidDocumentsPanel({ bidId }: { bidId: number }) {
  const documents = trpc.customer.tender.documents.useQuery();
  const catalogue = trpc.customer.tender.documentTypes.useQuery();
  const addDocument = trpc.customer.tender.addDocument.useMutation();
  const [busyType, setBusyType] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ kind: "success" | "error"; text: string } | null>(null);

  const mine = (documents.data || []).filter((document: MyBid) => Number(document.bidId) === Number(bidId));

  const upload = async (documentType: TenderBidDocumentType, file: File) => {
    if (busyType) return;
    setFeedback(null);
    // Fail closed on anything that is not clearly a PDF before spending a round trip.
    if (file.type && file.type !== "application/pdf") {
      setFeedback({ kind: "error", text: "Only PDF files are accepted." });
      return;
    }
    setBusyType(documentType);
    try {
      const metaResponse = await fetch("/api/tender/bid-documents/prepare-upload", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ bidId, fileName: file.name, mimeType: "application/pdf", sizeBytes: file.size }),
      });
      if (!metaResponse.ok) throw new Error("The upload could not be prepared.");
      const meta = await metaResponse.json();
      if (!meta.uploadUrl || !meta.storageKey) throw new Error("The upload details were incomplete.");
      const uploadResponse = await fetch(meta.uploadUrl, { method: "PUT", headers: { "Content-Type": "application/pdf" }, body: file });
      if (!uploadResponse.ok) throw new Error("The document could not be uploaded.");
      await addDocument.mutateAsync({ bidId, documentType, storageKey: meta.storageKey, fileName: file.name });
      await documents.refetch();
      setFeedback({ kind: "success", text: `${file.name} was attached to your bid. The administrator can now download it.` });
    } catch (error: any) {
      setFeedback({ kind: "error", text: error?.message || "The document could not be attached. Only PDF files are accepted." });
    } finally {
      setBusyType(null);
    }
  };

  return <section className="tb-bid-docs">
    <div className="tb-bid-docs-head">
      <h4>Supporting documents</h4>
      <span className="tb-bid-docs-optional">Optional</span>
    </div>
    <p className="tb-bid-docs-help">Attach your proposal report, company licence, company bank statement or any other document. PDF files only. These are not required — attach them now or whenever they become available; your bid is already recorded either way.</p>
    <div className="tb-bid-docs-grid">
      {(catalogue.data || []).map((entry: { value: TenderBidDocumentType; label: string }) => {
        const existing = mine.filter((document: MyBid) => document.documentType === entry.value);
        const inputId = `tb-bid-doc-${bidId}-${entry.value}`;
        return <div className="tb-bid-doc-row" key={entry.value}>
          <div className="tb-bid-doc-label"><FileText size={14}/><span>{entry.label}</span></div>
          <div className="tb-bid-doc-actions">
            {existing.map((document: MyBid) => <a className="tb-bid-doc-link" key={document.id} href={document.storageUrl} target="_blank" rel="noopener noreferrer" title="Open your uploaded document">{document.fileName}<ExternalLink size={12}/></a>)}
            <label className={`tb-bid-doc-add${busyType === entry.value ? " is-busy" : ""}`} htmlFor={inputId}>
              {busyType === entry.value ? <span className="tb-spinner" aria-hidden="true"/> : <FileText size={13}/>}
              {busyType === entry.value ? "Uploading…" : existing.length ? "Add another PDF" : "Attach PDF"}
              <input id={inputId} type="file" accept="application/pdf,.pdf" disabled={Boolean(busyType)} onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; if (file) void upload(entry.value, file); }}/>
            </label>
          </div>
        </div>;
      })}
    </div>
    {feedback && <p className={`tb-bid-feedback tb-bid-feedback-${feedback.kind}`} role={feedback.kind === "error" ? "alert" : "status"}>
      <span className="tb-bid-feedback-dot" aria-hidden="true"/>{feedback.text}
    </p>}
  </section>;
}
