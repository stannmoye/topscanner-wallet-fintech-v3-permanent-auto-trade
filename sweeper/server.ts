// Program B — the sweeper's local web surface.
//
// SECURITY: this server binds to 127.0.0.1 ONLY. It is never reachable from the
// open internet; the administrator reaches it through an SSH tunnel. Requests
// whose Host header is not a loopback name are rejected (DNS-rebinding guard),
// so even a browser tricked into talking to 127.0.0.1 cannot drive it.
//
// The HTTP layer is a thin shell around a {@link SweeperController}: it handles
// login (password + TOTP), the session cookie, and JSON/HTML rendering. All
// money logic lives in the controller (built in index.ts from the pure modules).

import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { SweeperAuth } from "./auth";
import type { SweepOutcome } from "./sweep";
import type { SweepChain, SweepPlan, SweeperNetwork } from "./shared";

export const SWEEPER_SESSION_COOKIE = "sweeper_session";

export type DashboardAccount = {
  chain: SweepChain;
  address: string;
  derivationIndex: number;
  /** Live balance in on-chain units, or null when the read failed. */
  balanceMinor: bigint | null;
  /** Human amount (e.g. "0.01230000 BTC"). */
  balanceFormatted: string;
};

export type DashboardModel = {
  network: SweeperNetwork;
  walletLabel: string;
  destinations: { BTC: string; ETH: string };
  accounts: DashboardAccount[];
  warnings: string[];
};

export type PreviewModel = {
  plan: SweepPlan;
  challenge: { BTC: { first: string; last: string }; ETH: { first: string; last: string } };
};

export type SweepCallInput = { mnemonic: string; gasPrivateKey?: string; btcChallenge: string; ethChallenge: string };
export type SweepCallResult = { ok: true; outcome: SweepOutcome } | { ok: false; error: string };

export type SweeperController = {
  dashboard(): Promise<DashboardModel>;
  preview(): Promise<PreviewModel>;
  sweep(input: SweepCallInput): Promise<SweepCallResult>;
};

export type SweeperServerOptions = {
  auth: SweeperAuth;
  controller: SweeperController;
  now?: () => number;
};

// ---------------------------------------------------------------------------
// Small helpers (pure / testable)
// ---------------------------------------------------------------------------

/** True when a Host header names a loopback address (with or without a port). */
export function isLoopbackHost(host: string | undefined): boolean {
  const value = String(host ?? "").trim().toLowerCase();
  if (!value) return false;
  const name = value.startsWith("[") ? value.slice(0, value.indexOf("]") + 1) : value.split(":")[0];
  return name === "localhost" || name === "127.0.0.1" || name === "::1" || name === "[::1]";
}

export function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of String(header ?? "").split(";")) {
    const index = part.indexOf("=");
    if (index < 0) continue;
    const key = part.slice(0, index).trim();
    if (key) out[key] = decodeURIComponent(part.slice(index + 1).trim());
  }
  return out;
}

/** Parse a request body as JSON or urlencoded form data. */
export function parseRequestBody(contentType: string | undefined, raw: string): Record<string, string> {
  const type = String(contentType ?? "").toLowerCase();
  if (type.includes("application/json")) {
    try {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === "object" ? (parsed as Record<string, string>) : {};
    } catch {
      return {};
    }
  }
  if (type.includes("application/x-www-form-urlencoded")) {
    return Object.fromEntries(new URLSearchParams(raw).entries());
  }
  // Best-effort: try JSON then urlencoded.
  const trimmed = raw.trim();
  if (trimmed.startsWith("{")) return parseRequestBody("application/json", trimmed);
  return Object.fromEntries(new URLSearchParams(trimmed).entries());
}

// ---------------------------------------------------------------------------
// Serialisation
// ---------------------------------------------------------------------------

/** JSON replacer: bigints become decimal strings so amounts are never rounded. */
export function bigintReplacer(_key: string, value: unknown): unknown {
  return typeof value === "bigint" ? value.toString() : value;
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!);
}

// ---------------------------------------------------------------------------
// Request handler
// ---------------------------------------------------------------------------

async function readBody(req: IncomingMessage, limitBytes = 64 * 1024): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buffer = chunk as Buffer;
    size += buffer.length;
    if (size > limitBytes) throw new Error("Request body too large.");
    chunks.push(buffer);
  }
  return Buffer.concat(chunks).toString("utf8");
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const text = JSON.stringify(body, bigintReplacer);
  res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
  res.end(text);
}

function sendHtml(res: ServerResponse, status: number, html: string): void {
  res.writeHead(status, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
  res.end(html);
}

function renderDashboard(model: DashboardModel, token: string | null): string {
  const rows = model.accounts
    .map(
      (account) =>
        `<tr><td>${escapeHtml(account.chain)}</td><td><code>${escapeHtml(account.address)}</code></td>` +
        `<td>${escapeHtml(account.balanceFormatted)}</td><td>#${account.derivationIndex}</td></tr>`,
    )
    .join("");
  const warnings = model.warnings.map((w) => `<li>${escapeHtml(w)}</li>`).join("");
  const authBlock = token
    ? `<form method="post" action="/logout"><button type="submit">Log out</button></form>`
    : `<form method="post" action="/login"><label>Password <input name="password" type="password" autocomplete="off"></label>` +
      `<label>Authenticator code <input name="code" inputmode="numeric" autocomplete="off"></label><button type="submit">Log in</button></form>`;
  return `<!doctype html><html><head><meta charset="utf-8"><title>Crypto sweeper (${escapeHtml(model.network)})</title></head><body>` +
    `<h1>Crypto deposit sweeper — ${escapeHtml(model.network)}</h1>` +
    `<p>BitPay wallet: <strong>${escapeHtml(model.walletLabel)}</strong></p>` +
    `<p>BTC destination: <code>${escapeHtml(model.destinations.BTC)}</code><br>` +
    `ETH/USDT destination: <code>${escapeHtml(model.destinations.ETH)}</code></p>` +
    `<p>This page only works over an SSH tunnel to 127.0.0.1. Nothing here can move funds without the seed.</p>` +
    authBlock +
    `<h2>Addresses holding money (live from chain)</h2><table border="1"><thead><tr><th>Chain</th><th>Address</th><th>Balance</th><th>Index</th></tr></thead><tbody>${rows}</tbody></table>` +
    (warnings ? `<h3>Warnings</h3><ul>${warnings}</ul>` : "") +
    `</body></html>`;
}

/**
 * Build the HTTP handler. Exported so tests can exercise every route against an
 * ephemeral loopback listener instead of a mock socket.
 */
export function createSweeperRequestHandler(options: SweeperServerOptions): (req: IncomingMessage, res: ServerResponse) => Promise<void> {
  const { auth, controller } = options;

  return async function handle(req, res) {
    try {
      if (!isLoopbackHost(req.headers.host)) {
        sendJson(res, 421, { error: "This server only accepts requests addressed to localhost." });
        return;
      }

      const url = new URL(req.url ?? "/", "http://localhost");
      const path = url.pathname;
      const method = (req.method ?? "GET").toUpperCase();
      const cookies = parseCookies(req.headers.cookie);
      const token = cookies[SWEEPER_SESSION_COOKIE] ?? null;
      const authorized = auth.authorize(token);

      // --- Public routes -----------------------------------------------------
      if (path === "/login" && method === "POST") {
        const body = parseRequestBody(req.headers["content-type"], await readBody(req));
        const result = auth.login(body.password ?? "", body.code ?? "");
        if (!result.ok) {
          sendJson(res, 401, { error: result.reason });
          return;
        }
        res.setHeader("set-cookie", `${SWEEPER_SESSION_COOKIE}=${encodeURIComponent(result.token)}; HttpOnly; SameSite=Strict; Path=/`);
        sendJson(res, 200, { ok: true });
        return;
      }

      // --- Everything else requires a live session ---------------------------
      if (!authorized) {
        if (method === "GET" && !path.startsWith("/api/")) {
          const model = await controller.dashboard();
          sendHtml(res, 200, renderDashboard(model, null));
          return;
        }
        sendJson(res, 401, { error: "Not authenticated." });
        return;
      }

      if (path === "/logout" && method === "POST") {
        auth.logout(token);
        res.setHeader("set-cookie", `${SWEEPER_SESSION_COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`);
        sendJson(res, 200, { ok: true });
        return;
      }

      if ((path === "/" || path === "/dashboard") && method === "GET") {
        const model = await controller.dashboard();
        if (url.searchParams.get("format") === "json" || String(req.headers.accept ?? "").includes("application/json")) {
          sendJson(res, 200, model);
        } else {
          sendHtml(res, 200, renderDashboard(model, token));
        }
        return;
      }

      if (path === "/api/dashboard" && method === "GET") {
        sendJson(res, 200, await controller.dashboard());
        return;
      }

      if (path === "/api/preview" && method === "GET") {
        sendJson(res, 200, await controller.preview());
        return;
      }

      if (path === "/api/sweep" && method === "POST") {
        const body = parseRequestBody(req.headers["content-type"], await readBody(req));
        const result = await controller.sweep({
          mnemonic: body.mnemonic ?? "",
          gasPrivateKey: body.gasPrivateKey || undefined,
          btcChallenge: body.btcChallenge ?? "",
          ethChallenge: body.ethChallenge ?? "",
        });
        sendJson(res, result.ok ? 200 : 400, result);
        return;
      }

      sendJson(res, 404, { error: "Not found." });
    } catch (error) {
      sendJson(res, 500, { error: error instanceof Error ? error.message : "Unexpected sweeper error." });
    }
  };
}

/** Start the sweeper server. ALWAYS bound to 127.0.0.1 (never 0.0.0.0). */
export function startSweeperServer(options: SweeperServerOptions & { port: number }): Promise<Server> {
  const handler = createSweeperRequestHandler(options);
  const server = createServer((req, res) => {
    void handler(req, res);
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.port, "127.0.0.1", () => resolve(server));
  });
}
