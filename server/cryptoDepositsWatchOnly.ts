// Watch-only key material for crypto deposits (BTC / ETH / USDT).
//
// The internet-facing server NEVER holds a seed or a private key. This module
// loads a *public-only* "xpub bundle" from a file outside the web root and
// derives deterministic per-customer deposit addresses from extended PUBLIC
// keys. It can create addresses but can never spend.
//
// The seed lives only on the administrator's offline machine (see
// `scripts/crypto-deposit-keys.mjs`); only the resulting xpubs are copied onto
// the server.
//
// Derivation scheme (fixed, must never change once addresses are issued):
//   BTC      : BIP84 native segwit  m/84'/0'/0'/0/<index>  -> p2wpkh (bc1…)
//   ETH/USDT : BIP44                m/44'/60'/0'/0/<index> -> 0x… (ERC-20)
//
// USDT is an ERC-20 token, so it shares the ETH address and derivation.

import { readFileSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { HDKey } from "@scure/bip32";
import { networks, payments } from "bitcoinjs-lib";
import { HDNodeWallet } from "ethers";
import {
  CRYPTO_DEPOSIT_CHAINS,
  type CryptoDepositChain,
  normalizeCryptoAddress,
  normalizeCryptoDepositChain,
} from "@shared/crypto-deposits";
import { getRawDbPool } from "./db";

// ---------------------------------------------------------------------------
// Configuration locations
// ---------------------------------------------------------------------------

/** Environment variable pointing at the watch-only xpub bundle file. */
export const CRYPTO_DEPOSIT_XPUB_ENV = "CRYPTO_DEPOSIT_XPUB_FILE";

/** Default location — deliberately outside the web root. */
export function defaultWatchOnlyPath(): string {
  return resolve(process.cwd(), ".crypto-deposit", "xpub.json");
}

export function resolveWatchOnlyPath(override?: string): string {
  const value = (override ?? process.env[CRYPTO_DEPOSIT_XPUB_ENV] ?? "").trim();
  return value ? resolve(value) : defaultWatchOnlyPath();
}

// ---------------------------------------------------------------------------
// Bundle shape
// ---------------------------------------------------------------------------

export type WatchOnlyNetwork = "mainnet" | "testnet";

export type WatchOnlyChainConfig = {
  /** BIP32 account-level derivation path, e.g. `m/84'/0'/0'`. */
  path: string;
  /** Extended PUBLIC key (xpub…). Never an xprv. */
  xpub: string;
};

export type WatchOnlyBundle = {
  version: 1;
  network: WatchOnlyNetwork;
  createdAt: string;
  chains: Partial<Record<CryptoDepositChain, WatchOnlyChainConfig>>;
};

/**
 * Account-level derivation paths. These are part of the address contract: once
 * a customer has an address, changing these would orphan their funds.
 */
export const WATCH_ONLY_DERIVATION_PATHS: Record<CryptoDepositChain, string> = {
  BTC: "m/84'/0'/0'",
  ETH: "m/44'/60'/0'",
  USDT: "m/44'/60'/0'",
};

/** Private-key tokens that must NEVER appear in a watch-only bundle. */
const FORBIDDEN_PRIVATE_TOKENS = [
  "xprv",
  "yprv",
  "zprv",
  "tprv",
  "uprv",
  "vprv",
  "privatekey",
  "private_key",
  '"mnemonic"',
  '"seed"',
  "seedphrase",
];

const XPUB_PATTERN = /^(xpub|tpub|ypub|zpub|upub|vpub)[1-9A-HJ-NP-Za-km-z]{100,112}$/;

function assertNoPrivateMaterial(raw: string): void {
  const lower = raw.toLowerCase();
  for (const token of FORBIDDEN_PRIVATE_TOKENS) {
    if (lower.includes(token)) {
      throw new Error(
        `Refusing to load watch-only bundle: it appears to contain private key material ("${token}"). ` +
          "The server must only ever receive xpubs.",
      );
    }
  }
}

/**
 * Parse and validate an xpub bundle. Pure (no filesystem, no DB) so it can be
 * unit-tested and reused by the SSH key CLI.
 */
export function parseWatchOnlyBundle(raw: string): WatchOnlyBundle {
  assertNoPrivateMaterial(raw);
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error("Watch-only bundle is not valid JSON.");
  }
  if (!parsed || typeof parsed !== "object") throw new Error("Watch-only bundle must be a JSON object.");
  const candidate = parsed as Partial<WatchOnlyBundle>;
  if (candidate.version !== 1) throw new Error("Unsupported watch-only bundle version (expected 1).");
  if (candidate.network !== "mainnet" && candidate.network !== "testnet") {
    throw new Error("Watch-only bundle network must be 'mainnet' or 'testnet'.");
  }
  if (!candidate.chains || typeof candidate.chains !== "object") {
    throw new Error("Watch-only bundle is missing the chains map.");
  }
  const chains: Partial<Record<CryptoDepositChain, WatchOnlyChainConfig>> = {};
  for (const chain of CRYPTO_DEPOSIT_CHAINS) {
    const entry = (candidate.chains as Record<string, unknown>)[chain];
    if (entry == null) continue;
    if (typeof entry !== "object") throw new Error(`Watch-only bundle entry for ${chain} must be an object.`);
    const { path, xpub } = entry as Partial<WatchOnlyChainConfig>;
    if (typeof xpub !== "string" || !XPUB_PATTERN.test(xpub.trim())) {
      throw new Error(`Watch-only bundle entry for ${chain} is not a valid extended public key.`);
    }
    const expectedPath = WATCH_ONLY_DERIVATION_PATHS[chain];
    if (path != null && path !== expectedPath) {
      throw new Error(`Watch-only bundle entry for ${chain} must use the path ${expectedPath}.`);
    }
    chains[chain] = { path: expectedPath, xpub: xpub.trim() };
  }
  if (Object.keys(chains).length === 0) throw new Error("Watch-only bundle contains no usable chains.");
  return {
    version: 1,
    network: candidate.network,
    createdAt: typeof candidate.createdAt === "string" ? candidate.createdAt : new Date().toISOString(),
    chains,
  };
}

/** Read and validate the bundle from disk, enforcing tight file permissions. */
export function loadWatchOnlyBundle(override?: string): WatchOnlyBundle {
  const filePath = resolveWatchOnlyPath(override);
  let raw: string;
  try {
    raw = readFileSync(filePath, "utf8");
  } catch {
    throw new Error(
      `Watch-only bundle not found at ${filePath}. Run \`node scripts/crypto-deposit-keys.mjs import\` or set ${CRYPTO_DEPOSIT_XPUB_ENV}.`,
    );
  }
  if (process.platform !== "win32") {
    const mode = statSync(filePath).mode & 0o777;
    if ((mode & 0o077) !== 0) {
      throw new Error(`Watch-only bundle ${filePath} must not be group/world accessible (chmod 600).`);
    }
  }
  return parseWatchOnlyBundle(raw);
}

let cachedBundle: WatchOnlyBundle | null = null;

/** Load and memoize the ambient bundle for server use. */
export function getWatchOnlyBundle(): WatchOnlyBundle {
  if (!cachedBundle) cachedBundle = loadWatchOnlyBundle();
  return cachedBundle;
}

/** Test-only: drop the memoized bundle. */
export function resetWatchOnlyCache(): void {
  cachedBundle = null;
}

function bitcoinNetwork(network: WatchOnlyNetwork) {
  return network === "testnet" ? networks.testnet : networks.bitcoin;
}

// ---------------------------------------------------------------------------
// Derivation (pure)
// ---------------------------------------------------------------------------

/**
 * Derive the deposit address for `chain` at `index` from a bundle. Pure and
 * deterministic; returns the address in canonical (stored) form.
 */
export function deriveAddressFromBundle(
  bundle: WatchOnlyBundle,
  chainInput: CryptoDepositChain | string,
  index: number,
): string {
  const chain = normalizeCryptoDepositChain(chainInput);
  if (!Number.isInteger(index) || index < 0) throw new Error("Derivation index must be a non-negative integer.");
  const entry = bundle.chains[chain];
  if (!entry) {
    throw new Error(`No watch-only key is configured for ${chain}. Ask the administrator to import the xpub bundle.`);
  }
  if (chain === "BTC") {
    const account = HDKey.fromExtendedKey(entry.xpub);
    const child = account.deriveChild(0).deriveChild(index);
    if (!child.publicKey) throw new Error("Derived BTC child key has no public key.");
    const payment = payments.p2wpkh({ pubkey: Buffer.from(child.publicKey), network: bitcoinNetwork(bundle.network) });
    if (!payment.address) throw new Error("Failed to derive a BTC address from the watch-only key.");
    return normalizeCryptoAddress(chain, payment.address);
  }
  // ETH and USDT share the BIP44 Ethereum address.
  const account = HDNodeWallet.fromExtendedKey(entry.xpub);
  const address = account.deriveChild(0).deriveChild(index).address;
  return normalizeCryptoAddress(chain, address);
}

/** Derive several addresses at once, preserving order. */
export function deriveAddressesFromBundle(
  bundle: WatchOnlyBundle,
  chain: CryptoDepositChain | string,
  indices: number[],
): string[] {
  return indices.map((index) => deriveAddressFromBundle(bundle, chain, index));
}

export type DerivedMismatch = { derivationIndex: number; expected: string; stored: string };

/**
 * Compare stored address rows against what the bundle derives. Pure: returns
 * the mismatches so the caller (the CLI `verify`, or the sweeper before a send)
 * can abort on any single difference. An empty array means everything matches.
 */
export function diffDerivedAddresses(
  bundle: WatchOnlyBundle,
  chainInput: CryptoDepositChain | string,
  rows: Array<{ derivationIndex: number; address: string }>,
): DerivedMismatch[] {
  const chain = normalizeCryptoDepositChain(chainInput);
  const mismatches: DerivedMismatch[] = [];
  for (const row of rows) {
    const expected = deriveAddressFromBundle(bundle, chain, row.derivationIndex);
    const stored = normalizeCryptoAddress(chain, row.address);
    if (expected !== stored) {
      mismatches.push({ derivationIndex: row.derivationIndex, expected, stored });
    }
  }
  return mismatches;
}

// ---------------------------------------------------------------------------
// Index allocation (DB)
// ---------------------------------------------------------------------------

const COUNTER_STATEMENT =
  "INSERT INTO crypto_deposit_derivation_counters (chain, nextIndex) VALUES (?, LAST_INSERT_ID(1)) " +
  "ON DUPLICATE KEY UPDATE nextIndex = LAST_INSERT_ID(nextIndex + 1)";

/**
 * Atomically allocate the next derivation index for a chain. Uses a single
 * pooled connection and MySQL's `LAST_INSERT_ID(expr)` so concurrent callers
 * can never receive the same index. Returns the newly allocated index.
 */
export async function nextDerivationIndex(chainInput: CryptoDepositChain | string): Promise<number> {
  const chain = normalizeCryptoDepositChain(chainInput);
  const pool = await getRawDbPool();
  if (!pool) throw new Error("Database is not available for derivation-index allocation.");
  const connection = await pool.getConnection();
  try {
    await connection.query(COUNTER_STATEMENT, [chain]);
    const [rows] = await connection.query("SELECT LAST_INSERT_ID() AS allocated");
    const allocated = Number((rows as Array<{ allocated: number }>)[0]?.allocated);
    if (!Number.isInteger(allocated) || allocated < 1) {
      throw new Error("Derivation-index allocation returned an invalid value.");
    }
    return allocated - 1;
  } finally {
    connection.release();
  }
}

// ---------------------------------------------------------------------------
// Status (safe to show the administrator)
// ---------------------------------------------------------------------------

export type WatchOnlyChainStatus = { chain: CryptoDepositChain; path: string; fingerprint: string };

export type WatchOnlyStatus =
  | { configured: false; path: string }
  | { configured: true; path: string; network: WatchOnlyNetwork; createdAt: string; chains: WatchOnlyChainStatus[] };

/** Report whether a bundle is present, without ever returning the xpub itself. */
export function getWatchOnlyStatus(override?: string): WatchOnlyStatus {
  const path = resolveWatchOnlyPath(override);
  let bundle: WatchOnlyBundle;
  try {
    bundle = loadWatchOnlyBundle(override);
  } catch {
    return { configured: false, path };
  }
  const chains: WatchOnlyChainStatus[] = [];
  for (const chain of CRYPTO_DEPOSIT_CHAINS) {
    const entry = bundle.chains[chain];
    if (!entry) continue;
    const account = HDKey.fromExtendedKey(entry.xpub);
    chains.push({
      chain,
      path: entry.path,
      fingerprint: (account.fingerprint >>> 0).toString(16).padStart(8, "0"),
    });
  }
  return { configured: true, path, network: bundle.network, createdAt: bundle.createdAt, chains };
}

/** Exposed for the CLI: the directory a bundle lives in (for permission repairs). */
export function watchOnlyDirectory(bundlePath: string): string {
  return dirname(resolve(bundlePath));
}
