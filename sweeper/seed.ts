// Seed handling for the offline sweeper.
//
// The sweeper is the ONLY component that ever sees the depositor seed, and only
// for the duration of one sweep. It derives every deposit address from the seed
// and compares them to the database BEFORE any signing: one mismatch aborts the
// whole sweep and nothing is sent.
//
// This module is intentionally self-contained (no import of the web server or
// its DB) so it can run on an air-gapped/offline machine. The derivation scheme
// mirrors `server/cryptoDepositsWatchOnly.ts` exactly:
//   BTC      : BIP84 m/84'/0'/0'/0/<index> -> p2wpkh (bc1… / tb1…)
//   ETH/USDT : BIP44 m/44'/60'/0'/0/<index> -> 0x…
// A contract test asserts the two agree for the same mnemonic.

import { HDKey } from "@scure/bip32";
import { mnemonicToSeedSync, validateMnemonic } from "@scure/bip39";
import { wordlist } from "@scure/bip39/wordlists/english.js";
import { SigningKey, Wallet } from "ethers";
import { networks, payments } from "bitcoinjs-lib";
import { normalizeCryptoAddress } from "@shared/crypto-deposits";
import type { SweeperNetwork } from "./shared";

const BTC_PATH = "m/84'/0'/0'";
const EVM_PATH = "m/44'/60'/0'";

/** Validate a BIP39 mnemonic and return a normalised (trimmed) phrase. */
export function assertMnemonic(mnemonic: string): string {
  const phrase = String(mnemonic ?? "").trim().replace(/\s+/g, " ");
  if (!validateMnemonic(phrase, wordlist)) {
    throw new Error("The seed phrase is not a valid BIP39 mnemonic. Check every word and try again.");
  }
  return phrase;
}

export type DerivedKeys = {
  network: SweeperNetwork;
  /** Account-level private HD node for BTC (m/84'/0'/0'). */
  btcAccount: HDKey;
  /** Account-level private HD node for ETH/USDT (m/44'/60'/0'). */
  evmAccount: HDKey;
};

/**
 * Derive the account-level private nodes from a mnemonic. The caller MUST wipe
 * the returned nodes when done (see {@link wipeKeys}).
 */
export function deriveKeys(mnemonic: string, network: SweeperNetwork): DerivedKeys {
  const phrase = assertMnemonic(mnemonic);
  const seed = mnemonicToSeedSync(phrase, "");
  const master = HDKey.fromMasterSeed(seed);
  wipeBytes(seed);
  const btcAccount = master.derive(BTC_PATH);
  const evmAccount = master.derive(EVM_PATH);
  return { network, btcAccount, evmAccount };
}

function bitcoinNetwork(network: SweeperNetwork) {
  return network === "testnet" ? networks.testnet : networks.bitcoin;
}

function btcChild(keys: DerivedKeys, index: number): HDKey {
  if (!Number.isInteger(index) || index < 0) throw new Error("Derivation index must be a non-negative integer.");
  return keys.btcAccount.deriveChild(0).deriveChild(index);
}

function evmChild(keys: DerivedKeys, index: number): HDKey {
  if (!Number.isInteger(index) || index < 0) throw new Error("Derivation index must be a non-negative integer.");
  return keys.evmAccount.deriveChild(0).deriveChild(index);
}

/** The BTC deposit address for an index (bech32). */
export function btcAddressAt(keys: DerivedKeys, index: number): string {
  const child = btcChild(keys, index);
  if (!child.publicKey) throw new Error("Derived BTC child key has no public key.");
  const payment = payments.p2wpkh({ pubkey: Buffer.from(child.publicKey), network: bitcoinNetwork(keys.network) });
  if (!payment.address) throw new Error("Failed to derive a BTC address.");
  return normalizeCryptoAddress("BTC", payment.address);
}

/** The ETH/USDT deposit address for an index (0x…, lower-cased). */
export function evmAddressAt(keys: DerivedKeys, index: number): string {
  const child = evmChild(keys, index);
  if (!child.privateKey) throw new Error("Derived EVM child key has no private key.");
  const address = new Wallet(`0x${Buffer.from(child.privateKey).toString("hex")}`).address;
  return normalizeCryptoAddress("ETH", address);
}

/** A bitcoinjs-compatible signer (64-byte compact signatures) for one BTC key. */
export type BtcKeySigner = {
  publicKey: Uint8Array;
  sign(hash: Uint8Array, lowR?: boolean): Uint8Array;
};

/** Build a signer for the BTC key at `index`. */
export function btcSignerAt(keys: DerivedKeys, index: number): BtcKeySigner {
  const child = btcChild(keys, index);
  if (!child.privateKey || !child.publicKey) throw new Error("Derived BTC child key is incomplete.");
  const priv = Buffer.from(child.privateKey);
  const publicKey = Uint8Array.from(child.publicKey);
  return {
    publicKey,
    sign(hash: Uint8Array): Uint8Array {
      const signature = new SigningKey(`0x${priv.toString("hex")}`).sign(hash);
      return Uint8Array.from(Buffer.from(signature.compactSerialized.slice(2), "hex"));
    },
  };
}

/** The EVM private key (0x…) at `index`, for ethers. */
export function evmPrivateKeyAt(keys: DerivedKeys, index: number): string {
  const child = evmChild(keys, index);
  if (!child.privateKey) throw new Error("Derived EVM child key is incomplete.");
  return `0x${Buffer.from(child.privateKey).toString("hex")}`;
}

export type SeedMismatch = { chain: string; derivationIndex: number; expected: string; stored: string };

/** The stored addresses grouped by chain, as read (read-only) from the database. */
export type StoredRowsByChain = Partial<Record<"BTC" | "ETH" | "USDT", Array<{ derivationIndex: number; address: string }>>>;

/**
 * Derive every stored address from already-derived keys and compare. Returns
 * every mismatch; an empty array means the keys reproduce the database exactly.
 * The caller owns the keys (and must wipe them).
 */
export function verifySeedWithKeys(keys: DerivedKeys, rowsByChain: StoredRowsByChain): { ok: boolean; mismatches: SeedMismatch[]; checked: number } {
  const mismatches: SeedMismatch[] = [];
  let checked = 0;
  for (const chain of ["BTC", "ETH", "USDT"] as const) {
    const rows = rowsByChain[chain] ?? [];
    for (const row of rows) {
      checked += 1;
      const expected = chain === "BTC" ? btcAddressAt(keys, row.derivationIndex) : evmAddressAt(keys, row.derivationIndex);
      const stored = normalizeCryptoAddress(chain, row.address);
      if (expected !== stored) mismatches.push({ chain, derivationIndex: row.derivationIndex, expected, stored });
    }
  }
  return { ok: mismatches.length === 0, mismatches, checked };
}

/**
 * Derive each stored address from the seed and compare. Returns every mismatch;
 * an empty array means the seed reproduces the database exactly. Derives and
 * then wipes its own keys. Pure.
 */
export function verifySeed(mnemonic: string, network: SweeperNetwork, rowsByChain: StoredRowsByChain): { ok: boolean; mismatches: SeedMismatch[]; checked: number } {
  const keys = deriveKeys(mnemonic, network);
  try {
    return verifySeedWithKeys(keys, rowsByChain);
  } finally {
    wipeKeys(keys);
  }
}

/** A watch-only bundle (public xpubs only) — for display/verify parity. */
export function watchOnlyBundleFromKeys(keys: DerivedKeys, createdAt = new Date().toISOString()) {
  return {
    version: 1 as const,
    network: keys.network,
    createdAt,
    chains: {
      BTC: { path: BTC_PATH, xpub: keys.btcAccount.publicExtendedKey },
      ETH: { path: EVM_PATH, xpub: keys.evmAccount.publicExtendedKey },
      USDT: { path: EVM_PATH, xpub: keys.evmAccount.publicExtendedKey },
    },
  };
}

// ---------------------------------------------------------------------------
// Memory hygiene
// ---------------------------------------------------------------------------

/** Overwrite a byte buffer in place (best-effort; JS strings cannot be wiped). */
export function wipeBytes(bytes: Uint8Array | Buffer | null | undefined): void {
  if (bytes && bytes.length) bytes.fill(0);
}

/** Overwrite the account nodes' private keys in place. */
export function wipeKeys(keys: DerivedKeys | null | undefined): void {
  if (!keys) return;
  wipeBytes(keys.btcAccount.privateKey ?? undefined);
  wipeBytes(keys.evmAccount.privateKey ?? undefined);
}
