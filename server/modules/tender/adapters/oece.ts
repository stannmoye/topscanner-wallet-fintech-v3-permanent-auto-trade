import type { NormalizedTender } from "../provider";
import { createOcdsProvider, normaliseOcdsRelease } from "./ocds";

/**
 * Peru — OECE Contrataciones Abiertas (Open Contracting).
 *
 * `GET https://contratacionesabiertas.oece.gob.pe/api/v1/releases` is the
 * documented OCDS release endpoint of Peru's open-contracting portal, operated by
 * OECE and transforming SEACE V1/V2/V3 into the Open Contracting Data Standard
 * (`{ releases: [ … ] }`). The versioned `/api/v1/` path is the one the portal
 * actually serves the release package on (the unversioned `/api/releases` path
 * answers 403); the payload carries a `links.next` continuation for pagination.
 * The portal serves its public SPA shell to automated callers that do not present
 * a browser session, so a payload that is not an OCDS release package makes the
 * JSON normaliser yield nothing and the ingestion worker records the source as
 * unhealthy (fail closed) rather than storing a fabricated tender. The notice
 * link is the release's own first document URL, failing back to the portal root
 * so attribution stays faithful.
 */
export const PERU_OECE_RELEASES_URL = "https://contratacionesabiertas.oece.gob.pe/api/v1/releases";
const PERU_OECE_PORTAL_URL = "https://contratacionesabiertas.oece.gob.pe/";

/** Follow the OCDS release package's own `links.next` continuation when present. */
function peruOeceNextCursor(payload: unknown): string | null {
  const record = (payload ?? {}) as Record<string, unknown>;
  const links = (record.links ?? {}) as Record<string, unknown>;
  const next = links.next;
  return typeof next === "string" && next.trim() ? next.trim() : null;
}

/** Build the customer-facing notice URL from the release's own document, or the portal root. */
export function peruOeceSourceUrl(externalId: string, raw: Record<string, unknown>): string | null {
  const tender = (raw.tender ?? {}) as Record<string, unknown>;
  const documents = Array.isArray(tender.documents) ? (tender.documents as Record<string, unknown>[]) : [];
  const documentUrl = documents.map((document) => document.url).find((url) => typeof url === "string" && url.trim());
  if (typeof documentUrl === "string" && documentUrl.trim()) return documentUrl.trim();
  return externalId ? PERU_OECE_PORTAL_URL : null;
}

/** Normalise one OECE OCDS release, or null when it has no usable identity. */
export function normaliseOeceRelease(raw: Record<string, unknown>): NormalizedTender | null {
  return normaliseOcdsRelease(raw, { countryCode: "PE", buildSourceUrl: peruOeceSourceUrl });
}

export const oeceProvider = createOcdsProvider({
  key: "oece",
  countryCode: "PE",
  kind: "government",
  endpoint: PERU_OECE_RELEASES_URL,
  buildSourceUrl: peruOeceSourceUrl,
  // The release package paginates through its own `links.next` URL, so a cursor
  // is the full next-page URL and takes precedence over the base endpoint.
  buildUrl: (params) => (params.cursor ? String(params.cursor) : PERU_OECE_RELEASES_URL),
  extractNextCursor: peruOeceNextCursor,
});
