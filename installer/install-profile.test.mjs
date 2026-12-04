import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  PROFILE_APP,
  PROFILE_APP_CRYPTO,
  PROFILE_VALUES,
  cryptoRequirementStatus,
  evaluateCryptoReadiness,
  formatCryptoReadiness,
  isCryptoProfile,
  parseProfileValue,
  resolveProfile,
} from "./install-profile.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const installer = resolve(root, "installer", "run-install.mjs");
const wrapper = resolve(root, "installer", "install.sh");

function runInstaller(args, overrides = {}) {
  const env = {
    ...process.env,
    NODE_ENV: "production",
    DATABASE_URL: "",
    PASSWORD_PEPPER: "",
    PUBLIC_APP_URL: "",
    SESSION_SECRET: "",
    TOTP_ENCRYPTION_KEY: "a".repeat(64),
    ...overrides,
  };
  const result = spawnSync(process.execPath, [installer, ...args], {
    cwd: root,
    env,
    encoding: "utf8",
    timeout: 10_000,
  });
  expect(result.error).toBeUndefined();
  expect(result.signal).toBeNull();
  return { status: result.status, output: String(result.stdout || "") + String(result.stderr || "") };
}

function runWrapper(args) {
  const result = spawnSync("bash", [wrapper, ...args], {
    cwd: root,
    env: { ...process.env },
    encoding: "utf8",
    timeout: 10_000,
  });
  expect(result.error).toBeUndefined();
  expect(result.signal).toBeNull();
  return { status: result.status, output: String(result.stdout || "") + String(result.stderr || "") };
}

function makeXpubRoot() {
  const dir = mkdtempSync(join(tmpdir(), "arbitrade-xpub-"));
  mkdirSync(join(dir, ".crypto-deposit"), { recursive: true });
  writeFileSync(join(dir, ".crypto-deposit", "xpub.json"), JSON.stringify({ xpub: "watch-only-fixture" }));
  return dir;
}

describe("installation profile module", () => {
  it("exposes the two canonical profile values", () => {
    expect(PROFILE_VALUES).toEqual([PROFILE_APP, PROFILE_APP_CRYPTO]);
    expect(PROFILE_APP).toBe("app");
    expect(PROFILE_APP_CRYPTO).toBe("app-crypto");
  });

  it("maps aliases to canonical profiles and rejects unknown values", () => {
    expect(parseProfileValue("app")).toBe(PROFILE_APP);
    expect(parseProfileValue("Application")).toBe(PROFILE_APP);
    expect(parseProfileValue(" APP-ONLY ")).toBe(PROFILE_APP);
    expect(parseProfileValue("app-crypto")).toBe(PROFILE_APP_CRYPTO);
    expect(parseProfileValue("app+crypto")).toBe(PROFILE_APP_CRYPTO);
    expect(parseProfileValue("with-crypto")).toBe(PROFILE_APP_CRYPTO);
    expect(parseProfileValue("")).toBeNull();
    expect(parseProfileValue("bogus")).toBeNull();
    expect(parseProfileValue(undefined)).toBeNull();
  });

  it("resolves the profile from command line, then environment, then wizard, then default", () => {
    expect(resolveProfile({ cli: "app-crypto", env: "app", bootstrap: "app" })).toEqual({
      profile: PROFILE_APP_CRYPTO,
      source: "command line",
    });
    expect(resolveProfile({ env: "app-crypto", bootstrap: "app" })).toEqual({
      profile: PROFILE_APP_CRYPTO,
      source: "environment",
    });
    expect(resolveProfile({ bootstrap: "app-crypto" })).toEqual({
      profile: PROFILE_APP_CRYPTO,
      source: "installer wizard",
    });
    expect(resolveProfile({})).toEqual({ profile: PROFILE_APP, source: "default" });
  });

  it("identifies the crypto profile", () => {
    expect(isCryptoProfile("app-crypto")).toBe(true);
    expect(isCryptoProfile("app")).toBe(false);
  });

  it("validates watcher requirement shape without reading secret values", () => {
    const statuses = cryptoRequirementStatus({
      CRYPTO_DEPOSIT_BTC_API: "https://mempool.space",
      CRYPTO_DEPOSIT_ALCHEMY_URL: "not-a-url",
    });
    const byName = Object.fromEntries(statuses.map((status) => [status.name, status]));
    expect(byName.CRYPTO_DEPOSIT_BTC_API.valid).toBe(true);
    expect(byName.CRYPTO_DEPOSIT_ALCHEMY_URL.valid).toBe(false);
    expect(byName.CRYPTO_DEPOSIT_ALCHEMY_URL.detail).toContain("http(s) URL");
    expect(byName.CRYPTO_DEPOSIT_ALCHEMY_URL.hint).toContain("alchemy.com");
  });

  it("resolves the watch-only xpub bundle from the application root", () => {
    const dir = makeXpubRoot();
    const present = cryptoRequirementStatus(
      { CRYPTO_DEPOSIT_XPUB_FILE: ".crypto-deposit/xpub.json" },
      { root: dir },
    ).find((status) => status.name === "CRYPTO_DEPOSIT_XPUB_FILE");
    expect(present.present).toBe(true);
    expect(present.valid).toBe(true);

    // The default bundle path satisfies readiness even without an explicit env value.
    const viaDefault = cryptoRequirementStatus({}, { root: dir }).find(
      (status) => status.name === "CRYPTO_DEPOSIT_XPUB_FILE",
    );
    expect(viaDefault.present).toBe(false);
    expect(viaDefault.valid).toBe(true);

    const emptyRoot = mkdtempSync(join(tmpdir(), "arbitrade-empty-"));
    const missing = cryptoRequirementStatus({}, { root: emptyRoot }).find(
      (status) => status.name === "CRYPTO_DEPOSIT_XPUB_FILE",
    );
    expect(missing.valid).toBe(false);
    expect(missing.detail).toContain(".crypto-deposit/xpub.json");
  });

  it("reports readiness only when every watcher requirement is satisfied", () => {
    const dir = makeXpubRoot();
    const ready = evaluateCryptoReadiness(
      {
        CRYPTO_DEPOSIT_BTC_API: "https://mempool.space",
        CRYPTO_DEPOSIT_ALCHEMY_URL: "https://eth-mainnet.g.alchemy.com/v2/fixture",
        CRYPTO_DEPOSIT_XPUB_FILE: ".crypto-deposit/xpub.json",
      },
      { root: dir },
    );
    expect(ready).toEqual(expect.objectContaining({ profile: PROFILE_APP_CRYPTO, ready: true, missing: [] }));

    const emptyRoot = mkdtempSync(join(tmpdir(), "arbitrade-empty-"));
    const notReady = evaluateCryptoReadiness({}, { root: emptyRoot });
    expect(notReady.ready).toBe(false);
    expect(notReady.missing).toEqual([
      "CRYPTO_DEPOSIT_BTC_API",
      "CRYPTO_DEPOSIT_ALCHEMY_URL",
      "CRYPTO_DEPOSIT_XPUB_FILE",
    ]);
  });

  it("formats readiness for the installer log without printing secret values", () => {
    const emptyRoot = mkdtempSync(join(tmpdir(), "arbitrade-empty-"));
    const lines = formatCryptoReadiness(evaluateCryptoReadiness({}, { root: emptyRoot }));
    const text = lines.join("\n");
    expect(text).toContain("MISSING");
    expect(text).toContain("how to get it");
    const readyLines = formatCryptoReadiness(
      evaluateCryptoReadiness(
        {
          CRYPTO_DEPOSIT_BTC_API: "https://mempool.space",
          CRYPTO_DEPOSIT_ALCHEMY_URL: "https://eth-mainnet.g.alchemy.com/v2/fixture",
          CRYPTO_DEPOSIT_XPUB_FILE: ".crypto-deposit/xpub.json",
        },
        { root: makeXpubRoot() },
      ),
    );
    expect(readyLines.join("\n")).toContain("configuration looks complete");
  });
});

describe("canonical installer profile flag", () => {
  it("rejects an unknown profile before it touches the database", () => {
    const result = runInstaller(["--fresh-install", "--profile=bogus"]);
    expect(result.status).toBe(2);
    expect(result.output).toContain("Unknown --profile value");
    expect(result.output).not.toContain("Database connection successful");
  });

  it("accepts --profile=app and continues to the next private configuration check", () => {
    const result = runInstaller(["--fresh-install", "--profile=app"]);
    expect(result.status).not.toBe(0);
    expect(result.output).toContain("DATABASE_URL, PASSWORD_PEPPER, and PUBLIC_APP_URL must be configured");
    expect(result.output).not.toContain("Unknown --profile value");
  });

  it("accepts --profile=app-crypto and continues to the next private configuration check", () => {
    const result = runInstaller(["--fresh-install", "--profile=app-crypto"]);
    expect(result.status).not.toBe(0);
    expect(result.output).toContain("DATABASE_URL, PASSWORD_PEPPER, and PUBLIC_APP_URL must be configured");
    expect(result.output).not.toContain("Unknown --profile value");
  });

  it("wires profile resolution, the crypto gate, and the readiness stage into the engine", async () => {
    const source = await readFile(installer, "utf8");
    expect(source).toContain(
      'import { PROFILE_APP_CRYPTO, evaluateCryptoReadiness, formatCryptoReadiness, parseProfileValue, resolveProfile } from "./install-profile.mjs";',
    );
    expect(source).toContain("function readProfileFlag(argv)");
    expect(source).toContain("resolveProfile({");
    expect(source).toContain("evaluateCryptoReadiness(process.env, { root })");
    expect(source).toContain('process.argv.includes("--require-crypto") || process.env.CRYPTO_REQUIRE_READY === "1"');
    expect(source).toContain('await setStage("crypto-readiness");');
    expect(source).toContain("bootstrapProfile");
    expect(source).toContain("The selected installation profile does not match the profile saved by the web wizard.");
  });
});

describe("shell installer wrapper profile flags", () => {
  it("documents the profile and crypto options", () => {
    const result = runWrapper(["--help"]);
    expect(result.status).toBe(0);
    expect(result.output).toContain("--profile=app");
    expect(result.output).toContain("--profile=app-crypto");
    expect(result.output).toContain("--require-crypto");
  });

  it("rejects an unknown profile value before delegating", () => {
    const result = runWrapper(["--fresh-install", "--profile=bogus"]);
    expect(result.status).not.toBe(0);
    expect(result.output).toContain("Unknown --profile value");
    expect(result.output).not.toContain("Delegating to the canonical staged installer");
  });

  it("rejects --require-crypto without the crypto profile", () => {
    const result = runWrapper(["--fresh-install", "--require-crypto"]);
    expect(result.status).not.toBe(0);
    expect(result.output).toContain("--require-crypto is only valid with --profile=app-crypto.");
    expect(result.output).not.toContain("Delegating to the canonical staged installer");
  });

  it("forwards the profile and require-crypto flags to the canonical installer", async () => {
    const source = await readFile(wrapper, "utf8");
    expect(source).toContain("--profile=*) PROFILE=");
    expect(source).toContain('CMD_ARGS+=("--profile=$PROFILE")');
    expect(source).toContain("CMD_ARGS+=(--require-crypto)");
  });
});

describe("browser wizard profile step", () => {
  it("collects the profile choice and stores it for the installer", async () => {
    const wizard = await readFile(resolve(root, "installer", "index.php"), "utf8");
    expect(wizard).toContain('name="install_profile"');
    expect(wizard).toContain("postval('install_profile')");
    expect(wizard).toContain("'profile' => $profile");
    expect(wizard).toContain("envline('INSTALL_PROFILE', $profile)");
    expect(wizard).toContain("Choose an installation profile: application only, or application with crypto deposits.");
    expect(wizard).toContain("function updateProfile()");
    expect(wizard).toContain("profileSelect.addEventListener('change',updateProfile)");
    expect(wizard).toContain('--profile=app-crypto');
  });

  it("never collects a seed, private key, or watch-only xpub in the browser wizard", async () => {
    const wizard = await readFile(resolve(root, "installer", "index.php"), "utf8");
    expect(wizard).toContain("The wizard never collects a seed, private key, or watch-only xpub");
    expect(wizard).not.toContain('name="CRYPTO_DEPOSIT_XPUB_FILE"');
    expect(wizard).not.toContain('name="crypto_xpub');
    expect(wizard).not.toContain('name="seed');
  });
});
