import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { derivePlatformEncryptionKey, platformSecret } from "./platformSecret";

afterEach(() => {
  vi.unstubAllEnvs();
});

// Regression: production runs with a short SESSION_SECRET (the session signer
// only requires a non-empty value). The credential stores used to demand 16+
// characters, so every save threw and persisted nothing even though the portal
// looked healthy. A short-but-present secret must now work; only a missing one
// fails closed.
describe("platform credential encryption secret", () => {
  it("accepts a short non-empty secret and still yields a 32-byte key", () => {
    vi.stubEnv("SESSION_SECRET", "short12chars");
    expect(platformSecret()).toBe("short12chars");
    expect(derivePlatformEncryptionKey("arbitrade-tender-credentials-v1")).toHaveLength(32);
  });

  it("is deterministic per salt and purpose-separated across salts", () => {
    vi.stubEnv("SESSION_SECRET", "short12chars");
    const first = derivePlatformEncryptionKey("salt-a");
    const second = derivePlatformEncryptionKey("salt-a");
    const other = derivePlatformEncryptionKey("salt-b");
    expect(first.equals(second)).toBe(true);
    expect(first.equals(other)).toBe(false);
  });

  it("falls back to PASSWORD_PEPPER when SESSION_SECRET is absent", () => {
    vi.stubEnv("SESSION_SECRET", "");
    vi.stubEnv("PASSWORD_PEPPER", "pepper-value");
    expect(platformSecret()).toBe("pepper-value");
  });

  it("fails closed when no secret is configured", () => {
    vi.stubEnv("SESSION_SECRET", "");
    vi.stubEnv("PASSWORD_PEPPER", "");
    expect(() => derivePlatformEncryptionKey("salt-a")).toThrow(/SESSION_SECRET/);
  });

  it("is the single derivation used by every credential store, with no legacy length gate", () => {
    const stores = [
      "../modules/tender/credentials.ts",
      "./providerApiKeys.ts",
      "../emailAdmin.ts",
    ];
    for (const store of stores) {
      const source = readFileSync(new URL(store, import.meta.url), "utf8");
      expect(source, store).toContain("derivePlatformEncryptionKey");
      expect(source, store).not.toMatch(/secret\.length\s*<\s*16/);
      expect(source, store).not.toContain("A strong SESSION_SECRET or PASSWORD_PEPPER is required");
    }
  });
});
