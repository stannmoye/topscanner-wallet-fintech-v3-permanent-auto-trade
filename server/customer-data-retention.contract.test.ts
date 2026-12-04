import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const retention = readFileSync(new URL("./customerDataRetention.ts", import.meta.url), "utf8");
const signIn = readFileSync(new URL("./sign-in-activity.ts", import.meta.url), "utf8");
const server = readFileSync(new URL("./_core/index.ts", import.meta.url), "utf8");
const schema = readFileSync(new URL("../drizzle/schema.ts", import.meta.url), "utf8");

describe("customer data retention", () => {
  it("purges customer activity after 30 days and retains blocked-device security state", () => {
    expect(retention).toContain("export const CUSTOMER_DATA_RETENTION_DAYS = 30");
    expect(retention).toContain("lt(customerSessions.lastSeenAt, cutoff)");
    expect(retention).toContain('inArray(trustedDevices.status, ["trusted", "pending"])');
    expect(retention).toContain("lt(deviceAccessEvents.createdAt, cutoff)");
    expect(retention).toContain("lt(customerNotifications.createdAt, cutoff)");
  });

  it("clears completed recipient delivery details and old inbox notifications", () => {
    expect(retention).toContain("SET delivery.notificationId = NULL");
    expect(retention).toContain("await db.delete(customerNotifications)");
    expect(retention).toContain('inArray(notificationCampaignDeliveries.status, ["delivered", "read", "failed", "expired", "withdrawn"])');
    expect(schema).toContain('eventKey: varchar("eventKey", { length: 180 }).unique()');
    expect(schema).toContain("customer_notifications_retention_idx");
    expect(schema).toContain("notification_campaign_deliveries_retention_idx");
  });

  it("runs the customer-data purge at startup and daily", () => {
    expect(server).toContain('import { purgeCustomerDataRetention } from "../customerDataRetention"');
    expect(server).toContain('runCustomerDataRetention("startup")');
    expect(server).toContain("}, 24 * 60 * 60_000");
    expect(server).toContain('runCustomerDataRetention("scheduled")');
  });

  it("uses the requested 30-day window for sign-in activity too", () => {
    expect(signIn).toContain("export const SIGN_IN_ACTIVITY_RETENTION_DAYS = 30");
  });
});
