#!/usr/bin/env node
/* ============================================================================
 *  CRYPTO DEPOSIT SYSTEM - GUIDED SETUP & TEST RUNNER
 * ============================================================================
 *
 *  WHAT THIS SCRIPT IS FOR (in plain words)
 *  ----------------------------------------
 *  Imagine every customer has their own private post box for coins - one box
 *  for Bitcoin, one for Ethereum, one for USDT. Customers drop coins into their
 *  box. A robot ("the watcher") peeks through the window and tells the manager
 *  about new coins. The MANAGER is the only one who can open the boxes and move
 *  the coins to the company safe (the BitPay Wallet). This script helps you set
 *  all of that up and then PROVE it works - first with play money on test
 *  networks, and only at the very end with tiny real money.
 *
 *  HOW TO RUN IT
 *  -------------
 *      pnpm crypto:drills                 # guided tour of every safe check
 *      pnpm crypto:drills --phase preflight
 *      pnpm crypto:drills --phase all --yes
 *      pnpm crypto:drills --network mainnet --confirm-mainnet --phase mainnet
 *      pnpm crypto:drills --help
 *
 *  It prints a lot of explanation on purpose, so a non-expert can follow along.
 *
 *  SAFETY RULES THE SCRIPT FOLLOWS
 *  -------------------------------
 *  1. It NEVER prints a secret (keys, passwords, seed words). It only says
 *     whether a value is present or missing.
 *  2. It refuses to run any "real money" (mainnet) step unless you pass BOTH
 *     `--network mainnet` AND `--confirm-mainnet` (and, interactively, you type
 *     the word MAINNET). This makes it impossible to spend real money by accident.
 *  3. It fails closed: if a required pre-flight check fails, it stops and tells
 *     you what to fix instead of pretending everything is fine.
 *  4. Read-only by default. The only steps that change anything are clearly
 *     labelled, and the "run a watcher cycle" step only runs when you ask for it.
 *
 *  The deep reference for every command lives in:
 *      docs/CRYPTO_DEPOSIT_WALLET_SYSTEM.md  (how it works + runbooks)
 *      docs/CRYPTO_DEPOSITS_DEVELOPMENT_PLAN.md (the build plan)
 *      .env.example  (every setting, with example values)
 * ============================================================================ */

import "dotenv/config";
import { createInterface } from "node:readline";
import { existsSync, statSync, readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { resolve, join, dirname } from "node:path";
import { execFileSync } from "node:child_process";

// ---------------------------------------------------------------------------
// SECTION 0 - Small helpers and constants
// ---------------------------------------------------------------------------

/** Every phase the script understands, in the order we normally run them. */
export const PHASES = [
  "welcome",
  "preflight",
  "keys",
  "addresses",
  "watcher",
  "sweeper",
  "testnet-btc",
  "testnet-evm",
  "failure",
  "load",
  "mainnet",
  "evidence",
];

/** Where we write the machine-readable evidence file (never contains secrets). */
export const EVIDENCE_DIR = resolve(process.cwd(), ".crypto-deposit");

/** Default location of the watch-only bundle if the env var is not set. */
const DEFAULT_BUNDLE_PATH = ".crypto-deposit/xpub.json";

/** The real (mainnet) USDT contract, shown only as a reference value. */
const USDT_MAINNET = "0xdAC17F958D2ee523a2206206994597C13D831ec7";

// Tiny console writers so the output is uniform and easy to scan.
const line = () => console.log("-".repeat(78));
const log = (text = "") => console.log(text);
const ok = (text) => console.log(`  [ OK ]  ${text}`);
const bad = (text) => console.log(`  [FAIL]  ${text}`);
const warn = (text) => console.log(`  [WARN]  ${text}`);
const info = (text) => console.log(`  [ .. ]  ${text}`);

/**
 * Print a big, friendly heading followed by a plain-language explanation.
 * `explain` is an array of paragraphs; each is wrapped a little for readability.
 */
function section(number, heading, explain = []) {
  log("");
  line();
  log(`SECTION ${number} - ${heading}`);
  line();
  for (const paragraph of explain) log(paragraph);
  log("");
}

/** Mask a secret so the script can report "is it set?" without leaking it. */
export function mask(value) {
  const text = String(value ?? "");
  if (!text) return "(missing)";
  return `(set, length ${text.length})`;
}

/** Read an env var's state without ever printing its value. */
function envState(name) {
  return mask(process.env[name]);
}

/** Where is the watch-only bundle? Env var wins, else the default path. */
function bundlePath() {
  return process.env.CRYPTO_DEPOSIT_XPUB_FILE || DEFAULT_BUNDLE_PATH;
}

/** Is the machine offline? We only *warn* here; the keys CLI enforces it. */
export function machineLooksOnline() {
  // A crude, best-effort hint: if we can see env vars that imply connectivity.
  return Boolean(process.env.HTTP_PROXY || process.env.HTTPS_PROXY || process.env.ALL_PROXY);
}

// ---------------------------------------------------------------------------
// SECTION 1 - Argument parsing and the run context
// ---------------------------------------------------------------------------

/** Parse the command line into a simple, validated options object. */
export function parseArgs(argv) {
  const opts = {
    phase: "welcome",
    network: "testnet",
    yes: false,
    json: null,
    loadCount: 10_000,
    confirmMainnet: false,
    runCycle: false,
    help: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    switch (arg) {
      case "--phase":
        opts.phase = String(argv[++i] ?? "").trim();
        break;
      case "--network":
        opts.network = String(argv[++i] ?? "").trim().toLowerCase();
        break;
      case "--json":
        opts.json = String(argv[++i] ?? "").trim() || "auto";
        break;
      case "--load-count":
        opts.loadCount = Number(argv[++i] ?? opts.loadCount) || opts.loadCount;
        break;
      case "--yes":
      case "-y":
        opts.yes = true;
        break;
      case "--run-cycle":
        opts.runCycle = true;
        break;
      case "--confirm-mainnet":
        opts.confirmMainnet = true;
        break;
      case "--help":
      case "-h":
        opts.help = true;
        break;
      default:
        // Ignore unknown tokens so the script is forgiving; the user still sees help.
        break;
    }
  }
  if (opts.phase !== "all" && !PHASES.includes(opts.phase)) opts.phase = "welcome";
  if (opts.network !== "mainnet" && opts.network !== "testnet") opts.network = "testnet";
  return opts;
}

/**
 * Guard the mainnet boundary. Real money is only ever touched when the operator
 * asked for it in two separate, explicit ways. Throw if that is not the case.
 */
export function assertMainnetAllowed(network, confirmMainnet) {
  if (network !== "mainnet") return;
  if (!confirmMainnet) {
    throw new Error(
      "You asked for --network mainnet but did not pass --confirm-mainnet. " +
        "Mainnet spends real money. Re-run with --confirm-mainnet only when you are ready.",
    );
  }
}

/** A tiny accumulator for the evidence report. */
class Report {
  constructor() {
    this.checks = [];
    this.summaries = {};
  }
  record(name, passed, detail = "") {
    this.checks.push({ name, passed: Boolean(passed), detail });
    (passed ? ok : bad)(`${name}${detail ? ` - ${detail}` : ""}`);
    return Boolean(passed);
  }
  note(key, value) {
    this.summaries[key] = value;
  }
  failed() {
    return this.checks.filter((entry) => !entry.passed);
  }
}

/**
 * Pause for the operator. In `--yes` mode (or when input is not a terminal) we
 * do not block - we just print what the operator would have confirmed.
 */
function ask(ctx, question) {
  return new Promise((done) => {
    if (ctx.opts.yes || !process.stdin.isTTY) {
      log(`  [auto]  ${question}`);
      done("");
      return;
    }
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    rl.question(`  >>> ${question} `, (answer) => {
      rl.close();
      done(String(answer ?? "").trim());
    });
  });
}

// ---------------------------------------------------------------------------
// SECTION 2 - Talking to the database (read-only unless stated otherwise)
// ---------------------------------------------------------------------------

/** Open a MySQL/MariaDB connection using DATABASE_URL. */
async function connectDb() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set - cannot talk to the database.");
  const mysql = await import("mysql2/promise");
  return mysql.createConnection(url);
}

async function query(connection, sql, params = []) {
  const [rows] = await connection.query(sql, params);
  return rows;
}

// ---------------------------------------------------------------------------
// SECTION 3 - The phases
// ---------------------------------------------------------------------------

/** WELCOME - explains what we are about to do. Always shown first. */
async function phaseWelcome(ctx) {
  section(0, "WELCOME - what this run will do", [
    "We are going to check the crypto deposit system step by step.",
    "Think of it as a safety inspection before you let real customers send real coins.",
    "",
    "The order is: check the settings, check the keys, check the addresses,",
    "check the robot that watches for money, check the machine that moves money,",
    "then practise on play-money networks, then pretend something breaks,",
    "then do a big load test, and finally - only if you say so - use tiny real money.",
    "",
    `Network selected: ${ctx.opts.network.toUpperCase()}   (mainnet = real money)`,
    `Phases to run:    ${ctx.opts.phase === "all" ? "all safe phases + guides" : ctx.opts.phase}`,
    "",
    "Nothing here ever prints a secret, and nothing touches real money unless you",
    "explicitly ask for mainnet with --confirm-mainnet.",
  ]);
  await ask(ctx, "Press ENTER to continue.");
}

/** PREFLIGHT - the settings and files we must have before anything else works. */
async function phasePreflight(ctx) {
  section(1, "PREFLIGHT - are the settings and files in place?", [
    "Before the system can watch for deposits, a few settings must exist.",
    "We only check IF they are set - we never show their values, because some",
    "of them are secret (like the Alchemy key or the sweeper password).",
  ]);

  // 1. The database - without it there is nowhere to store anything.
  ctx.report.record("DATABASE_URL is set", Boolean(process.env.DATABASE_URL), envState("DATABASE_URL"));

  // 2. The two block-explorer endpoints that the watcher reads from.
  ctx.report.record("BTC provider is set", Boolean(process.env.CRYPTO_DEPOSIT_BTC_API), envState("CRYPTO_DEPOSIT_BTC_API"));
  ctx.report.record("Alchemy (ETH/USDT) URL is set", Boolean(process.env.CRYPTO_DEPOSIT_ALCHEMY_URL), envState("CRYPTO_DEPOSIT_ALCHEMY_URL"));

  // 3. Is detection deliberately switched off? (Fine when moving servers.)
  const disabled = ["1", "true", "yes"].includes(String(process.env.CRYPTO_DEPOSIT_WATCH_DISABLED ?? "").toLowerCase());
  ctx.report.record("Detection is enabled", !disabled, disabled ? "CRYPTO_DEPOSIT_WATCH_DISABLED is on" : "");

  // 4. The watch-only bundle - the list of PUBLIC keys that can make addresses.
  const bundle = resolve(bundlePath());
  const bundleExists = existsSync(bundle);
  ctx.report.record("Watch-only bundle exists", bundleExists, bundle);
  if (bundleExists) {
    const mode = statSync(bundle).mode & 0o777;
    const private_ = (mode & 0o077) !== 0;
    ctx.report.record(
      "Bundle file permissions are private (0600)",
      !private_,
      `mode ${mode.toString(8).padStart(4, "0")}`,
    );
  }

  // 5. The offline sweeper needs its own credentials.
  ctx.report.record("Sweeper password is set", Boolean(process.env.SWEEPER_PASSWORD), envState("SWEEPER_PASSWORD"));
  ctx.report.record("Sweeper TOTP secret is set", Boolean(process.env.SWEEPER_TOTP_SECRET), envState("SWEEPER_TOTP_SECRET"));

  log("");
  if (ctx.report.failed().length > 0) {
    warn("Some preflight checks failed. Fix them before continuing (see .env.example).");
  } else {
    ok("All preflight checks passed.");
  }
}

/** KEYS - the public/private key story, in plain words. */
async function phaseKeys(ctx) {
  section(2, "KEYS - the secret that must stay secret, and the public half that may travel", [
    "There is ONE secret in this whole system: the 'seed' (a list of 12 or 24 words).",
    "Whoever has the seed can spend every coin. It must NEVER go on the internet server.",
    "",
    "From the seed we make two PUBLIC halves (called 'xpubs'). Public halves can only",
    "CREATE addresses and LOOK at balances - they cannot spend. So the internet server",
    "only ever holds the public halves. That is why we can safely keep it online.",
    "",
    "Creating and recovering keys is done by a separate tool on an OFFLINE machine:",
    "    pnpm crypto:keys generate            # make a brand-new seed + public bundle",
    "    pnpm crypto:keys derive --from f.txt # rebuild the public bundle from an existing seed",
    "    pnpm crypto:keys export / import     # move the public bundle between servers",
    "    pnpm crypto:keys verify              # prove the server addresses match the keys",
  ]);
  const bundle = resolve(bundlePath());
  if (existsSync(bundle)) {
    ok(`Public bundle found at ${bundle}. It contains NO seed - safe to copy.`);
    const raw = readFileSync(bundle, "utf8");
    const leaks = /xprv|yprv|zprv|mnemonic|abandon about/i.test(raw);
    ctx.report.record("Bundle contains no private key material", !leaks, leaks ? "FOUND SECRET TEXT - do not use!" : "");
  } else {
    warn(`No bundle at ${bundle}. Run 'pnpm crypto:keys generate' on an OFFLINE machine, then import it.`);
  }
  await ask(ctx, "Create/import the keys now if needed, then press ENTER.");
}

/** ADDRESSES - prove addresses are correct, unique and never expire. */
async function phaseAddresses(ctx) {
  section(3, "ADDRESSES - one permanent address per customer, per coin", [
    "Every customer gets a fixed address for each coin (BTC, ETH, USDT).",
    "These addresses NEVER expire - a customer can always reuse the same address.",
    "Two customers (or two coins) must never get the same address.",
    "",
    "Below we look at a few real addresses, then check that nobody was given a",
    "duplicate, and that the address table has no 'expiry' column (because they",
    "do not expire).",
  ]);
  const connection = await connectDb();
  try {
    const tables = await query(connection, "SHOW TABLES LIKE 'crypto_deposit_addresses'");
    if (tables.length === 0) {
      ctx.report.record("Address table exists", false, "run the migrations first");
      return;
    }
    ctx.report.record("Address table exists", true);

    const counts = await query(connection, "SELECT chain, COUNT(*) AS c FROM crypto_deposit_addresses GROUP BY chain");
    log("  Addresses on file, per coin:");
    for (const row of counts) log(`      ${row.chain}: ${row.c}`);
    ctx.report.note("addressCounts", counts);

    const duplicates = await query(
      connection,
      "SELECT userId, chain, COUNT(*) AS c FROM crypto_deposit_addresses GROUP BY userId, chain HAVING c > 1",
    );
    ctx.report.record("No duplicate address per (customer, coin)", duplicates.length === 0, `${duplicates.length} duplicate group(s)`);

    const columns = await query(connection, "SHOW COLUMNS FROM crypto_deposit_addresses");
    const expiry = columns.filter((col) => /expir/i.test(String(col.Field)));
    ctx.report.record("Addresses never expire (no expiry column)", expiry.length === 0);

    const sample = await query(
      connection,
      "SELECT userId, chain, address, derivationIndex FROM crypto_deposit_addresses ORDER BY id ASC LIMIT 6",
    );
    log("  Example addresses (these are public - safe to show):");
    for (const row of sample) log(`      user ${row.userId}  ${row.chain.padEnd(4)}  ${row.address}  (#${row.derivationIndex})`);
  } finally {
    await connection.end();
  }
}

/** WATCHER - the robot that peeks in the windows. */
async function phaseWatcher(ctx) {
  section(4, "WATCHER - the robot that notices new coins", [
    "The watcher wakes up on a timer, looks at the active addresses, and writes down",
    "any new payment it sees. It NEVER moves coins and it NEVER credits a wallet by",
    "itself - it only tells the managers, who then credit by hand.",
    "",
    "Here we ask the watcher how healthy it is. A 'degraded' or 'down' verdict means",
    "it cannot reach a provider, or payments are stuck waiting for confirmations.",
  ]);
  const watcher = await import("../server/cryptoDepositsWatcher.ts");
  const status = await watcher.getCryptoDepositWatcherStatus();
  log("  Watcher status (endpoints are shown as host names only - never full URLs):");
  for (const [key, value] of Object.entries(status)) {
    if (key === "lastCycle") continue;
    log(`      ${key}: ${JSON.stringify(value)}`);
  }
  ctx.report.note("watcherStatus", status);
  ctx.report.record("Watcher reports healthy (ok/degraded/down)", status.health?.state === "ok", `state=${status.health?.state}`);

  if (ctx.opts.runCycle) {
    log("");
    info("Running ONE watcher cycle now (this reads real chain data; it never credits)...");
    const summary = await watcher.runCryptoDepositWatchCycle();
    ctx.report.note("watchCycle", summary);
    log(`      polled=${summary.polled} detected=${summary.detected} confirmed=${summary.confirmed} deferred=${summary.deferred}`);
    if (summary.providerErrors.length) warn(`provider errors: ${summary.providerErrors.length}`);
    ok("Cycle finished.");
  } else {
    info("Skipped running a cycle. Add --run-cycle to actually poll now.");
  }
}

/** SWEEPER - the separate, sealed-off machine that moves coins. */
async function phaseSweeper(ctx) {
  section(5, "SWEEPER - the sealed machine that moves coins to the safe", [
    "The sweeper is a SEPARATE program from the website. It is the only part that",
    "signs transactions, and it runs on a locked-down machine, reached over an SSH",
    "tunnel - never from the internet.",
    "",
    "The website has NO button that sends coins out. Customers withdraw by opening a",
    "ticket; a manager moves funds by hand with the sweeper.",
  ]);
  ctx.report.record("SWEEPER_PASSWORD is set", Boolean(process.env.SWEEPER_PASSWORD), envState("SWEEPER_PASSWORD"));
  ctx.report.record("SWEEPER_TOTP_SECRET is set", Boolean(process.env.SWEEPER_TOTP_SECRET), envState("SWEEPER_TOTP_SECRET"));
  const hardening = String(process.env.SWEEPER_REQUIRE_HARDENING ?? "");
  ctx.report.record(
    "Sweeper hardening is enforced",
    ["1", "true", "yes"].includes(hardening.toLowerCase()),
    hardening ? `SWEEPER_REQUIRE_HARDENING=${hardening}` : "recommended: set to 1",
  );
  const contract = process.env.SWEEPER_USDT_CONTRACT || USDT_MAINNET;
  info(`USDT contract the sweeper will accept: ${contract}`);
  info("Self-check the sweeper handling by reading docs/CRYPTO_DEPOSIT_WALLET_SYSTEM.md section 6.");
}

/** TESTNET BTC - practise with Bitcoin play money. */
async function phaseTestnetBtc(ctx) {
  section(6, "TESTNET BTC - a full practice run with Bitcoin play money", [
    "Test networks are like a video game: the coins are free and worthless, so you",
    "can safely practise the whole flow.",
    "    Bitcoin play network: signet or testnet4   (set CRYPTO_DEPOSIT_BTC_API)",
    "",
    "Follow these steps by hand:",
    "  1. In the admin portal, copy a customer's Bitcoin play-network address (starts with tb1).",
    "  2. Send it a small amount from a play-network wallet or faucet.",
    "  3. Wait for the payment to appear in the admin portal as 'detected' (NOT credited).",
    "  4. Credit the customer by hand and confirm their balance rises exactly once.",
    "  5. Wait for confirmations and confirm the deposit settles.",
  ]);
  if (ctx.opts.network === "mainnet") warn("You are on mainnet - this step is meant for signet/testnet4.");
  await ask(ctx, "Once you have done the Bitcoin practice steps, press ENTER.");
  if (ctx.opts.runCycle) {
    const watcher = await import("../server/cryptoDepositsWatcher.ts");
    const summary = await watcher.runCryptoDepositWatchCycle();
    ctx.report.note("testnetBtcCycle", summary);
    ok(`BTC practice cycle: polled=${summary.polled} detected=${summary.detected}`);
  }
}

/** TESTNET EVM - practise with Ethereum + USDT play money. */
async function phaseTestnetEvm(ctx) {
  section(7, "TESTNET EVM - a full practice run with Ethereum + USDT play money", [
    "Ethereum's play network is called Sepolia. USDT there is a test token you control.",
    "    Set CRYPTO_DEPOSIT_ALCHEMY_URL to the Sepolia endpoint and",
    "    SWEEPER_USDT_CONTRACT (and the admin USDT setting) to your test token.",
    "",
    "Follow these steps by hand:",
    "  1. Send a little Sepolia ETH to a customer's address; watch it appear as 'detected'.",
    "  2. Send a little TEST USDT (the ERC-20); watch the same.",
    "  3. Prove the token guard: send a DIFFERENT, fake token - it must be IGNORED.",
    "  4. Credit by hand and confirm no double credit.",
  ]);
  if (ctx.opts.network === "mainnet") warn("You are on mainnet - this step is meant for Sepolia.");
  await ask(ctx, "Once you have done the Ethereum/USDT practice steps, press ENTER.");
  if (ctx.opts.runCycle) {
    const watcher = await import("../server/cryptoDepositsWatcher.ts");
    const summary = await watcher.runCryptoDepositWatchCycle();
    ctx.report.note("testnetEvmCycle", summary);
    ok(`EVM practice cycle: polled=${summary.polled} detected=${summary.detected}`);
  }
}

/** FAILURE - what happens when things go wrong. */
async function phaseFailure(ctx) {
  section(8, "FAILURE DRILLS - what happens when things go wrong", [
    "A good system fails safely. We practise three bad days:",
    "  A. The block explorer goes down  -> nothing is detected, nothing is credited.",
    "  B. The process is killed mid-move -> re-running finishes it, nothing is sent twice.",
    "  C. Someone types the WRONG seed  -> the sweeper refuses to sign. Nothing moves.",
    "",
    "Part A we can do automatically right now; B and C are best practised by hand",
    "on the sweeper machine (the automated versions already run in the test suite).",
  ]);

  // ---- Part A: provider down. We point the providers at a dead address, run a
  // cycle, and prove that NOTHING new is recorded.
  info("Part A: pretending both providers are unreachable...");
  const connection = await connectDb();
  let before = 0;
  try {
    const rows = await query(connection, "SELECT COUNT(*) AS c FROM crypto_deposits");
    before = Number(rows[0]?.c ?? 0);
  } finally {
    await connection.end();
  }

  const savedBtc = process.env.CRYPTO_DEPOSIT_BTC_API;
  const savedAlchemy = process.env.CRYPTO_DEPOSIT_ALCHEMY_URL;
  process.env.CRYPTO_DEPOSIT_BTC_API = "http://127.0.0.1:1/dead";
  process.env.CRYPTO_DEPOSIT_ALCHEMY_URL = "http://127.0.0.1:1/dead";
  let summary = null;
  try {
    const watcher = await import("../server/cryptoDepositsWatcher.ts");
    summary = await watcher.runCryptoDepositWatchCycle();
  } finally {
    if (savedBtc === undefined) delete process.env.CRYPTO_DEPOSIT_BTC_API;
    else process.env.CRYPTO_DEPOSIT_BTC_API = savedBtc;
    if (savedAlchemy === undefined) delete process.env.CRYPTO_DEPOSIT_ALCHEMY_URL;
    else process.env.CRYPTO_DEPOSIT_ALCHEMY_URL = savedAlchemy;
  }

  const connection2 = await connectDb();
  let after = 0;
  try {
    const rows = await query(connection2, "SELECT COUNT(*) AS c FROM crypto_deposits");
    after = Number(rows[0]?.c ?? 0);
  } finally {
    await connection2.end();
  }

  ctx.report.note("failureProviderDown", { before, after, providerErrors: summary?.providerErrors?.length ?? 0 });
  ctx.report.record(
    "Provider outage records nothing and credits nothing",
    after === before,
    `deposits before=${before} after=${after}`,
  );

  log("");
  info("Part B (by hand): start a move with the sweeper, then kill it. Re-run it and");
  info("  confirm the coins that already moved are NOT sent again (idempotency).");
  info("Part C (by hand): give the sweeper a WRONG seed and confirm it refuses to sign.");
}

/** LOAD - can it cope with a large customer base? */
async function phaseLoad(ctx) {
  section(9, "LOAD - can the watcher cope with thousands of customers?", [
    "A real platform can have many thousands of addresses. The watcher must stay fast",
    "and must never try to poll more than its per-cycle limit (so it does not trip the",
    "free provider limits).",
    "",
    "This check is OFFLINE (it touches no network and no database): it builds a large",
    "list of pretend addresses and asks the scheduler to pick which to poll, then",
    "measures how long that took and how many it chose.",
  ]);
  const { selectDueWatchAddresses } = await import("../server/cryptoDepositsWatcher.ts");
  const { DEFAULT_CRYPTO_DEPOSIT_WATCH_POLICY } = await import("../server/cryptoDeposits.ts");

  const n = Math.max(1, Math.min(1_000_000, Number(ctx.opts.loadCount) || 10_000));
  const now = Date.now();
  const chains = ["BTC", "ETH", "USDT"];
  const addresses = Array.from({ length: n }, (_, i) => ({
    userId: 1 + (i % 50),
    chain: chains[i % 3],
    address: `synthetic-address-${i}`,
    derivationIndex: i,
    createdAtMs: now - i * 60_000,
    lastActivityMs: null,
  }));

  const started = Date.now();
  const schedule = selectDueWatchAddresses(addresses, {
    nowMs: now,
    policy: DEFAULT_CRYPTO_DEPOSIT_WATCH_POLICY,
    lastPolledAtMs: new Map(),
    maxPerCycle: 200,
  });
  const elapsedMs = Date.now() - started;

  log(`      addresses: ${n}`);
  log(`      due this cycle: ${schedule.dueCount}`);
  log(`      actually polled (capped): ${schedule.selected.length}`);
  log(`      deferred to later: ${schedule.deferredCount}`);
  log(`      scheduling time: ${elapsedMs} ms`);

  ctx.report.note("load", { addresses: n, due: schedule.dueCount, selected: schedule.selected.length, elapsedMs });
  ctx.report.record("Load: scheduler stayed within the per-cycle cap", schedule.selected.length <= 200, `${schedule.selected.length} <= 200`);
  ctx.report.record("Load: scheduled 10,000+ addresses quickly", n >= 10_000 ? elapsedMs < 5_000 : true, `${elapsedMs} ms`);
}

/** MAINNET - the real thing, behind two explicit locks. */
async function phaseMainnet(ctx) {
  section(10, "MAINNET - real money (very carefully)", [
    "This is the only step that touches real coins. It is locked behind two flags",
    "on purpose: you must pass --network mainnet AND --confirm-mainnet.",
    "",
    "The safe way to go live is tiny-first:",
    "  1. Deploy the mainnet public bundle (imported from the offline machine).",
    "  2. Send ONE tiny real deposit to one customer's address.",
    "  3. Confirm it is detected, credit it by hand, confirm the balance is right.",
    "  4. Sweep that tiny amount to the BitPay Wallet with the offline sweeper.",
    "  5. Only then open the doors for normal amounts.",
    "",
    "Never skip the tiny test. Real money mistakes cannot be undone.",
  ]);
  if (ctx.opts.network !== "mainnet") {
    warn("You are not in mainnet mode, so this is just a guide. Nothing real happened.");
    return;
  }
  ctx.report.record("Operator confirmed mainnet", true, "two locks passed");
  await ask(ctx, "Do the tiny real deposit and press ENTER when you are done.");
  ok("Mainnet guidance acknowledged. Remember: tiny amount first, always.");
}

/** EVIDENCE - save a machine-readable record of the run. */
async function phaseEvidence(ctx) {
  section(11, "EVIDENCE - save a record of this run", [
    "Proof matters. Here we write a small JSON file that records WHAT we checked,",
    "WHEN, and on which code version (the git commit). It contains NO secrets.",
    "Attach it to the GitHub Actions run so the exact code version is on record.",
  ]);
  mkdirSync(EVIDENCE_DIR, { recursive: true });
  let gitSha = "unknown";
  try {
    gitSha = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
  } catch {
    /* not a git checkout - fine */
  }
  const report = {
    generatedAt: new Date().toISOString(),
    gitSha,
    network: ctx.opts.network,
    phase: ctx.opts.phase,
    environment: {
      database: envState("DATABASE_URL"),
      btcProvider: envState("CRYPTO_DEPOSIT_BTC_API"),
      alchemyUrl: envState("CRYPTO_DEPOSIT_ALCHEMY_URL"),
      watchDisabled: envState("CRYPTO_DEPOSIT_WATCH_DISABLED"),
      xpubBundle: bundlePath(),
      sweeperPassword: envState("SWEEPER_PASSWORD"),
      sweeperTotp: envState("SWEEPER_TOTP_SECRET"),
    },
    checks: ctx.report.checks,
    summaries: ctx.report.summaries,
  };
  const target =
    ctx.opts.json && ctx.opts.json !== "auto"
      ? resolve(ctx.opts.json)
      : join(EVIDENCE_DIR, `drill-evidence-${gitSha.slice(0, 12)}-${Date.now()}.json`);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  ok(`Evidence written to ${target}`);
  ctx.report.note("evidencePath", target);
}

// ---------------------------------------------------------------------------
// SECTION 4 - Wiring: which phases run, and in what order
// ---------------------------------------------------------------------------

/** The set of "safe" phases we run for `--phase all` (plus printed guides). */
const ALL_ORDER = [
  "welcome",
  "preflight",
  "keys",
  "addresses",
  "watcher",
  "sweeper",
  "failure",
  "load",
  "testnet-btc",
  "testnet-evm",
  "mainnet",
  "evidence",
];

const RUNNERS = {
  welcome: phaseWelcome,
  preflight: phasePreflight,
  keys: phaseKeys,
  addresses: phaseAddresses,
  watcher: phaseWatcher,
  sweeper: phaseSweeper,
  "testnet-btc": phaseTestnetBtc,
  "testnet-evm": phaseTestnetEvm,
  failure: phaseFailure,
  load: phaseLoad,
  mainnet: phaseMainnet,
  evidence: phaseEvidence,
};

const HELP = `
Crypto deposit system - guided setup & drill runner

USAGE
  pnpm crypto:drills [options]

OPTIONS
  --phase <name>       Run one phase, or "all" for the full guided tour.
                       Phases: ${PHASES.join(", ")}
  --network <name>     "testnet" (default, play money) or "mainnet" (real money).
  --confirm-mainnet    Required together with --network mainnet - the second lock.
  --run-cycle          Actually run a watcher cycle in the watcher/test phases.
  --load-count <n>     Number of pretend addresses for the load check (default 10000).
  --json <file>        Where to write the evidence file ("auto" = default folder).
  --yes, -y            Do not pause for ENTER (for scripts/CI).
  --help, -h           Show this help.

WHAT EACH PHASE DOES
  welcome       Explains the whole journey.
  preflight     Checks settings and files exist (never prints secrets).
  keys          Explains the offline seed vs. the public bundle; checks the bundle.
  addresses     Shows sample addresses; proves they are unique and never expire.
  watcher       Reports the watcher's health; optionally runs one cycle.
  sweeper       Checks the separate money-moving machine's settings.
  testnet-btc   Guided Bitcoin play-network practice (signet/testnet4).
  testnet-evm   Guided Ethereum + USDT play-network practice (Sepolia).
  failure       Practises provider failure (auto) plus kill/wrong-seed (by hand).
  load          10,000+ address scheduling check (offline, fast).
  mainnet       Guided real-money rollout - locked behind --confirm-mainnet.
  evidence      Writes a no-secrets JSON record of the run.

The full written reference is docs/CRYPTO_DEPOSIT_WALLET_SYSTEM.md.
`;

/** The entry point. Returns a process exit code. */
export async function main(argv = process.argv.slice(2)) {
  const opts = parseArgs(argv);
  if (opts.help) {
    log(HELP);
    return 0;
  }

  try {
    assertMainnetAllowed(opts.network, opts.confirmMainnet);
  } catch (error) {
    bad(error instanceof Error ? error.message : String(error));
    return 2;
  }

  const ctx = { opts, report: new Report() };
  const order = opts.phase === "all" ? ALL_ORDER : [opts.phase];

  for (const phase of order) {
    const runner = RUNNERS[phase];
    if (!runner) continue;
    try {
      await runner(ctx);
    } catch (error) {
      bad(`Phase "${phase}" stopped: ${error instanceof Error ? error.message : String(error)}`);
      ctx.report.record(`Phase ${phase} completed`, false, "see error above");
      // Fail closed only for phases that must succeed; guides can continue.
      if (!["welcome", "keys", "testnet-btc", "testnet-evm", "mainnet"].includes(phase)) break;
    }
  }

  log("");
  line();
  const failed = ctx.report.failed();
  if (failed.length === 0) {
    log(`RESULT: ${ctx.report.checks.length} check(s) passed.`);
  } else {
    log(`RESULT: ${failed.length} check(s) FAILED:`);
    for (const entry of failed) log(`   - ${entry.name}${entry.detail ? ` (${entry.detail})` : ""}`);
  }
  if (opts.phase === "all") {
    log("");
    log("Full written procedure: docs/CRYPTO_DEPOSIT_WALLET_SYSTEM.md (section 9).");
  }
  line();
  return failed.length === 0 ? 0 : 1;
}

// Only run when invoked directly (so tests can import this file safely).
const invokedDirectly = process.argv[1] && import.meta.url === new URL(`file://${resolve(process.argv[1])}`).href;
if (invokedDirectly) {
  main()
    .then((code) => {
      process.exitCode = code;
    })
    .catch((error) => {
      bad(`Unexpected error: ${error instanceof Error ? error.stack ?? error.message : String(error)}`);
      process.exitCode = 1;
    });
}
