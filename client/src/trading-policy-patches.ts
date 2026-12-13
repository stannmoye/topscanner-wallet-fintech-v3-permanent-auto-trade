export type NamedPolicyRow = { packageName: string };

/**
 * Fields owned by the per-tier policy editor. Global masters and lifecycle
 * switches intentionally do not belong in this payload.
 */
export const TRADING_TIER_POLICY_PATCH_KEYS = [
  "minimumTradeUnits", "maximumTradeUnits",
  "minHourlyTarget", "normalHourlyTarget", "marketInfluenceBps", "maxBurstSize",
  "schedulingPeriod", "minIntervalSeconds", "maxIntervalSeconds",
  "completionDisplaySeconds", "postCompletionIntervalSeconds",
  "maxTradeAttemptsPerDay",
  "tradeRetryDelaySeconds", "maxSuccessfulTradesPerDay", "maxConcurrentActiveTrades",
  "minSettlementDelaySeconds", "maxSettlementDelaySeconds", "minimumRewardBps",
  "maxDailyRewardMinor", "maxRewardPerTradeMinor", "badgeLabel", "badgeStyle",
  "minimumPayoutRateBps", "maximumPayoutRateBps", "minimumTradeDurationSeconds",
  "maximumTradeDurationSeconds", "companyRotationCountryNames", "companyRotationRepeatPolicy",
  "closePolicy",
] as const;

/**
 * Build field-scoped policy updates from the last server snapshot.
 *
 * Only fields the administrator actually changed are sent. The database then
 * merges those fields against its row-locked current value, so another admin's
 * unrelated update is not overwritten by a stale browser snapshot.
 */
export function buildChangedPolicyPatches<T extends NamedPolicyRow>(
  baseline: readonly T[],
  current: readonly T[],
  allowedKeys: readonly string[] = [],
): Array<Partial<T> & Pick<T, "packageName">> {
  const baselineByName = new Map(baseline.map((row) => [row.packageName, row]));
  return current.flatMap((row) => {
    const previous = baselineByName.get(row.packageName);
    if (!previous) {
      throw new Error(`Cannot patch Trading policy "${row.packageName}" without a loaded baseline`);
    }
    const before = previous as unknown as Record<string, unknown>;
    const after = row as unknown as Record<string, unknown>;
    const patch: Record<string, unknown> = { packageName: row.packageName };
    for (const key of Object.keys(after)) {
      if (key === "packageName") continue;
      if (allowedKeys.length > 0 && !allowedKeys.includes(key)) {
        if (!Object.is(before[key], after[key])) {
          throw new Error(`Field "${key}" is not owned by the per-tier Trading policy editor`);
        }
        continue;
      }
      if (!Object.is(before[key], after[key])) patch[key] = after[key];
    }
    return Object.keys(patch).length > 1
      ? [patch as Partial<T> & Pick<T, "packageName">]
      : [];
  });
}

/**
 * Split the changed tier patches so each tier follows what was typed.
 *
 * Only the tiers the administrator actually changed are partitioned. A valid
 * tier edit is never blocked by an unrelated invalid tier (whether or not that
 * tier was changed), because the invalid tiers are reported separately instead
 * of stopping the whole save. The database still merges each savable patch
 * against its own row-locked current value.
 */
export function selectSavablePolicyPatches<T extends NamedPolicyRow>(
  patches: ReadonlyArray<Partial<T> & Pick<T, "packageName">>,
  invalidPackageNames: Iterable<string>,
): { savable: Array<Partial<T> & Pick<T, "packageName">>; skipped: string[] } {
  const invalid = new Set(invalidPackageNames);
  const savable: Array<Partial<T> & Pick<T, "packageName">> = [];
  const skipped: string[] = [];
  for (const patch of patches) {
    if (invalid.has(patch.packageName)) skipped.push(patch.packageName);
    else savable.push(patch);
  }
  return { savable, skipped };
}
