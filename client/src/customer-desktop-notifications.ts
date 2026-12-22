// Stage G (#12): desktop/OS notifications for opportunity pop-up events.
//
// A trade advances offered -> debited -> credited on the durable server row.
// When the customer's tab is in the background the in-page card cannot be seen,
// so the customer can opt in to a native OS notification for each stage change.
// Everything here is pure: feature detection, permission gating, per-(trade,
// stage) deduplication, and the notification copy are decided by these helpers
// so they can be unit/contract tested without a browser.

export type DesktopNotificationStage = "offered" | "debited" | "credited";

const DESKTOP_NOTIFICATION_STAGES: readonly DesktopNotificationStage[] = [
  "offered",
  "debited",
  "credited",
];

export type DesktopNotificationEnvironment = {
  /** A `Notification` constructor is available (feature detection). */
  supported?: boolean;
  /** `Notification.permission`: "granted" | "denied" | "default". */
  permission?: string | null;
  /** The customer's persisted "Desktop alerts" preference. */
  enabled?: boolean;
  /** When not `false`, only alert while the tab is in the background. */
  backgroundOnly?: boolean;
};

export type DesktopNotificationContent = {
  stage: DesktopNotificationStage;
  companyName?: string | null;
  amountLabel?: string | null;
  tradeId?: string | null;
};

export type DesktopNotificationPlan = {
  stage: DesktopNotificationStage;
  title: string;
  body: string;
  tag: string;
  dedupeKey: string;
};

/** Feature-detect the browser Notification API without throwing in SSR/tests. */
export function desktopNotificationsSupported(
  env: DesktopNotificationEnvironment = {},
): boolean {
  return env.supported === true;
}

/** Normalize `Notification.permission` to a safe, closed value. */
export function desktopNotificationPermission(
  env: DesktopNotificationEnvironment = {},
): "granted" | "denied" | "default" | "unsupported" {
  if (env.supported !== true) return "unsupported";
  const value = String(env.permission ?? "default").toLowerCase();
  return value === "granted" || value === "denied" || value === "default"
    ? value
    : "default";
}

/** Map any server-provided stage value to the three lifecycle stages, or null. */
export function normalizeDesktopNotificationStage(
  value: unknown,
): DesktopNotificationStage | null {
  const normalized = String(value ?? "").trim().toLowerCase();
  return (DESKTOP_NOTIFICATION_STAGES as readonly string[]).includes(normalized)
    ? (normalized as DesktopNotificationStage)
    : null;
}

/** The dedupe key is per durable trade + lifecycle stage. */
export function desktopNotificationDedupeKey(
  tradeId: unknown,
  stage: unknown,
): string | null {
  const id = String(tradeId ?? "").trim();
  const normalizedStage = normalizeDesktopNotificationStage(stage);
  if (!id || !normalizedStage) return null;
  return `${id}:${normalizedStage}`;
}

/** Human copy for each lifecycle stage. Never implies a market result. */
export function desktopNotificationContent(
  content: DesktopNotificationContent,
): { title: string; body: string } {
  const company = String(content.companyName ?? "").trim();
  const amount = String(content.amountLabel ?? "").trim();
  const tradeId = String(content.tradeId ?? "").trim();
  const suffix = tradeId ? ` Trade ${tradeId}.` : "";
  switch (content.stage) {
    case "debited":
      return {
        title: "Amount locked",
        body: `${company || "Your trade"} — ${amount || "the entry capital"} is now locked and reserved for the trade, which is executing.${suffix}`,
      };
    case "credited":
      return {
        title: "Return credited",
        body: `${company || "Your trade"} — ${amount || "the principal and the configured return"} have been credited to your wallet.${suffix}`,
      };
    case "offered":
    default:
      return {
        title: "New trade opportunity",
        body: `${company || "A new opportunity"} was delivered and the combined balance is being checked.${suffix}`,
      };
  }
}

export type DesktopNotificationDecisionInput = DesktopNotificationEnvironment & {
  stage?: unknown;
  tradeId?: unknown;
  companyName?: string | null;
  amountLabel?: string | null;
  /** True when this tab is not the focused, visible one. */
  background?: boolean;
  /** Dedupe keys already delivered in this browser (shared across tabs). */
  seenKeys?: readonly string[];
};

/**
 * Resolve the single OS notification to deliver for a lifecycle change, or
 * `null`. A notification is delivered only when the API is supported, permission
 * is granted, the customer opted in, the tab is in the background, and the same
 * (trade, stage) has not already been delivered.
 */
export function planDesktopNotification(
  input: DesktopNotificationDecisionInput,
): DesktopNotificationPlan | null {
  if (!desktopNotificationsSupported(input)) return null;
  if (desktopNotificationPermission(input) !== "granted") return null;
  if (input.enabled !== true) return null;
  if (input.backgroundOnly !== false && input.background !== true) return null;
  const stage = normalizeDesktopNotificationStage(input.stage);
  if (!stage) return null;
  const dedupeKey = desktopNotificationDedupeKey(input.tradeId, stage);
  if (!dedupeKey) return null;
  const seen = new Set(input.seenKeys ?? []);
  if (seen.has(dedupeKey)) return null;
  const { title, body } = desktopNotificationContent({
    stage,
    companyName: input.companyName,
    amountLabel: input.amountLabel,
    tradeId: String(input.tradeId ?? ""),
  });
  return { stage, title, body, tag: dedupeKey, dedupeKey };
}

/** Keep the delivered-notification ledger bounded and robust to bad storage. */
export function mergeDesktopNotificationKeys(
  persisted: readonly unknown[],
  current: readonly unknown[],
  maxEntries = 200,
): string[] {
  if (!Number.isSafeInteger(maxEntries) || maxEntries < 1 || maxEntries > 2000) {
    throw new RangeError("Desktop notification history limit must be between 1 and 2000");
  }
  const valid = (value: unknown): value is string =>
    typeof value === "string" && value.length > 0 && value.length <= 120;
  return [...new Set([...persisted, ...current].filter(valid))].slice(-maxEntries);
}
