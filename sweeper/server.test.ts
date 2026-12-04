import { afterEach, describe, expect, it } from "vitest";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { SweeperAuth } from "./auth";
import { isLoopbackHost, parseRequestBody, bigintReplacer, startSweeperServer, SWEEPER_SESSION_COOKIE, type SweeperController } from "./server";
import { totpAtStep } from "../server/modules/totp";
import type { SweepPlan } from "./shared";

const SECRET = "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP";
const NOW = 1_700_000_000_000;
const CODE = totpAtStep(SECRET, Math.floor(NOW / 1000 / 30));

const emptyPlan: SweepPlan = { network: "mainnet", lines: [], readyCount: 0, blockedCount: 0, warnings: [] };

function stubController(): SweeperController {
  return {
    async dashboard() {
      return {
        network: "mainnet",
        walletLabel: "BitPay",
        destinations: { BTC: "bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4", ETH: "0x1111111111111111111111111111111111111111" },
        accounts: [{ chain: "BTC", address: "bc1qone", derivationIndex: 0, balanceMinor: 100_000n, balanceFormatted: "0.001 BTC" }],
        warnings: [],
      };
    },
    async preview() {
      return {
        plan: emptyPlan,
        challenge: { BTC: { first: "bc1qws", last: "8f3t4" }, ETH: { first: "0x1111", last: "111111" } },
      };
    },
    async sweep(input) {
      if (!input.btcChallenge || !input.ethChallenge) return { ok: false, error: "Destination confirmation is required." };
      return { ok: true, outcome: { status: "aborted", transactions: [], deferred: [], skipped: [], mismatches: [], warnings: [] } };
    },
  };
}

let server: Server | null = null;

async function boot(): Promise<string> {
  const auth = new SweeperAuth({ password: "hunter2", totpSecret: SECRET, now: () => NOW });
  server = await startSweeperServer({ auth, controller: stubController(), port: 0 });
  const { port } = server.address() as AddressInfo;
  return `http://127.0.0.1:${port}`;
}

afterEach(async () => {
  if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
  server = null;
});

describe("sweeper helpers", () => {
  it("only accepts loopback Host headers", () => {
    expect(isLoopbackHost("127.0.0.1:8787")).toBe(true);
    expect(isLoopbackHost("localhost")).toBe(true);
    expect(isLoopbackHost("[::1]:8787")).toBe(true);
    expect(isLoopbackHost("evil.example.com")).toBe(false);
    expect(isLoopbackHost(undefined)).toBe(false);
  });

  it("parses JSON and urlencoded bodies", () => {
    expect(parseRequestBody("application/json", '{"a":"1"}')).toEqual({ a: "1" });
    expect(parseRequestBody("application/x-www-form-urlencoded", "a=1&b=2")).toEqual({ a: "1", b: "2" });
  });

  it("serialises bigints as decimal strings", () => {
    expect(JSON.stringify({ amount: 12345678901234567890n }, bigintReplacer)).toBe('{"amount":"12345678901234567890"}');
  });
});

describe("sweeper HTTP surface", () => {
  it("refuses unauthenticated API access", async () => {
    const base = await boot();
    const res = await fetch(`${base}/api/dashboard`);
    expect(res.status).toBe(401);
  });

  it("rejects a bad login and accepts a good one, then serves the dashboard", async () => {
    const base = await boot();
    const bad = await fetch(`${base}/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ password: "nope", code: CODE }),
    });
    expect(bad.status).toBe(401);

    const good = await fetch(`${base}/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ password: "hunter2", code: CODE }),
    });
    expect(good.status).toBe(200);
    const cookie = good.headers.get("set-cookie");
    expect(cookie).toContain(SWEEPER_SESSION_COOKIE);

    const dashboard = await fetch(`${base}/api/dashboard`, { headers: { cookie: cookie! } });
    expect(dashboard.status).toBe(200);
    const body = (await dashboard.json()) as { accounts: unknown[] };
    expect(body.accounts).toHaveLength(1);
  });

  it("requires the destination challenge before sweeping", async () => {
    const base = await boot();
    const login = await fetch(`${base}/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ password: "hunter2", code: CODE }),
    });
    const cookie = login.headers.get("set-cookie")!;

    const missing = await fetch(`${base}/api/sweep`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({ mnemonic: "x", btcChallenge: "", ethChallenge: "" }),
    });
    expect(missing.status).toBe(400);

    const provided = await fetch(`${base}/api/sweep`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({ mnemonic: "x", btcChallenge: "abc", ethChallenge: "def" }),
    });
    expect(provided.status).toBe(200);
    const payload = (await provided.json()) as { ok: boolean; outcome: { status: string } };
    expect(payload.ok).toBe(true);
    expect(payload.outcome.status).toBe("aborted");
  });
});
