export type TradingQuotaWindowPeriod = "rolling_24h" | "calendar_day";

/**
 * Resolve the current administrator-configured daily entitlement for an active
 * subscription. The live package value takes precedence over the historical
 * assignment snapshot, which is only a fallback for legacy reads where the
 * current package value is unavailable.
 */
export function resolveCurrentPackageEntitlementQuota(termsSnapshot: unknown, currentPackageQuota: unknown): number {
  const liveQuota = Number(currentPackageQuota);
  if (currentPackageQuota !== null && currentPackageQuota !== undefined && currentPackageQuota !== "" &&
      Number.isSafeInteger(liveQuota) && liveQuota >= 0) return liveQuota;
  let snapshot = termsSnapshot;
  if (typeof snapshot === "string") {
    try { snapshot = JSON.parse(snapshot); } catch { snapshot = null; }
  }
  const savedQuota = snapshot && typeof snapshot === "object" && !Array.isArray(snapshot)
    ? (snapshot as Record<string, unknown>).opportunitiesPerDay : undefined;
  const legacyQuota = Number(savedQuota);
  return Number.isSafeInteger(legacyQuota) && legacyQuota >= 0 ? legacyQuota : 0;
}

/**
 * Resolve the current administrator-configured entitlement duration (calendar
 * months) for an active subscription. Like the daily quota, the live package
 * value takes precedence over the historical assignment snapshot so an
 * administrator's duration edit is reflected on the customer portal; the
 * snapshot is only a fallback for legacy reads where the current package value
 * is unavailable. Returns 0 when neither value is a valid positive month count.
 */
export function resolveCurrentPackageDurationMonths(termsSnapshot: unknown, currentPackageDurationMonths: unknown): number {
  const liveMonths = Number(currentPackageDurationMonths);
  if (currentPackageDurationMonths !== null && currentPackageDurationMonths !== undefined && currentPackageDurationMonths !== "" &&
      Number.isSafeInteger(liveMonths) && liveMonths >= 1) return liveMonths;
  let snapshot = termsSnapshot;
  if (typeof snapshot === "string") {
    try { snapshot = JSON.parse(snapshot); } catch { snapshot = null; }
  }
  const savedMonths = snapshot && typeof snapshot === "object" && !Array.isArray(snapshot)
    ? (snapshot as Record<string, unknown>).durationMonths : undefined;
  const legacyMonths = Number(savedMonths);
  return Number.isSafeInteger(legacyMonths) && legacyMonths >= 1 ? legacyMonths : 0;
}

/**
 * Apply operational delivery limits to the current administrator-configured
 * package entitlement. These independent limits may reduce, never increase it.
 */
export function calculateEffectiveEntitlementQuota(input: {
  savedEntitlementQuota: number;
  policyDailyCap?: number | null;
  packagePopupCap?: number | null;
  dailyTargetCap?: number | null;
}): number {
  const savedQuota = input.savedEntitlementQuota;
  if (!Number.isSafeInteger(savedQuota) || savedQuota <= 0) return 0;
  const caps = [input.policyDailyCap, input.packagePopupCap, input.dailyTargetCap]
    .map(value => Number.isFinite(Number(value)) ? Math.max(0, Math.trunc(Number(value))) : 0)
    .filter(value => value > 0);
  return caps.reduce((quota, cap) => Math.min(quota, cap), savedQuota);
}

/**
 * Offset (in minutes) of the given time zone from UTC at the supplied instant.
 * Returns NaN for an unknown zone so callers can fail back to UTC boundaries.
 */
function timeZoneOffsetMinutes(date: Date, timeZone: string): number {
  try {
    const parts = new Intl.DateTimeFormat("en-US", { timeZone, timeZoneName: "longOffset" }).formatToParts(date);
    const value = parts.find(part => part.type === "timeZoneName")?.value ?? "GMT";
    const match = value.match(/GMT([+-])(\d{1,2})(?::(\d{2}))?/);
    if (!match) return 0;
    const minutes = Number(match[2]) * 60 + Number(match[3] ?? 0);
    return (match[1] === "-" ? -1 : 1) * minutes;
  } catch {
    return Number.NaN;
  }
}

/** Calendar date (year, zero-based month, day) of an instant in the given zone. */
function zonedDateParts(date: Date, timeZone: string): { year: number; monthIndex: number; day: number } | null {
  try {
    const parts = new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(date);
    const map: Record<string, string> = {};
    for (const part of parts) map[part.type] = part.value;
    const year = Number(map.year);
    const monthIndex = Number(map.month) - 1;
    const day = Number(map.day);
    if (![year, monthIndex, day].every(Number.isFinite)) return null;
    return { year, monthIndex, day };
  } catch {
    return null;
  }
}

/**
 * UTC instant of local midnight for a calendar date in the given time zone.
 * The offset is recalculated against the candidate so DST transitions at
 * midnight resolve to the correct wall-clock boundary.
 */
function localMidnightUtc(year: number, monthIndex: number, day: number, timeZone: string): Date {
  const naive = Date.UTC(year, monthIndex, day);
  let candidate = new Date(naive);
  for (let i = 0; i < 3; i++) {
    const offset = timeZoneOffsetMinutes(candidate, timeZone);
    if (!Number.isFinite(offset)) return candidate;
    const adjusted = new Date(naive - offset * 60_000);
    if (adjusted.getTime() === candidate.getTime()) return candidate;
    candidate = adjusted;
  }
  return candidate;
}

/**
 * Resolve the active delivery quota window. `calendar_day` resets at the
 * customer's local midnight when a time zone is supplied and is otherwise the
 * UTC calendar day; `rolling_24h` is always a trailing 24 hours from `now`.
 */
export function resolveTradingQuotaWindow(now: Date, period: TradingQuotaWindowPeriod, timeZone?: string | null) {
  const end = new Date(now.getTime());
  if (period === "rolling_24h") {
    return { start: new Date(now.getTime() - 24 * 60 * 60 * 1000), end };
  }
  const zone = typeof timeZone === "string" && timeZone.trim() ? timeZone.trim() : null;
  if (zone) {
    const parts = zonedDateParts(now, zone);
    if (parts) {
      const start = localMidnightUtc(parts.year, parts.monthIndex, parts.day, zone);
      const next = new Date(Date.UTC(parts.year, parts.monthIndex, parts.day + 1));
      const nextEnd = localMidnightUtc(next.getUTCFullYear(), next.getUTCMonth(), next.getUTCDate(), zone);
      if (nextEnd.getTime() > start.getTime()) return { start, end: nextEnd };
    }
  }
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  return { start, end: new Date(start.getTime() + 24 * 60 * 60 * 1000) };
}

/**
 * Local calendar-day key (YYYY-MM-DD) for the given instant and time zone. Used
 * for durable audit labels so a record's day matches the customer's local day.
 */
export function resolveTradingQuotaDayKey(now: Date, timeZone?: string | null): string {
  const zone = typeof timeZone === "string" && timeZone.trim() ? timeZone.trim() : null;
  if (zone) {
    const parts = zonedDateParts(now, zone);
    if (parts) {
      const month = String(parts.monthIndex + 1).padStart(2, "0");
      const day = String(parts.day).padStart(2, "0");
      return `${parts.year}-${month}-${day}`;
    }
  }
  return now.toISOString().slice(0, 10);
}

export function countConsumedDeliveryOffers(
  rows: readonly { offerId: number | string; status?: string | null }[],
): number {
  const consumed = new Set<number>();
  for (const row of rows) {
    if (String(row.status || "delivered").toLowerCase() === "failed") continue;
    const offerId = Number(row.offerId);
    if (Number.isSafeInteger(offerId) && offerId > 0) consumed.add(offerId);
  }
  return consumed.size;
}

export function countActiveVisiblePopupEvents(
  rows: readonly {
    eventStatus?: string | null;
    deliveryStatus?: string | null;
    offerStatus?: string | null;
    opensAt?: Date | string | null;
    closesAt?: Date | string | null;
    expiredAt?: Date | string | null;
  }[],
  now: Date,
): number {
  const nowMs = now.getTime();
  if (!Number.isFinite(nowMs)) throw new RangeError("Visible popup capacity requires a valid reference time");

  const timestamp = (value: Date | string | null | undefined) =>
    value instanceof Date ? value.getTime() : typeof value === "string" ? new Date(value).getTime() : Number.NaN;

  return rows.filter(row => {
    const eventStatus = String(row.eventStatus || "").toUpperCase();
    const deliveryStatus = String(row.deliveryStatus || "pending").toLowerCase();
    const opensAtMs = timestamp(row.opensAt);
    const closesAtMs = timestamp(row.closesAt);
    return ["DELIVERED", "NOTICED", "OPENED"].includes(eventStatus) &&
      ["pending", "delivered", "received", "rendered"].includes(deliveryStatus) &&
      String(row.offerStatus || "").toLowerCase() === "open" &&
      row.expiredAt == null &&
      Number.isFinite(opensAtMs) && opensAtMs <= nowMs &&
      Number.isFinite(closesAtMs) && closesAtMs > nowMs;
  }).length;
}

export function calculateTradingDeliveryCapacity(input: {
  dailyCap: number;
  deliveredOfferCount: number;
  maxVisibleOffers?: number;
  activeVisibleCount: number;
}) {
  const dailyRemaining = Math.max(0, Math.trunc(input.dailyCap) - Math.max(0, Math.trunc(input.deliveredOfferCount)));
  // The package "Daily opportunity entitlement" is the single source of truth for
  // the daily pop-up count, so the visible bound defaults to that same entitlement.
  const visibleCap = input.maxVisibleOffers === undefined ? Math.max(0, Math.trunc(input.dailyCap)) : Math.max(0, Math.trunc(input.maxVisibleOffers));
  const visibleRemaining = Math.max(0, visibleCap - Math.max(0, Math.trunc(input.activeVisibleCount)));
  return {
    dailyRemaining,
    visibleRemaining,
    remainingQuota: Math.min(dailyRemaining, visibleRemaining),
  };
}

export function calculateTierDeliveryCaps(tiers: readonly {
  quota: number;
  policyMaxPopupsPerDay?: number | null;
  packageMaxPopupsPerDay?: number | null;
  dailyPopupTarget?: number | null;
  maxVisibleOffers?: number | null;
}[]) {
  const normalized = tiers.map((tier) => {
    const quota = Math.max(0, Math.trunc(Number(tier.quota) || 0));
    const policyCap = Math.max(0, Math.trunc(Number(tier.policyMaxPopupsPerDay) || 0));
    const packageCap = Math.max(0, Math.trunc(Number(tier.packageMaxPopupsPerDay) || 0));
    const dailyTarget = Math.max(0, Math.trunc(Number(tier.dailyPopupTarget) || 0));
    const visibleCap = Math.max(0, Math.trunc(Number(tier.maxVisibleOffers) || 0));
    const policyDailyCap = policyCap > 0 ? policyCap : quota;
    const tierDailyCap = packageCap > 0 ? Math.min(policyDailyCap, packageCap) : policyDailyCap;
    return {
      quota,
      dailyCap: tierDailyCap,
      dailyTargetCap: dailyTarget > 0 ? Math.min(dailyTarget, quota) : quota,
      visibleCap: visibleCap > 0 ? visibleCap : quota,
    };
  });
  const combinedQuota = normalized.reduce((sum, tier) => sum + tier.quota, 0);
  const adminDailyCap = normalized.reduce((sum, tier) => sum + tier.dailyCap, 0);
  const targetDailyCap = normalized.reduce((sum, tier) => sum + tier.dailyTargetCap, 0);
  const maxVisibleOffers = normalized.reduce((sum, tier) => sum + tier.visibleCap, 0);
  return {
    combinedQuota,
    maxPopupsPerDay: Math.min(combinedQuota, adminDailyCap || combinedQuota, targetDailyCap || combinedQuota),
    maxVisibleOffers: maxVisibleOffers || combinedQuota,
  };
}


/**
 * Resolve a stable server-side delivery deadline from the last durable delivery
 * event. The event ID, customer ID and policy version are the seed, so a worker
 * restart or another application instance reproduces the same interval.
 */
export function resolveTradingDeliverySchedule(input: {
  lastDeliveredAt: Date | null;
  deliveryEventId: number;
  userId: number;
  policyVersion: number;
  minIntervalSeconds: number;
  maxIntervalSeconds: number;
  randomizationEnabled: boolean;
}) {
  if (input.lastDeliveredAt === null) return { intervalSeconds: 0, readyAt: null as Date | null };
  const deliveredAt = input.lastDeliveredAt instanceof Date
    ? input.lastDeliveredAt.getTime()
    : Number.NaN;
  const min = input.minIntervalSeconds;
  const max = input.maxIntervalSeconds;
  if (!Number.isFinite(deliveredAt) ||
      !Number.isSafeInteger(input.deliveryEventId) || input.deliveryEventId <= 0 ||
      !Number.isSafeInteger(input.userId) || input.userId <= 0 ||
      !Number.isSafeInteger(input.policyVersion) || input.policyVersion < 0 ||
      !Number.isSafeInteger(min) || min < 0 ||
      !Number.isSafeInteger(max) || max < min) {
    throw new RangeError("Trading delivery schedule inputs are invalid");
  }

  let intervalSeconds = min;
  if (input.randomizationEnabled && max > min) {
    const seed = `${input.userId}:${input.deliveryEventId}:${input.policyVersion}`;
    let hash = 2166136261;
    for (let index = 0; index < seed.length; index += 1) {
      hash = Math.imul(hash ^ seed.charCodeAt(index), 16777619) >>> 0;
    }
    intervalSeconds = min + (hash % (max - min + 1));
  }

  const readyAt = new Date(deliveredAt + intervalSeconds * 1000);
  if (!Number.isFinite(readyAt.getTime())) {
    throw new RangeError("Trading delivery deadline is outside the supported date range");
  }
  return { intervalSeconds, readyAt };
}


/**
 * Bound the number of eligible popups created in one worker cycle.
 * Burst mode is deliberately capped so a policy cannot flood a customer session.
 */
export function resolveTradingBurstLimit(input: {
  burstEnabled: boolean;
  maxBurstSize: number;
}) {
  if (!input.burstEnabled) return 1;
  if (!Number.isSafeInteger(input.maxBurstSize) || input.maxBurstSize < 1) return 1;
  return Math.min(input.maxBurstSize, 10);
}
