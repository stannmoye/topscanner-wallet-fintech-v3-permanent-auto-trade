import type {
  NormalizedTender,
  NormalizedTenderDocument,
  RawTenderPage,
  TenderFetchParams,
  TenderProvider,
} from "../provider";
import { fetchText } from "../http";
import {
  TENDER_COLUMN_LIMITS,
  canonicalIndustry,
  normaliseWhitespace,
  pickString,
  toIsoString,
  truncate,
} from "../normalise";

/**
 * Japan — KKJ (官公需情報ポータルサイト), the cross-government procurement
 * information portal run for the Cabinet Office by the Small and Medium
 * Enterprise Agency.
 *
 * The public search site (`https://www.kkj.go.jp/s/`) is a client-rendered
 * single-page application whose static HTML carries only navigation chrome, so
 * scraping it can never yield a notice. The same portal publishes a documented,
 * key-less search API — `GET https://www.kkj.go.jp/api/` — that returns an XML
 * document of matching notices (the endpoint catalogued as a government API on
 * the e-Gov API catalogue). This adapter reads that API:
 *
 * - the API requires a search word (`Query`) and has no "list everything" mode, so
 *   a broad procurement term is combined with a rolling publication-date window
 *   (`CFT_Issue_Date`) to return the recent notices;
 * - `Count` is capped below the API's 1,000-result maximum: a Japanese notice
 *   carries a long free-text description, so 1,000 rows is a ~20 MiB response that
 *   trips the shared 16 MiB response ceiling. 300 recent notices per weekly cycle
 *   keeps the body near 4 MiB and there is no offset/paging parameter, so one
 *   fetch is one bounded page with no cursor;
 * - only what the XML states is used — no amount, buyer, deadline or window is
 *   invented;
 * - a body that is not readable XML, or that carries the API's `<Error>` element,
 *   yields no items and the source simply resumes on its next cycle rather than
 *   fabricating a tender.
 */

/** The human-facing KKJ search portal (attribution and fallback link). */
export const JAPAN_KKJ_PORTAL_URL = "https://www.kkj.go.jp/s/";

/** The KKJ search API endpoint documented in the portal's API guide. */
export const JAPAN_KKJ_API_URL = "https://www.kkj.go.jp/api/";

/** A broad procurement search word required by the API (there is no wildcard mode). */
const KKJ_SEARCH_WORD = "入札";

/** The API allows up to 1,000 results; 300 keeps the response well inside the 16 MiB ceiling. */
const KKJ_MAX_RESULTS = 300;

/** Ignore notices older than this even when a source has not synced in a while. */
const KKJ_MAX_WINDOW_DAYS = 7;

function toDateOnly(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** Decode the XML entities the API emits inside ordinary (non-CDATA) element text. */
function decodeXmlEntities(value: string): string {
  return value
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&amp;/g, "&");
}

/** Read one element's text (unwrapping a single CDATA section), or null when absent/empty. */
function tagText(block: string, tag: string): string | null {
  const match = block.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`));
  if (!match) return null;
  const cdata = match[1].match(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/);
  const text = (cdata ? cdata[1] : decodeXmlEntities(match[1])).trim();
  return text || null;
}

/** Extract the `<SearchResult>` records from an API response (never fabricates one). */
export function parseKkjResults(xml: string): Record<string, unknown>[] {
  const results: Record<string, unknown>[] = [];
  const pattern = /<SearchResult>([\s\S]*?)<\/SearchResult>/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(xml)) !== null) {
    const block = match[1];
    results.push({
      key: tagText(block, "Key"),
      resultId: tagText(block, "ResultId"),
      projectName: tagText(block, "ProjectName"),
      organizationName: tagText(block, "OrganizationName"),
      documentUri: tagText(block, "ExternalDocumentURI"),
      date: tagText(block, "Date"),
      cftIssueDate: tagText(block, "CftIssueDate"),
      category: tagText(block, "Category"),
      projectDescription: tagText(block, "ProjectDescription"),
      prefectureName: tagText(block, "PrefectureName"),
      cityName: tagText(block, "CityName"),
    });
  }
  return results;
}

/** Fetch the recent-notice page from the KKJ search API. */
export async function fetchKkjPage(params: TenderFetchParams): Promise<RawTenderPage> {
  const now = Date.now();
  const floor = now - KKJ_MAX_WINDOW_DAYS * 86_400_000;
  const from = new Date(Math.max(params.since ? params.since.getTime() : 0, floor));

  const url = new URL(JAPAN_KKJ_API_URL);
  url.searchParams.set("Query", KKJ_SEARCH_WORD);
  url.searchParams.set("Count", String(KKJ_MAX_RESULTS));
  url.searchParams.set("CFT_Issue_Date", `${toDateOnly(from)}/${toDateOnly(new Date(now))}`);

  const xml = await fetchText(url.toString(), { headers: { Accept: "application/xml, text/xml, */*" } });
  return { items: parseKkjResults(xml), nextCursor: null };
}

/** Normalise one KKJ notice, or null when it has no identity. */
export function normaliseKkjRow(raw: Record<string, unknown>): NormalizedTender | null {
  const externalId = pickString(raw.key, raw.resultId);
  if (!externalId) return null;
  const title = pickString(raw.projectName, externalId);
  if (!title) return null;

  const documentUri = pickString(raw.documentUri);
  const description = normaliseWhitespace(raw.projectDescription);
  const documents: NormalizedTenderDocument[] = documentUri ? [{ label: title, url: documentUri }] : [];
  const sourceUrl = documentUri ?? JAPAN_KKJ_PORTAL_URL;

  return {
    externalId: truncate(externalId, TENDER_COLUMN_LIMITS.externalId)!,
    countryCode: "JP",
    title: truncate(title, TENDER_COLUMN_LIMITS.title)!,
    buyer: truncate(normaliseWhitespace(pickString(raw.organizationName, raw.prefectureName, raw.cityName)), TENDER_COLUMN_LIMITS.buyer),
    buyerType: null,
    industry: canonicalIndustry({ categoryName: pickString(raw.category) }),
    tenderType: truncate(pickString(raw.category), TENDER_COLUMN_LIMITS.tenderType),
    procedure: null,
    contractAmountMinor: null,
    contractCurrency: null,
    bidOpenAt: null,
    bidCloseAt: null,
    payoutAt: null,
    publishedAt: toIsoString(pickString(raw.cftIssueDate, raw.date)),
    summary: truncate(description ?? title, TENDER_COLUMN_LIMITS.summary),
    descriptionText: description,
    documents,
    sourceUrl: truncate(sourceUrl, TENDER_COLUMN_LIMITS.sourceUrl)!,
    raw,
  };
}

export const kkjProvider: TenderProvider = {
  key: "kkj",
  countryCode: "JP",
  kind: "government",
  fetch: fetchKkjPage,
};
