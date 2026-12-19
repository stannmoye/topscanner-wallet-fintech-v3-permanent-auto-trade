import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  desktopNotificationContent,
  desktopNotificationDedupeKey,
  desktopNotificationPermission,
  desktopNotificationsSupported,
  mergeDesktopNotificationKeys,
  normalizeDesktopNotificationStage,
  planDesktopNotification,
} from "./customer-desktop-notifications";
import { deriveTradePresence, normalizeTradePresenceStage } from "./customer-trade-presence";
import {
  CUSTOMER_PRESENCE_CHANNEL,
  PRESENCE_PEER_TIMEOUT_MS,
  createPresenceMessage,
  electPresenceLeader,
  mergePresencePeers,
  parsePresenceMessage,
  presenceLeaderIsSelf,
  prunePresencePeers,
  serializePresenceMessage,
  type PresencePeer,
} from "./customer-presence-bus";
import { resolveAlertSoundPlayback, REDUCED_MOTION_VOLUME_SCALE } from "./customer-alert-sound-policy";
import { MAX_ACTIVE_POPUP_CARDS, collectActivePopupCards, normalizePopupStackStage } from "./customer-popup-stack";

const appSource = readFileSync(new URL("./App.tsx", import.meta.url), "utf8");
const stylesheet = readFileSync(new URL("./trading-experience.css", import.meta.url), "utf8");

const PRESETS = [
  { id: "default", src: "/sounds/default.wav" },
  { id: "opportunity", src: "/sounds/opportunity.wav" },
  { id: "credit", src: "/sounds/credit.wav" },
];

describe("Stage G (#12) desktop notifications", () => {
  it("feature-detects and normalizes permission without throwing", () => {
    expect(desktopNotificationsSupported({})).toBe(false);
    expect(desktopNotificationsSupported({ supported: true })).toBe(true);
    expect(desktopNotificationPermission({})).toBe("unsupported");
    expect(desktopNotificationPermission({ supported: true, permission: "GRANTED" })).toBe("granted");
    expect(desktopNotificationPermission({ supported: true, permission: "denied" })).toBe("denied");
    expect(desktopNotificationPermission({ supported: true, permission: "nonsense" })).toBe("default");
  });

  it("derives a per-(trade, stage) dedupe key and rejects incomplete identities", () => {
    expect(desktopNotificationDedupeKey("TRD-1", "credited")).toBe("TRD-1:credited");
    expect(normalizeDesktopNotificationStage(" DEBITED ")).toBe("debited");
    expect(normalizeDesktopNotificationStage("bogus")).toBeNull();
    expect(desktopNotificationDedupeKey("", "credited")).toBeNull();
    expect(desktopNotificationDedupeKey("TRD-1", "bogus")).toBeNull();
  });

  it("stays silent unless supported, granted, opted in, backgrounded and unseen", () => {
    const base = {
      supported: true,
      permission: "granted",
      enabled: true,
      background: true,
      stage: "debited",
      tradeId: "TRD-9",
      companyName: "Northwind",
    };
    expect(planDesktopNotification(base)).not.toBeNull();
    expect(planDesktopNotification({ ...base, supported: false })).toBeNull();
    expect(planDesktopNotification({ ...base, permission: "default" })).toBeNull();
    expect(planDesktopNotification({ ...base, enabled: false })).toBeNull();
    expect(planDesktopNotification({ ...base, background: false })).toBeNull();
    expect(planDesktopNotification({ ...base, stage: "unknown" })).toBeNull();
    expect(planDesktopNotification({ ...base, seenKeys: ["TRD-9:debited"] })).toBeNull();
  });

  it("builds a plan whose tag matches the dedupe key and never implies a market result", () => {
    const plan = planDesktopNotification({
      supported: true,
      permission: "granted",
      enabled: true,
      background: true,
      stage: "credited",
      tradeId: "TRD-3",
      companyName: "Northwind",
    })!;
    expect(plan.tag).toBe("TRD-3:credited");
    expect(plan.dedupeKey).toBe("TRD-3:credited");
    expect(plan.title).toBe("Return credited");
    expect(plan.body).toContain("Northwind");
    expect(plan.body).toContain("configured return");
  });

  it("keeps the delivered-notification ledger bounded and robust to bad storage", () => {
    expect(mergeDesktopNotificationKeys(["a", "b"], ["b", "c"])).toEqual(["a", "b", "c"]);
    expect(mergeDesktopNotificationKeys([1, "", "ok", null], [])).toEqual(["ok"]);
    expect(mergeDesktopNotificationKeys(["a", "b", "c"], [], 2)).toEqual(["b", "c"]);
    expect(() => mergeDesktopNotificationKeys([], [], 0)).toThrow(RangeError);
  });

  it("copy never markets an unexecuted trade as an earned profit", () => {
    expect(desktopNotificationContent({ stage: "offered", companyName: "X" }).title).toBe("New trade opportunity");
    const executed = desktopNotificationContent({ stage: "debited", companyName: "X" });
    expect(executed.title).toBe("Amount debited");
    expect(executed.body).toContain("executing");
  });
});

describe("Stage G (#13) persistent trade presence", () => {
  it("is idle only when neither a pop-up nor a durable trade exists", () => {
    expect(deriveTradePresence({})).toMatchObject({ active: false, tone: "idle", stage: null });
  });

  it("stays active from a durable trade alone, even without a visible pop-up", () => {
    const presence = deriveTradePresence({ hasTrade: true, popupStage: "debited", companyName: "Northwind", tradeId: "TRD-1" });
    expect(presence.active).toBe(true);
    expect(presence.tone).toBe("settling");
    expect(presence.label).toBe("Settlement pending");
    expect(presence.detail).toContain("Northwind");
    expect(presence.detail).toContain("TRD-1");
  });

  it("names only the server-recorded stage and maps it to an honest tone", () => {
    expect(deriveTradePresence({ hasTrade: true, popupStage: "credited" })).toMatchObject({ tone: "settled", label: "Return credited" });
    expect(deriveTradePresence({ hasTrade: true, popupStage: "credited" }).stage).toBe("credited");
    expect(deriveTradePresence({ visible: true, popupStage: "offered" })).toMatchObject({ tone: "active", label: "Trade live", stage: "offered" });
    expect(normalizeTradePresenceStage("CREDITED")).toBe("credited");
    expect(normalizeTradePresenceStage("bogus")).toBeNull();
  });
});

describe("Stage G (#14) cross-tab presence bus", () => {
  it("round-trips a presence message through the channel wire format", () => {
    const message = createPresenceMessage("state", "tab-a", 1000, { visible: true, stage: "debited", hasTrade: true });
    expect(parsePresenceMessage(serializePresenceMessage(message))).toEqual(message);
    expect(CUSTOMER_PRESENCE_CHANNEL).toBe("arbitrade:customer-presence:v1");
  });

  it("defensively ignores malformed or foreign channel payloads", () => {
    expect(parsePresenceMessage("not json")).toBeNull();
    expect(parsePresenceMessage(JSON.stringify({ type: "state", tabId: "", at: 1 }))).toBeNull();
    expect(parsePresenceMessage(JSON.stringify({ type: "nope", tabId: "t", at: 1 }))).toBeNull();
    expect(parsePresenceMessage(JSON.stringify({ type: "hello", tabId: "t", at: "later" }))).toBeNull();
  });

  it("upserts peers, removes them on bye, and ignores this tab's own echo", () => {
    let peers: PresencePeer[] = [];
    peers = mergePresencePeers(peers, createPresenceMessage("state", "b", 10, { visible: true, stage: "offered", hasTrade: true }), "self");
    peers = mergePresencePeers(peers, createPresenceMessage("state", "a", 11, { visible: false, stage: null, hasTrade: false }), "self");
    expect(peers.map((peer) => peer.tabId).sort()).toEqual(["a", "b"]);
    peers = mergePresencePeers(peers, createPresenceMessage("bye", "a", 12), "self");
    expect(peers.map((peer) => peer.tabId)).toEqual(["b"]);
    const unchanged = mergePresencePeers(peers, createPresenceMessage("hello", "self", 13), "self");
    expect(unchanged.map((peer) => peer.tabId)).toEqual(["b"]);
  });

  it("prunes stale peers and elects the deterministic smallest tab id as leader", () => {
    const peers: PresencePeer[] = [
      { tabId: "tab-b", at: 1000 },
      { tabId: "tab-a", at: 1000 },
    ];
    expect(prunePresencePeers(peers, 1000 + PRESENCE_PEER_TIMEOUT_MS)).toHaveLength(2);
    expect(prunePresencePeers(peers, 1000 + PRESENCE_PEER_TIMEOUT_MS + 1)).toHaveLength(0);
    expect(electPresenceLeader(peers, "tab-z")).toBe("tab-a");
    expect(presenceLeaderIsSelf(peers, "tab-a")).toBe(true);
    expect(presenceLeaderIsSelf(peers, "tab-z")).toBe(false);
    expect(electPresenceLeader([], "only-tab")).toBe("only-tab");
    expect(presenceLeaderIsSelf([], "only-tab")).toBe(true);
  });
});

describe("Stage G (#15) arrival & settlement alert sounds", () => {
  it("is silent when muted, not opted in, or disabled", () => {
    expect(resolveAlertSoundPlayback({ enabled: true, muted: true }, "settlement", PRESETS, { userOptIn: true })).toBeNull();
    expect(resolveAlertSoundPlayback({ enabled: true }, "settlement", PRESETS, { userOptIn: false })).toBeNull();
    expect(resolveAlertSoundPlayback({ enabled: false }, "settlement", PRESETS, { userOptIn: true })).toBeNull();
    expect(resolveAlertSoundPlayback({ enabled: true }, "settlement", [], { userOptIn: true })).toBeNull();
  });

  it("selects the kind-specific preset and falls back to the first preset", () => {
    const plan = resolveAlertSoundPlayback({ enabled: true, volume: 100, settlement: "credit" }, "settlement", PRESETS, { userOptIn: true })!;
    expect(plan.presetId).toBe("credit");
    expect(plan.src).toBe("/sounds/credit.wav");
    expect(plan.loop).toBe(false);
    const fallback = resolveAlertSoundPlayback({ enabled: true, volume: 100, settlement: "missing" }, "settlement", PRESETS, { userOptIn: true })!;
    expect(fallback.presetId).toBe("default");
  });

  it("attenuates (never removes) the alert under reduced motion", () => {
    const plan = resolveAlertSoundPlayback({ enabled: true, volume: 100, settlement: "credit", reducedMotion: true }, "settlement", PRESETS, { userOptIn: true })!;
    expect(plan.reducedMotion).toBe(true);
    expect(plan.volume).toBe(Math.round(100 * REDUCED_MOTION_VOLUME_SCALE));
  });
});

describe("Stage G (#16) bounded single-card stack", () => {
  it("collects only trade-backed, staged offers and bounds the result", () => {
    const offers = [
      { id: 1, popupStage: "offered", automaticTrade: true, companyDisplayName: "A", closesAt: "2026-01-02T00:00:00.000Z" },
      { id: 2, popupStage: "debited", tradeId: "TRD-2", companyDisplayName: "B", closesAt: "2026-01-01T00:00:00.000Z" },
      { id: 3, popupStage: "credited", tradeId: "TRD-3", companyDisplayName: "C", closesAt: "2026-01-03T00:00:00.000Z" },
      { id: 4, popupStage: "offered", companyDisplayName: "D" },
      { id: 5, companyDisplayName: "E" },
      { id: 6, popupStage: "bogus", tradeId: "TRD-6" },
    ];
    const summary = collectActivePopupCards(offers, 3);
    expect(summary.total).toBe(3);
    expect(summary.overflow).toBe(0);
    expect(summary.cards.map((card) => card.id)).toEqual([2, 1, 3]);
    expect(normalizePopupStackStage("CREDITED")).toBe("credited");
    expect(normalizePopupStackStage("bogus")).toBeNull();
    // Finding #7: opportunities are serialised, so only one pop-up may ever be
    // visible — the default bound is a hard cap of one.
    expect(MAX_ACTIVE_POPUP_CARDS).toBe(1);
    expect(collectActivePopupCards(offers).cards.map((card) => card.id)).toEqual([2]);
  });

  it("reports overflow beyond the bound and tolerates a malformed feed", () => {
    const offers = Array.from({ length: 5 }, (_, index) => ({
      id: index + 1,
      popupStage: "offered",
      automaticTrade: true,
      closesAt: `2026-01-0${index + 1}T00:00:00.000Z`,
    }));
    const summary = collectActivePopupCards(offers, 2);
    expect(summary.cards).toHaveLength(2);
    expect(summary.total).toBe(5);
    expect(summary.overflow).toBe(3);
    expect(collectActivePopupCards(null)).toEqual({ cards: [], overflow: 0, total: 0 });
    expect(collectActivePopupCards([{ id: 0, popupStage: "offered", automaticTrade: true }]).total).toBe(0);
  });
});

describe("Stage G wiring and presentation", () => {
  it("wires the presence indicator, desktop alerts toggle and leader-gated delivery", () => {
    expect(appSource).toContain("CustomerTradePresence opportunityData={opportunityMeta.data}");
    expect(appSource).toContain("DESKTOP_ALERTS_STORAGE_KEY=\"wisebond-desktop-alerts\"");
    expect(appSource).toContain("ALERT_MUTE_STORAGE_KEY=\"wisebond-alert-muted\"");
    expect(appSource).toContain("DESKTOP_NOTIFICATION_SEEN_KEY=\"arbitrade:desktop-notifications-seen:v1\"");
    expect(appSource).toContain("planDesktopNotification({...desktopNotificationEnvironment()");
    expect(appSource).toContain("if(!presenceLeaderIsCurrentTab())return;");
    expect(appSource).toContain("presentDesktopNotification(decision)");
    expect(appSource).toContain("requestDesktopAlertPermission()");
    expect(appSource).toContain("resolveAlertSoundPlayback({enabled:soundSettings.enabled");
    expect(appSource).toContain("collectActivePopupCards(opportunityData?.offers)");
    expect(appSource).toContain("new BroadcastChannel(CUSTOMER_PRESENCE_CHANNEL)");
    expect(appSource).toContain("Desktop alerts");
  });

  it("styles the presence indicator and honours reduced motion", () => {
    expect(stylesheet).toContain(".customer-portal .customer-trade-presence");
    expect(stylesheet).toContain(".customer-portal .customer-trade-presence__stack");
    expect(stylesheet).toContain(".customer-portal .customer-trade-presence__chip.is-settled");
    expect(stylesheet).toContain("@media (prefers-reduced-motion:reduce)");
    expect(stylesheet).toContain(".customer-portal .customer-trade-presence__dot { animation:none; }");
  });
});
