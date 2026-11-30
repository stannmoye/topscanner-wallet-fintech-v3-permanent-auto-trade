import { afterEach, describe, expect, it, vi } from "vitest";
import { TENDER_LIVE_REFRESH_INTERVAL_MS, startTenderLiveRefresh } from "./tender-live-refresh";

const originalWorker = (globalThis as { Worker?: unknown }).Worker;
const originalUrl = (globalThis as { URL?: unknown }).URL;

afterEach(() => {
  (globalThis as { Worker?: unknown }).Worker = originalWorker;
  (globalThis as { URL?: unknown }).URL = originalUrl;
  vi.useRealTimers();
});

/** A minimal stand-in for the browser Worker used by the heartbeat. */
class FakeWorker {
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  posted: unknown[] = [];
  terminated = false;
  constructor(public readonly url: string) {}
  postMessage(data: unknown) { this.posted.push(data); }
  terminate() { this.terminated = true; }
  emit(data: unknown) { this.onmessage?.({ data }); }
}

describe("tender live refresh heartbeat", () => {
  it("exposes a positive refresh interval", () => {
    expect(TENDER_LIVE_REFRESH_INTERVAL_MS).toBeGreaterThan(0);
  });

  it("beats from a dedicated worker so a hidden tab keeps updating", () => {
    const instances: FakeWorker[] = [];
    (globalThis as { Worker?: unknown }).Worker = class extends FakeWorker {
      constructor(url: string) { super(url); instances.push(this); }
    };
    (globalThis as { URL?: unknown }).URL = {
      createObjectURL: () => "blob:heartbeat",
      revokeObjectURL: () => {},
    };

    const onTick = vi.fn();
    const stop = startTenderLiveRefresh(onTick);

    expect(instances).toHaveLength(1);
    expect(instances[0].posted).toContain("start");

    // The worker drives every beat; the main thread never has to set a timer.
    instances[0].emit("tick");
    instances[0].emit("tick");
    expect(onTick).toHaveBeenCalledTimes(2);

    stop();
    expect(instances[0].terminated).toBe(true);
    // Beats after stop are ignored.
    instances[0].emit("tick");
    expect(onTick).toHaveBeenCalledTimes(2);
  });

  it("falls back to a timed loop when no worker can be created", () => {
    (globalThis as { Worker?: unknown }).Worker = undefined;
    vi.useFakeTimers();

    const onTick = vi.fn();
    const stop = startTenderLiveRefresh(onTick);

    vi.advanceTimersByTime(TENDER_LIVE_REFRESH_INTERVAL_MS * 3);
    expect(onTick).toHaveBeenCalledTimes(3);

    stop();
    vi.advanceTimersByTime(TENDER_LIVE_REFRESH_INTERVAL_MS * 2);
    expect(onTick).toHaveBeenCalledTimes(3);
  });
});
