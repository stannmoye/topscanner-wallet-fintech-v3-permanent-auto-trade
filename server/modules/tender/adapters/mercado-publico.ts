import type { NormalizedTender, RawTenderPage, TenderFetchParams, TenderProvider } from "../provider";
import { fetchJson } from "../http";
import {
  TENDER_COLUMN_LIMITS,
  canonicalIndustry,
  firstLocalisedString,
  normaliseCurrencyCode,
  normaliseWhitespace,
  pickString,
  toIsoString,
  toMinorUnits,
  truncate,
} from "../normalise";

/**
 * Chile — Mercado Publico (ChileCompra), Open Contracting Data Standard.
 *
 * ChileCompra publishes its whole contracting catalogue as OCDS in real time and
 * **without any registration or key** (the earlier `/servicios/v1/publico/
 * licitaciones.json` feed required a per-account `ticket`, which is why the
 * source failed closed whenever no valid ticket was configured — the live portal
 * answered `{"Codigo":203,"Mensaje":"Ticket no válido."}`). Two documented OCDS
 * endpoints replace it:
 *
 * - the monthly index
 *   `GET https://api.mercadopublico.cl/APISOCDS/OCDS/listaOCDSAgnoMes/{year}/{month}/{start}/{count}`
 *   returns `{ pagination: { offset, limit, total }, data: [ { ocid, urlTender } … ] }`;
 * - the per-process release package
 *   `GET https://api.mercadopublico.cl/APISOCDS/OCDS/tender/{code}`
 *   returns a standard `{ releases: [ … ] }` package.
 *
 * Because the index only carries identifiers, each page fetches its releases with
 * bounded concurrency and a bounded record ceiling, so one cycle can never fan
 * out over the whole monthly catalogue. Amounts are CLP (no minor unit), so the
 * whole-peso amount is stored with scale 0. The notice page is
 * `https://www.mercadopublico.cl/Procurement/Modules/RFB/DetailsAcquisition.aspx?idlicitacion=<code>`.
 */
export const CHILECOMPRA_OCDS_INDEX_URL = "https://api.mercadopublico.cl/APISOCDS/OCDS/listaOCDSAgnoMes";
export const CHILECOMPRA_OCDS_TENDER_URL = "https://api.mercadopublico.cl/APISOCDS/OCDS/tender";
const CHILECOMPRA_DETAIL_URL = "https://www.mercadopublico.cl/Procurement/Modules/RFB/DetailsAcquisition.aspx";

/** Records requested per index page (the endpoint's `count` position). */
const CHILECOMPRA_PAGE_SIZE = 50;
/** Upper bound on records read per source per cycle, so a busy month cannot stall the cycle. */
const CHILECOMPRA_MAX_RECORDS = 150;
/** Concurrent per-process detail fetches resolution. */
const CHILECOMPRA_DETAIL_CONCURRENCY = 6;

type ChileOcdsIndexEntry = { ocid?: unknown; urlTender?: unknown };
type ChileOcdsIndexResponse = {
  pagination?: { offset?: unknown; limit?: unknown; total?: unknown };
  data?: unknown;
};

/** Read the `data` array from a ChileCompra OCDS index payload (never fabricates entries). */
export function readChileMercadoPublico(payload: unknown): ChileOcdsIndexEntry[] {
  const data = (payload as { data?: unknown })?.data;
  return Array.isArray(data) ? (data as ChileOcdsIndexEntry[]) : [];
}

/**
 * Derive the licitacion code from an index entry: the last path segment of
 * `urlTender` (e.g. `…/tender/2062-11-L126` → `2062-11-L126`), falling back to
 * the `ocid` with its `ocds-<publisher>-` prefix stripped.
 */
export function chileLicitacionCode(entry: ChileOcdsIndexEntry): string | null {
  const urlTender = pickString(entry.urlTender);
  if (urlTender) {
    const last = urlTender.split("?")[0].split("/").filter(Boolean).at(-1);
    if (last) return decodeURIComponent(last);
  }
  const ocid = pickString(entry.ocid);
  const stripped = ocid?.replace(/^ocds-[^-]+-/, "");
  return stripped && stripped !== ocid ? stripped : null;
}

/** Read releases from a per-process OCDS release package (never fabricates entries). */
function readChileOcdsReleases(payload: unknown): Record<string, unknown>[] {
  const releases = (payload as { releases?: unknown })?.releases;
  return Array.isArray(releases) ? (releases as Record<string, unknown>[]) : [];
}

/** Fetch one page's releases, resolving each process's detail with bounded concurrency. */
async function fetchChileReleases(codes: readonly string[]): Promise<Record<string, unknown>[]> {
  const releases: Record<string, unknown>[] = [];
  for (let index = 0; index < codes.length; index += CHILECOMPRA_DETAIL_CONCURRENCY) {
    const slice = codes.slice(index, index + CHILECOMPRA_DETAIL_CONCURRENCY);
    const pages = await Promise.all(slice.map(async (code) => {
      try {
        const payload = await fetchJson<unknown>(`${CHILECOMPRA_OCDS_TENDER_URL}/${encodeURIComponent(code)}`);
        return readChileOcdsReleases(payload);
      } catch {
        // One unreadable process must not drop the page; it is simply skipped.
        return [] as Record<string, unknown>[];
      }
    }));
    for (const page of pages) releases.push(...page);
  }
  return releases;
}

export async function fetchChileMercadoPublicoPage(params: TenderFetchParams): Promise<RawTenderPage> {
  // The index' `start` position is zero-based: `start=0` returns the first record.
  const offset = Math.max(Number.parseInt(params.cursor ?? "0", 10) || 0, 0);
  const now = new Date();
  const url = `${CHILECOMPRA_OCDS_INDEX_URL}/${now.getUTCFullYear()}/${now.getUTCMonth() + 1}/${offset}/${CHILECOMPRA_PAGE_SIZE}`;
  const payload = await fetchJson<ChileOcdsIndexResponse>(url);
  const entries = readChileMercadoPublico(payload);
  if (!entries.length) return { items: [], nextCursor: null };

  const codes = entries.map(chileLicitacionCode).filter((code): code is string => Boolean(code));
  const items = await fetchChileReleases(codes);

  const total = Number((payload.pagination?.total ?? 0) as number);
  const nextOffset = offset + CHILECOMPRA_PAGE_SIZE;
  const withinCap = nextOffset < CHILECOMPRA_MAX_RECORDS;
  const hasMore = total > 0 ? nextOffset < total : entries.length >= CHILECOMPRA_PAGE_SIZE;
  return { items, nextCursor: hasMore && withinCap ? String(nextOffset) : null };
}

/** Normalise one Mercado Publico OCDS release, or null when it has no usable identity. */
export function normaliseChileMercadoPublico(raw: Record<string, unknown>): NormalizedTender | null {
  const tender = (raw.tender ?? {}) as Record<string, unknown>;
  const code = pickString(tender.id, chileLicitacionCode({ ocid: raw.ocid }), raw.id);
  if (!code) return null;
  const title = firstLocalisedString(tender.title);
  if (!title) return null;

  const value = (tender.value ?? {}) as Record<string, unknown>;
  const period = (tender.tenderPeriod ?? {}) as Record<string, unknown>;
  const entity = (tender.procuringEntity ?? {}) as Record<string, unknown>;
  const buyer = (raw.buyer ?? {}) as Record<string, unknown>;
  const items = Array.isArray(tender.items) ? (tender.items as Record<string, unknown>[]) : [];
  const classification = (items[0]?.classification ?? {}) as Record<string, unknown>;
  const sourceUrl = `${CHILECOMPRA_DETAIL_URL}?idlicitacion=${encodeURIComponent(code)}`;
  // CLP has no minor unit, so the whole-peso amount is stored with scale 0.
  const amountMinor = toMinorUnits(value.amount, 0);

  return {
    externalId: truncate(code, TENDER_COLUMN_LIMITS.externalId)!,
    countryCode: "CL",
    title: truncate(title, TENDER_COLUMN_LIMITS.title)!,
    buyer: truncate(normaliseWhitespace(pickString(entity.name, firstLocalisedString(buyer.name))), TENDER_COLUMN_LIMITS.buyer),
    buyerType: null,
    industry: canonicalIndustry({ cpv: classification.id, categoryName: pickString(items[0]?.description, classification.id) }),
    tenderType: truncate(pickString(tender.procurementMethod), TENDER_COLUMN_LIMITS.tenderType),
    procedure: truncate(pickString(tender.procurementMethodDetails, tender.statusDetails), TENDER_COLUMN_LIMITS.procedure),
    contractAmountMinor: amountMinor,
    contractCurrency: amountMinor == null ? null : normaliseCurrencyCode(value.currency ?? "CLP"),
    bidOpenAt: toIsoString(period.startDate),
    bidCloseAt: toIsoString(period.endDate),
    payoutAt: null,
    publishedAt: toIsoString(raw.date),
    summary: truncate(normaliseWhitespace(firstLocalisedString(tender.description) ?? title), TENDER_COLUMN_LIMITS.summary),
    descriptionText: normaliseWhitespace(firstLocalisedString(tender.description)),
    documents: [],
    sourceUrl: truncate(sourceUrl, TENDER_COLUMN_LIMITS.sourceUrl)!,
    raw,
  };
}

export const mercadoPublicoProvider: TenderProvider = {
  key: "mercado_publico",
  countryCode: "CL",
  kind: "government",
  fetch: fetchChileMercadoPublicoPage,
};
