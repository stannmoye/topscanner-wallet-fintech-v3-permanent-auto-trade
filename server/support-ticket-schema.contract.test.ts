import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const schemaModule = readFileSync(new URL("./support-tickets/schema.ts", import.meta.url), "utf8");
const migration = readFileSync(new URL("../drizzle/0147_support_ticket_advanced.sql", import.meta.url), "utf8");
const serverCore = readFileSync(new URL("./_core/index.ts", import.meta.url), "utf8");
const adminDesk = readFileSync(new URL("../client/src/components/AdminTicketDeskView.tsx", import.meta.url), "utf8");

describe("support ticket schema repair", () => {
  it("self-repairs the additive ticket columns and support side tables", () => {
    for (const column of ["starred", "firstResponseAt", "satisfactionRating", "satisfactionComment", "satisfactionSubmittedAt"]) {
      expect(schemaModule).toContain(`["${column}"`);
      expect(migration).toContain(`\`${column}\``);
    }
    expect(schemaModule).toContain("CREATE TABLE IF NOT EXISTS");
    expect(schemaModule).toContain("support_ticket_notes");
    expect(schemaModule).toContain("support_canned_responses");
    expect(schemaModule).toContain("ADD COLUMN");
    expect(schemaModule).toContain("information_schema.columns");
  });

  it("ensures the schema before serving and gives administrators a useful retry hint", () => {
    expect(serverCore).toContain('import { ensureSupportTicketSchema } from "../support-tickets/schema"');
    expect(serverCore).toContain("await ensureSupportTicketSchema();");
    expect(adminDesk).toContain("The ticket service may need its database schema repaired.");
    expect(adminDesk).toContain("tickets.refetch()");
  });
});
