import { useMemo, useRef, useState } from "react";
import { Activity, Globe2, LogIn, MapPin, RefreshCw, UserPlus, Users } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { visibilityAwareRefetchInterval } from "../visibility-aware-polling";
import { WORLD_COUNTRIES, type WorldRegion } from "../lib/world-map-geography";

/*
 * Admin global customer map.
 *
 * A dependency-free equirectangular world map rendered from vendored Natural
 * Earth 1:110m geometry. Every country in the world is drawn; each country is
 * shaded by how much of the selected traffic metric it contributed, so the
 * administrator can see at a glance where customers arrive from and which
 * region carries the most traffic.
 *
 * The data comes from the first-party `visitorAnalytics` report (visits,
 * distinct visitors, logins and sign-ups resolved per country from trusted
 * edge headers). All figures use UTC calendar days.
 */

const MAP_W = 1000;
const MAP_H = 500;

type MetricKey = "visits" | "uniqueVisitors" | "logins" | "signups";

const METRICS: Array<{ key: MetricKey; label: string; icon: typeof Activity }> = [
  { key: "visits", label: "Visits", icon: Globe2 },
  { key: "uniqueVisitors", label: "Distinct visitors", icon: Users },
  { key: "logins", label: "Logins", icon: LogIn },
  { key: "signups", label: "Sign-ups", icon: UserPlus },
];

const RANGE_OPTIONS = [7, 30, 90] as const;

const REGION_ORDER: WorldRegion[] = ["Africa", "Americas", "Asia", "Europe", "Oceania", "Other"];

const REGION_TONE: Record<WorldRegion, string> = {
  Africa: "#f59e0b",
  Americas: "#22d3ee",
  Asia: "#ef4444",
  Europe: "#60a5fa",
  Oceania: "#34d399",
  Other: "#94a3b8",
};

// Heat ramp (deep water blue → teal → amber → hot red) used for the choropleth.
const HEAT_STOPS: Array<[number, number, number]> = [
  [13, 61, 92],
  [14, 116, 144],
  [20, 184, 166],
  [245, 158, 11],
  [239, 68, 68],
];

const ZERO_FILL = "#16233a";
const ZERO_STROKE = "rgba(148,163,184,0.28)";

function projectX(lon: number): number {
  return ((lon + 180) / 360) * MAP_W;
}

function projectY(lat: number): number {
  return ((90 - lat) / 180) * MAP_H;
}

function buildPath(rings: number[][]): string {
  let d = "";
  for (const ring of rings) {
    for (let i = 0; i + 1 < ring.length; i += 2) {
      const x = projectX(ring[i]);
      const y = projectY(ring[i + 1]);
      d += (i === 0 ? "M" : "L") + x.toFixed(1) + " " + y.toFixed(1) + " ";
    }
    if (ring.length >= 6) d += "Z ";
  }
  return d.trim();
}

// Geometry is static, so the SVG path strings are built once at module load.
const COUNTRY_PATHS = WORLD_COUNTRIES.map((country) => ({
  code: country.c.toUpperCase(),
  name: country.n,
  region: country.region,
  d: buildPath(country.r),
}));

const COUNTRY_BY_CODE = new Map(COUNTRY_PATHS.map((country) => [country.code, country]));

function heatColor(ratio: number): string {
  const clamped = Math.max(0, Math.min(1, ratio));
  const scaled = clamped * (HEAT_STOPS.length - 1);
  const lower = Math.min(HEAT_STOPS.length - 2, Math.floor(scaled));
  const frac = scaled - lower;
  const from = HEAT_STOPS[lower];
  const to = HEAT_STOPS[lower + 1];
  const r = Math.round(from[0] + (to[0] - from[0]) * frac);
  const g = Math.round(from[1] + (to[1] - from[1]) * frac);
  const b = Math.round(from[2] + (to[2] - from[2]) * frac);
  return `rgb(${r},${g},${b})`;
}

function friendlyName(code: string | null, fallback?: string): string {
  if (fallback) return fallback;
  if (!code) return "Unknown";
  try {
    const label = new Intl.DisplayNames(["en"], { type: "region" }).of(code);
    if (label && label !== code) return label;
  } catch {
    // Engines without Intl.DisplayNames fall back to the raw ISO code.
  }
  return code;
}

function format(value: number): string {
  return value.toLocaleString();
}

type HoverState = { code: string; x: number; y: number } | null;

export function AdminGlobalMap({ compact = false }: { compact?: boolean }) {
  const [days, setDays] = useState<number>(30);
  const [metric, setMetric] = useState<MetricKey>("visits");
  const [hover, setHover] = useState<HoverState>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const query = trpc.adminOperations.visitorAnalytics.useQuery(
    { days, countryLimit: 50 },
    { refetchInterval: (q) => visibilityAwareRefetchInterval(60_000, q.state.fetchFailureCount) },
  );

  const report = query.data;
  const available = report?.sourceAvailable === true;
  const rows = report?.countries ?? [];

  const valueByCode = useMemo(() => {
    const map = new Map<string, number>();
    for (const row of rows) {
      if (!row.countryCode) continue;
      map.set(row.countryCode.toUpperCase(), Number(row[metric]) || 0);
    }
    return map;
  }, [rows, metric]);

  const maxValue = useMemo(() => Math.max(1, ...Array.from(valueByCode.values())), [valueByCode]);

  const totals = useMemo(() => {
    let mapped = 0;
    let countries = 0;
    const perRegion: Record<WorldRegion, number> = { Africa: 0, Americas: 0, Asia: 0, Europe: 0, Oceania: 0, Other: 0 };
    for (const row of rows) {
      const value = Number(row[metric]) || 0;
      if (value <= 0) continue;
      mapped += value;
      countries += 1;
      const code = (row.countryCode ?? "").toUpperCase();
      const region = COUNTRY_BY_CODE.get(code)?.region ?? "Other";
      perRegion[region] += value;
    }
    return { mapped, countries, perRegion };
  }, [rows, metric]);

  const ranked = useMemo(
    () =>
      rows
        .map((row) => ({
          code: (row.countryCode ?? "").toUpperCase(),
          raw: row.countryCode,
          value: Number(row[metric]) || 0,
          visits: row.visits,
          uniqueVisitors: row.uniqueVisitors,
          logins: row.logins,
          signups: row.signups,
        }))
        .filter((row) => row.value > 0)
        .sort((a, b) => b.value - a.value),
    [rows, metric],
  );

  const topRegions = useMemo(
    () =>
      REGION_ORDER.map((region) => ({ region, value: totals.perRegion[region] }))
        .filter((entry) => entry.value > 0)
        .sort((a, b) => b.value - a.value),
    [totals.perRegion],
  );

  const maxRegion = Math.max(1, ...topRegions.map((entry) => entry.value));
  const totalMapped = Math.max(1, totals.mapped);
  const activeMetric = METRICS.find((entry) => entry.key === metric) ?? METRICS[0];

  const hovered = hover ? COUNTRY_BY_CODE.get(hover.code) ?? null : null;
  const hoverValue = hover ? valueByCode.get(hover.code) ?? 0 : 0;

  const selectedInfo = selected
    ? {
        code: selected,
        geo: COUNTRY_BY_CODE.get(selected) ?? null,
        value: valueByCode.get(selected) ?? 0,
      }
    : null;

  const legendGradient = `linear-gradient(90deg, ${heatColor(0)} 0%, ${heatColor(0.25)} 25%, ${heatColor(0.5)} 50%, ${heatColor(0.75)} 75%, ${heatColor(1)} 100%)`;

  const handleMove = (event: { clientX: number; clientY: number }, code: string) => {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect) return;
    setHover({ code, x: event.clientX - rect.left, y: event.clientY - rect.top });
  };

  return (
    <section className="admin-global-map" ref={containerRef}>
      <header className="admin-global-map-head">
        <div>
          <span className="admin-ops-kicker"><Globe2 size={14} /> {compact ? "Global reach" : "Global customer geography"}</span>
          {compact ? <h2>Where your customers are</h2> : <h1>Global customer map</h1>}
          <p>
            Every country in the world, shaded by {activeMetric.label.toLowerCase()} over the last {days} days. Hover or tap a
            country for its figures, and rank the regions carrying the most traffic.
          </p>
        </div>
        <div className="admin-global-map-controls">
          <div className="admin-global-map-toggle" role="group" aria-label="Traffic metric">
            {METRICS.map((entry) => (
              <button
                key={entry.key}
                type="button"
                className={entry.key === metric ? "is-active" : ""}
                aria-pressed={entry.key === metric}
                onClick={() => setMetric(entry.key)}
              >
                <entry.icon size={13} /> {entry.label}
              </button>
            ))}
          </div>
          <div className="admin-global-map-toggle" role="group" aria-label="Reporting window">
            {RANGE_OPTIONS.map((option) => (
              <button
                key={option}
                type="button"
                className={option === days ? "is-active" : ""}
                aria-pressed={option === days}
                onClick={() => setDays(option)}
              >
                {option}d
              </button>
            ))}
          </div>
          <button className="admin-ops-button" type="button" onClick={() => void query.refetch()} disabled={query.isFetching}>
            <RefreshCw size={14} /> Refresh
          </button>
        </div>
      </header>

      {query.isLoading ? (
        <div className="admin-ops-empty"><Activity size={18} />Loading global customer map…</div>
      ) : query.isError ? (
        <div className="admin-ops-empty error" role="status">The global customer map could not be loaded. Refresh after verifying the database-backed service.</div>
      ) : !available ? (
        <div className="admin-ops-empty error" role="status">Geographic analytics storage is not available on this host yet. Countries will appear on the map once the analytics schema has been installed.</div>
      ) : (
        <>
          <div className="admin-global-map-stats">
            <div><span>Mapped {activeMetric.label.toLowerCase()}</span><strong>{format(totals.mapped)}</strong><small>In the last {days} days · UTC</small></div>
            <div><span>Countries reporting</span><strong>{totals.countries}</strong><small>Distinct origin countries</small></div>
            <div><span>Top region</span><strong>{topRegions[0]?.region ?? "—"}</strong><small>{topRegions[0] ? `${format(topRegions[0].value)} ${activeMetric.label.toLowerCase()}` : "No region data yet"}</small></div>
            <div><span>Top country</span><strong>{ranked[0] ? friendlyName(ranked[0].code, ranked[0].raw ? COUNTRY_BY_CODE.get(ranked[0].code)?.name : undefined) : "—"}</strong><small>{ranked[0] ? `${format(ranked[0].value)} ${activeMetric.label.toLowerCase()}` : "No country data yet"}</small></div>
          </div>

          <div className="admin-global-map-layout">
            <div className="admin-global-map-canvas">
              <svg
                viewBox={`0 0 ${MAP_W} ${MAP_H}`}
                role="img"
                aria-label={`World map shaded by ${activeMetric.label.toLowerCase()} per country`}
                onMouseLeave={() => setHover(null)}
              >
                <defs>
                  <linearGradient id="admin-map-ocean" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#0a1526" />
                    <stop offset="100%" stopColor="#0d1b30" />
                  </linearGradient>
                </defs>
                <rect x="0" y="0" width={MAP_W} height={MAP_H} fill="url(#admin-map-ocean)" />
                {[0, 1, 2, 3, 4].map((line) => {
                  const y = (MAP_H / 4) * line;
                  return <line key={`lat-${line}`} x1="0" y1={y} x2={MAP_W} y2={y} stroke="rgba(148,163,184,0.08)" strokeWidth="1" />;
                })}
                {[1, 2, 3, 4, 5, 6, 7].map((line) => {
                  const x = (MAP_W / 8) * line;
                  return <line key={`lon-${line}`} x1={x} y1="0" x2={x} y2={MAP_H} stroke="rgba(148,163,184,0.08)" strokeWidth="1" />;
                })}
                {COUNTRY_PATHS.map((country) => {
                  const value = valueByCode.get(country.code) ?? 0;
                  const ratio = value > 0 ? Math.sqrt(value / maxValue) : 0;
                  const isSelected = selected === country.code;
                  const fill = value > 0 ? heatColor(ratio) : ZERO_FILL;
                  return (
                    <path
                      key={country.code}
                      d={country.d}
                      fill={fill}
                      stroke={isSelected ? "#f8fafc" : ZERO_STROKE}
                      strokeWidth={isSelected ? 1.4 : 0.5}
                      style={{ cursor: "pointer", transition: "fill 160ms ease" }}
                      onMouseMove={(event) => handleMove(event, country.code)}
                      onClick={() => setSelected((current) => (current === country.code ? null : country.code))}
                    >
                      <title>{`${country.name}: ${format(value)} ${activeMetric.label.toLowerCase()}`}</title>
                    </path>
                  );
                })}
              </svg>

              {hover && (
                <div className="admin-global-map-tooltip" style={{ left: hover.x, top: hover.y }} role="presentation">
                  <strong>{hovered?.name ?? friendlyName(hover.code)}</strong>
                  <small>{hovered?.region ?? "Unresolved region"} · {hover.code || "no code"}</small>
                  <span>{format(hoverValue)} {activeMetric.label.toLowerCase()}</span>
                  <i>{hoverValue > 0 ? `${Math.round((hoverValue / totalMapped) * 100)}% of mapped traffic` : "No recorded traffic"}</i>
                </div>
              )}

              <div className="admin-global-map-legend">
                <span>0</span>
                <i style={{ background: legendGradient }} />
                <span>{format(maxValue)}</span>
              </div>

              {selectedInfo && (
                <div className="admin-global-map-selection">
                  <MapPin size={14} />
                  <div>
                    <strong>{selectedInfo.geo?.name ?? friendlyName(selectedInfo.code)}</strong>
                    <small>{selectedInfo.geo?.region ?? "Unresolved region"} · {selectedInfo.code || "no code"}</small>
                  </div>
                  <span>{format(selectedInfo.value)} {activeMetric.label.toLowerCase()}</span>
                </div>
              )}
            </div>

            <aside className="admin-global-map-side">
              <div className="admin-global-map-side-head">
                <h3>Traffic by region</h3>
                <span>Which region has more traffic</span>
              </div>
              {topRegions.length ? (
                <ul className="admin-global-map-regions">
                  {topRegions.map((entry) => (
                    <li key={entry.region}>
                      <div>
                        <span className="admin-global-map-dot" style={{ background: REGION_TONE[entry.region] }} />
                        <strong>{entry.region}</strong>
                        <small>{Math.round((entry.value / totalMapped) * 100)}%</small>
                      </div>
                      <div className="admin-global-map-bar"><i style={{ width: `${Math.round((entry.value / maxRegion) * 100)}%`, background: REGION_TONE[entry.region] }} /></div>
                      <span>{format(entry.value)}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <div className="admin-ops-empty compact">No regional traffic recorded in this window yet.</div>
              )}
            </aside>
          </div>

          {!compact && (
            <div className="admin-ops-panel" aria-label="Top countries by traffic">
              <div className="admin-ops-panel-head">
                <div><span className="admin-ops-kicker">Ranking</span><h2>Top countries by {activeMetric.label.toLowerCase()}</h2></div>
                <span className="admin-ops-subtle">{ranked.length} reporting</span>
              </div>
              <div className="admin-ops-table-wrap" role="region" tabIndex={0} aria-label="Countries ranked by traffic">
                <table className="admin-ops-table">
                  <thead>
                    <tr><th>#</th><th>Country</th><th>Region</th><th>{activeMetric.label}</th><th>Share</th><th>Visits</th><th>Visitors</th><th>Logins</th><th>Sign-ups</th></tr>
                  </thead>
                  <tbody>
                    {ranked.map((row, index) => (
                      <tr key={row.code || `row-${index}`} onClick={() => setSelected((current) => (current === row.code ? null : row.code))} style={{ cursor: "pointer" }}>
                        <td>{index + 1}</td>
                        <td><strong>{friendlyName(row.code, COUNTRY_BY_CODE.get(row.code)?.name)}</strong><small>{row.raw ?? "Unresolved"}</small></td>
                        <td>{COUNTRY_BY_CODE.get(row.code)?.region ?? "Other"}</td>
                        <td>{format(row.value)}</td>
                        <td>{Math.round((row.value / totalMapped) * 100)}%</td>
                        <td>{format(row.visits)}</td>
                        <td>{format(row.uniqueVisitors)}</td>
                        <td>{format(row.logins)}</td>
                        <td>{format(row.signups)}</td>
                      </tr>
                    ))}
                    {!ranked.length && <tr><td colSpan={9} className="admin-ops-table-empty">No country traffic has been recorded in this window.</td></tr>}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          <div className="admin-ops-note">
            <Globe2 size={16} />
            <span>
              <strong>How this is measured</strong> Countries are resolved from trusted edge/CDN headers and fall back to the
              browser language region; "Unknown" is shown when neither is available. The heat shading scales to the busiest
              country in the selected window, and every figure uses UTC calendar days. The map draws the full Natural Earth
              world outline, so every country is always visible — unshaded countries simply had no recorded traffic.
            </span>
          </div>
        </>
      )}
    </section>
  );
}
