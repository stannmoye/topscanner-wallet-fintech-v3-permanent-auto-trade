import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const emailCenter = readFileSync(new URL("./components/AdminEmailCenter.tsx", import.meta.url), "utf8");
const settings = readFileSync(new URL("./components/AdminCommunicationSettings.tsx", import.meta.url), "utf8");
const css = readFileSync(new URL("./components/admin-campaign-composer.css", import.meta.url), "utf8");

describe("admin campaign composer + A/B variants (Stage 13, item 15)", () => {
  it("adds a campaign composer with two variants and a test send", () => {
    expect(emailCenter).toContain("Campaign composer");
    expect(emailCenter).toContain("A/B variants");
    expect(emailCenter).toContain("Variant A");
    expect(emailCenter).toContain("Variant B");
    expect(emailCenter).toContain("Send A/B test");
  });

  it("builds campaigns from the shared customer-email event templates", () => {
    expect(emailCenter).toContain("CUSTOMER_EMAIL_EVENTS");
    expect(emailCenter).toContain("renderCustomerEmailTemplate");
    expect(emailCenter).toContain("CUSTOMER_EMAIL_SUBJECT_MAX");
    expect(emailCenter).toContain("CUSTOMER_EMAIL_BODY_MAX");
  });

  it("reuses the existing broadcast mutation without inventing an endpoint", () => {
    expect(emailCenter).toContain("trpc.adminOperations.sendCustomerBroadcast.useMutation");
    expect(emailCenter).toContain("audience: \"selected\"");
  });

  it("states honestly that open/click statistics are not tracked", () => {
    expect(emailCenter).toContain("Open and click statistics are not recorded for email");
    expect(emailCenter).toContain("no open or click rate");
    expect(emailCenter).toContain("not engagement metrics");
    // Session test-send counters are the only numbers shown.
    expect(emailCenter).toContain("AnimatedNumber");
  });

  it("keeps the original single composer intact", () => {
    expect(emailCenter).toContain("One customer");
    expect(emailCenter).toContain("All customers in the database");
    expect(emailCenter).toContain("Send email");
    expect(emailCenter).toContain("RichTextComposer");
  });
});

describe("reusable template library — A/B variant pairing (Stage 13, item 15)", () => {
  it("lets an administrator duplicate a template into a B variant", () => {
    expect(settings).toContain("duplicateAsVariantB");
    expect(settings).toContain("Duplicate as B variant");
    expect(settings).toContain("(B variant)");
    // The library stores copy only and never claims to send.
    expect(settings).toContain("stores copy only");
  });
});

describe("campaign composer styling — tokens + motion opt-out + responsive", () => {
  it("uses design tokens with a reduced-motion opt-out and a responsive stack", () => {
    expect(css).toContain(".email-ab{");
    expect(css).toContain("var(--arb-color-surface");
    expect(css).toContain("var(--arb-color-accent");
    expect(css).toContain("@media (prefers-reduced-motion: reduce)");
    expect(css).toContain("@media (max-width:900px)");
  });
});
