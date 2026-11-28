import { afterEach, describe, expect, it, vi } from "vitest";
import { listTenderApiCredentialsForAdmin, resolveTenderCredentialValue, TENDER_API_CREDENTIALS } from "./credentials";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("Tender API credential store", () => {
  it("defines only the tender adapters that require credentials", () => {
    expect(TENDER_API_CREDENTIALS.map((entry) => entry.id)).toEqual([
      "sam-gov",
      "chilecompra",
      "korea-koneps",
      "kazakhstan-goszakup",
    ]);
    expect(TENDER_API_CREDENTIALS.every((entry) => entry.settingKey.startsWith("tender.credential."))).toBe(true);
  });

  it("resolves existing environment variables when no admin key is saved", async () => {
    vi.stubEnv("DATABASE_URL", "");
    vi.stubEnv("SAM_GOV_API_KEY", "sam-test-key-123");
    vi.stubEnv("CHILECOMPRA_TICKET", "chile-test-key-123");
    vi.stubEnv("KOREA_KONEPS_API_KEY", "");
    vi.stubEnv("DATA_GO_KR_SERVICE_KEY", "korea-test-key-123");
    vi.stubEnv("GOSZAKUP_API_TOKEN", "kazakhstan-test-token-123");

    await expect(resolveTenderCredentialValue("sam-gov")).resolves.toBe("sam-test-key-123");
    await expect(resolveTenderCredentialValue("chilecompra")).resolves.toBe("chile-test-key-123");
    await expect(resolveTenderCredentialValue("korea-koneps")).resolves.toBe("korea-test-key-123");
    await expect(resolveTenderCredentialValue("kazakhstan-goszakup")).resolves.toBe("kazakhstan-test-token-123");
    await expect(resolveTenderCredentialValue("unknown-provider")).resolves.toBeNull();
  });

  it("lists configuration state and a masked hint without returning environment secrets", async () => {
    vi.stubEnv("DATABASE_URL", "");
    vi.stubEnv("SAM_GOV_API_KEY", "sam-test-key-123");
    vi.stubEnv("CHILECOMPRA_TICKET", "");
    vi.stubEnv("KOREA_KONEPS_API_KEY", "");
    vi.stubEnv("DATA_GO_KR_SERVICE_KEY", "");
    vi.stubEnv("GOSZAKUP_API_TOKEN", "");

    const result = await listTenderApiCredentialsForAdmin();
    expect(result.total).toBe(4);
    const sam = result.credentials.find((entry) => entry.id === "sam-gov");
    expect(sam?.configured).toBe(true);
    expect(sam?.source).toBe("environment");
    expect(sam?.hint).toContain("123");
    expect(JSON.stringify(result)).not.toContain("sam-test-key-123");
  });
});
