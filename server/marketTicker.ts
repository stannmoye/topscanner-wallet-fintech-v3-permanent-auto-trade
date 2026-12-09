import { fetchMostActiveStocks } from "./marketProviders";

/**
 * Public market ticker for the authentication front door.
 *
 * The browser is locked to `connect-src 'self'` by the Content-Security-Policy,
 * so third-party market APIs can never be called from the client. This module
 * runs server-side, reads the same real, external providers the trading engine
 * uses (CoinGecko for crypto and metals, the ECB via Frankfurter for FX, the
 * Nasdaq screener for equities) and returns one small, normalised snapshot that
 * the sign-in screen can safely render.
 *
 * Nothing here is fabricated: every value is an echo of a live provider
 * response. If a provider is unavailable the row is omitted (never faked) and
 * the last good snapshot is served so the page keeps rendering.
 */

export type MarketTickerRow = {
  symbol: string;
  name: string;
  assetClass: "crypto" | "metal" | "forex" | "equity";
  price: number;
  changePercent: number | null;
  direction: "up" | "down" | "flat";
  source: string;
};

export type MarketTickerSnapshot = {
  rows: MarketTickerRow[];
  updatedAt: string;
};

const TICKER_TTL_MS = 60_000;
const REQUEST_TIMEOUT_MS = 8_000;
const EQUITY_WATCHLIST = ["NVDA", "AAPL", "MSFT", "TSLA", "AMZN", "GOOGL", "META"];

const CRYPTO_SYMBOLS: Record<string, { symbol: string; name: string; assetClass: MarketTickerRow["assetClass"] }> = {
  bitcoin: { symbol: "BTC/USD", name: "Bitcoin", assetClass: "crypto" },
  ethereum: { symbol: "ETH/USD", name: "Ethereum", assetClass: "crypto" },
  tether: { symbol: "USDT/USD", name: "Tether USD", assetClass: "crypto" },
  "pax-gold": { symbol: "XAU/USD", name: "Gold", assetClass: "metal" },
};

const direction = (change: number | null): MarketTickerRow["direction"] =>
  change === null ? "flat" : change > 0 ? "up" : change < 0 ? "down" : "flat";

const jsonGet = async (url: string) => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: { "User-Agent": "Arbitrade-market-ticker/1.0", Accept: "application/json" },
    });
    if (!response.ok) throw new Error(`${url} returned ${response.status}`);
    return (await response.json()) as any;
  } finally {
    clearTimeout(timer);
  }
};

const round = (value: number, places: number) => Number(value.toFixed(places));

async function fetchCryptoRows(): Promise<MarketTickerRow[]> {
  const ids = Object.keys(CRYPTO_SYMBOLS).join(",");
  const payload = await jsonGet(
    `https://api.coingecko.com/api/v3/simple/price?ids=${ids}&vs_currencies=usd&include_24hr_change=true`,
  );
  return Object.entries(CRYPTO_SYMBOLS).flatMap(([id, meta]) => {
    const row = payload?.[id];
    const price = Number(row?.usd);
    if (!Number.isFinite(price) || price <= 0) return [];
    const rawChange = Number(row?.usd_24h_change);
    const changePercent = Number.isFinite(rawChange) ? round(rawChange, 2) : null;
    return [{
      symbol: meta.symbol,
      name: meta.name,
      assetClass: meta.assetClass,
      price: round(price, meta.assetClass === "crypto" ? 2 : 2),
      changePercent,
      direction: direction(changePercent),
      source: "coingecko",
    }];
  });
}

async function fetchForexRows(): Promise<MarketTickerRow[]> {
  // Frankfurter exposes the ECB reference series. Pulling the recent window lets
  // us compute a genuine day-over-day move from the two latest published days.
  const today = new Date().toISOString().slice(0, 10);
  const start = new Date(Date.now() - 12 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const payload = await jsonGet(
    `https://api.frankfurter.dev/v1/${start}..${today}?base=USD&symbols=EUR,GBP`,
  );
  const series = (payload?.rates ?? {}) as Record<string, Record<string, number>>;
  const dates = Object.keys(series).sort();
  if (dates.length === 0) return [];
  const latest = series[dates[dates.length - 1]] ?? {};
  const previous = dates.length > 1 ? series[dates[dates.length - 2]] ?? {} : {};
  const meta: Record<string, string> = { EUR: "Euro", GBP: "British Pound" };
  return Object.entries(meta).flatMap(([code, name]) => {
    const usdToNative = Number(latest[code]);
    if (!Number.isFinite(usdToNative) || usdToNative <= 0) return [];
    // USD -> native is published; the quote we display is native -> USD.
    const price = 1 / usdToNative;
    const priorNative = Number(previous[code]);
    const changePercent = Number.isFinite(priorNative) && priorNative > 0
      ? round((priorNative / usdToNative - 1) * 100, 2)
      : null;
    return [{
      symbol: `${code}/USD`,
      name,
      assetClass: "forex" as const,
      price: round(price, 4),
      changePercent,
      direction: direction(changePercent),
      source: "frankfurter-ecb",
    }];
  });
}

async function fetchEquityRows(): Promise<MarketTickerRow[]> {
  const stocks = await fetchMostActiveStocks(200);
  const bySymbol = new Map(stocks.map(stock => [stock.symbol, stock]));
  return EQUITY_WATCHLIST.flatMap(symbol => {
    const stock = bySymbol.get(symbol);
    const price = Number(stock?.priceUsd);
    if (!stock || !Number.isFinite(price) || price <= 0) return [];
    const rawChange = Number(String(stock.percentChange ?? "").replace(/[%\s]/g, ""));
    const changePercent = Number.isFinite(rawChange) ? round(rawChange, 2) : null;
    return [{
      symbol,
      name: stock.name,
      assetClass: "equity" as const,
      price: round(price, 2),
      changePercent,
      direction: direction(changePercent),
      source: "nasdaq-screener",
    }];
  });
}

let cache: { snapshot: MarketTickerSnapshot; expiresAt: number } | null = null;
let inflight: Promise<MarketTickerSnapshot> | null = null;

async function buildSnapshot(): Promise<MarketTickerSnapshot> {
  const [crypto, forex, equities] = await Promise.allSettled([
    fetchCryptoRows(),
    fetchForexRows(),
    fetchEquityRows(),
  ]);
  const rows: MarketTickerRow[] = [
    ...(crypto.status === "fulfilled" ? crypto.value : []),
    ...(forex.status === "fulfilled" ? forex.value : []),
    ...(equities.status === "fulfilled" ? equities.value : []),
  ];
  return { rows, updatedAt: new Date().toISOString() };
}

/**
 * Returns the current ticker snapshot. Cached for one minute and de-duplicated
 * so a burst of visitors shares a single upstream fetch. Never throws: on a
 * total upstream failure it serves the last good snapshot, or an empty list.
 */
export async function getMarketTickerSnapshot(): Promise<MarketTickerSnapshot> {
  const now = Date.now();
  if (cache && cache.expiresAt > now) return cache.snapshot;
  if (inflight) return inflight;
  inflight = (async () => {
    try {
      const snapshot = await buildSnapshot();
      // Only replace the cache when we actually received data, so a transient
      // provider outage keeps showing the last real values instead of blanks.
      if (snapshot.rows.length > 0 || !cache) {
        cache = { snapshot, expiresAt: Date.now() + TICKER_TTL_MS };
      } else {
        cache = { snapshot: cache.snapshot, expiresAt: Date.now() + TICKER_TTL_MS };
      }
      return cache.snapshot;
    } catch {
      return cache?.snapshot ?? { rows: [], updatedAt: new Date().toISOString() };
    } finally {
      inflight = null;
    }
  })();
  return inflight;
}
