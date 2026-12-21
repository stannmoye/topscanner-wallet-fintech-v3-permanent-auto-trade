/**
 * Persisted customer wallet movement (debit / credit) for the balance ribbon.
 *
 * A trade debit must survive a page refresh and stay visible until the matching
 * credit arrives; the credit then stays for a short window before it clears.
 * The state is kept in localStorage so a refresh does not lose an in-flight
 * debit, and each transition is expressed as a pure function so it is testable.
 */

export type WalletMovementKind = "debit" | "credit";

export interface WalletMovement {
  kind: WalletMovementKind;
  amountMinor: number;
  /** Epoch ms of the last update that produced this movement. */
  updatedAt: number;
  /** Epoch ms after which a credit stops showing. Debits never expire. */
  expiresAt?: number;
}

export type WalletMovements = Record<string, WalletMovement>;

/** How long a credit stays visible after it lands. */
export const WALLET_MOVEMENT_CREDIT_TTL_MS = 10_000;

export const WALLET_MOVEMENT_STORAGE_KEY = "arbitrade:customer-wallet-movement:v1";

function normalizeCurrency(currency: unknown) {
  return String(currency ?? "").trim().toUpperCase();
}

function normalizeAmount(amountMinor: unknown) {
  const value = Number(amountMinor);
  return Number.isFinite(value) ? Math.abs(Math.round(value)) : 0;
}

/**
 * Record a debit for a currency. Debits persist until a credit replaces them,
 * so they survive a page refresh. Returns the same reference when unchanged.
 */
export function applyWalletDebit(
  current: WalletMovements,
  currency: string,
  amountMinor: number,
  now: number,
): WalletMovements {
  const code = normalizeCurrency(currency);
  const amount = normalizeAmount(amountMinor);
  if (!code || amount <= 0) return current;
  const existing = current[code];
  if (existing && existing.kind === "debit" && existing.amountMinor === amount) return current;
  return { ...current, [code]: { kind: "debit", amountMinor: amount, updatedAt: now } };
}

/** Record a credit for a currency; the credit clears after the TTL window. */
export function applyWalletCredit(
  current: WalletMovements,
  currency: string,
  amountMinor: number,
  now: number,
): WalletMovements {
  const code = normalizeCurrency(currency);
  const amount = normalizeAmount(amountMinor);
  if (!code || amount <= 0) return current;
  const existing = current[code];
  if (
    existing &&
    existing.kind === "credit" &&
    existing.amountMinor === amount &&
    existing.expiresAt !== undefined
  ) {
    return current;
  }
  return {
    ...current,
    [code]: {
      kind: "credit",
      amountMinor: amount,
      updatedAt: now,
      expiresAt: now + WALLET_MOVEMENT_CREDIT_TTL_MS,
    },
  };
}

/** Apply a signed available-balance delta: negative is a debit, positive a credit. */
export function applyWalletDelta(
  current: WalletMovements,
  currency: string,
  deltaMinor: number,
  now: number,
): WalletMovements {
  const delta = Number(deltaMinor);
  if (!Number.isFinite(delta) || delta === 0) return current;
  return delta < 0
    ? applyWalletDebit(current, currency, delta, now)
    : applyWalletCredit(current, currency, delta, now);
}

/** Drop expired credits. Returns the same reference when nothing changed. */
export function pruneWalletMovements(current: WalletMovements, now: number): WalletMovements {
  let changed = false;
  const next: WalletMovements = {};
  for (const [currency, movement] of Object.entries(current)) {
    if (typeof movement?.expiresAt === "number" && movement.expiresAt <= now) {
      changed = true;
      continue;
    }
    next[currency] = movement;
  }
  return changed ? next : current;
}

/** Parse a persisted map, discarding anything malformed. */
export function parseWalletMovements(raw: string | null | undefined): WalletMovements {
  if (!raw) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return {};
  }
  if (!parsed || typeof parsed !== "object") return {};
  const out: WalletMovements = {};
  for (const [currency, value] of Object.entries(parsed as Record<string, unknown>)) {
    const code = normalizeCurrency(currency);
    const entry = value as Partial<WalletMovement> | null;
    const amount = normalizeAmount(entry?.amountMinor);
    if (!code || (entry?.kind !== "debit" && entry?.kind !== "credit") || amount <= 0) continue;
    const movement: WalletMovement = {
      kind: entry.kind,
      amountMinor: amount,
      updatedAt: Number(entry?.updatedAt) || 0,
    };
    if (entry.kind === "credit" && typeof entry?.expiresAt === "number") {
      movement.expiresAt = entry.expiresAt;
    }
    out[code] = movement;
  }
  return out;
}

export function serializeWalletMovements(current: WalletMovements): string {
  return JSON.stringify(current);
}
