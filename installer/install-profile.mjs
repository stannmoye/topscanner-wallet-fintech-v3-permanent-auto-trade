import { existsSync } from "node:fs";
import { resolve } from "node:path";

/**
 * Installation profiles select how much of the platform to install:
 *   - "app"        : the Arbitrade application only.
 *   - "app-crypto" : the application plus the on-chain deposit wallet
 *                    (BTC / ETH / USDT watcher and the offline sweeper).
 *
 * This module is intentionally pure and dependency-light so the Node installer
 * and the contract tests can share one definition. It never reads or prints
 * secret values: the readiness report only states whether a requirement is
 * present and well formed.
 */

export const PROFILE_APP = "app";
export const PROFILE_APP_CRYPTO = "app-crypto";
export const PROFILE_VALUES = [PROFILE_APP, PROFILE_APP_CRYPTO];

export const PROFILE_LABELS = {
  [PROFILE_APP]: "Application only",
  [PROFILE_APP_CRYPTO]: "Application + crypto deposits",
};

// The in-process watcher (Program A) needs these to poll BTC and EVM chains.
// The offline sweeper (Program B) is a separate, SSH-tunnel-only process with
// its own protected environment; it is not required at install time.
export const CRYPTO_WATCH_REQUIREMENTS = [
  {
    name: "CRYPTO_DEPOSIT_BTC_API",
    kind: "url",
    hint: "BTC REST base. Use https://mempool.space — no account or key is needed.",
  },
  {
    name: "CRYPTO_DEPOSIT_ALCHEMY_URL",
    kind: "url",
    hint: "Alchemy JSON-RPC URL for ETH + USDT, including the key: create a free app at https://www.alchemy.com, pick Ethereum Mainnet, and copy https://eth-mainnet.g.alchemy.com/v2/<key>.",
  },
  {
    name: "CRYPTO_DEPOSIT_XPUB_FILE",
    kind: "xpub",
    hint: "Watch-only xpub bundle generated offline with 'pnpm crypto:keys generate' (default path .crypto-deposit/xpub.json). Never a seed.",
  },
];

const DEFAULT_XPUB_PATH = ".crypto-deposit/xpub.json";

/** Map a user-supplied profile string to a canonical value, or null if unknown. */
export function parseProfileValue(value) {
  const normalized = String(value ?? "").trim().toLowerCase();
  if (normalized === "") return null;
  if (["app", "application", "app-only"].includes(normalized)) return PROFILE_APP;
  if (["app-crypto", "app+crypto", "crypto", "with-crypto"].includes(normalized)) return PROFILE_APP_CRYPTO;
  return null;
}

/** Choose the active profile from the CLI, then the environment, then the wizard. */
export function resolveProfile({ cli = "", env = "", bootstrap = "" } = {}) {
  const candidates = [
    { source: "command line", value: parseProfileValue(cli) },
    { source: "environment", value: parseProfileValue(env) },
    { source: "installer wizard", value: parseProfileValue(bootstrap) },
  ];
  const chosen = candidates.find((candidate) => candidate.value !== null);
  return chosen ? { profile: chosen.value, source: chosen.source } : { profile: PROFILE_APP, source: "default" };
}

export function isCryptoProfile(value) {
  return parseProfileValue(value) === PROFILE_APP_CRYPTO;
}

function isHttpUrl(value) {
  return /^https?:\/\/[^\s]+$/i.test(value);
}

/** Report whether each watcher requirement is present and well formed. */
export function cryptoRequirementStatus(env = {}, { root = process.cwd() } = {}) {
  return CRYPTO_WATCH_REQUIREMENTS.map((requirement) => {
    const raw = String(env[requirement.name] ?? "").trim();
    const present = raw !== "";
    let valid = false;
    let detail = "";
    if (requirement.kind === "url") {
      valid = present && isHttpUrl(raw);
      if (present && !valid) detail = "must be an http(s) URL";
    } else if (requirement.kind === "xpub") {
      const relativePath = present ? raw : DEFAULT_XPUB_PATH;
      valid = existsSync(resolve(root, relativePath));
      if (!valid) detail = `not found at ${relativePath}`;
    }
    return { name: requirement.name, present, valid, detail, hint: requirement.hint };
  });
}

export function evaluateCryptoReadiness(env = {}, options = {}) {
  const checks = cryptoRequirementStatus(env, options);
  const missing = checks.filter((check) => !check.valid).map((check) => check.name);
  return { profile: PROFILE_APP_CRYPTO, ready: missing.length === 0, checks, missing };
}

/** Human-readable lines for the installer log; never includes secret values. */
export function formatCryptoReadiness(result) {
  const lines = [
    result.ready
      ? "[crypto] Watcher configuration looks complete."
      : "[crypto] Crypto deposits still need configuration before the watcher can run:",
  ];
  for (const check of result.checks) {
    lines.push(`  - ${check.name}: ${check.valid ? "OK" : "MISSING"}${check.detail ? ` (${check.detail})` : ""}`);
    if (!check.valid) lines.push(`      how to get it: ${check.hint}`);
  }
  return lines;
}
