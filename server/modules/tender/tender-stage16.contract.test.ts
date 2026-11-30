import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * Stage 16 contract — the customer desk stays live while the tab is open.
 *
 * The owner asked that the Tender Bid menu "constantly be updating without been
 * affected by switch as long as they have internet" — i.e. the desk must keep
 * refreshing even when the customer has switched to another application, rather
 * than pausing the moment the tab is hidden (which is what the shared
 * `visibility-aware-polling` policy does for every other live screen).
 *
 * The cadence is therefore driven by a dedicated Web Worker heartbeat
 * (`client/src/lib/tender-live-refresh.ts`) that is not subject to the
 * background-tab timer throttling a hidden page's main-thread timers suffer. The
 * background beat re-reads only the bounded per-country coverage and merges it
 * in additively, so the grid and the summary counts keep climbing without
 * re-walking the whole catalogue. Tab-return and reconnect refresh immediately.
 *
 * The exact-behaviour unit tests for the heartbeat live in
 * `client/src/lib/tender-live-refresh.test.ts`; this contract pins the wiring.
 */

const customerComponent = readFileSync(new URL("../../../client/src/components/CustomerTenderBid.tsx", import.meta.url), "utf8");
const heartbeat = readFileSync(new URL("../../../client/src/lib/tender-live-refresh.ts", import.meta.url), "utf8");

describe("Tender Bid Stage 16 — the desk keeps updating while the tab is open", () => {
  it("drives the cadence from a worker heartbeat, not a hidden-tab-throttled timer", () => {
    expect(heartbeat).toContain("export function startTenderLiveRefresh");
    expect(heartbeat).toContain("new Worker(");
    // The worker only signals the beat; the page does the fetching.
    expect(heartbeat).toContain('postMessage("tick")');
  });

  it("does not pause the tender desk on tab visibility", () => {
    expect(customerComponent).toContain("startTenderLiveRefresh");
    expect(customerComponent).toContain("void refreshCoverage()");
    // Unlike the other live screens, the desk must NOT gate its beat on visibility.
    expect(customerComponent).not.toContain("isPollingDocumentVisible");
  });

  it("refreshes immediately when the tab returns or connectivity is restored", () => {
    expect(customerComponent).toContain('window.addEventListener("online"');
    expect(customerComponent).toContain('document.addEventListener("visibilitychange"');
  });

  it("merges the background refresh additively so the counts only climb", () => {
    expect(customerComponent).toContain("catalogueBusy");
    expect(customerComponent).toContain("mergeRows");
    expect(customerComponent).toContain("byGroup");
    // The light background refresh re-reads the coverage, never the whole catalogue.
    expect(customerComponent).toContain("utils.customer.tender.deskCoverage.fetch()");
  });

  it("still tears the heartbeat and any in-flight stream down when the menu closes", () => {
    expect(customerComponent).toContain("stopHeartbeat()");
    expect(customerComponent).toContain("catalogueRun.current += 1");
  });
});
