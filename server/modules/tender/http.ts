/**
 * Tender Bid — shared HTTP helpers for the source adapters.
 *
 * Every adapter identifies the platform in its User-Agent (source attribution
 * and rate-limit etiquette, see `docs/TENDER_BID_SPECIFICATION.md` §3.1) and
 * bounds each request with an explicit timeout so one dead portal can never
 * stall the ingestion cycle, and bounds each response body by size so one
 * oversized or hostile portal response cannot exhaust the process heap. Nothing
 * here retries: retry/back-off is the ingestion worker's responsibility so
 * policy lives in one place. It does surface each rejection's HTTP status and any
 * `Retry-After` hint (see `TenderHttpError`) so that worker can honour a source's
 * own throttle window instead of hammering it.
 */

export const TENDER_USER_AGENT = "Arbitrade-tender-ingest/1.0 (+https://arbitrade.example; platform tender ingestion)";

export const TENDER_HTTP_TIMEOUT_MS = 30_000;

/**
 * Upper bound on a single source response body. A response that declares or
 * streams more than this fails that one source (recorded as `error`), never the
 * cycle — the same fail-closed behaviour as any other unreadable page. This
 * keeps one portal's oversized feed (or a misbehaving endpoint) from growing the
 * ingestion worker's heap without limit.
 *
 * The ceiling is deliberately modest: no legitimate tender page (a JSON array, a
 * CSV export or a compressed bundle) approaches it, and holding a whole response
 * in the worker heap is the single largest per-fetch allocation. A response over
 * the limit fails closed rather than being buffered, and multi-member archives
 * are read one member at a time (see `zip.ts`) so a ZIP bundle never holds every
 * decompressed member in memory at once.
 */
export const TENDER_HTTP_MAX_RESPONSE_BYTES = 16 * 1024 * 1024;

function withDefaults(init: RequestInit | undefined): RequestInit {
  return {
    ...init,
    headers: { "User-Agent": TENDER_USER_AGENT, Accept: "application/json", ...(init?.headers ?? {}) },
    signal: init?.signal ?? AbortSignal.timeout(TENDER_HTTP_TIMEOUT_MS),
  };
}

function safeRequestUrl(value: string): string {
  try {
    const url = new URL(value);
    for (const [key] of url.searchParams) {
      if (/api[_-]?key|ticket|servicekey|token|secret|password/i.test(key)) {
        url.searchParams.set(key, "***");
      }
    }
    return url.toString();
  } catch {
    return value.slice(0, 300);
  }
}

function redactSensitiveValues(value: string, url: string): string {
  let result = value;
  try {
    const parsed = new URL(url);
    for (const [key, secret] of parsed.searchParams) {
      if (secret && secret !== "***" && /api[_-]?key|ticket|servicekey|token|secret|password/i.test(key)) {
        result = result.split(secret).join("***");
      }
    }
  } catch {
    // Keep the URL-safe fallback for malformed URLs.
  }
  return result
    .replace(/([?&](?:api[_-]?key|ticket|servicekey|token|secret|password)=)[^&\s"'<>]+/gi, "$1***")
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 360);
}

async function readErrorExcerpt(response: Response, requestUrl: string): Promise<string> {
  if (!response.body) return "";
  try {
    const reader = response.body.getReader();
    const { value } = await reader.read();
    await reader.cancel().catch(() => undefined);
    if (!value) return "";
    const text = new TextDecoder().decode(value);
    const safe = redactSensitiveValues(text, requestUrl);
    return safe ? `: ${safe}` : "";
  } catch {
    return "";
  }
}

/**
 * A tender source answered with a non-2xx status. Carries the HTTP status and any
 * `Retry-After` hint so the ingestion worker can tell a rate-limit/temporary
 * throttle (back off and retry) apart from a hard rejection (fail the source).
 */
export class TenderHttpError extends Error {
  readonly status: number;
  readonly retryAfterMs: number | null;
  constructor(message: string, details: { status: number; retryAfterMs?: number | null }) {
    super(message);
    this.name = "TenderHttpError";
    this.status = details.status;
    this.retryAfterMs = details.retryAfterMs ?? null;
  }
}

/**
 * Parse a `Retry-After` header into milliseconds from now. Both the delta-seconds
 * form (`Retry-After: 31`) and the HTTP-date form are accepted; anything absent or
 * unparseable yields null so the caller falls back to its own back-off.
 */
export function parseRetryAfterMs(value: string | null, nowMs: number = Date.now()): number | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (/^\d+$/.test(trimmed)) return Math.max(0, Number(trimmed) * 1000);
  const at = Date.parse(trimmed);
  return Number.isFinite(at) ? Math.max(0, at - nowMs) : null;
}

/** Fetch a response, throwing a redaction-safe error when the source rejects the request. */
export async function fetchResponse(url: string, init?: RequestInit): Promise<Response> {
  const response = await fetch(url, withDefaults(init));
  if (!response.ok) {
    const contentType = response.headers.get("content-type")?.split(";")[0]?.slice(0, 80);
    const excerpt = await readErrorExcerpt(response, url);
    throw new TenderHttpError(
      `${safeRequestUrl(url)} returned ${response.status}${contentType ? ` (${contentType})` : ""}${excerpt}`,
      { status: response.status, retryAfterMs: parseRetryAfterMs(response.headers.get("retry-after")) },
    );
  }
  return response;
}

/**
 * Read a response body into a buffer, refusing to grow past
 * `TENDER_HTTP_MAX_RESPONSE_BYTES`. A declared `Content-Length` over the limit is
 * rejected before any bytes are read; otherwise the body is streamed and the
 * running total is checked, so a chunked/undeclared response cannot slip past it.
 */
async function readBoundedBody(response: Response): Promise<Buffer> {
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > TENDER_HTTP_MAX_RESPONSE_BYTES) {
    throw new Error(`Tender source response of ${declared} bytes exceeds the ${TENDER_HTTP_MAX_RESPONSE_BYTES}-byte limit`);
  }
  const body = response.body;
  if (!body) {
    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.length > TENDER_HTTP_MAX_RESPONSE_BYTES) {
      throw new Error(`Tender source response exceeds the ${TENDER_HTTP_MAX_RESPONSE_BYTES}-byte limit`);
    }
    return buffer;
  }
  const reader = body.getReader();
  const chunks: Buffer[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > TENDER_HTTP_MAX_RESPONSE_BYTES) {
      await reader.cancel().catch(() => undefined);
      throw new Error(`Tender source response exceeds the ${TENDER_HTTP_MAX_RESPONSE_BYTES}-byte limit`);
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks, total);
}

/** Fetch and parse a JSON document, preserving the untouched payload for `rawJson` auditing. */
export async function fetchJson<T = unknown>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetchResponse(url, init);
  const buffer = await readBoundedBody(response);
  const text = buffer.toString("utf8");
  try {
    return JSON.parse(text) as T;
  } catch {
    const contentType = response.headers.get("content-type")?.split(";")[0]?.slice(0, 80);
    const excerpt = redactSensitiveValues(text, url);
    throw new Error(
      `Expected JSON from ${safeRequestUrl(url)}${contentType ? ` (${contentType})` : ""}; response begins with ${excerpt.slice(0, 180) || "an empty body"}.`,
    );
  }
}

/** Fetch a text document (CSV, XML, plain text). */
export async function fetchText(url: string, init?: RequestInit): Promise<string> {
  const buffer = await readBoundedBody(await fetchResponse(url, init));
  return buffer.toString("utf8");
}

/** Fetch a binary document (a ZIP export, for example). */
export async function fetchBytes(url: string, init?: RequestInit): Promise<ArrayBuffer> {
  const buffer = await readBoundedBody(await fetchResponse(url, init));
  return buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength) as ArrayBuffer;
}
