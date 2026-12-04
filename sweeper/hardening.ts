// Program B process hardening (Stage 7).
//
// The sweeper is the only component that ever holds the seed, and only for the
// duration of one sweep. This module keeps two of the "no seed on disk" promises
// verifiable:
//
//   * no core dumps — a crash must never write a memory dump (which could
//     contain the seed) to disk. Run the sweeper under `ulimit -c 0` or, for the
//     systemd unit, `LimitCORE=0` (see `sweeper/sweeper.service`).
//   * a single check the entry point calls before opening the admin surface, so
//     an operator is warned when the process is not hardened.
//
// It reads `/proc/self/limits` (Linux) and is injectable so it is unit-testable
// without depending on the host's real limits.

import { readFile } from "node:fs/promises";

/** Set to `1`/`true`/`yes` to make the sweeper *refuse to start* when unhardened. */
export const SWEEPER_HARDENING_REQUIRED_ENV = "SWEEPER_REQUIRE_HARDENING";

export type CoreLimit = { soft: number | null; hard: number | null };

export type ReadFileLike = (path: string) => Promise<string>;

const defaultReadFile: ReadFileLike = (path) => readFile(path, "utf8");

/**
 * Parse the `Max core file size` line of a `/proc/self/limits`-style payload.
 * Returns `null` when the line is absent or unparseable (treated as "unknown",
 * which fails closed because {@link isCoreDumpDisabled} then returns false).
 */
export function parseRlimitCore(limitsText: string): CoreLimit | null {
  const match = /^Max core file size\s+(\S+)\s+(\S+)/m.exec(String(limitsText ?? ""));
  if (!match) return null;
  const parse = (value: string): number | null => {
    if (/^unlimited$/i.test(value)) return Number.POSITIVE_INFINITY;
    return /^\d+$/.test(value) ? Number(value) : null;
  };
  return { soft: parse(match[1]), hard: parse(match[2]) };
}

/** True only when the core-dump limit is explicitly disabled (soft and hard 0). */
export function isCoreDumpDisabled(limit: CoreLimit | null): boolean {
  return limit !== null && limit.soft === 0 && limit.hard === 0;
}

/** Read the current process's core-dump limit; `null` when it cannot be read. */
export async function readSelfCoreLimit(readFileImpl: ReadFileLike = defaultReadFile): Promise<CoreLimit | null> {
  try {
    return parseRlimitCore(await readFileImpl("/proc/self/limits"));
  } catch {
    return null;
  }
}

export type HardenOptions = {
  /** Force the require-hardening behaviour instead of reading the environment. */
  require?: boolean;
  readFileImpl?: ReadFileLike;
  log?: (message: string) => void;
};

/**
 * Check that core dumps are disabled for this process. Returns the observed limit.
 * Throws when hardening is required (or `SWEEPER_REQUIRE_HARDENING` is set) and
 * core dumps are enabled; otherwise logs a warning and continues.
 */
export async function assertSweeperHardened(options: HardenOptions = {}): Promise<CoreLimit | null> {
  const requireFlag =
    options.require ?? /^(1|true|yes)$/i.test(String(process.env[SWEEPER_HARDENING_REQUIRED_ENV] ?? "").trim());
  let limit: CoreLimit | null = null;
  try {
    limit = await readSelfCoreLimit(options.readFileImpl);
  } catch {
    limit = null;
  }
  if (isCoreDumpDisabled(limit)) return limit;
  const message =
    "Core dumps are enabled for this process. Start the sweeper with `ulimit -c 0` (or systemd `LimitCORE=0`) so a crash can never write the seed to disk. Set SWEEPER_REQUIRE_HARDENING=1 to make this fatal.";
  if (requireFlag) throw new Error(message);
  (options.log ?? ((text: string) => console.error(text)))(message);
  return limit;
}

/**
 * A representative systemd unit for the sweeper. Kept in code so the security
 * tests can assert the hardening directives are present and the on-disk unit
 * (`sweeper/sweeper.service`) cannot silently lose them.
 */
export const SWEEPER_SYSTEMD_UNIT = `[Unit]
Description=Arbitrade crypto sweeper (offline, SSH-only)
After=network-online.target

[Service]
Type=simple
User=arbitrade-sweeper
WorkingDirectory=/opt/arbitrade
EnvironmentFile=/etc/arbitrade/sweeper.env
ExecStart=/usr/bin/env bash -lc 'ulimit -c 0 && exec pnpm sweeper'
Restart=on-failure
RestartSec=5

# No core dumps (a dump could contain the seed) and no swap-friendly temp.
LimitCORE=0
PrivateTmp=true
NoNewPrivileges=true
ProtectSystem=full
ProtectHome=true
ReadWritePaths=/opt/arbitrade/.crypto-deposit

[Install]
WantedBy=multi-user.target
`;
