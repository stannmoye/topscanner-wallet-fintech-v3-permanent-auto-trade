import type { NormalizedTender, RawTenderPage, TenderProvider } from "../provider";
import { fetchText } from "../http";
import { toIsoAlpha2, toIsoCountryCode } from "../countries";
import { TENDER_COLUMN_LIMITS, normaliseWhitespace, pickString, truncate } from "../normalise";

/**
 * UNDP — Procurement Notices (procurement-notices.undp.org).
 *
 * The United Nations Development Programme publishes every office's live
 * procurement notices on one server-rendered HTML table. It is a single,
 * keyless, world-wide feed: the `search.cfm` listing carries up to a thousand
 * current notices from ~150 country/regional offices, so one adapter surfaces
 * tenders from well over a hundred countries at once — the multi-country net
 * this feed is added for.
 *
 * Column map (read verbatim from the page, nothing invented):
 *   Title | Ref No | UNDP Office/Country | Process | Deadline | Posted
 *
 * Each notice is a single anchor — `view_notice.cfm?notice_id=<id>` for an
 * individual notice or `view_negotiation.cfm?nego_id=<id>` for a negotiation —
 * whose cells are `<div class="vacanciesTable__cell">…<span>…</span></div>`.
 * The office cell names the country (`UNDP-FJI/FIJI`), which is resolved to an
 * ISO alpha-2 code; the deadline is stated in New York time and is converted to
 * UTC. As with every scraper, it fails closed: an unreadable page yields no
 * notices rather than a fabricated one, and a page that suddenly yields nothing
 * flags the source unhealthy.
 */

export const UNDP_SEARCH_URL = "https://procurement-notices.undp.org/search.cfm";

/** One UNDP notice row as read from the listing table. */
export type UndpNoticeRow = {
  url: string;
  title: string;
  reference: string | null;
  office: string | null;
  process: string | null;
  deadline: string | null;
  posted: string | null;
};

const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
  jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
};

const UNDP_TIME_ZONE = "America/New_York";

/** Decode the HTML entities that appear inside the listing cells. */
function decodeEntities(value: string): string {
  return value
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&nbsp;/gi, " ")
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)));
}

/** Read the offset (ms, east-positive) of a time zone at a given instant. */
function zoneOffsetMs(utcMs: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(new Date(utcMs));
  const read = (type: string) => Number(parts.find((part) => part.type === type)?.value);
  const asUtc = Date.UTC(read("year"), read("month") - 1, read("day"), read("hour"), read("minute"), read("second"));
  return asUtc - utcMs;
}

/**
 * Convert a wall-clock time in `timeZone` to an ISO-8601 UTC string. The offset
 * is looked up twice so a value near a DST transition still resolves correctly.
 */
function zonedWallClockToIso(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  timeZone: string,
): string | null {
  const target = Date.UTC(year, month - 1, day, hour, minute, 0);
  if (!Number.isFinite(target)) return null;
  let utcMs = target;
  for (let pass = 0; pass < 2; pass += 1) {
    utcMs = target - zoneOffsetMs(utcMs, timeZone);
  }
  const date = new Date(utcMs);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

/** Parse a `DD-Mon-YY` date (e.g. `30-Nov-26`) at midnight New York time. */
export function parseUndpDate(value: string | null): string | null {
  const match = value?.trim().match(/^(\d{1,2})-([A-Za-z]{3})-(\d{2})$/);
  if (!match) return null;
  const month = MONTHS[match[2].toLowerCase()];
  if (!month) return null;
  return zonedWallClockToIso(2000 + Number(match[3]), month, Number(match[1]), 0, 0, UNDP_TIME_ZONE);
}

/** Parse a `DD-Mon-YY HH:MM AM/PM` deadline (stated in New York time). */
export function parseUndpDeadline(value: string | null): string | null {
  if (!value) return null;
  const match = value.trim().match(/^(\d{1,2})-([A-Za-z]{3})-(\d{2})\s+(\d{1,2}):(\d{2})\s*(AM|PM)/i);
  if (!match) return parseUndpDate(value);
  const month = MONTHS[match[2].toLowerCase()];
  if (!month) return null;
  const hour = (Number(match[4]) % 12) + (match[6].toUpperCase() === "PM" ? 12 : 0);
  return zonedWallClockToIso(2000 + Number(match[3]), month, Number(match[1]), hour, Number(match[5]), UNDP_TIME_ZONE);
}

/** Resolve the country from a `UNDP-FJI/FIJI`-style office cell. */
export function resolveUndpCountry(office: string | null): string {
  const text = normaliseWhitespace(office);
  if (!text) return "";
  const [head, tail] = text.includes("/") ? [text.slice(0, text.lastIndexOf("/")), text.slice(text.lastIndexOf("/") + 1)] : [text, ""];
  // The segment after the slash is usually the country name; the office code
  // before it (e.g. `UNDP-FJI`) is the fallback when the name is not one the map knows.
  const byName = tail ? toIsoCountryCode(tail) : "";
  if (byName) return byName;
  const code = head.trim().split(/[-\s]+/).pop() ?? "";
  return /^[A-Za-z]{3}$/.test(code) ? toIsoAlpha2(code) : "";
}

/** Read the labelled cells of one notice row (label → span text). */
function readCells(body: string): Record<string, string> {
  const cells: Record<string, string> = {};
  const cellRe = /<div class="vacanciesTable__cell">\s*<div class="vacanciesTable__cell__label">\s*([\s\S]*?)\s*<\/div>\s*<span>([\s\S]*?)<\/span>/gi;
  let match: RegExpExecArray | null;
  while ((match = cellRe.exec(body)) !== null) {
    const label = decodeEntities(match[1].replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();
    const value = decodeEntities(match[2].replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();
    if (label) cells[label] = value;
  }
  return cells;
}

/** Resolve a possibly-relative href against the listing URL, or null when unusable. */
function resolveUrl(href: string, pageUrl: string): string | null {
  try {
    return new URL(href.trim(), pageUrl).toString();
  } catch {
    return null;
  }
}

/**
 * Extract UNDP notices from the listing page. Reads each `vacanciesTableLink`
 * anchor whose href points at a `view_notice.cfm`/`view_negotiation.cfm`
 * notice, de-duplicated by URL. Returns [] when nothing matches (caller fails closed).
 */
export function extractUndpNotices(html: string, pageUrl: string): UndpNoticeRow[] {
  const rows: UndpNoticeRow[] = [];
  const seen = new Set<string>();
  const anchorRe = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
  let match: RegExpExecArray | null;
  while ((match = anchorRe.exec(html)) !== null) {
    const attributes = match[1];
    if (!/vacanciesTableLink/i.test(attributes)) continue;
    const href = attributes.match(/href\s*=\s*["']([^"']+)["']/i)?.[1];
    if (!href || !/view_(?:notice|negotiation)\.cfm\?/i.test(href)) continue;
    const url = resolveUrl(href, pageUrl);
    if (!url || seen.has(url)) continue;
    const cells = readCells(match[2]);
    const title = normaliseWhitespace(cells["Title"] ?? "");
    if (!title) continue;
    seen.add(url);
    rows.push({
      url,
      title,
      reference: pickString(cells["Ref No"]),
      office: pickString(cells["UNDP Office/Country"]),
      process: pickString(cells["Process"]),
      deadline: pickString(cells["Deadline"]),
      posted: pickString(cells["Posted"]),
    });
  }
  return rows;
}

/** Derive a stable external id from a notice URL (the notice_id/nego_id, typed). */
export function undpExternalId(url: string): string | null {
  try {
    const params = new URL(url).searchParams;
    const noticeId = pickString(params.get("notice_id"));
    if (noticeId) return `notice-${noticeId}`;
    const negoId = pickString(params.get("nego_id"));
    if (negoId) return `nego-${negoId}`;
  } catch {
    // Fall through to null; a row without a readable id is skipped.
  }
  return null;
}

/** Normalise one UNDP notice, or null when it has no usable identity. */
export function normaliseUndpNotice(raw: UndpNoticeRow): NormalizedTender | null {
  const url = pickString(raw.url);
  const title = normaliseWhitespace(raw.title);
  if (!url || !title) return null;
  const externalId = undpExternalId(url);
  if (!externalId) return null;

  const posted = parseUndpDate(raw.posted);
  return {
    externalId: truncate(externalId, TENDER_COLUMN_LIMITS.externalId)!,
    countryCode: truncate(resolveUndpCountry(raw.office), TENDER_COLUMN_LIMITS.countryCode) ?? "",
    title: truncate(title, TENDER_COLUMN_LIMITS.title)!,
    buyer: truncate(normaliseWhitespace(raw.office), TENDER_COLUMN_LIMITS.buyer),
    buyerType: null,
    industry: null,
    tenderType: null,
    procedure: truncate(normaliseWhitespace(raw.process), TENDER_COLUMN_LIMITS.procedure),
    contractAmountMinor: null,
    contractCurrency: null,
    bidOpenAt: posted,
    bidCloseAt: parseUndpDeadline(raw.deadline),
    payoutAt: null,
    publishedAt: posted,
    summary: truncate(title, TENDER_COLUMN_LIMITS.summary),
    descriptionText: null,
    documents: [],
    sourceUrl: truncate(url, TENDER_COLUMN_LIMITS.sourceUrl)!,
    raw,
  };
}

/**
 * Fetch the current UNDP notice listing. The listing is a single page that
 * carries the current notices, so there is no cursor to walk; `since` is not
 * applied because the page is not date-filterable without a form submit.
 */
export const undpProvider: TenderProvider = {
  key: "undp",
  countryCode: "",
  kind: "private",
  async fetch(): Promise<RawTenderPage> {
    const html = await fetchText(UNDP_SEARCH_URL, {
      headers: { Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8" },
    });
    const items = extractUndpNotices(html, UNDP_SEARCH_URL);
    if (items.length === 0) {
      throw new Error(`No notices found on ${UNDP_SEARCH_URL}; the listing may have changed.`);
    }
    return { items, nextCursor: null };
  },
};
