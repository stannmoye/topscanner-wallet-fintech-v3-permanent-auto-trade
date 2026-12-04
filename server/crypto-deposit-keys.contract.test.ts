import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  WATCH_ONLY_DERIVATION_PATHS,
  deriveAddressFromBundle,
  deriveAddressesFromBundle,
  diffDerivedAddresses,
  parseWatchOnlyBundle,
  type WatchOnlyBundle,
} from "./cryptoDepositsWatchOnly";
import {
  WATCH_ONLY_DERIVATION_PATHS as CLI_PATHS,
  buildBundle,
  generateSeedPhrase,
  machineIsOnline,
  normalizeSeedPhrase,
  xpubsFromMnemonic,
} from "../scripts/crypto-deposit-keys.mjs";

// Canonical BIP39 test mnemonic (public test vector — NOT a real wallet).
const MNEMONIC = "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";

// Canonical account-level xpubs for that mnemonic.
const BTC_XPUB = "xpub6CatWdiZiodmUeTDp8LT5or8nmbKNcuyvz7WyksVFkKB4RHwCD3XyuvPEbvqAQY3rAPshWcMLoP2fMFMKHPJ4ZeZXYVUhLv1VMrjPC7PW6V";
const ETH_XPUB = "xpub6DCoCpSuQZB2jawqnGMEPS63ePKWkwWPH4TU45Q7LPXWuNd8TMtVxRrgjtEshuqpK3mdhaWHPFsBngh5GFZaM6si3yZdUsT8ddYM3PwnATt";

// Canonical first addresses: BIP84 m/84'/0'/0'/0/0 and BIP44 m/44'/60'/0'/0/0.
const BTC_ADDRESS_0 = "bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu";
const ETH_ADDRESS_0 = "0x9858effd232b4033e47d90003d41ec34ecaeda94"; // stored (lower-cased)

const serverSource = readFileSync(new URL("./cryptoDepositsWatchOnly.ts", import.meta.url), "utf8");
const cliSource = readFileSync(new URL("../scripts/crypto-deposit-keys.mjs", import.meta.url), "utf8");

function canonicalBundle(): WatchOnlyBundle {
  return parseWatchOnlyBundle(JSON.stringify(buildBundle(MNEMONIC)));
}

describe("watch-only derivation paths are a fixed contract", () => {
  it("the CLI and the server agree on every derivation path", () => {
    expect(CLI_PATHS).toEqual(WATCH_ONLY_DERIVATION_PATHS);
    expect(WATCH_ONLY_DERIVATION_PATHS).toEqual({ BTC: "m/84'/0'/0'", ETH: "m/44'/60'/0'", USDT: "m/44'/60'/0'" });
  });
});

describe("seed phrase generation", () => {
  it("produces a 24-word phrase by default and validates the word count", () => {
    const phrase = generateSeedPhrase(24);
    expect(phrase.split(" ")).toHaveLength(24);
    expect(generateSeedPhrase(12).split(" ")).toHaveLength(12);
    expect(() => generateSeedPhrase(16)).toThrow();
  });

  it("reports whether the machine is networked (so generate can refuse online)", () => {
    expect(typeof machineIsOnline()).toBe("boolean");
    expect(cliSource).toContain("--allow-online");
    expect(cliSource).toContain("This machine appears to be ONLINE");
  });
});

describe("mnemonic -> xpub derivation matches canonical vectors", () => {
  it("derives the expected BTC/ETH account xpubs", () => {
    const { xpubs } = xpubsFromMnemonic(MNEMONIC);
    expect(xpubs.BTC).toBe(BTC_XPUB);
    expect(xpubs.ETH).toBe(ETH_XPUB);
    expect(xpubs.USDT).toBe(ETH_XPUB);
  });

  it("builds a watch-only bundle that carries xpubs only", () => {
    const bundle = canonicalBundle();
    expect(bundle.version).toBe(1);
    expect(bundle.chains.BTC?.xpub).toBe(BTC_XPUB);
    expect(bundle.chains.ETH?.xpub).toBe(ETH_XPUB);
    expect(bundle.chains.USDT?.xpub).toBe(ETH_XPUB);
    expect(JSON.stringify(bundle)).not.toMatch(/xprv|mnemonic|seed/i);
  });
});

describe("address derivation", () => {
  it("reproduces the canonical first BTC and ETH addresses", () => {
    const bundle = canonicalBundle();
    expect(deriveAddressFromBundle(bundle, "BTC", 0)).toBe(BTC_ADDRESS_0);
    expect(deriveAddressFromBundle(bundle, "ETH", 0)).toBe(ETH_ADDRESS_0);
  });

  it("shares the ETH address with USDT (ERC-20) and is deterministic", () => {
    const bundle = canonicalBundle();
    expect(deriveAddressFromBundle(bundle, "USDT", 0)).toBe(ETH_ADDRESS_0);
    expect(deriveAddressesFromBundle(bundle, "BTC", [0, 0])).toEqual([BTC_ADDRESS_0, BTC_ADDRESS_0]);
    const first = deriveAddressFromBundle(bundle, "BTC", 0);
    const second = deriveAddressFromBundle(bundle, "BTC", 1);
    expect(second).not.toBe(first);
    expect(second).not.toBe(ETH_ADDRESS_0);
  });

  it("refuses a negative or non-integer index", () => {
    const bundle = canonicalBundle();
    expect(() => deriveAddressFromBundle(bundle, "BTC", -1)).toThrow();
    expect(() => deriveAddressFromBundle(bundle, "BTC", 1.5)).toThrow();
  });

  it("rejects an unknown chain", () => {
    const bundle = canonicalBundle();
    expect(() => deriveAddressFromBundle(bundle, "DOGE", 0)).toThrow(/BTC, ETH and USDT/);
  });
});

describe("verify diff", () => {
  it("returns no mismatches when every stored address reproduces", () => {
    const bundle = canonicalBundle();
    const rows = [
      { derivationIndex: 0, address: BTC_ADDRESS_0 },
      { derivationIndex: 1, address: deriveAddressFromBundle(bundle, "BTC", 1) },
    ];
    expect(diffDerivedAddresses(bundle, "BTC", rows)).toEqual([]);
  });

  it("flags any single tampered address", () => {
    const bundle = canonicalBundle();
    const mismatches = diffDerivedAddresses(bundle, "BTC", [
      { derivationIndex: 0, address: "bc1qtampered0000000000000000000000000000000" },
    ]);
    expect(mismatches).toHaveLength(1);
    expect(mismatches[0].expected).toBe(BTC_ADDRESS_0);
    expect(mismatches[0].stored).toBe("bc1qtampered0000000000000000000000000000000");
  });
});

describe("disaster recovery — rebuild the bundle from an existing seed", () => {
  it("normalises and validates a seed typed or pasted by the operator", () => {
    expect(normalizeSeedPhrase(`  ${MNEMONIC.toUpperCase()}  `)).toBe(MNEMONIC);
    expect(normalizeSeedPhrase(MNEMONIC.replace(/ /g, "   "))).toBe(MNEMONIC);
    expect(() => normalizeSeedPhrase("too short")).toThrow(/12 or 24 words/);
    expect(() => normalizeSeedPhrase("")).toThrow(/12 or 24 words/);
  });

  it("rebuilds the exact canonical xpubs from the same seed (no seed retained)", () => {
    // The `derive` path is: seed -> normalizeSeedPhrase -> buildBundle.
    const rebuilt = buildBundle(normalizeSeedPhrase(`\n${MNEMONIC}\n`));
    expect(rebuilt.chains.BTC?.xpub).toBe(BTC_XPUB);
    expect(rebuilt.chains.ETH?.xpub).toBe(ETH_XPUB);
    expect(rebuilt.chains.USDT?.xpub).toBe(ETH_XPUB);
    expect(JSON.stringify(rebuilt)).not.toMatch(/xprv|mnemonic|abandon/i);
  });

  it("exposes a `derive` command that refuses to run online and never stores the seed", () => {
    expect(cliSource).toContain("derive: commandDerive");
    expect(cliSource).toMatch(/commandDerive[\s\S]*machineIsOnline/);
    // The seed is only ever passed straight into buildBundle — never written.
    expect(cliSource).toMatch(/buildBundle\(normalizeSeedPhrase\(text\)/);
    expect(cliSource).not.toMatch(/writeFileSync\([^)]*seed/i);
  });
});

describe("the server only ever accepts public keys", () => {
  it("rejects a bundle whose xpub field holds a private key", () => {
    const privateish = JSON.stringify({
      version: 1,
      network: "mainnet",
      chains: { BTC: { path: "m/84'/0'/0'", xpub: "xprv9s21ZrQH143K3QTDL4LXw2F7HEK3wJUD2nW2nRk4stbPy6cq3jPPqjiChkVvvNKmPGJxWUtg6LnF5kejMRNNU3TGtRBeJgk33yuGBxrMPHi" } },
    });
    expect(() => parseWatchOnlyBundle(privateish)).toThrow(/private key material/);
  });

  it("rejects a bundle that mentions a mnemonic or seed", () => {
    const withSeed = JSON.stringify({
      version: 1,
      network: "mainnet",
      chains: { BTC: { path: "m/84'/0'/0'", xpub: BTC_XPUB } },
      mnemonic: MNEMONIC,
    });
    expect(() => parseWatchOnlyBundle(withSeed)).toThrow(/private key material/);
  });

  it("rejects unsupported versions and networks", () => {
    const badVersion = JSON.stringify({ version: 2, network: "mainnet", chains: { BTC: { xpub: BTC_XPUB } } });
    const badNetwork = JSON.stringify({ version: 1, network: "regtest", chains: { BTC: { xpub: BTC_XPUB } } });
    expect(() => parseWatchOnlyBundle(badVersion)).toThrow(/version/);
    expect(() => parseWatchOnlyBundle(badNetwork)).toThrow(/network/);
  });

  it("keeps seed handling out of the always-on server module", () => {
    expect(serverSource).not.toMatch(/@scure\/bip39|mnemonicToSeed|fromSeed|generateMnemonic/);
    expect(serverSource).toContain("deriveChild");
  });

  it("writes bundles with 0600 permissions and never writes the seed", () => {
    expect(cliSource).toContain("0o600");
    expect(cliSource).toContain("mode: 0o700");
    // generate prints the seed to the operator's screen but never persists it.
    expect(cliSource).not.toMatch(/writeFileSync\([^)]*mnemonic/);
  });
});
