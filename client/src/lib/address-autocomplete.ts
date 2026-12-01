/**
 * Address suggestion provider for the customer personal-details address field.
 *
 * Google Places is used whenever the server has configured the shared Maps browser
 * key (`window.__ARBITRADE_CONFIG__.googleMapsBrowserKey` — the same key the MapView
 * integration uses). When no key is present we fall back to the keyless OpenStreetMap
 * Nominatim search endpoint so the field still offers live suggestions out of the box.
 *
 * Suggestions are deliberately never enforced: the returned labels are only a
 * convenience and the caller always keeps whatever the customer typed.
 */

export type AddressSuggestion = { label: string; secondary?: string };

type GooglePrediction = { structured_formatting?: { main_text?: string; secondary_text?: string }; description?: string };
type GoogleAutocompleteService = { getPlacePredictions: (request: { input: string }, callback: (results: GooglePrediction[] | null) => void) => void };
type GooglePlacesScope = { maps?: { places?: { AutocompleteService?: new () => GoogleAutocompleteService } } };

function googleScope(): GooglePlacesScope {
  if (typeof window === "undefined") return {};
  return (window as unknown as { google?: GooglePlacesScope }).google || {};
}

function googlePlacesReady(): boolean {
  return Boolean(googleScope().maps?.places);
}

/** The shared Maps browser key, or an empty string when Maps is not configured. */
export function googleMapsBrowserKey(): string {
  if (typeof window === "undefined") return "";
  const key = window.__ARBITRADE_CONFIG__?.googleMapsBrowserKey;
  return key ? String(key).trim() : "";
}

/** Human-readable name of the provider the next lookup will use. */
export function addressProviderName(): string {
  return googleMapsBrowserKey() ? "Google Maps" : "OpenStreetMap";
}

let googleMapsLoader: Promise<void> | null = null;

function loadGoogleMaps(apiKey: string): Promise<void> {
  if (googleMapsLoader) return googleMapsLoader;
  googleMapsLoader = new Promise<void>((resolve, reject) => {
    if (typeof document === "undefined") {
      reject(new Error("Google Maps is unavailable in this environment"));
      return;
    }
    if (googlePlacesReady()) {
      resolve();
      return;
    }
    const script = document.createElement("script");
    /* Same library set and channel as the MapView loader so a single Google Maps
       bootstrap covers the map, geocoder and Places autocomplete on the page. */
    script.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(apiKey)}&v=weekly&libraries=marker,places,geocoding,geometry`;
    script.async = true;
    script.crossOrigin = "anonymous";
    script.addEventListener("load", () => {
      if (googlePlacesReady()) resolve();
      else {
        googleMapsLoader = null;
        reject(new Error("Google Places library did not load"));
      }
    });
    script.addEventListener("error", () => {
      googleMapsLoader = null;
      reject(new Error("Google Maps failed to load"));
    });
    document.head.appendChild(script);
  });
  return googleMapsLoader;
}

async function googleSuggestions(term: string, apiKey: string): Promise<AddressSuggestion[]> {
  await loadGoogleMaps(apiKey);
  const AutocompleteService = googleScope().maps?.places?.AutocompleteService;
  if (!AutocompleteService) return [];
  const service = new AutocompleteService();
  const predictions = await new Promise<GooglePrediction[]>((resolve) => {
    service.getPlacePredictions({ input: term }, (results) => resolve(results || []));
  });
  return predictions.slice(0, 6).map((prediction) => ({
    label: prediction.structured_formatting?.main_text || prediction.description || "",
    secondary: prediction.structured_formatting?.secondary_text || undefined,
  })).filter((suggestion) => suggestion.label);
}

type NominatimRow = { display_name?: string };

async function openStreetMapSuggestions(term: string, signal?: AbortSignal): Promise<AddressSuggestion[]> {
  const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=6&q=${encodeURIComponent(term)}`;
  const response = await fetch(url, { signal, headers: { Accept: "application/json" } });
  if (!response.ok) return [];
  const rows: unknown = await response.json();
  if (!Array.isArray(rows)) return [];
  return (rows as NominatimRow[]).slice(0, 6).map((row) => {
    const parts = String(row.display_name || "").split(",").map((part) => part.trim()).filter(Boolean);
    return { label: parts[0] || "", secondary: parts.slice(1).join(", ") || undefined };
  }).filter((suggestion) => suggestion.label);
}

/**
 * Fetch address suggestions for the given free-text query. Resolves to an empty
 * array for short queries, network errors, or when every provider is unavailable,
 * so the caller can always fall back to the customer's own text.
 */
export async function fetchAddressSuggestions(query: string, signal?: AbortSignal): Promise<AddressSuggestion[]> {
  const term = query.trim();
  if (term.length < 3) return [];
  const apiKey = googleMapsBrowserKey();
  if (apiKey) {
    try {
      const suggestions = await googleSuggestions(term, apiKey);
      if (suggestions.length) return suggestions;
    } catch {
      // Fall through to the keyless provider when Google cannot be reached.
    }
  }
  try {
    return await openStreetMapSuggestions(term, signal);
  } catch {
    return [];
  }
}
