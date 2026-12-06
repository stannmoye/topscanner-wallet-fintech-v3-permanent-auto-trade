import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const module = readFileSync(new URL("./site-analytics.ts", import.meta.url), "utf8");
const core = readFileSync(new URL("./_core/index.ts", import.meta.url), "utf8");

describe("site analytics retention contract", () => {
  it("keeps the raw-event log bounded with an automatic sweep", () => {
    // `site_analytics_events` is a high-volume, append-only log; without a sweep
    // it is the first table to fill a small database volume.
    expect(module).toContain("export const SITE_ANALYTICS_RETENTION_DAYS = MAX_RANGE_DAYS");
    expect(module).toContain("export async function purgeSiteAnalyticsEvents");
    expect(module).toContain("DELETE FROM site_analytics_events WHERE eventDate < ?");
    // Never throws: a purge failure is logged and retried on the next cycle.
    expect(module).toContain("export async function purgeSiteAnalyticsEvents(olderThanDays: number = SITE_ANALYTICS_RETENTION_DAYS): Promise<SiteAnalyticsPurgeResult>");
    expect(module).toContain("if (isMissingTableError(error)) return { deleted: 0, retentionDays, cutoff };");
  });

  it("never deletes a window the administrator dashboard can still display", () => {
    // The retention window is pinned to the dashboard's own maximum range, so the
    // sweep can never remove a day the dashboard is able to show.
    expect(module).toContain("const MAX_RANGE_DAYS = 180");
    expect(module).toContain("export const SITE_ANALYTICS_RETENTION_DAYS = MAX_RANGE_DAYS");
  });

  it("guarantees the schema and clears expired events on boot and on a retention schedule", () => {
    expect(core).toContain("await ensureVisitorAnalyticsSchema();");
    expect(core).toContain("void purgeSiteAnalyticsEvents()");
    expect(core).toContain("const analyticsRetentionTimer = registerWorkerInterval(");
  });
});
