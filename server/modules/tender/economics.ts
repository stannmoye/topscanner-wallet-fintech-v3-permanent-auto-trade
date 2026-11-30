import Decimal from "decimal.js";
import { proportionalMinorAmount } from "../../../shared/money";

/**
 * Tender Bid — contract-value inclusion range and qualification-amount bounds.
 *
 * These are the owner-locked figures from `docs/TENDER_BID_SPECIFICATION.md` §2
 * and §7. The percentage itself is never hard-coded: it is supplied by the
 * administrator (basis points) and this module only applies it and clamps the
 * result. All amounts are integer USD minor units.
 */
export const TENDER_CONTRACT_INCLUSION_MIN_USD_MINOR = 100_000 * 100;
export const TENDER_CONTRACT_INCLUSION_MAX_USD_MINOR = 250_000_000 * 100;

export const TENDER_QUALIFICATION_FLOOR_USD_MINOR = 1_000 * 100;
export const TENDER_QUALIFICATION_CEILING_USD_MINOR = 600_000 * 100;

/** Whole basis points: a configured percentage of the contract value. */
export const TENDER_QUALIFICATION_PCT_BPS_MAX = 10_000;

/**
 * Auto-assignment percentage band, in parts per million so both ends are exact
 * integers: the Auto Wizard never auto-assigns a qualification amount below
 * `670` ppm (0.067%) or above `2600` ppm (0.26%) of the contract value.
 */
export const TENDER_QUALIFICATION_PCT_MIN_PPM = 670;
export const TENDER_QUALIFICATION_PCT_MAX_PPM = 2600;

/**
 * Below this contract value ($1,000,000) the auto-assigned percentage rests at
 * the band minimum; above it the percentage ramps from the minimum to the
 * maximum across the administrator's configured contract range, so the amount
 * rises from low to high as the contract grows.
 */
export const TENDER_QUALIFICATION_PCT_RAMP_MIN_USD_MINOR = 1_000_000 * 100;

const PPM_DENOMINATOR = 1_000_000;

/** `floor(value × numerator / denominator)` without overflowing the safe-integer range. */
function mulDivFloor(value: number, numerator: number, denominator: number): number {
  return new Decimal(value).times(numerator).div(denominator).toDecimalPlaces(0, Decimal.ROUND_DOWN).toNumber();
}

/** `ceil(value × numerator / denominator)` without overflowing the safe-integer range. */
function mulDivCeil(value: number, numerator: number, denominator: number): number {
  return new Decimal(value).times(numerator).div(denominator).toDecimalPlaces(0, Decimal.ROUND_UP).toNumber();
}

/**
 * Whether a known USD contract value falls inside the owner-locked inclusion
 * range. Returns `null` when the value is unknown, so callers can distinguish
 * "outside the range" from "no USD value yet" — an unknown value is never
 * treated as out of range (the tender is kept, it simply cannot be filtered).
 */
export function isContractValueInInclusionRange(contractUsdMinor: number | null | undefined): boolean | null {
  if (contractUsdMinor == null || !Number.isSafeInteger(contractUsdMinor)) return null;
  return contractUsdMinor >= TENDER_CONTRACT_INCLUSION_MIN_USD_MINOR
    && contractUsdMinor <= TENDER_CONTRACT_INCLUSION_MAX_USD_MINOR;
}

/**
 * Compute the qualification amount as the administrator-configured percentage of
 * the USD contract value, clamped to the owner-locked $1,000–$600,000 band.
 * Returns `null` when the contract value or percentage is missing or malformed —
 * fail closed, never a guessed amount.
 */
export function computeQualificationAmountUsdMinor(
  contractUsdMinor: number | null | undefined,
  qualificationPctBps: number | null | undefined,
): number | null {
  if (contractUsdMinor == null || !Number.isSafeInteger(contractUsdMinor) || contractUsdMinor <= 0) return null;
  if (qualificationPctBps == null || !Number.isInteger(qualificationPctBps) || qualificationPctBps <= 0) return null;
  if (qualificationPctBps > TENDER_QUALIFICATION_PCT_BPS_MAX) return null;
  const proportional = proportionalMinorAmount(contractUsdMinor, qualificationPctBps, TENDER_QUALIFICATION_PCT_BPS_MAX);
  return Math.min(TENDER_QUALIFICATION_CEILING_USD_MINOR, Math.max(TENDER_QUALIFICATION_FLOOR_USD_MINOR, proportional));
}

/** An inclusive USD-minor amount window the Auto Wizard may draw an auto-assigned qualification amount from. */
export type TenderQualificationAutoWindow = { minUsdMinor: number; maxUsdMinor: number };

/**
 * The inclusive window the Auto Wizard draws an auto-assigned qualification
 * amount from, given a known contract value. It is the intersection of:
 *
 * - the owner-locked percentage band (0.067% – 0.26% of the contract value), and
 * - the administrator's configured qualification range, itself clamped to the
 *   owner-locked $1,000 – $600,000 floor/ceiling.
 *
 * The band's centre ramps from its minimum (for a contract at or below
 * `$1,000,000`) to its maximum at `rampTopUsdMinor` — the administrator's
 * contract maximum — so a missing qualification amount rises from low to high
 * as the contract value grows.
 *
 * Where the two rules cannot both hold — a small contract whose 0.26% is below
 * the $1,000 floor — the finance rule is that the **floor wins**: the window
 * collapses to the $1,000 floor, so the amount is never below it. (Symmetrically,
 * a contract so large that 0.067% of it exceeds the $600,000 ceiling collapses to
 * the ceiling.) Returns `null` when the contract value is unknown or invalid, so
 * the caller can fall back to the plain configured range rather than guess.
 */
export function tenderQualificationAutoWindowUsdMinor(
  contractUsdMinor: number | null | undefined,
  qualificationMinUsdMinor: number,
  qualificationMaxUsdMinor: number,
  rampTopUsdMinor: number,
): TenderQualificationAutoWindow | null {
  if (contractUsdMinor == null || !Number.isSafeInteger(contractUsdMinor) || contractUsdMinor <= 0) return null;

  const rangeLo = Math.max(qualificationMinUsdMinor, TENDER_QUALIFICATION_FLOOR_USD_MINOR);
  const rangeHi = Math.min(qualificationMaxUsdMinor, TENDER_QUALIFICATION_CEILING_USD_MINOR);
  const lo = rangeLo <= rangeHi ? rangeLo : TENDER_QUALIFICATION_FLOOR_USD_MINOR;
  const hi = rangeLo <= rangeHi ? rangeHi : TENDER_QUALIFICATION_CEILING_USD_MINOR;

  const bandLo = mulDivCeil(contractUsdMinor, TENDER_QUALIFICATION_PCT_MIN_PPM, PPM_DENOMINATOR);
  const bandHi = mulDivFloor(contractUsdMinor, TENDER_QUALIFICATION_PCT_MAX_PPM, PPM_DENOMINATOR);

  // The band's ceiling sits below the floor (a small contract): the floor wins.
  if (bandHi < lo) return { minUsdMinor: lo, maxUsdMinor: lo };
  // The band's floor sits above the ceiling (a huge contract): the ceiling wins.
  if (bandLo > hi) return { minUsdMinor: hi, maxUsdMinor: hi };

  const windowLo = Math.max(bandLo, lo);
  const windowHi = Math.min(bandHi, hi);

  // Ramp the band centre from its minimum to its maximum across the contract range.
  const span = Math.max(1, rampTopUsdMinor - TENDER_QUALIFICATION_PCT_RAMP_MIN_USD_MINOR);
  const progress = Math.min(1, Math.max(0, (contractUsdMinor - TENDER_QUALIFICATION_PCT_RAMP_MIN_USD_MINOR) / span));
  const targetPct = TENDER_QUALIFICATION_PCT_MIN_PPM + (TENDER_QUALIFICATION_PCT_MAX_PPM - TENDER_QUALIFICATION_PCT_MIN_PPM) * progress;
  const target = Math.min(windowHi, Math.max(windowLo, mulDivFloor(contractUsdMinor, Math.round(targetPct), PPM_DENOMINATOR)));

  // Spread the draw a quarter of the window either side of the ramp target, so
  // thousands of tenders stay varied while the amount always tracks the contract.
  const spread = Math.floor((windowHi - windowLo) * 0.25);
  return {
    minUsdMinor: Math.max(windowLo, target - spread),
    maxUsdMinor: Math.min(windowHi, target + spread),
  };
}
