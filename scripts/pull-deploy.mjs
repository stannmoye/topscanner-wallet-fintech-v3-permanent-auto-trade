#!/usr/bin/env node
/**
 * Server-side, on-demand "pull latest" deploy.
 *
 * Fetches the tracked branch (main by default) from the configured Git remote,
 * compares the local commit with the latest commit on the remote, and — only
 * when it is a safe fast-forward on a clean working tree — installs, builds,
 * restarts the service, and checks the health endpoint.
 *
 * Typical use on the server:
 *   node scripts/pull-deploy.mjs            # read-only: is an update available?
 *   node scripts/pull-deploy.mjs --apply    # apply it
 *
 * Safety by design:
 *   - pulls only the tracked branch from the configured remote (origin/main);
 *   - refuses to run on a dirty working tree (never overwrites local changes);
 *   - refuses anything that is not a fast-forward (never merges or forces);
 *   - if the local commit already equals the remote commit it is a no-op;
 *   - a lock file prevents two overlapping runs;
 *   - if install or build fails, the code is rolled back to the previous commit
 *     and the running service is left untouched.
 *
 * It never prints remote URLs, credentials, or environment values.
 */
import { spawnSync } from "node:child_process";
import { closeSync, openSync, unlinkSync, writeSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import process from "node:process";

const scriptPath = fileURLToPath(import.meta.url);
const defaultRoot = resolve(dirname(scriptPath), "..");

export const DEFAULT_BRANCH = "main";
export const DEFAULT_REMOTE = "origin";
export const DEFAULT_SERVICE = "arbitrade.service";
export const LOCK_FILE_NAME = ".pull-deploy.lock";

/**
 * Pure argument parser (no side effects) so it can be unit-tested.
 */
export function parseArgs(argv) {
  const options = {
    apply: false,
    branch: DEFAULT_BRANCH,
    remote: DEFAULT_REMOTE,
    service: DEFAULT_SERVICE,
    skipInstall: false,
    skipBuild: false,
    skipRestart: false,
    healthUrl: "",
    root: defaultRoot,
    help: false,
  };
  for (const arg of argv) {
    if (arg === "--apply") options.apply = true;
    else if (arg === "--check") options.apply = false;
    else if (arg === "--skip-install") options.skipInstall = true;
    else if (arg === "--skip-build") options.skipBuild = true;
    else if (arg === "--skip-restart") options.skipRestart = true;
    else if (arg === "--help" || arg === "-h") options.help = true;
    else if (arg.startsWith("--branch=")) options.branch = arg.slice("--branch=".length);
    else if (arg.startsWith("--remote=")) options.remote = arg.slice("--remote=".length);
    else if (arg.startsWith("--service=")) options.service = arg.slice("--service=".length);
    else if (arg.startsWith("--health-url=")) options.healthUrl = arg.slice("--health-url=".length);
    else if (arg.startsWith("--root=")) options.root = resolve(arg.slice("--root=".length));
    else throw new Error("Unknown option: " + arg);
  }
  return options;
}

/**
 * Pure decision function. Given the observed repository state it returns what
 * the deploy should do. This is the single place that encodes the safety rules
 * and is unit-tested directly.
 */
export function decideDeploy(input) {
  const { currentBranch, targetBranch, dirty, localSha, remoteSha, remoteIsDescendantOfLocal } = input;
  if (currentBranch !== targetBranch) return { action: "refuse", reason: "branch-mismatch" };
  // Already current: nothing to change, so a dirty tree is not a problem.
  if (localSha && remoteSha && localSha === remoteSha) return { action: "up-to-date" };
  if (dirty) return { action: "refuse", reason: "dirty-worktree" };
  if (!remoteIsDescendantOfLocal) return { action: "refuse", reason: "non-fast-forward" };
  return { action: "deploy" };
}

function say(message) {
  console.log("[pull-deploy] " + message);
}

function short(sha) {
  return (sha || "").slice(0, 12);
}

/**
 * Run a command without a shell. Returns { ok, status, stdout, stderr }.
 */
function run(command, args, cwd) {
  const result = spawnSync(command, args, { cwd, encoding: "utf8", shell: false });
  if (result.error) {
    return { ok: false, status: null, stdout: "", stderr: String(result.error.message || result.error.code) };
  }
  return {
    ok: result.status === 0,
    status: result.status,
    stdout: (result.stdout || "").trim(),
    stderr: (result.stderr || "").trim(),
  };
}

function git(args, cwd) {
  return run("git", args, cwd);
}

export function usage() {
  return [
    "Usage: node scripts/pull-deploy.mjs [options]",
    "",
    "Read-only by default: reports whether an update is available.",
    "",
    "Options:",
    "  --apply                 Deploy the update (fetch, fast-forward, install, build, restart, health).",
    "  --check                 Read-only status only (default).",
    "  --branch=<name>         Branch to track (default: " + DEFAULT_BRANCH + ").",
    "  --remote=<name>         Git remote (default: " + DEFAULT_REMOTE + ").",
    "  --service=<unit>        systemd unit to restart (default: " + DEFAULT_SERVICE + ").",
    "                          Use --service=none for a panel-managed host that restarts itself.",
    "  --skip-install          Skip `pnpm install --frozen-lockfile`.",
    "  --skip-build            Skip `pnpm build`.",
    "  --skip-restart          Skip the service restart.",
    "  --health-url=<url>      Health URL (default: http://127.0.0.1:$PORT/api/health).",
    "  --root=<path>           Repository root (default: parent of this script).",
    "  --help, -h              Show this help.",
  ].join("\n");
}

async function checkHealth(url) {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    const response = await fetch(url, { signal: controller.signal });
    clearTimeout(timer);
    return response.ok;
  } catch {
    return false;
  }
}

async function main() {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error("[pull-deploy] ERROR: " + error.message);
    console.error(usage());
    process.exit(2);
  }
  if (options.help) {
    console.log(usage());
    return;
  }
  const { root, remote, branch } = options;
  const remoteRef = remote + "/" + branch;

  const inside = git(["rev-parse", "--is-inside-work-tree"], root);
  if (!inside.ok || inside.stdout !== "true") {
    console.error("[pull-deploy] ERROR: " + root + " is not a Git working tree.");
    process.exit(1);
  }
  const remoteCheck = git(["remote"], root);
  if (!remoteCheck.ok || !remoteCheck.stdout.split(/\s+/).includes(remote)) {
    console.error("[pull-deploy] ERROR: Git remote '" + remote + "' is not configured.");
    process.exit(1);
  }

  say("Fetching " + remote + "/" + branch + "...");
  const fetch = git(["fetch", "--prune", "--no-tags", remote, branch], root);
  if (!fetch.ok) {
    console.error("[pull-deploy] ERROR: git fetch failed. Check network access and the remote configuration.");
    process.exit(1);
  }

  const currentBranch = git(["rev-parse", "--abbrev-ref", "HEAD"], root).stdout;
  const localSha = git(["rev-parse", "HEAD"], root).stdout;
  const remoteSha = git(["rev-parse", remoteRef], root).stdout;
  const status = git(["status", "--porcelain"], root);
  const dirty = status.ok && status.stdout !== "";

  let remoteIsDescendantOfLocal = false;
  if (localSha && remoteSha && localSha !== remoteSha) {
    const ancestor = git(["merge-base", "--is-ancestor", localSha, remoteSha], root);
    remoteIsDescendantOfLocal = ancestor.ok;
  }

  const decision = decideDeploy({
    currentBranch,
    targetBranch: branch,
    dirty,
    localSha,
    remoteSha,
    remoteIsDescendantOfLocal,
  });

  say("Branch:        " + currentBranch);
  say("Current:       " + short(localSha));
  say("Latest (" + remote + "/" + branch + "): " + short(remoteSha));

  if (decision.action === "up-to-date") {
    say("Already up to date. Nothing to do.");
    return;
  }
  if (decision.action === "refuse") {
    if (decision.reason === "branch-mismatch") {
      console.error("[pull-deploy] ERROR: current branch '" + currentBranch + "' is not '" + branch + "'. Refusing to deploy.");
    } else if (decision.reason === "dirty-worktree") {
      console.error("[pull-deploy] ERROR: the working tree has uncommitted changes. Commit or discard them first; refusing to overwrite.");
    } else if (decision.reason === "non-fast-forward") {
      console.error("[pull-deploy] ERROR: the server has commits that are not on " + remoteRef + ". This is not a fast-forward, so the update was refused (no merge, no force).");
    }
    process.exit(1);
  }

  // decision.action === "deploy"
  say("An update is available (" + short(localSha) + " -> " + short(remoteSha) + ").");
  if (!options.apply) {
    say("Read-only mode. Re-run with --apply to deploy.");
    return;
  }

  const lockPath = resolve(root, LOCK_FILE_NAME);
  let lockFd;
  try {
    lockFd = openSync(lockPath, "wx");
    writeSync(lockFd, String(process.pid));
  } catch {
    console.error("[pull-deploy] ERROR: another pull-deploy run appears to be in progress (" + lockPath + "). Remove it only if no other run is active.");
    process.exit(1);
  }

  try {
    const previousSha = localSha;
    say("Fast-forwarding " + branch + "...");
    const merge = git(["merge", "--ff-only", remoteRef], root);
    if (!merge.ok) {
      console.error("[pull-deploy] ERROR: fast-forward failed (the branch may have changed since the check). No rollback needed; HEAD is unchanged.");
      process.exit(1);
    }
    const newSha = git(["rev-parse", "HEAD"], root).stdout;

    if (!options.skipInstall) {
      say("Installing locked dependencies...");
      const install = run("pnpm", ["install", "--frozen-lockfile"], root);
      if (!install.ok) {
        console.error("[pull-deploy] ERROR: pnpm install failed: " + install.stderr);
        rollback(root, previousSha, newSha);
        process.exit(1);
      }
    }
    if (!options.skipBuild) {
      say("Building...");
      const build = run("pnpm", ["build"], root);
      if (!build.ok) {
        console.error("[pull-deploy] ERROR: pnpm build failed: " + build.stderr);
        rollback(root, previousSha, newSha);
        process.exit(1);
      }
    }

    if (!options.skipRestart && options.service && options.service !== "none") {
      say("Restarting " + options.service + "...");
      const restart = run("systemctl", ["restart", options.service], root);
      if (!restart.ok) {
        console.error("[pull-deploy] ERROR: could not restart " + options.service + " (" + restart.stderr + ").");
        console.error("[pull-deploy] The code is at " + short(newSha) + ". To revert: git reset --hard " + short(previousSha) + " && pnpm install --frozen-lockfile && pnpm build && sudo systemctl restart " + options.service);
        process.exit(1);
      }
    } else {
      say("Service restart skipped (restart it from your hosting panel to load the new build).");
    }

    say("Deployed " + short(previousSha) + " -> " + short(newSha) + ".");

    if (options.healthUrl) {
      const healthy = await checkHealth(options.healthUrl);
      say("Health check (" + options.healthUrl + "): " + (healthy ? "OK" : "FAILED"));
      if (!healthy) process.exit(1);
    }
  } finally {
    closeSync(lockFd);
    try {
      unlinkSync(lockPath);
    } catch {
      // The lock already disappeared; nothing to clean up.
    }
  }
}

function rollback(root, previousSha, newSha) {
  const reset = git(["reset", "--hard", previousSha], root);
  if (reset.ok) {
    say("Code rolled back to " + short(previousSha) + ". The running service was not restarted and keeps serving the previous build.");
  } else {
    console.error("[pull-deploy] ERROR: automatic rollback failed. Revert manually: git reset --hard " + short(previousSha));
  }
  console.error("[pull-deploy] (attempted update was " + short(newSha) + "; nothing was restarted.)");
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch((error) => {
    console.error("[pull-deploy] ERROR: " + (error?.message || error));
    process.exit(1);
  });
}
