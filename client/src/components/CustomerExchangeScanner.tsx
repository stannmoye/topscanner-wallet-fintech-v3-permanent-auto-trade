import { useEffect, useMemo, useState } from "react";
import { trpc } from "@/lib/trpc";
import { Activity, Antenna, Check, ChevronRight, Radio, ScanLine, ShieldCheck, Signal, Waves } from "lucide-react";
import { visibilityAwareRefetchInterval } from "../visibility-aware-polling";

type ScannerOffer = { venueFrom?: string | null; venueTo?: string | null; exchange?: string | null; symbol?: string | null; popupEligible?: boolean; offerStatus?: string | null };
type ScannerFeed = { offers?: ScannerOffer[]; serverTime?: string | null };

type ScanState = "scanning" | "permitted";

const FALLBACK_NETWORK = [
  "NASDAQ", "NYSE", "LSE", "SSE", "HKEX", "XETRA", "TSX", "ASX",
];

function uniqueNetwork(feed?: ScannerFeed) {
  const fromFeed = (feed?.offers ?? []).flatMap((offer) => [offer.venueFrom, offer.venueTo, offer.exchange])
    .map((value) => String(value ?? "").trim().toUpperCase())
    .filter((value) => value && value !== "INFORMATIONAL");
  return Array.from(new Set([...fromFeed, ...FALLBACK_NETWORK])).slice(0, 10);
}

// Owner-supplied satellite mark for the compact header scanner. A dish broadcasting
// to a receiver: the outward waves travel and the server LEDs pulse (both disabled
// under prefers-reduced-motion, see customer-exchange-scanner.css). Class names are
// namespaced so the generic artwork names (.wave, .server-led) can never collide.
function SatelliteMark() {
  return (
    <svg className="satellite-mark" viewBox="0 0 590 410" xmlns="http://www.w3.org/2000/svg" focusable="false">
      <defs>
        <linearGradient id="satelliteDishFill" x1="0" y1="0" x2="1" y2="1">
          <stop stopColor="#9dc4df" />
          <stop offset="1" stopColor="#294967" />
        </linearGradient>
        <linearGradient id="satelliteServerFill" x1="0" y1="0" x2="0" y2="1">
          <stop stopColor="#405b76" />
          <stop offset="1" stopColor="#172a40" />
        </linearGradient>
      </defs>

      {/* Ground shadow */}
      <ellipse cx="249" cy="401" rx="148" ry="9" fill="#173149" />

      {/* Satellite support */}
      <path d="M200 262 L212 262 L212 298 L200 298Z" fill="#9bb5c8" />
      <path d="M230 217 L250 213 L296 298 L276 298Z" fill="#91aabd" stroke="#b5d0e2" strokeWidth="3" />

      {/* Dish */}
      <path d="M132 156 Q168 83 238 103 L307 124 Q289 216 179 262 Q137 221 132 156Z" fill="url(#satelliteDishFill)" stroke="#a9cce2" strokeWidth="6" />
      <path d="M147 164 Q190 111 280 134" fill="none" stroke="#d3e9f8" strokeWidth="4" />

      {/* Dish arm */}
      <path d="M244 184 L320 101" stroke="#a9c4d9" strokeWidth="7" />
      <circle cx="328" cy="96" r="11" fill="#19c9f5" />

      {/* Animated broadcast waves */}
      <g className="satellite-mark__waves" fill="none" stroke="#18c9f5" strokeWidth="5" strokeLinecap="round">
        <path className="satellite-mark__wave satellite-mark__wave--one" d="M375 59 Q443 104 375 149" />
        <path className="satellite-mark__wave satellite-mark__wave--two" d="M408 33 Q503 104 408 175" />
        <path className="satellite-mark__wave satellite-mark__wave--three" d="M441 9 Q556 104 441 198" />
      </g>

      {/* Server receiver */}
      <rect x="141" y="298" width="215" height="95" rx="15" fill="url(#satelliteServerFill)" stroke="#718da7" strokeWidth="4" />
      <path d="M160 323 H338 M160 363 H338" stroke="#263f59" strokeWidth="4" />

      {/* Server indicators */}
      <g fill="#19c9f5">
        <circle className="satellite-mark__led satellite-mark__led--one" cx="179" cy="343" r="5" />
        <circle className="satellite-mark__led satellite-mark__led--two" cx="203" cy="343" r="5" />
        <circle className="satellite-mark__led satellite-mark__led--three" cx="227" cy="343" r="5" />
      </g>
      <path d="M252 343 H322" stroke="#2481aa" strokeWidth="4" />
    </svg>
  );
}

export function CustomerExchangeScanner({ feed, connectionStatus, compact = false }: { feed?: ScannerFeed; connectionStatus: "connected" | "updating" | "offline"; compact?: boolean }) {
  const network = useMemo(() => uniqueNetwork(feed), [feed]);
  const trades = trpc.customer.trades.useQuery(undefined, { refetchInterval: (query) => visibilityAwareRefetchInterval(5000, query.state.fetchFailureCount), refetchOnWindowFocus: true });
  const [cursor, setCursor] = useState(0);
  const [popupVisible, setPopupVisible] = useState(false);

  useEffect(() => {
    const tick = window.setInterval(() => setCursor((value) => (value + 1) % Math.max(network.length, 1)), 1550);
    return () => window.clearInterval(tick);
  }, [network.length]);

  useEffect(() => {
    const onPopupState = (event: Event) => {
      const detail = (event as CustomEvent<{ visible?: boolean }>).detail;
      setPopupVisible(Boolean(detail?.visible));
    };
    window.addEventListener("arbitrade:customer-popup-state", onPopupState);
    return () => window.removeEventListener("arbitrade:customer-popup-state", onPopupState);
  }, []);

  const eligibleOffers = (feed?.offers ?? []).filter((offer) => offer.popupEligible === true && String(offer.offerStatus ?? "").toLowerCase() === "open");
  const activeTrade = (trades.data ?? []).some((trade: any) => trade.status === "confirmed" || trade.status === "pending");
  // The tower yields completely while the customer is being shown an offer or while
  // that offer's trade is executing. It returns only after the server reports settlement.
  if (popupVisible || activeTrade) return null;
  const state: ScanState = popupVisible || eligibleOffers.length > 0 ? "permitted" : "scanning";
  const currentExchange = network[cursor] ?? "NETWORK";
  const nextExchange = network[(cursor + 1) % Math.max(network.length, 1)] ?? "ROUTE";
  const statusLabel = connectionStatus === "offline" ? "LOCAL REGISTRY" : connectionStatus === "updating" ? "SYNCING" : "NETWORK LINK";

  if (compact) {
    const compactStatus = connectionStatus === "offline" ? "OFFLINE" : state === "permitted" ? "READY" : connectionStatus === "updating" ? "SYNCING" : "SCANNING";
    return (
      <aside className={`customer-exchange-scanner customer-exchange-scanner--${state} customer-exchange-scanner--compact`} aria-label={`Exchange scanner: ${compactStatus.toLowerCase()}, ${eligibleOffers.length} eligible opportunities`}>
        <span className="customer-exchange-scanner__compact-icon" aria-hidden="true"><SatelliteMark /></span>
        <strong className="customer-exchange-scanner__compact-title">SCANNER</strong>
        <span className="customer-exchange-scanner__compact-status"><i aria-hidden="true" />{compactStatus}</span>
        <b className="customer-exchange-scanner__compact-count">{eligibleOffers.length.toString().padStart(2, "0")}</b>
      </aside>
    );
  }
  return (
    <aside className={`customer-exchange-scanner customer-exchange-scanner--${state}`} aria-label="Exchange network scanner">
      <div className="customer-exchange-scanner__scanline" aria-hidden="true" />
      <div className="customer-exchange-scanner__head">
        <div className="customer-exchange-scanner__brand"><span className="customer-exchange-scanner__tower"><Antenna size={17} /><i /><i /><i /></span><span><b>EXCHANGE SCANNER</b><small>{statusLabel} · {network.length} VENUES</small></span></div>
        <span className="customer-exchange-scanner__led" aria-hidden="true" />
      </div>
      <div className="customer-exchange-scanner__visual" aria-hidden="true">
        <div className="customer-exchange-scanner__waves"><span /><span /><span /></div>
        <div className="customer-exchange-scanner__tower-body"><div className="customer-exchange-scanner__tower-core"><Signal size={17} /><b>{state === "permitted" ? "OK" : "SCAN"}</b></div><span /><span /><span /></div>
        <div className="customer-exchange-scanner__beam" />
      </div>
      <div className="customer-exchange-scanner__state"><span className="customer-exchange-scanner__state-icon">{state === "permitted" ? <Check size={13} /> : <ScanLine size={13} />}</span><div><strong>{state === "permitted" ? "PERMITTED" : "SCANNING NETWORK"}</strong><small>{state === "permitted" ? "Opportunity gate is open" : "Checking exchange routes"}</small></div><span className="customer-exchange-scanner__count">{eligibleOffers.length.toString().padStart(2, "0")}</span></div>
      <div className="customer-exchange-scanner__route"><Radio size={12} /><span>{currentExchange}</span><ChevronRight size={12} /><span>{nextExchange}</span><span className="customer-exchange-scanner__route-dot" /></div>
      <div className="customer-exchange-scanner__feed"><span><Waves size={11} /> WAVE LINK ACTIVE</span><span><Activity size={11} /> ROTATING READOUT</span></div>
      <div className="customer-exchange-scanner__note"><ShieldCheck size={11} /> Stored exchange registry animation · no live quote or trade is created here.</div>
    </aside>
  );
}

export default CustomerExchangeScanner;
