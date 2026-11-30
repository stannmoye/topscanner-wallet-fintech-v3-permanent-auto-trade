import type { NormalizedTender, RawTenderPage, TenderFetchParams, TenderProvider } from "../provider";
import { fetchJson } from "../http";
import {
  TENDER_COLUMN_LIMITS,
  canonicalIndustry,
  normaliseCurrencyCode,
  normaliseWhitespace,
  pickString,
  toIsoString,
  toMinorUnits,
  truncate,
} from "../normalise";

/**
 * Paraguay — Contrataciones Abiertas (Direccion Nacional de Contrataciones
 * Publicas, DNCP).
 *
 * `GET https://www.contrataciones.gov.py/datos/api/v3/doc/search/processes` is
 * the documented OCDS search endpoint (see the portal's Swagger at
 * `/datos/api/v3/doc/swagger.json`). It is keyless and requires at least one
 * filter, so the adapter always sends a bounded publication window
 * (`tipo_fecha=publicacion_llamado` plus `fecha_desde`/`fecha_hasta`) with
 * `items_per_page`/`page` paging — a narrow window keeps every response small,
 * well inside the shared 16 MB response cap.
 *
 * The response is `{ records: [ { ocid, releases, compiledRelease } ],
 * pagination: { total_items, total_pages, current_page, items_per_page } }`;
 * each `compiledRelease` carries `tender.{id,title,tenderPeriod,
 * procurementMethodDetails,procuringEntity}`, a top-level `buyer` and `date`.
 * The customer notice page is
 * `https://www.contrataciones.gov.py/licitaciones/convocatoria/<tender.id>.html`.
 *
 * The publish date is the OCDS release date and the amount is only present when
 * the compiled release carries a `tender.value` block; when it is absent the
 * amount stays null rather than being guessed (fail closed).
 */
export const PARAGUAY_DNCP_SEARCH_URL = "https://www.contrataciones.gov.py/datos/api/v3/doc/search/processes";
const PARAGUAY_DNCP_NOTICE_URL = "https://www.contrataciones.gov.py/licitaciones/convocatoria";
const PARAGUAY_DNCP_PAGE_SIZE = 50;
const PARAGUAY_DNCP_WINDOW_DAYS = 30;

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

/** Format an instant as the `YYYY-MM-DD` day DNCP expects. */
export function formatParaguayDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** The publication window for a fetch, defaulting to the most recent 30 days. */
export function resolveParaguayWindow(since: Date | undefined, now: Date): { fechaDesde: string; fechaHasta: string } {
  const lowerBound = new Date(now.getTime() - PARAGUAY_DNCP_WINDOW_DAYS * 86_400_000);
  const start = since && since > lowerBound ? since : lowerBound;
  return { fechaDesde: formatParaguayDay(start), fechaHasta: formatParaguayDay(now) };
}

/** Read each record's compiled release from a DNCP payload (never fabricates entries). */
export function readParaguayRecords(payload: unknown): Record<string, unknown>[] {
  const records = (payload as { records?: unknown })?.records;
  if (!Array.isArray(records)) return [];
  const result: Record<string, unknown>[] = [];
  for (const entry of records) {
    const compiled = asRecord(asRecord(entry).compiledRelease);
    if (Object.keys(compiled).length) result.push(compiled);
  }
  return result;
}

/** Fetch one page of the DNCP feed, paging via `page` against a bounded window. */
export async function fetchParaguayDncpPage(params: TenderFetchParams): Promise<RawTenderPage> {
  const parsed = Number.parseInt(params.cursor ?? "1", 10);
  const page = Number.isFinite(parsed) && parsed > 0 ? parsed : 1;
  const { fechaDesde, fechaHasta } = resolveParaguayWindow(params.since, new Date());

  const url = new URL(PARAGUAY_DNCP_SEARCH_URL);
  url.searchParams.set("tipo_fecha", "publicacion_llamado");
  url.searchParams.set("fecha_desde", fechaDesde);
  url.searchParams.set("fecha_hasta", fechaHasta);
  url.searchParams.set("items_per_page", String(PARAGUAY_DNCP_PAGE_SIZE));
  url.searchParams.set("page", String(page));

  const payload = await fetchJson(url.toString());
  const items = readParaguayRecords(payload);
  const pagination = asRecord((payload as Record<string, unknown>)?.pagination);
  const totalPages = Number(pagination.total_pages ?? 0);
  const currentPage = Number(pagination.current_page ?? page);
  const nextCursor = Number.isFinite(totalPages) && Number.isFinite(currentPage) && currentPage < totalPages
    ? String(currentPage + 1)
    : null;
  return { items, nextCursor };
}

/** Normalise one DNCP compiled release, or null when it has no usable identity. */
export function normaliseParaguayDncpRecord(raw: Record<string, unknown>): NormalizedTender | null {
  const tender = asRecord(raw.tender);
  const buyer = asRecord(raw.buyer);
  const entity = asRecord(tender.procuringEntity);
  const period = asRecord(tender.tenderPeriod);
  const value = asRecord(tender.value);

  const tenderId = pickString(tender.id);
  const externalId = tenderId ?? pickString(raw.id, raw.ocid);
  if (!externalId) return null;
  const title = pickString(tender.title, tender.description, raw.ocid, externalId);
  if (!title) return null;
  const sourceUrl = tenderId ? `${PARAGUAY_DNCP_NOTICE_URL}/${tenderId}.html` : null;
  if (!sourceUrl) return null;

  const amountMinor = toMinorUnits(value.amount, 2);

  return {
    externalId: truncate(externalId, TENDER_COLUMN_LIMITS.externalId)!,
    countryCode: "PY",
    title: truncate(title, TENDER_COLUMN_LIMITS.title)!,
    buyer: truncate(normaliseWhitespace(pickString(buyer.name, entity.name)), TENDER_COLUMN_LIMITS.buyer),
    buyerType: null,
    industry: canonicalIndustry({ categoryName: pickString(tender.mainProcurementCategoryDetails) }),
    tenderType: truncate(
      pickString(tender.mainProcurementCategory, tender.mainProcurementCategoryDetails),
      TENDER_COLUMN_LIMITS.tenderType,
    ),
    procedure: truncate(pickString(tender.procurementMethodDetails, tender.statusDetails), TENDER_COLUMN_LIMITS.procedure),
    contractAmountMinor: amountMinor,
    contractCurrency: amountMinor == null ? null : normaliseCurrencyCode(pickString(value.currency) ?? "PYG"),
    bidOpenAt: toIsoString(period.startDate),
    bidCloseAt: toIsoString(period.endDate),
    payoutAt: null,
    publishedAt: toIsoString(raw.date),
    summary: truncate(normaliseWhitespace(pickString(tender.description, tender.title)), TENDER_COLUMN_LIMITS.summary),
    descriptionText: normaliseWhitespace(pickString(tender.description, tender.title)),
    documents: [],
    sourceUrl: truncate(sourceUrl, TENDER_COLUMN_LIMITS.sourceUrl)!,
    raw,
  };
}

export const paraguayDncpProvider: TenderProvider = {
  key: "paraguay_dncp",
  countryCode: "PY",
  kind: "government",
  fetch: fetchParaguayDncpPage,
};
