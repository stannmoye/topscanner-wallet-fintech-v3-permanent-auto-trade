import { randomInt } from "node:crypto";

export type TradeAmountBounds = {
  minimumTradeMinor: number;
  maximumTradeMinor: number;
};

export type TradeAmountRequest = TradeAmountBounds & {
  offerMinimumMinor: number;
  availableMinor?: number;
  randomIntFn?: (minimum: number, maximumExclusive: number) => number;
};

// Tidy increments the automatic capital is rounded to, largest first. The owner
// asked for pop-up capital to read as clean, "rounded up" numbers (e.g. 1,200 or
// 2,500) rather than an arbitrary value, while still varying between
// opportunities. Minor units carry the currency's scale, so a step of 100 is
// one major unit on a 2-decimal currency.
export const TIDY_TRADE_STEPS = [1_000_000, 500_000, 100_000, 50_000, 10_000, 5_000, 1_000, 500, 100, 50, 25, 10, 5, 2] as const;

/**
 * Chooses the tidy increment a sampled amount is rounded to. We pick the
 * largest tidy step that still leaves at least four distinct amounts inside the
 * fundable range, so a wide range yields round hundreds/thousands while a
 * narrow range falls back to whole minor units (step 1) instead of collapsing
 * to a single value.
 */
export function chooseRoundingStep(minimum: number, maximum: number): number {
  for (const step of TIDY_TRADE_STEPS) {
    const lowestMultiple = Math.ceil(minimum / step);
    const highestMultiple = Math.floor(maximum / step);
    if (highestMultiple - lowestMultiple >= 3) return step;
  }
  return 1;
}

/**
 * Selects a whole-minor-unit amount with a CSPRNG. The browser never supplies
 * the automatic amount, and the result is always inside the effective bounds.
 * The sampled value is snapped to a tidy increment so amounts vary between
 * opportunities but read as round numbers.
 */
export function chooseSecureTradeAmount(input: TradeAmountRequest): number | null {
  const minimum = Math.max(1, Math.ceil(input.minimumTradeMinor), Math.ceil(input.offerMinimumMinor));
  const configuredMaximum = Math.floor(input.maximumTradeMinor);
  const availableMaximum = input.availableMinor === undefined ? configuredMaximum : Math.floor(input.availableMinor);
  const maximum = Math.min(configuredMaximum, availableMaximum);
  if (!Number.isSafeInteger(minimum) || !Number.isSafeInteger(maximum) || minimum > maximum) return null;
  // crypto.randomInt requires a safe exclusive upper bound and a range below 2^48.
  // Fail closed rather than silently biasing or overflowing an unsupported range.
  if (maximum >= Number.MAX_SAFE_INTEGER || maximum - minimum >= 2 ** 48) {
    throw new RangeError("Trade amount range exceeds secure random sampler limits");
  }
  const randomIntFn = input.randomIntFn ?? ((min, maxExclusive) => randomInt(min, maxExclusive));
  // crypto.randomInt avoids Math.random and modulo bias; validate injected samplers too.
  const step = chooseRoundingStep(minimum, maximum);
  let amount: number;
  if (step > 1) {
    const lowestMultiple = Math.ceil(minimum / step) * step;
    const highestMultiple = Math.floor(maximum / step) * step;
    if (lowestMultiple <= highestMultiple) {
      const slotCount = Math.floor((highestMultiple - lowestMultiple) / step) + 1;
      amount = lowestMultiple + randomIntFn(0, slotCount) * step;
    } else {
      amount = randomIntFn(minimum, maximum + 1);
    }
  } else {
    amount = randomIntFn(minimum, maximum + 1);
  }
  if (!Number.isSafeInteger(amount) || amount < minimum || amount > maximum) {
    throw new RangeError("Trade amount random source returned an out-of-range amount");
  }
  return amount;
}

export function assertTradeAmountWithinBounds(amountMinor: number, bounds: TradeAmountBounds, offerMinimumMinor = 1): void {
  if (!Number.isSafeInteger(bounds.minimumTradeMinor) || bounds.minimumTradeMinor < 1
    || !Number.isSafeInteger(bounds.maximumTradeMinor) || bounds.maximumTradeMinor < bounds.minimumTradeMinor
    || !Number.isSafeInteger(offerMinimumMinor) || offerMinimumMinor < 1) {
    throw new RangeError("Trade amount bounds must be valid positive safe integers");
  }
  if (!Number.isSafeInteger(amountMinor) || amountMinor < Math.max(1, bounds.minimumTradeMinor, offerMinimumMinor)) {
    throw new Error(`Trade amount must be at least ${Math.max(1, bounds.minimumTradeMinor, offerMinimumMinor)} minor units for this package`);
  }
  if (amountMinor > bounds.maximumTradeMinor) {
    throw new Error(`Trade amount cannot exceed ${bounds.maximumTradeMinor} minor units for this package`);
  }
}
