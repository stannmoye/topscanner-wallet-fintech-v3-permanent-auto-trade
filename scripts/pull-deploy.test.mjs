import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { DEFAULT_BRANCH, DEFAULT_REMOTE, DEFAULT_SERVICE, LOCK_FILE_NAME, decideDeploy, parseArgs } from "./pull-deploy.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const source = readFileSync(resolve(here, "pull-deploy.mjs"), "utf8");

describe("pull-deploy argument parsing", () => {
  it("defaults to main/origin and the arbitrade service in read-only mode", () => {
    const options = parseArgs([]);
    expect(DEFAULT_BRANCH).toBe("main");
    expect(DEFAULT_REMOTE).toBe("origin");
    expect(options.branch).toBe("main");
    expect(options.remote).toBe("origin");
    expect(options.service).toBe(DEFAULT_SERVICE);
    expect(options.apply).toBe(false);
  });

  it("recognises the deploy flags and value options", () => {
    const options = parseArgs([
      "--apply",
      "--branch=develop",
      "--remote=upstream",
      "--service=none",
      "--skip-install",
      "--skip-build",
      "--skip-restart",
      "--health-url=https://example.com/api/health",
    ]);
    expect(options.apply).toBe(true);
    expect(options.branch).toBe("develop");
    expect(options.remote).toBe("upstream");
    expect(options.service).toBe("none");
    expect(options.skipInstall).toBe(true);
    expect(options.skipBuild).toBe(true);
    expect(options.skipRestart).toBe(true);
    expect(options.healthUrl).toBe("https://example.com/api/health");
  });

  it("rejects unknown options", () => {
    expect(() => parseArgs(["--nope"])).toThrow(/Unknown option/);
  });
});

describe("pull-deploy safety decision", () => {
  const base = {
    currentBranch: "main",
    targetBranch: "main",
    dirty: false,
    localSha: "aaaa1111",
    remoteSha: "bbbb2222",
    remoteIsDescendantOfLocal: true,
  };

  it("deploys a clean fast-forward on the tracked branch", () => {
    expect(decideDeploy(base)).toEqual({ action: "deploy" });
  });

  it("is a no-op when the local commit already matches the remote", () => {
    expect(decideDeploy({ ...base, remoteSha: "aaaa1111" })).toEqual({ action: "up-to-date" });
  });

  it("treats an already-current tree as a no-op even when local edits exist", () => {
    expect(decideDeploy({ ...base, remoteSha: "aaaa1111", dirty: true })).toEqual({ action: "up-to-date" });
  });

  it("refuses a dirty working tree", () => {
    expect(decideDeploy({ ...base, dirty: true })).toEqual({ action: "refuse", reason: "dirty-worktree" });
  });

  it("refuses when not on the tracked branch", () => {
    expect(decideDeploy({ ...base, currentBranch: "feature-x" })).toEqual({ action: "refuse", reason: "branch-mismatch" });
  });

  it("refuses a non-fast-forward (diverged) history", () => {
    expect(decideDeploy({ ...base, remoteIsDescendantOfLocal: false })).toEqual({ action: "refuse", reason: "non-fast-forward" });
  });

  it("checks the branch before the dirty state so a detached checkout is refused first", () => {
    expect(decideDeploy({ ...base, currentBranch: "HEAD", dirty: true })).toEqual({ action: "refuse", reason: "branch-mismatch" });
  });
});

describe("pull-deploy contract", () => {
  it("only performs fast-forward merges and never force-resets during a deploy", () => {
    expect(source).toContain("merge-base");
    expect(source).toContain("--is-ancestor");
    expect(source).toContain('"merge", "--ff-only"');
    expect(source).not.toContain('"--force"');
  });

  it("checks the working tree before changing anything", () => {
    expect(source).toContain('"status", "--porcelain"');
  });

  it("installs with the frozen lockfile and builds before restarting", () => {
    expect(source).toContain('"install", "--frozen-lockfile"');
    expect(source).toContain('"build"');
    expect(source).toContain('"systemctl", ["restart"');
  });

  it("guards against overlapping runs with a lock file", () => {
    expect(LOCK_FILE_NAME).toBe(".pull-deploy.lock");
    expect(source).toContain('openSync(lockPath, "wx")');
    expect(source).toContain("unlinkSync(lockPath)");
  });

  it("rolls back to the previous commit only when install/build fails", () => {
    expect(source).toContain('git(["reset", "--hard", previousSha], root)');
  });

  it("never prints the remote URL", () => {
    expect(source).not.toContain("remote get-url");
  });
});
