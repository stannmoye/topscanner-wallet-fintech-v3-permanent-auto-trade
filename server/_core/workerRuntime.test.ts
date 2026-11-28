import { afterEach, describe, expect, it, vi } from "vitest";
import { registerWorkerInterval, stopWorkerIntervals } from "./workerRuntime";
import { runMonitoredWorkerCycle, waitForMonitoredWorkerCycles } from "./workerHealth";

describe("server worker shutdown", () => {
  afterEach(() => {
    stopWorkerIntervals();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("clears registered worker intervals so no new cycles are scheduled", () => {
    vi.useFakeTimers();
    registerWorkerInterval(() => undefined, 1_000);
    expect(vi.getTimerCount()).toBe(1);
    expect(stopWorkerIntervals()).toBe(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("defers the first tick by no more than the requested jitter", () => {
    vi.useFakeTimers();
    // Pin the random offset to a known value: floor(0.5 * 200) = 100 ms.
    vi.spyOn(Math, "random").mockReturnValue(0.5);
    const callback = vi.fn();
    registerWorkerInterval(callback, 1_000, { jitterMs: 200 });
    // Nothing fires before the offset elapses...
    vi.advanceTimersByTime(99);
    expect(callback).not.toHaveBeenCalled();
    // ...and it fires once the offset has passed, after which the steady-state
    // interval is armed exactly once.
    vi.advanceTimersByTime(1);
    expect(callback).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(1);
    expect(stopWorkerIntervals()).toBe(1);
  });

  it("stops a jittered worker before its first tick ever runs", () => {
    vi.useFakeTimers();
    const callback = vi.fn();
    registerWorkerInterval(callback, 1_000, { jitterMs: 200 });
    expect(stopWorkerIntervals()).toBe(1);
    vi.advanceTimersByTime(1_000);
    expect(callback).not.toHaveBeenCalled();
  });

  it("waits for an active monitored worker cycle to finish", async () => {
    let finishCycle: (() => void) | undefined;
    const cycle = runMonitoredWorkerCycle("trading-opportunities", () => new Promise<void>((resolve) => {
      finishCycle = resolve;
    }));
    const drained = waitForMonitoredWorkerCycles();
    await vi.waitFor(() => expect(finishCycle).toBeTypeOf("function"));
    finishCycle?.();
    await expect(cycle).resolves.toBeUndefined();
    await expect(drained).resolves.toBeUndefined();
  });
});
