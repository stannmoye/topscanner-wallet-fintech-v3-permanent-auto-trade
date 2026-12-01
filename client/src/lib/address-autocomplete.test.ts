import { afterEach, describe, expect, it, vi } from "vitest";
import { addressProviderName, fetchAddressSuggestions, googleMapsBrowserKey } from "./address-autocomplete";

function jsonResponse(payload: unknown) {
  return { ok: true, json: async () => payload } as unknown as Response;
}

describe("address autocomplete provider", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("falls back to the keyless provider when no Maps browser key is configured", () => {
    expect(googleMapsBrowserKey()).toBe("");
    expect(addressProviderName()).toBe("OpenStreetMap");
  });

  it("ignores queries shorter than three characters", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    await expect(fetchAddressSuggestions("ab")).resolves.toEqual([]);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("maps OpenStreetMap results into a primary label and secondary detail", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse([
      { display_name: "10 Downing Street, Westminster, London, England, United Kingdom" },
    ]));
    const suggestions = await fetchAddressSuggestions("10 Downing");
    expect(suggestions).toEqual([
      { label: "10 Downing Street", secondary: "Westminster, London, England, United Kingdom" },
    ]);
  });

  it("returns an empty list (keeping free text usable) when the provider fails", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("offline"));
    await expect(fetchAddressSuggestions("Somewhere over the rainbow")).resolves.toEqual([]);
  });
});
