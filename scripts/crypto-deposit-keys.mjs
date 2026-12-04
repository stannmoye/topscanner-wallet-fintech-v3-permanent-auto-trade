#!/usr/bin/env node
// Crypto deposit key CLI — BTC / ETH / USDT watch-only key management.
//
// The seed NEVER touches the internet-facing server. This tool is how the
// administrator (a) creates a seed OFFLINE, (b) copies only the public xpubs to
// the server, and (c) verifies the server's addresses still match the seed.
//
//   generate  Run OFFLINE. Prints a fresh 12/24-word seed and writes the
//             watch-only xpub bundle (no seed) to a file. Refuses to run on a
//             networked machine unless --allow-online is given.
//   derive    Run OFFLINE. Rebuild the watch-only xpub bundle from an EXISTING
//             seed (disaster recovery) without printing or storing the seed.
//   export    Copy the current xpub bundle to a portable file (server move).
//   import    Load an xpub bundle onto this server (writes 0600, dir 0700).
//   verify    Derive addresses from the stored xpubs and compare them to
//             crypto_deposit_addresses. Exits non-zero on ANY mismatch.
//
// Offline commands (generate/derive/export/import) run under plain `node`.
// `verify` reads the server derivation module, so run it via `tsx`
// (or `pnpm crypto:keys`).
//
// See docs/CRYPTO_DEPOSIT_WALLET_SYSTEM.md for the full procedure.

import "dotenv/config";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { networkInterfaces } from "node:os";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { generateMnemonic, mnemonicToSeedSync } from "@scure/bip39";
import { wordlist } from "@scure/bip39/wordlists/english.js";
import { HDKey } from "@scure/bip32";

/** Fixed account-level derivation paths — part of the address contract. */
export const WATCH_ONLY_DERIVATION_PATHS = {
  BTC: "m/84'/0'/0'",
  ETH: "m/44'/60'/0'",
  USDT: "m/44'/60'/0'",
};

const BUNDLE_ENV = "CRYPTO_DEPOSIT_XPUB_FILE";

function defaultBundlePath() {
  return resolve(process.cwd(), ".crypto-deposit", "xpub.json");
}

function resolveBundlePath(override) {
  const value = (override ?? process.env[BUNDLE_ENV] ?? "").trim();
  return value ? resolve(value) : defaultBundlePath();
}

/** True when the machine has a usable (non-loopback) network interface. */
export function machineIsOnline() {
  const interfaces = networkInterfaces();
  for (const addresses of Object.values(interfaces)) {
    for (const address of addresses ?? []) {
      if (!address.internal && (address.family === "IPv4" || address.family === "IPv6")) return true;
    }
  }
  return false;
}

/** Generate a BIP39 seed phrase (24 words by default; 12 with `--words 12`). */
export function generateSeedPhrase(words = 24) {
  if (words !== 12 && words !== 24) throw new Error("Seed phrase must be 12 or 24 words.");
  return generateMnemonic(wordlist, words === 24 ? 256 : 128);
}

/** Normalise (trim, lower-case, collapse spaces) and validate an existing seed. */
export function normalizeSeedPhrase(text) {
  const phrase = String(text ?? "").trim().toLowerCase().replace(/\s+/g, " ");
  const words = phrase ? phrase.split(" ") : [];
  if (words.length !== 12 && words.length !== 24) throw new Error("The seed must be 12 or 24 words.");
  return phrase;
}

/** Derive the account-level public xpubs (BTC/ETH/USDT) from a seed phrase. */
export function xpubsFromMnemonic(mnemonic, network = "mainnet") {
  const seed = mnemonicToSeedSync(mnemonic);
  const master = HDKey.fromMasterSeed(seed);
  const xpubs = {
    BTC: master.derive(WATCH_ONLY_DERIVATION_PATHS.BTC).publicExtendedKey,
    ETH: master.derive(WATCH_ONLY_DERIVATION_PATHS.ETH).publicExtendedKey,
  };
  // USDT (ERC-20) reuses the Ethereum account key.
  xpubs.USDT = xpubs.ETH;
  return { network, xpubs };
}

/** Build a watch-only xpub bundle object (no seed material). */
export function buildBundle(mnemonic, { network = "mainnet", createdAt = new Date().toISOString() } = {}) {
  const { xpubs } = xpubsFromMnemonic(mnemonic, network);
  const chains = {};
  for (const chain of ["BTC", "ETH", "USDT"]) {
    chains[chain] = { path: WATCH_ONLY_DERIVATION_PATHS[chain], xpub: xpubs[chain] };
  }
  return { version: 1, network, createdAt, chains };
}

function writePrivateFile(target, contents, { force = false } = {}) {
  mkdirSync(dirname(target), { recursive: true, mode: 0o700 });
  if (existsSync(target) && !force) {
    throw new Error(`${target} already exists. Re-run with --force to overwrite (this changes the deposit addresses).`);
  }
  writeFileSync(target, contents, { mode: 0o600 });
  if (process.platform !== "win32") {
    chmodSync(dirname(target), 0o700);
    chmodSync(target, 0o600);
  }
}

function bundleWarnings(target) {
  const warnings = [];
  if (target.includes(`${resolve(process.cwd(), "client")}`) || target.includes(`${resolve(process.cwd(), "dist")}`)) {
    warnings.push("The bundle path is inside the web root. Keep it outside anything the web server serves.");
  }
  return warnings;
}

function parseArgs(argv) {
  const [command, ...rest] = argv;
  const flags = {};
  for (let i = 0; i < rest.length; i += 1) {
    const arg = rest[i];
    if (!arg.startsWith("--")) continue;
    const [key, inlineValue] = arg.slice(2).split("=");
    if (inlineValue !== undefined) flags[key] = inlineValue;
    else if (rest[i + 1] && !rest[i + 1].startsWith("--")) flags[key] = rest[(i += 1)];
    else flags[key] = true;
  }
  return { command, flags };
}

async function loadServerModule() {
  // The derivation module is TypeScript; under plain `node` this only works when
  // invoked through `tsx`. Offline commands do not need it.
  return import("../server/cryptoDepositsWatchOnly.ts");
}

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

function commandGenerate(flags) {
  const words = flags.words ? Number(flags.words) : 24;
  const network = flags.network === "testnet" ? "testnet" : "mainnet";
  const target = resolveBundlePath(typeof flags.out === "string" ? flags.out : undefined);

  if (machineIsOnline() && !flags["allow-online"]) {
    console.error(
      "\n[STOP] This machine appears to be ONLINE.\n" +
        "  A seed must be created on a machine that is offline (or air-gapped).\n" +
        "  If you understand the risk, re-run with --allow-online.\n",
    );
    process.exitCode = 1;
    return;
  }

  const mnemonic = generateSeedPhrase(words);
  const bundle = buildBundle(mnemonic, { network });
  writePrivateFile(target, JSON.stringify(bundle, null, 2), { force: Boolean(flags.force) });

  console.log("\n====================  SEED PHRASE — WRITE ON PAPER  ====================");
  console.log(mnemonic);
  console.log("========================================================================");
  console.log("\nWrite this down on paper (two copies, two places). NEVER type it into the");
  console.log("server, a chat, an email or a password manager. Without it the deposit");
  console.log("funds cannot be swept.\n");
  console.log(`Watch-only bundle written to: ${target} (mode 0600, no seed inside)`);
  console.log(`Network: ${network}`);
  console.log(`BTC xpub: ${bundle.chains.BTC.xpub}`);
  console.log(`ETH xpub: ${bundle.chains.ETH.xpub}`);
  for (const warning of bundleWarnings(target)) console.warn(`[warn] ${warning}`);
  console.log("\nNext: copy this bundle to the server and run `crypto-deposit-keys import`,");
  console.log("then `verify`. See docs/CRYPTO_DEPOSIT_WALLET_SYSTEM.md.\n");
}

async function commandDerive(flags) {
  const network = flags.network === "testnet" ? "testnet" : "mainnet";
  const target = resolveBundlePath(typeof flags.out === "string" ? flags.out : undefined);

  if (machineIsOnline() && !flags["allow-online"]) {
    console.error(
      "\n[STOP] This machine appears to be ONLINE.\n" +
        "  Recovering the watch-only bundle from a seed must be done on a machine that is offline.\n" +
        "  If you understand the risk, re-run with --allow-online.\n",
    );
    process.exitCode = 1;
    return;
  }

  const from = typeof flags.from === "string" ? flags.from : null;
  let text;
  if (from) text = readFileSync(resolve(from), "utf8");
  else if (!process.stdin.isTTY) text = readFileSync(0, "utf8");
  else throw new Error("Provide the existing seed with --from <file> (or pipe it on stdin).");

  // The seed is used only to derive the public xpubs and is never written.
  const bundle = buildBundle(normalizeSeedPhrase(text), { network });
  writePrivateFile(target, JSON.stringify(bundle, null, 2), { force: Boolean(flags.force) });

  console.log(`\nRebuilt watch-only bundle from the existing seed -> ${target} (mode 0600, no seed inside).`);
  console.log(`Network: ${network}`);
  console.log(`BTC xpub: ${bundle.chains.BTC.xpub}`);
  console.log(`ETH xpub: ${bundle.chains.ETH.xpub}`);
  console.log("\nThe seed was NOT stored anywhere by this command.");
  console.log("Next: run `crypto-deposit-keys verify` to confirm the database addresses match.\n");
}

async function commandExport(flags) {
  const { parseWatchOnlyBundle, resolveWatchOnlyPath } = await loadServerModule();
  const source = resolveWatchOnlyPath(typeof flags.in === "string" ? flags.in : undefined);
  const target = resolve(typeof flags.out === "string" ? flags.out : `crypto-deposit-xpub-export.json`);
  const bundle = parseWatchOnlyBundle(readFileSync(source, "utf8"));
  writePrivateFile(target, JSON.stringify(bundle, null, 2), { force: Boolean(flags.force) });
  console.log(`Exported watch-only bundle (no seed) to ${target} (mode 0600).`);
  console.log("Copy this file to the new server and run `crypto-deposit-keys import --in <file>`.");
}

async function commandImport(flags) {
  const { parseWatchOnlyBundle } = await loadServerModule();
  const sourceArg = typeof flags.in === "string" ? flags.in : null;
  if (!sourceArg) throw new Error("Import needs --in <file> (the exported xpub bundle).");
  const target = resolveBundlePath(typeof flags.out === "string" ? flags.out : undefined);
  const bundle = parseWatchOnlyBundle(readFileSync(resolve(sourceArg), "utf8"));
  writePrivateFile(target, JSON.stringify(bundle, null, 2), { force: Boolean(flags.force) });
  console.log(`Imported watch-only bundle to ${target} (mode 0600).`);
  for (const warning of bundleWarnings(target)) console.warn(`[warn] ${warning}`);
}

async function commandVerify(flags) {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) throw new Error("DATABASE_URL is required for verify.");
  const { parseWatchOnlyBundle, resolveWatchOnlyPath, diffDerivedAddresses, CRYPTO_DEPOSIT_CHAINS } =
    await loadServerModule();
  const { default: mysql } = await import("mysql2/promise");

  const bundle = parseWatchOnlyBundle(readFileSync(resolveWatchOnlyPath(flags["xpub-file"]), "utf8"));
  const url = new URL(databaseUrl);
  if (!["mysql:", "mariadb:"].includes(url.protocol)) throw new Error("DATABASE_URL must be mysql:// or mariadb://");
  if (url.protocol === "mariadb:") url.protocol = "mysql:";
  url.searchParams.set("timezone", "Z");
  const connection = await mysql.createConnection(url.toString());

  let totalRows = 0;
  let totalMismatches = 0;
  const chains = flags.chain ? [String(flags.chain).toUpperCase()] : CRYPTO_DEPOSIT_CHAINS;
  try {
    for (const chain of chains) {
      if (!bundle.chains[chain]) {
        console.log(`${chain}: no xpub configured — skipping (set one with import before issuing addresses).`);
        continue;
      }
      const [rows] = await connection.query(
        "SELECT derivationIndex, address, userId FROM crypto_deposit_addresses WHERE chain = ? ORDER BY derivationIndex",
        [chain],
      );
      totalRows += rows.length;
      const mismatches = diffDerivedAddresses(bundle, chain, rows);
      if (mismatches.length === 0) {
        console.log(`${chain}: OK — ${rows.length} address(es) match the xpub.`);
        continue;
      }
      totalMismatches += mismatches.length;
      console.error(`${chain}: ${mismatches.length} MISMATCH(ES) — do NOT sweep until resolved:`);
      for (const mismatch of mismatches.slice(0, 20)) {
        console.error(`  index ${mismatch.derivationIndex}: db=${mismatch.stored} xpub=${mismatch.expected}`);
      }
    }
  } finally {
    await connection.end();
  }

  if (totalMismatches > 0) {
    console.error(`\nverify FAILED: ${totalMismatches} mismatch(es) across ${totalRows} address(es).`);
    process.exitCode = 1;
    return;
  }
  console.log(`\nverify OK: ${totalRows} address(es) reproduce exactly from the stored xpubs.`);
}

const COMMANDS = {
  generate: commandGenerate,
  derive: commandDerive,
  export: commandExport,
  import: commandImport,
  verify: commandVerify,
};

const USAGE = `Crypto deposit key CLI (BTC / ETH / USDT)

Usage: node scripts/crypto-deposit-keys.mjs <command> [options]

  generate   Create a seed OFFLINE and write the watch-only xpub bundle.
             --out <file>   bundle destination (default ${defaultBundlePath()})
             --words 12|24  seed length (default 24)
             --network mainnet|testnet
             --allow-online allow running on a networked machine (not advised)
             --force        overwrite an existing bundle
  derive     Rebuild the watch-only xpub bundle from an EXISTING seed OFFLINE
             (disaster recovery). The seed is never printed or stored.
             --from <file>  file holding the seed (or pipe it on stdin)
             --out <file>   bundle destination (default ${defaultBundlePath()})
             --network mainnet|testnet
             --allow-online allow running on a networked machine (not advised)
             --force        overwrite an existing bundle
  export     Copy the current xpub bundle to a portable file.
             --in <file> --out <file> [--force]
  import     Load an xpub bundle onto this server.
             --in <file> [--out <file>] [--force]
  verify     Compare stored addresses to the xpubs (needs DATABASE_URL; run via tsx).
             [--chain BTC|ETH|USDT] [--xpub-file <file>]
`;

function main() {
  const { command, flags } = parseArgs(process.argv.slice(2));
  const handler = COMMANDS[command];
  if (!handler) {
    console.log(USAGE);
    process.exitCode = command ? 1 : 0;
    return;
  }
  const result = handler(flags);
  if (result && typeof result.catch === "function") {
    result.catch((error) => {
      console.error(`[error] ${error instanceof Error ? error.message : String(error)}`);
      process.exitCode = 1;
    });
  }
}

const invokedDirectly =
  process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (invokedDirectly) main();

export { parseArgs, USAGE };
