// Stage G (#14): cross-tab / cross-view presence.
//
// Several customer tabs (or a second window) may be open at once. The in-page
// pop-up already uses `navigator.locks` so only one tab owns the visible card,
// but the workspace presence and the OS notifications must also agree across
// tabs. This module is a pure, browser-free implementation of the presence
// message protocol and the deterministic leader election that decides which tab
// owns the "one true" side effects. The runtime that wires it to a real
// BroadcastChannel lives in App.tsx so this stays unit-testable.

export const CUSTOMER_PRESENCE_CHANNEL = "arbitrade:customer-presence:v1";
export const PRESENCE_PEER_TIMEOUT_MS = 15_000;

export type PresenceState = {
  visible: boolean;
  stage: string | null;
  hasTrade: boolean;
};

export type PresenceMessage =
  | { type: "hello"; tabId: string; at: number }
  | { type: "state"; tabId: string; at: number; state: PresenceState }
  | { type: "bye"; tabId: string };

export type PresencePeer = {
  tabId: string;
  at: number;
  state?: PresenceState;
};

export function createPresenceMessage(
  type: "hello" | "bye",
  tabId: string,
  at: number,
): PresenceMessage;
export function createPresenceMessage(
  type: "state",
  tabId: string,
  at: number,
  state: PresenceState,
): PresenceMessage;
export function createPresenceMessage(
  type: PresenceMessage["type"],
  tabId: string,
  at: number,
  state?: PresenceState,
): PresenceMessage {
  if (type === "state") {
    return { type, tabId, at, state: state ?? { visible: false, stage: null, hasTrade: false } };
  }
  return { type, tabId, at };
}

export function serializePresenceMessage(message: PresenceMessage): string {
  return JSON.stringify(message);
}

/** Parse a channel payload defensively; malformed or foreign messages are ignored. */
export function parsePresenceMessage(raw: unknown): PresenceMessage | null {
  let value: unknown = raw;
  if (typeof raw === "string") {
    try {
      value = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (!value || typeof value !== "object") return null;
  const candidate = value as Record<string, unknown>;
  const tabId = typeof candidate.tabId === "string" ? candidate.tabId.trim() : "";
  if (!tabId || tabId.length > 64) return null;
  const at = Number(candidate.at);
  if (!Number.isFinite(at)) return null;
  switch (candidate.type) {
    case "hello":
      return { type: "hello", tabId, at };
    case "bye":
      return { type: "bye", tabId };
    case "state": {
      const state = candidate.state && typeof candidate.state === "object"
        ? (candidate.state as Record<string, unknown>)
        : {};
      return {
        type: "state",
        tabId,
        at,
        state: {
          visible: state.visible === true,
          stage: typeof state.stage === "string" && state.stage ? state.stage : null,
          hasTrade: state.hasTrade === true,
        },
      };
    }
    default:
      return null;
  }
}

/** Upsert or remove one peer, keyed by tab id (ignores this tab's own echo). */
export function mergePresencePeers(
  peers: readonly PresencePeer[],
  message: PresenceMessage,
  selfId?: string,
): PresencePeer[] {
  if (selfId && message.tabId === selfId) return [...peers];
  const byId = new Map<string, PresencePeer>();
  for (const peer of peers) byId.set(peer.tabId, peer);
  if (message.type === "bye") {
    byId.delete(message.tabId);
  } else if (message.type === "hello") {
    byId.set(message.tabId, { tabId: message.tabId, at: message.at, state: byId.get(message.tabId)?.state });
  } else {
    byId.set(message.tabId, { tabId: message.tabId, at: message.at, state: message.state });
  }
  return [...byId.values()];
}

/** Drop peers that have not been heard from inside the timeout window. */
export function prunePresencePeers(
  peers: readonly PresencePeer[],
  now: number,
  timeoutMs: number = PRESENCE_PEER_TIMEOUT_MS,
): PresencePeer[] {
  const ttl = Number.isFinite(timeoutMs) ? Math.max(1, Math.floor(timeoutMs)) : PRESENCE_PEER_TIMEOUT_MS;
  const reference = Number.isFinite(now) ? now : 0;
  return peers.filter((peer) => Number.isFinite(peer.at) && reference - peer.at <= ttl);
}

/**
 * Deterministic leader election: the lexicographically smallest live tab id wins.
 * This tab is always considered a candidate, so a lone tab is always the leader
 * and every tab agrees on the same winner once heartbeats converge.
 */
export function electPresenceLeader(
  peers: readonly PresencePeer[],
  selfId: string,
): string | null {
  const ids = peers
    .map((peer) => peer.tabId)
    .filter((id) => typeof id === "string" && id.length > 0);
  if (selfId && !ids.includes(selfId)) ids.push(selfId);
  if (!ids.length) return null;
  return [...ids].sort()[0];
}

export function presenceLeaderIsSelf(
  peers: readonly PresencePeer[],
  selfId: string,
): boolean {
  const leader = electPresenceLeader(peers, selfId);
  return leader !== null && leader === selfId;
}
