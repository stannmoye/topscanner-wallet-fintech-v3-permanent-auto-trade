import { afterEach, describe, expect, it, vi } from "vitest";
import { listProviderApiKeysForAdmin, PROVIDER_API_KEY_SPECS, resolveProviderApiKey } from "./providerApiKeys";
import { getApiHealthReport } from "./apiHealth";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("admin-managed provider API keys", () => {
  it("registers the AI, image, transcription and Maps integrations", () => {
    expect(PROVIDER_API_KEY_SPECS.map((spec) => spec.id)).toEqual([
      "ai-llm",
      "image-api",
      "transcription-api",
      "google-maps",
    ]);
  });

  it("keeps environment fallbacks active for each provider", async () => {
    vi.stubEnv("DATABASE_URL", "");
    vi.stubEnv("AI_API_KEY", "ai-test-key-123");
    vi.stubEnv("IMAGE_API_KEY", "image-test-key-123");
    vi.stubEnv("TRANSCRIPTION_API_KEY", "voice-test-key-123");
    vi.stubEnv("GOOGLE_MAPS_SERVER_KEY", "maps-test-key-123");

    await expect(resolveProviderApiKey("ai-llm")).resolves.toBe("ai-test-key-123");
    await expect(resolveProviderApiKey("image-api")).resolves.toBe("image-test-key-123");
    await expect(resolveProviderApiKey("transcription-api")).resolves.toBe("voice-test-key-123");
    await expect(resolveProviderApiKey("google-maps")).resolves.toBe("maps-test-key-123");
  });

  it("returns masked admin status rather than provider secrets", async () => {
    vi.stubEnv("DATABASE_URL", "");
    vi.stubEnv("AI_API_KEY", "ai-test-key-123");
    vi.stubEnv("IMAGE_API_KEY", "");
    vi.stubEnv("TRANSCRIPTION_API_KEY", "");
    vi.stubEnv("GOOGLE_MAPS_SERVER_KEY", "");

    const result = await listProviderApiKeysForAdmin();
    expect(result.total).toBe(4);
    expect(result.credentials.find((item) => item.id === "ai-llm")?.source).toBe("environment");
    expect(JSON.stringify(result)).not.toContain("ai-test-key-123");
  });

  it("lets saved/environment keys satisfy API-health configuration without exposing the key", async () => {
    vi.stubEnv("DATABASE_URL", "");
    vi.stubEnv("AI_API_BASE_URL", "https://api.example.test/v1");
    vi.stubEnv("AI_API_KEY", "ai-test-key-123");
    const report = await getApiHealthReport();
    const ai = report.providers.find((provider) => provider.id === "ai-llm");
    expect(ai?.configured).toBe(true);
    expect(ai?.endpoint).toBe("https://api.example.test/v1");
    expect(JSON.stringify(ai)).not.toContain("ai-test-key-123");
  });
});
