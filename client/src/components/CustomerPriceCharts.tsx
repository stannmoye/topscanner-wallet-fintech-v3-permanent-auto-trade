import { useEffect, useMemo, useState } from "react";
import { trpc } from "@/lib/trpc";
import { Activity, Info, RefreshCw, TrendingDown, TrendingUp } from "lucide-react";
import { Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Reveal } from "@/components/MotionFeedback";
import "./customer-price-charts.css";

/*
 * Item 2 — Customer interactive price charts.
 *
 * REALITY CHECK. The only customer-facing market data the platform exposes is
 * spot reference pricing (`trpc.customer.fxRates`, ultimately fed by
 * `server/marketProviders.ts`). There is NO OHLC / candlestick or trade-volume
 * history stored anywhere in the schema, so this surface NEVER invents candle
 * data. It renders an honest live price line built from spot samples captured
 * while the page stays open, and computes the moving average (MA) and RSI
 * strictly from those sampled points. The limitation is stated in the UI.
 */

type Push = (message: string) => void;
type Sample = { t: number; price: number };
type Point = Sample & { ma: number | null; rsi: number | null };

const SYMBOLS = ["BTC", "ETH", "USDT"];
const SYMBOL_LABELS: Record<string, string> = { BTC: "Bitcoin", ETH: "Ethereum", USDT: "Tether" };
const MA_WINDOW = 5;
const RSI_PERIOD = 5;

// Colors mirror the --arb-* design tokens; recharts writes raw SVG attributes so
// the hex fallbacks are used directly (the tokens resolve to these by default).
const PRICE_COLOR = "#7ce7c2";
const MA_COLOR = "#8eb7ff";

// Simple (arithmetic) moving average over the last up-to-MA_WINDOW samples.
// a point needs at least two samples to be meaningful; earlier points stay null.
const movingAverageSeries = (samples: Sample[]): Array<number | null> =>
  samples.map((_sample, index) => {
    const start = Math.max(0, index - (MA_WINDOW - 1));
    const slice = samples.slice(start, index + 1);
    if (slice.length < 2) return null;
    return slice.reduce((sum, point) => sum + point.price, 0) / slice.length;
  });

// Wilder-style RSI over RSI_PERIOD sampled deltas. Returns null until enough
// samples exist; it is never computed from anything but the observed samples.
const relativeStrengthSeries = (samples: Sample[]): Array<number | null> =>
  samples.map((_sample, index) => {
    if (index < RSI_PERIOD) return null;
    let gains = 0;
    let losses = 0;
    for (let k = index - RSI_PERIOD + 1; k <= index; k += 1) {
      const delta = samples[k].price - samples[k - 1].price;
      if (delta >= 0) gains += delta;
      else losses -= delta;
    }
    const averageGain = gains / RSI_PERIOD;
    const averageLoss = losses / RSI_PERIOD;
    if (averageLoss === 0) return averageGain === 0 ? 50 : 100;
    const rs = averageGain / averageLoss;
    return 100 - 100 / (1 + rs);
  });

export function CustomerPriceCharts({ push }: { push?: Push }) {
  // Reuses the SAME existing market query the intelligence desk uses. No new
  // endpoint, no new dependency.
  const fx = trpc.customer.fxRates.useQuery(undefined, { refetchInterval: 60_000, staleTime: 45_000 });
  const [symbol, setSymbol] = useState<string>(SYMBOLS[0]);
  const [series, setSeries] = useState<Record<string, Sample[]>>({});

  const rates = ((fx.data as any)?.rates || []) as any[];
  const rateFor = (code: string) => rates.find((row) => String(row?.code || "").toUpperCase() === code);

  // Each successful poll appends one point per symbol. This is a client-side
  // sample buffer only; it is never presented as exchange candle history.
  useEffect(() => {
    const updatedAt = Number(fx.dataUpdatedAt || 0);
    if (!fx.data || updatedAt <= 0) return;
    setSeries((previous) => {
      const next: Record<string, Sample[]> = { ...previous };
      for (const code of SYMBOLS) {
        const rate = ((fx.data as any)?.rates || []).find(
          (row: any) => String(row?.code || "").toUpperCase() === code,
        );
        const price = Number(rate?.usdPerUnit);
        if (!Number.isFinite(price) || price <= 0) continue;
        const history = previous[code] ? [...previous[code]] : [];
        if (history.length && history[history.length - 1].t === updatedAt) {
          next[code] = history;
          continue;
        }
        history.push({ t: updatedAt, price });
        next[code] = history.slice(-240);
      }
      return next;
    });
  }, [fx.data, fx.dataUpdatedAt]);

  const samples = series[symbol] || [];
  const points = useMemo<Point[]>(() => {
    const movingAverage = movingAverageSeries(samples);
    const rsi = relativeStrengthSeries(samples);
    return samples.map((sample, index) => ({ ...sample, ma: movingAverage[index], rsi: rsi[index] }));
  }, [samples]);

  const rate = rateFor(symbol);
  const rawPrice = Number(rate?.usdPerUnit);
  const hasPrice = Number.isFinite(rawPrice) && rawPrice > 0;
  const price = hasPrice ? rawPrice : 0;
  const priceDigits = price >= 1000 ? 2 : price >= 1 ? 4 : 8;
  const fmtPrice = (value: number) =>
    Number.isFinite(value)
      ? value.toLocaleString(undefined, { minimumFractionDigits: priceDigits, maximumFractionDigits: priceDigits })
      : "—";

  const firstPrice = samples.length ? samples[0].price : null;
  const changeAbs = hasPrice && firstPrice !== null ? price - firstPrice : 0;
  const changePct = firstPrice ? (changeAbs / firstPrice) * 100 : 0;
  const lastPoint = points.length ? points[points.length - 1] : null;
  const updatedLabel = rate?.updatedAt ? new Date(rate.updatedAt).toLocaleString() : "Unavailable";
  const provider = String(rate?.provider || "platform feed");

  return (
    <Reveal className="cpc">
      <header className="cpc-head">
        <div className="cpc-head-main">
          <span className="cpc-icon"><Activity size={18} /></span>
          <div>
            <div className="cpc-eyebrow">Live prices</div>
            <h2>Market price charts</h2>
          </div>
        </div>
        <button
          type="button"
          className="secondary-button cpc-refresh"
          onClick={() => { void fx.refetch(); push?.("Refreshing live market prices"); }}
        >
          <RefreshCw size={14} /> Refresh
        </button>
      </header>

      <div className="cpc-switch" role="group" aria-label="Select price symbol">
        <span className="cpc-switch-label">Symbol</span>
        {SYMBOLS.map((code) => (
          <button
            key={code}
            type="button"
            className={`cpc-symbol${symbol === code ? " is-active" : ""}`}
            aria-pressed={symbol === code}
            onClick={() => setSymbol(code)}
          >
            <strong>{code}</strong>
            <small>{SYMBOL_LABELS[code]}</small>
          </button>
        ))}
      </div>

      <div className="cpc-spot">
        <div className="cpc-spot-main">
          <span className="cpc-spot-label">{symbol} · USD spot reference</span>
          <strong className="cpc-spot-value">{hasPrice ? `$${fmtPrice(price)}` : "—"}</strong>
          <span className={`cpc-spot-change${changeAbs < 0 ? " is-down" : " is-up"}`}>
            {changeAbs < 0 ? <TrendingDown size={14} /> : <TrendingUp size={14} />}
            {samples.length > 1
              ? `${changeAbs < 0 ? "−" : "+"}${fmtPrice(Math.abs(changeAbs))} (${changePct >= 0 ? "+" : "−"}${Math.abs(changePct).toFixed(2)}%) since first sample`
              : "Waiting for a second sample to show change"}
          </span>
        </div>
        <div className="cpc-spot-meta">
          <span><b>Feed</b>{provider}</span>
          <span><b>Sampled points</b>{samples.length}</span>
          <span><b>Updated</b>{updatedLabel}</span>
        </div>
      </div>

      <div className="cpc-chart">
        {points.length >= 2 && hasPrice ? (
          <ResponsiveContainer width="100%" height={240}>
            <LineChart data={points} margin={{ top: 8, right: 12, bottom: 4, left: 4 }}>
              <XAxis
                dataKey="t"
                tickFormatter={(value) => new Date(Number(value)).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                minTickGap={28}
                stroke="#8295aa"
                fontSize={11}
              />
              <YAxis
                domain={["auto", "auto"]}
                tickFormatter={(value) => fmtPrice(Number(value))}
                width={72}
                stroke="#8295aa"
                fontSize={11}
              />
              <Tooltip
                formatter={(value) => fmtPrice(Number(value))}
                labelFormatter={(value) => new Date(Number(value)).toLocaleString()}
              />
              <Line type="monotone" dataKey="price" name={`${symbol} spot`} stroke={PRICE_COLOR} strokeWidth={2} dot={false} isAnimationActive={false} />
              <Line type="monotone" dataKey="ma" name={`MA(${MA_WINDOW})`} stroke={MA_COLOR} strokeWidth={1.5} strokeDasharray="4 3" dot={false} isAnimationActive={false} connectNulls />
            </LineChart>
          </ResponsiveContainer>
        ) : (
          <div className="cpc-single">
            <span className="cpc-single-value">{hasPrice ? `$${fmtPrice(price)}` : "—"}</span>
            <p>Only a single live spot price is available so far, so no honest line can be drawn yet. A line appears once a second spot sample is captured — the feed refreshes about once a minute.</p>
          </div>
        )}
        <div className="cpc-chart-legend">
          <span><i style={{ background: PRICE_COLOR }} />{symbol} live spot</span>
          <span><i style={{ background: MA_COLOR }} />MA({MA_WINDOW}) of sampled spots</span>
        </div>
      </div>

      <div className="cpc-indicators">
        <div className="cpc-indicator">
          <span>MA({MA_WINDOW})</span>
          <strong>{lastPoint?.ma != null ? fmtPrice(lastPoint.ma) : "Awaiting samples"}</strong>
          <small>Moving average of sampled spot prices</small>
        </div>
        <div className="cpc-indicator">
          <span>RSI({RSI_PERIOD})</span>
          <strong>{lastPoint?.rsi != null ? lastPoint.rsi.toFixed(1) : "Awaiting samples"}</strong>
          <small>Relative Strength Index over sampled deltas</small>
        </div>
      </div>

      <div className="cpc-notice" role="note">
        <Info size={15} />
        <span>
          Only live spot pricing is available from the platform market feed — there is no OHLC/candlestick or
          trade-volume history to plot. This chart shows honest live spot samples captured while this page is open;
          the platform never fabricates candles, and the moving average (MA) and RSI are computed strictly from the
          sampled points shown. No historical candle data is implied.
        </span>
      </div>
    </Reveal>
  );
}
