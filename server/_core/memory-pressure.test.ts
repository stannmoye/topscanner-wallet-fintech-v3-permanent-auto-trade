import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  invalidateMiningTokenRateCache: vi.fn(),
  clearTradingFxRateCache: vi.fn(),
  clearCompanySpotlightOrderCache: vi.fn(),
}));

vi.mock("../mining-store", () => ({ invalidateMiningTokenRateCache: mocks.invalidateMiningTokenRateCache }));
vi.mock("../db", () => ({ clearTradingFxRateCache: mocks.clearTradingFxRateCache }));
vi.mock("../modules/company-spotlight-rotation", () => ({ clearCompanySpotlightOrderCache: mocks.clearCompanySpotlightOrderCache }));

import { shedRecoverableMemory } from "./memory-pressure";

describe("memory-pressure shedding", () => {
  afterEach(() => {
    vi.clearAllMocks();
    delete (globalThis as { gc?: () => void }).gc;
  });

  it("releases every recoverable cache", () => {
    const result = shedRecoverableMemory();
    expect(mocks.invalidateMiningTokenRateCache).toHaveBeenCalledOnce();
    expect(mocks.clearTradingFxRateCache).toHaveBeenCalledOnce();
    expect(mocks.clearCompanySpotlightOrderCache).toHaveBeenCalledOnce();
    expect(result.cachesShed).toEqual(["mining-token-rate", "trading-fx-rate", "company-spotlight-order"]);
    expect(result.gcRequested).toBe(false);
  });

  it("requests a GC only when the runtime exposes one", () => {
    const gc = vi.fn();
    (globalThis as { gc?: () => void }).gc = gc;
    const result = shedRecoverableMemory();
    expect(gc).toHaveBeenCalledOnce();
    expect(result.gcRequested).toBe(true);
  });

  it("never throws when a cache release fails", () => {
    mocks.invalidateMiningTokenRateCache.mockImplementationOnce(() => {
      throw new Error("cache release failed");
    });
    const result = shedRecoverableMemory();
    expect(result.cachesShed).not.toContain("mining-token-rate");
    expect(result.cachesShed).toContain("trading-fx-rate");
  });
});
