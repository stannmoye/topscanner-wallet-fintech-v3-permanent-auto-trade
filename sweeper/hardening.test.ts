import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import {
  assertSweeperHardened,
  isCoreDumpDisabled,
  parseRlimitCore,
  SWEEPER_SYSTEMD_UNIT,
} from "./hardening";
import { findSecretMaterial } from "../server/cryptoDepositsSecurity";

const LIMITS_DISABLED = [
  "Limit                     Soft Limit           Hard Limit           Units",
  "Max core file size        0                    0                    bytes",
].join("\n");

const LIMITS_ENABLED = [
  "Limit                     Soft Limit           Hard Limit           Units",
  "Max core file size        unlimited            unlimited            bytes",
].join("\n");

describe("sweeper hardening", () => {
  it("parses the core-dump limit from /proc/self/limits", () => {
    expect(parseRlimitCore(LIMITS_DISABLED)).toEqual({ soft: 0, hard: 0 });
    expect(parseRlimitCore(LIMITS_ENABLED)).toEqual({ soft: Infinity, hard: Infinity });
    expect(parseRlimitCore("no such line here")).toBeNull();
  });

  it("treats only an explicit 0/0 as disabled", () => {
    expect(isCoreDumpDisabled({ soft: 0, hard: 0 })).toBe(true);
    expect(isCoreDumpDisabled({ soft: 0, hard: Infinity })).toBe(false);
    expect(isCoreDumpDisabled(null)).toBe(false);
  });

  it("passes when core dumps are disabled, and fails closed when required", async () => {
    const readFileImpl = async () => LIMITS_DISABLED;
    await expect(assertSweeperHardened({ require: true, readFileImpl })).resolves.toEqual({ soft: 0, hard: 0 });

    const enabledRead = async () => LIMITS_ENABLED;
    await expect(assertSweeperHardened({ require: true, readFileImpl: enabledRead })).rejects.toThrow(/Core dumps are enabled/);

    // Not required: it warns (never throws) and returns the observed limit.
    const log = vi.fn();
    await expect(assertSweeperHardened({ require: false, readFileImpl: enabledRead, log })).resolves.toEqual({ soft: Infinity, hard: Infinity });
    expect(log).toHaveBeenCalledOnce();
  });

  it("ships a systemd unit that disables core dumps", () => {
    const unit = readFileSync(new URL("./sweeper.service", import.meta.url), "utf8");
    expect(unit).toContain("LimitCORE=0");
    expect(unit).toContain("ulimit -c 0");
    expect(unit).toContain("NoNewPrivileges=true");
    // The in-code copy must not drift from the on-disk unit's hard guarantee.
    expect(SWEEPER_SYSTEMD_UNIT).toContain("LimitCORE=0");
  });

  it("contains no seed or private-key material in the sweeper source", () => {
    const files = [
      "shared.ts", "config.ts", "seed.ts", "sign.ts", "sweep.ts", "server.ts",
      "auth.ts", "balances.ts", "broadcast.ts", "plan.ts", "chains.ts", "index.ts", "hardening.ts",
    ];
    for (const file of files) {
      const text = readFileSync(new URL(`./${file}`, import.meta.url), "utf8");
      expect(findSecretMaterial(text), `${file} must not contain seed/key material`).toEqual([]);
    }
  });
});
