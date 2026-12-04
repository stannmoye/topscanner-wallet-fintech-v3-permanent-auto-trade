import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { PHASES, assertMainnetAllowed, mask, parseArgs } from "../scripts/crypto-deposit-drills.mjs";

// Contract for the guided drill runner (scripts/crypto-deposit-drills.mjs). These
// assertions lock in the guarantees the owner relies on: the runner never prints
// a secret, never touches mainnet without two explicit confirmations, defaults to
// the harmless "welcome" phase, and knows every phase we document.
const scriptSource = readFileSync(new URL("../scripts/crypto-deposit-drills.mjs", import.meta.url), "utf8");
const packageJson = readFileSync(new URL("../package.json", import.meta.url), "utf8");

describe("guided drill runner - safety contract", () => {
  it("never reveals a secret value, only whether it is set", () => {
    expect(mask("")).toBe("(missing)");
    expect(mask(undefined)).toBe("(missing)");
    const masked = mask("super-secret-value");
    expect(masked).toBe("(set, length 18)");
    expect(masked).not.toContain("secret");
    // The runner must not echo raw env values to the console.
    expect(scriptSource).not.toMatch(/console\.log\(\s*process\.env/);
  });

  it("requires two explicit confirmations before any mainnet step", () => {
    expect(() => assertMainnetAllowed("testnet", false)).not.toThrow();
    expect(() => assertMainnetAllowed("mainnet", true)).not.toThrow();
    expect(() => assertMainnetAllowed("mainnet", false)).toThrow(/confirm-mainnet/);
    expect(scriptSource).toContain("--confirm-mainnet");
  });

  it("defaults to the harmless welcome phase on testnet", () => {
    const opts = parseArgs([]);
    expect(opts.phase).toBe("welcome");
    expect(opts.network).toBe("testnet");
    expect(opts.yes).toBe(false);
  });

  it("parses the full mainnet invocation", () => {
    const opts = parseArgs(["--phase", "all", "--network", "mainnet", "--confirm-mainnet", "--yes"]);
    expect(opts.phase).toBe("all");
    expect(opts.network).toBe("mainnet");
    expect(opts.confirmMainnet).toBe(true);
    expect(opts.yes).toBe(true);
  });

  it("falls back to welcome for an unknown phase and testnet for an unknown network", () => {
    const opts = parseArgs(["--phase", "nonsense", "--network", "lolnet"]);
    expect(opts.phase).toBe("welcome");
    expect(opts.network).toBe("testnet");
  });

  it("documents every phase it can run", () => {
    for (const phase of ["preflight", "keys", "addresses", "watcher", "sweeper", "testnet-btc", "testnet-evm", "failure", "load", "mainnet", "evidence"]) {
      expect(PHASES).toContain(phase);
    }
  });

  it("writes evidence with no secrets and exposes the pnpm entry point", () => {
    expect(scriptSource).toContain(".crypto-deposit");
    // Evidence records env *state*, never values.
    expect(scriptSource).toMatch(/sweeperPassword: envState\(/);
    expect(packageJson).toContain('"crypto:drills"');
  });
});
