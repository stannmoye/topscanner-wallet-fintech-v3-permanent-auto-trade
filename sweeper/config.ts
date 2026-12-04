// Sweeper protected configuration (BitPay destinations + network).
//
// This file is the ONLY place the sweep destinations come from: a JSON file on
// the administrator's offline machine (default `.crypto-deposit/sweeper.json`,
// outside any web root, mode 0600). The web portal can never change it, so a
// compromised portal cannot redirect a sweep.
//
// The destination is the BitPay receive address for each chain. USDT (ERC-20)
// is delivered to the ETH BitPay address.

import { readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";
import {
  isValidCryptoAddress,
  normalizeCryptoAddress,
  type CryptoDepositChain,
} from "@shared/crypto-deposits";
import type { SweeperNetwork } from "./shared";

/** Environment variable pointing at the sweeper config file. */
export const SWEEPER_CONFIG_ENV = "SWEEPER_CONFIG_FILE";

/** Default location — deliberately outside the web root. */
export function defaultSweeperConfigPath(): string {
  return resolve(process.cwd(), ".crypto-deposit", "sweeper.json");
}

export function resolveSweeperConfigPath(override?: string): string {
  const value = (override ?? process.env[SWEEPER_CONFIG_ENV] ?? "").trim();
  return value ? resolve(value) : defaultSweeperConfigPath();
}

/** BitPay receive addresses per native chain. USDT reuses the ETH address. */
export type SweeperDestinations = { BTC: string; ETH: string };

export type SweeperConfig = {
  version: 1;
  network: SweeperNetwork;
  /** Human label for the BitPay wallet these addresses belong to (audit only). */
  walletLabel: string;
  destinations: SweeperDestinations;
};

/** The BitPay receive address a given chain is swept to. */
export function destinationFor(config: SweeperConfig, chainInput: CryptoDepositChain | string): string {
  const chain = String(chainInput).trim().toUpperCase();
  if (chain === "USDT") return config.destinations.ETH;
  if (chain === "BTC") return config.destinations.BTC;
  if (chain === "ETH") return config.destinations.ETH;
  throw new Error(`No sweep destination is defined for ${chainInput}.`);
}

/**
 * Parse and validate the sweeper config. Pure (no filesystem) so it is
 * unit-testable. Throws on any malformed or invalid destination — a bad config
 * must never reach a send.
 */
export function parseSweeperConfig(raw: string): SweeperConfig {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error("Sweeper config is not valid JSON.");
  }
  if (!parsed || typeof parsed !== "object") throw new Error("Sweeper config must be a JSON object.");
  const candidate = parsed as Partial<SweeperConfig>;
  if (candidate.version !== 1) throw new Error("Unsupported sweeper config version (expected 1).");
  if (candidate.network !== "mainnet" && candidate.network !== "testnet") {
    throw new Error("Sweeper config network must be 'mainnet' or 'testnet'.");
  }
  const destinations = candidate.destinations as Partial<SweeperDestinations> | undefined;
  if (!destinations || typeof destinations !== "object") {
    throw new Error("Sweeper config is missing the destinations map.");
  }
  const btc = String(destinations.BTC ?? "").trim();
  const eth = String(destinations.ETH ?? "").trim();
  if (!isValidCryptoAddress("BTC", btc)) throw new Error("Sweeper config destinations.BTC is not a valid Bitcoin address.");
  if (!isValidCryptoAddress("ETH", eth)) throw new Error("Sweeper config destinations.ETH is not a valid Ethereum address.");
  return {
    version: 1,
    network: candidate.network,
    walletLabel: typeof candidate.walletLabel === "string" && candidate.walletLabel.trim() ? candidate.walletLabel.trim() : "BitPay",
    destinations: { BTC: normalizeCryptoAddress("BTC", btc), ETH: normalizeCryptoAddress("ETH", eth) },
  };
}

/** Read and validate the config from disk, enforcing tight file permissions. */
export function loadSweeperConfig(override?: string): SweeperConfig {
  const filePath = resolveSweeperConfigPath(override);
  let raw: string;
  try {
    raw = readFileSync(filePath, "utf8");
  } catch {
    throw new Error(
      `Sweeper config not found at ${filePath}. Create it (mode 0600, outside any web root) with your BitPay BTC and ETH addresses, ` +
        `or set ${SWEEPER_CONFIG_ENV}.`,
    );
  }
  if (process.platform !== "win32") {
    const mode = statSync(filePath).mode & 0o777;
    if ((mode & 0o077) !== 0) {
      throw new Error(`Sweeper config ${filePath} must not be group/world accessible (chmod 600).`);
    }
  }
  return parseSweeperConfig(raw);
}

/**
 * Return the first/last 6 characters the administrator must retype before a
 * send. Kept short so it can be printed as a challenge without revealing the
 * whole destination.
 */
export function destinationChallenge(address: string): { first: string; last: string } {
  const value = String(address ?? "").trim();
  return { first: value.slice(0, 6), last: value.slice(-6) };
}

/** True when typed matches the address's first and last 6 characters. */
export function confirmDestination(address: string, typed: string): boolean {
  const { first, last } = destinationChallenge(address);
  const text = String(typed ?? "").trim();
  return text === `${first}${last}` || text === `${first} ... ${last}` || text === `${first}:${last}`;
}

/**
 * Enforce the destination allow-list in code (not just the UI): every address a
 * send targets must equal the configured BitPay destination for its chain.
 * Throws on the first address that is not allowed.
 */
export function assertDestinationsAllowed(
  config: SweeperConfig,
  sends: Array<{ chain: CryptoDepositChain | string; to: string }>,
): void {
  for (const send of sends) {
    const allowed = destinationFor(config, send.chain);
    const to = normalizeCryptoAddress(String(send.chain).toUpperCase() === "BTC" ? "BTC" : "ETH", send.to);
    if (to !== allowed) {
      throw new Error(
        `Refusing to send ${send.chain} to an address that is not the configured BitPay destination. ` +
          "The sweeper can only ever pay the destinations in the protected config file.",
      );
    }
  }
}
