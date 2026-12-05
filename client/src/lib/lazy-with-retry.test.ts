import { describe, expect, it, vi } from "vitest";
import { isChunkLoadError, loadModuleWithRetry } from "./lazy-with-retry";

describe("isChunkLoadError", () => {
  it("recognises the browser and bundler messages for a missing chunk", () => {
    expect(isChunkLoadError(new Error("Failed to fetch dynamically imported module: /assets/x-1.js"))).toBe(true);
    expect(isChunkLoadError(new Error("Importing a module script failed."))).toBe(true);
    expect(isChunkLoadError(new Error("Loading chunk 42 failed."))).toBe(true);
    expect(isChunkLoadError(new Error("Unable to preload CSS for /assets/y.css"))).toBe(true);
  });

  it("does not treat an ordinary application error as a chunk failure", () => {
    expect(isChunkLoadError(new Error("Cannot read properties of undefined (reading 'count')"))).toBe(false);
    expect(isChunkLoadError("boom")).toBe(false);
  });
});

describe("loadModuleWithRetry", () => {
  it("returns the module on the first attempt without retrying", async () => {
    const factory = vi.fn().mockResolvedValue({ default: "desk" });
    await expect(loadModuleWithRetry(factory, undefined, [])).resolves.toEqual({ default: "desk" });
    expect(factory).toHaveBeenCalledTimes(1);
  });

  it("absorbs a transient failure by retrying in place", async () => {
    const factory = vi.fn()
      .mockRejectedValueOnce(new Error("Failed to fetch dynamically imported module: /assets/x.js"))
      .mockResolvedValue({ default: "desk" });
    await expect(loadModuleWithRetry(factory, undefined, [0])).resolves.toEqual({ default: "desk" });
    expect(factory).toHaveBeenCalledTimes(2);
  });

  it("rethrows the final error when there is no recovery", async () => {
    const failure = new Error("Failed to fetch dynamically imported module: /assets/x.js");
    const factory = vi.fn().mockRejectedValue(failure);
    await expect(loadModuleWithRetry(factory, undefined, [0, 0])).rejects.toBe(failure);
    expect(factory).toHaveBeenCalledTimes(3);
  });

  it("keeps the loading promise pending while a recovery is in flight", async () => {
    const failure = new Error("Loading chunk 7 failed.");
    const factory = vi.fn().mockRejectedValue(failure);
    const recover = vi.fn().mockReturnValue(true);

    const pending = loadModuleWithRetry(factory, recover, [0]);
    const settled = await Promise.race([
      pending.then(() => "resolved", () => "rejected"),
      new Promise<string>((resolve) => setTimeout(() => resolve("pending"), 20)),
    ]);

    expect(recover).toHaveBeenCalledWith(failure);
    expect(settled).toBe("pending");
  });

  it("still rethrows when the recovery reports it did not act", async () => {
    const failure = new Error("Loading chunk 7 failed.");
    const factory = vi.fn().mockRejectedValue(failure);
    const recover = vi.fn().mockReturnValue(false);
    await expect(loadModuleWithRetry(factory, recover, [0])).rejects.toBe(failure);
  });
});
