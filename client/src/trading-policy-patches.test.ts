import { describe, expect, it } from "vitest";
import { buildChangedPolicyPatches, selectSavablePolicyPatches, TRADING_TIER_POLICY_PATCH_KEYS } from "./trading-policy-patches";

type Policy = {
  packageName: string;
  maxPopupsPerDay: number;
  maxVisibleOffers: number;
  enabled: boolean;
  badgeLabel: string | null;
  minimumRewardBps: number;
};

describe("field-scoped Trading policy patches", () => {
  const baseline: Policy[] = [
    { packageName: "Starter", maxPopupsPerDay: 10, maxVisibleOffers: 2, enabled: true, badgeLabel: null, minimumRewardBps: 100 },
    { packageName: "Pro", maxPopupsPerDay: 50, maxVisibleOffers: 5, enabled: false, badgeLabel: "Pro", minimumRewardBps: 200 },
  ];

  it("sends only the field changed on the selected tier", () => {
    const current = baseline.map((row) => ({ ...row }));
    current[0].maxPopupsPerDay = 12;
    expect(buildChangedPolicyPatches(baseline, current)).toEqual([
      { packageName: "Starter", maxPopupsPerDay: 12 },
    ]);
  });

  it("preserves explicit false, zero and null changes", () => {
    const current = baseline.map((row) => ({ ...row }));
    current[0].enabled = false;
    current[0].minimumRewardBps = 0;
    current[0].badgeLabel = null;
    current[1].badgeLabel = null;
    expect(buildChangedPolicyPatches(baseline, current)).toEqual([
      { packageName: "Starter", enabled: false, minimumRewardBps: 0 },
      { packageName: "Pro", badgeLabel: null },
    ]);
  });

  it("omits unchanged tiers and returns an empty list for no changes", () => {
    expect(buildChangedPolicyPatches(baseline, baseline.map((row) => ({ ...row })))).toEqual([]);
  });

  it("fails closed when a policy row has no loaded baseline", () => {
    expect(() => buildChangedPolicyPatches(baseline, [
      ...baseline,
      { packageName: "Unknown", maxPopupsPerDay: 1, maxVisibleOffers: 1, enabled: false, badgeLabel: null, minimumRewardBps: 0 },
    ])).toThrow(/without a loaded baseline/);
  });

  it("rejects changes to global or lifecycle fields when the editor uses its allowlist", () => {
    const current = baseline.map((row) => ({ ...row, enabled: true }));
    current[0].enabled = false;
    expect(() => buildChangedPolicyPatches(baseline, current, TRADING_TIER_POLICY_PATCH_KEYS))
      .toThrow(/not owned by the per-tier Trading policy editor/);
  });
});

describe("per-tier save partitioning", () => {
  it("saves every changed tier when none is invalid", () => {
    const patches = [{ packageName: "Starter", maxPopupsPerDay: 12 }, { packageName: "Pro", minimumRewardBps: 250 }];
    expect(selectSavablePolicyPatches(patches, [])).toEqual({ savable: patches, skipped: [] });
  });

  it("still saves a valid changed tier when another changed tier is invalid", () => {
    const patches = [
      { packageName: "Crownstone Capital", minimumTradeUnits: 10, maximumTradeUnits: 100 },
      { packageName: "Broken Tier", minimumTradeUnits: 5000, maximumTradeUnits: 100 },
    ];
    expect(selectSavablePolicyPatches(patches, ["Broken Tier"])).toEqual({
      savable: [{ packageName: "Crownstone Capital", minimumTradeUnits: 10, maximumTradeUnits: 100 }],
      skipped: ["Broken Tier"],
    });
  });

  it("reports every invalid changed tier and saves nothing when all changed tiers are invalid", () => {
    const patches = [{ packageName: "One", maxPopupsPerDay: 1 }, { packageName: "Two", maxPopupsPerDay: 2 }];
    expect(selectSavablePolicyPatches(patches, ["One", "Two"])).toEqual({ savable: [], skipped: ["One", "Two"] });
  });

  it("never blocks a changed tier because of an untouched invalid tier", () => {
    const patches = [{ packageName: "Crownstone Capital", minimumTradeUnits: 10, maximumTradeUnits: 100 }];
    // "Untouched Legacy" is invalid in the list but was not changed, so it is not
    // in the patch set and must not appear in the invalid names passed here.
    expect(selectSavablePolicyPatches(patches, [])).toEqual({ savable: patches, skipped: [] });
  });
});
