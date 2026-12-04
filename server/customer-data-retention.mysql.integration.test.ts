import crypto from "node:crypto";
import mysql from "mysql2/promise";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CUSTOMER_DATA_RETENTION_DAYS, purgeCustomerDataRetention } from "./customerDataRetention";

const databaseUrl = process.env.CUSTOMER_RETENTION_TEST_DATABASE_URL;
const integrationDescribe = databaseUrl ? describe : describe.skip;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Requires a disposable MySQL/MariaDB database with portal migrations applied. */
integrationDescribe("customer data retention against disposable MySQL/MariaDB", () => {
  const pool = databaseUrl ? mysql.createPool(databaseUrl) : null;
  const userId = crypto.randomInt(2_000_000_000, 2_100_000_000);
  const marker = crypto.randomUUID().replaceAll("-", "");
  let oldNotificationId = 0;

  async function cleanup(): Promise<void> {
    if (!pool) return;
    await pool.execute("DELETE FROM notification_campaign_deliveries WHERE userId=?", [userId]);
    await pool.execute("DELETE FROM customer_notifications WHERE userId=?", [userId]);
    await pool.execute("DELETE FROM customer_sessions WHERE userId=?", [userId]);
    await pool.execute("DELETE FROM trusted_devices WHERE userId=?", [userId]);
    await pool.execute("DELETE FROM device_access_events WHERE userId=?", [userId]);
  }

  beforeAll(async () => {
    if (!databaseUrl) throw new Error("CUSTOMER_RETENTION_TEST_DATABASE_URL is required for the retention integration suite");
    process.env.DATABASE_URL = databaseUrl;
    await cleanup();
  });

  afterAll(async () => {
    if (!pool) return;
    await cleanup();
    await pool.end();
  });

  it("deletes activity older than 30 days, preserves fresh rows and blocked devices", async () => {
    if (!pool) throw new Error("Missing customer retention test database pool");
    const now = new Date();
    const old = new Date(now.getTime() - (CUSTOMER_DATA_RETENTION_DAYS + 1) * DAY_MS);
    const fresh = new Date(now.getTime() - DAY_MS);

    await pool.execute(
      "INSERT INTO customer_sessions (userId,deviceLabel,lastSeenAt,createdAt) VALUES (?,?,?,?)",
      [userId, `retention-${marker}`, old, old],
    );
    await pool.execute(
      "INSERT INTO customer_sessions (userId,deviceLabel,lastSeenAt,createdAt) VALUES (?,?,?,?)",
      [userId, `fresh-${marker}`, fresh, fresh],
    );
    for (const status of ["trusted", "pending", "blocked"]) {
      await pool.execute(
        "INSERT INTO trusted_devices (userId,deviceKey,deviceName,deviceType,status,lastSeenAt,firstSeenAt) VALUES (?,?,?,?,?,?,?)",
        [userId, `${marker}-${status}`, `retention-${status}`, "browser", status, old, old],
      );
    }
    await pool.execute(
      "INSERT INTO device_access_events (userId,action,actorRole,createdAt) VALUES (?,?,?,?)",
      [userId, `retention-${marker}`, "system", old],
    );
    await pool.execute(
      "INSERT INTO device_access_events (userId,action,actorRole,createdAt) VALUES (?,?,?,?)",
      [userId, `fresh-${marker}`, "system", fresh],
    );
    const [notificationInsert] = await pool.execute<any>(
      "INSERT INTO customer_notifications (userId,title,body,eventKey,createdAt) VALUES (?,?,?,?,?)",
      [userId, "Old notice", "Retention test", `retention:${marker}`, old],
    );
    oldNotificationId = notificationInsert.insertId;
    await pool.execute(
      "INSERT INTO customer_notifications (userId,title,body,eventKey,createdAt) VALUES (?,?,?,?,?)",
      [userId, "Fresh notice", "Retention test", `fresh:${marker}`, fresh],
    );
    await pool.execute(
      "INSERT INTO notification_campaign_deliveries (campaignId,userId,notificationId,status,createdAt) VALUES (?,?,?,?,?)",
      [userId, userId, oldNotificationId, "delivered", old],
    );
    await pool.execute(
      "INSERT INTO notification_campaign_deliveries (campaignId,userId,notificationId,status,createdAt) VALUES (?,?,?,?,?)",
      [userId + 1, userId, null, "pending", old],
    );

    const result = await purgeCustomerDataRetention(now);
    expect(result.cutoff).toBe(new Date(now.getTime() - CUSTOMER_DATA_RETENTION_DAYS * DAY_MS).toISOString());

    const [sessions] = await pool.execute<any[]>("SELECT deviceLabel FROM customer_sessions WHERE userId=?", [userId]);
    expect(sessions.map((row) => row.deviceLabel)).toEqual([`fresh-${marker}`]);
    const [devices] = await pool.execute<any[]>("SELECT status FROM trusted_devices WHERE userId=? ORDER BY status", [userId]);
    expect(devices.map((row) => row.status)).toEqual(["blocked"]);
    const [events] = await pool.execute<any[]>("SELECT action FROM device_access_events WHERE userId=?", [userId]);
    expect(events.map((row) => row.action)).toEqual([`fresh-${marker}`]);
    const [notifications] = await pool.execute<any[]>("SELECT title FROM customer_notifications WHERE userId=?", [userId]);
    expect(notifications.map((row) => row.title)).toEqual(["Fresh notice"]);
    const [deliveries] = await pool.execute<any[]>("SELECT notificationId,status FROM notification_campaign_deliveries WHERE userId=?", [userId]);
    expect(deliveries).toEqual([{ notificationId: null, status: "pending" }]);
  });
});
