import { and, inArray, lt, sql } from "drizzle-orm";
import {
  customerNotifications,
  customerSessions,
  deviceAccessEvents,
  notificationCampaignDeliveries,
  trustedDevices,
} from "../drizzle/schema";
import { getDb } from "./db";

export const CUSTOMER_DATA_RETENTION_DAYS = 30;

const DAY_MS = 24 * 60 * 60 * 1000;

export type CustomerDataRetentionResult = {
  cutoff: string;
  sessions: number;
  devices: number;
  deviceEvents: number;
  deliveries: number;
  notifications: number;
};

function affectedRows(result: unknown): number {
  const value = Array.isArray(result) ? result[0] : result;
  return Number((value as { affectedRows?: unknown } | null)?.affectedRows ?? 0);
}

/** Purge aged customer activity while retaining blocked-device security state and campaign reports. */
export async function purgeCustomerDataRetention(now = new Date()): Promise<CustomerDataRetentionResult> {
  const cutoff = new Date(now.getTime() - CUSTOMER_DATA_RETENTION_DAYS * DAY_MS);
  const result: CustomerDataRetentionResult = {
    cutoff: cutoff.toISOString(),
    sessions: 0,
    devices: 0,
    deviceEvents: 0,
    deliveries: 0,
    notifications: 0,
  };
  const db = await getDb();
  if (!db) return result;

  // Detach references before deleting notification rows. Completed delivery
  // details expire too, but pending delivery work remains available to workers.
  await db.execute(sql`UPDATE notification_campaign_deliveries AS delivery
    INNER JOIN customer_notifications AS notification
      ON notification.id = delivery.notificationId
    SET delivery.notificationId = NULL
    WHERE notification.createdAt < ${cutoff}`);

  result.notifications = affectedRows(await db.delete(customerNotifications)
    .where(lt(customerNotifications.createdAt, cutoff)));
  result.sessions = affectedRows(await db.delete(customerSessions)
    .where(lt(customerSessions.lastSeenAt, cutoff)));
  result.devices = affectedRows(await db.delete(trustedDevices)
    .where(and(
      lt(trustedDevices.lastSeenAt, cutoff),
      inArray(trustedDevices.status, ["trusted", "pending"]),
    )));
  result.deviceEvents = affectedRows(await db.delete(deviceAccessEvents)
    .where(lt(deviceAccessEvents.createdAt, cutoff)));
  result.deliveries = affectedRows(await db.delete(notificationCampaignDeliveries)
    .where(and(
      lt(notificationCampaignDeliveries.createdAt, cutoff),
      inArray(notificationCampaignDeliveries.status, ["delivered", "read", "failed", "expired", "withdrawn"]),
    )));

  return result;
}
