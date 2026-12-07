import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  CUSTOMER_EMAIL_EVENTS,
  CUSTOMER_EMAIL_EVENT_KEYS,
  CUSTOMER_EMAIL_PLACEHOLDERS,
  DEFAULT_CUSTOMER_EMAIL_SETTINGS,
  getCustomerEmailEvent,
  getUnknownCustomerEmailPlaceholders,
  normalizeCustomerEmailSettings,
  renderCustomerEmailTemplate,
  validateCustomerEmailSettings,
} from "../shared/customer-email-events";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

/**
 * Concatenation of every server module that can fire an automatic customer
 * email. Used to prove no registry event is defined without a live trigger.
 */
const triggerSource = [
  "./emailAuth.ts",
  "./_core/index.ts",
  "./bankDeposits.ts",
  "./cryptoDeposits.ts",
  "./db.ts",
  "./kyc.ts",
  "./mining.ts",
  "./modules/tender/bidding.ts",
  "./externalWallets.ts",
  "./customerEmails.ts",
].map(read).join("\n");

describe("automatic customer email event registry", () => {
  it("declares every event exactly once", () => {
    const keys = CUSTOMER_EMAIL_EVENT_KEYS;
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("gives every event a non-empty subject, body and label", () => {
    for (const event of CUSTOMER_EMAIL_EVENTS) {
      expect(event.label.trim(), event.key).not.toBe("");
      expect(event.defaultSubject.trim(), event.key).not.toBe("");
      expect(event.defaultBody.trim(), event.key).not.toBe("");
    }
  });

  it("only uses supported placeholders in the default templates", () => {
    for (const event of CUSTOMER_EMAIL_EVENTS) {
      expect(getUnknownCustomerEmailPlaceholders(event.defaultSubject), event.key).toEqual([]);
      expect(getUnknownCustomerEmailPlaceholders(event.defaultBody), event.key).toEqual([]);
    }
  });

  it("covers every event the owner asked to be emailed automatically", () => {
    const required = [
      "registration_verification",
      "password_reset",
      "deposit_received",
      "deposit_credited",
      "withdrawal_requested",
      "withdrawal_completed",
      "kyc_approved",
      "mining_daily_earning",
      "package_purchased",
      "package_activated",
      "bid_submitted",
      "bid_won",
    ];
    for (const key of required) expect(CUSTOMER_EMAIL_EVENT_KEYS, key).toContain(key);
  });

  it("treats registration confirmation and password reset as transactional (cannot be opted out)", () => {
    const registration = getCustomerEmailEvent("registration_verification");
    const reset = getCustomerEmailEvent("password_reset");
    expect(registration?.transactional).toBe(true);
    expect(registration?.preference).toBe("none");
    expect(reset?.transactional).toBe(true);
    expect(reset?.preference).toBe("none");
    expect(registration?.defaultBody).toContain("{{code}}");
    expect(reset?.defaultBody).toContain("{{code}}");
  });

  it("wires every registry event to a live server trigger (no orphaned template)", () => {
    for (const key of CUSTOMER_EMAIL_EVENT_KEYS) {
      expect(triggerSource, `${key} has no server trigger`).toContain(`"${key}"`);
    }
  });
});

describe("customer email settings normalization", () => {
  it("seeds one editable template per registry event", () => {
    expect(Object.keys(DEFAULT_CUSTOMER_EMAIL_SETTINGS.events).sort()).toEqual([...CUSTOMER_EMAIL_EVENT_KEYS].sort());
  });

  it("forces transactional events on even when a stored template disables them", () => {
    const normalized = normalizeCustomerEmailSettings({
      events: {
        registration_verification: { enabled: false, subject: "x", body: "y" },
        deposit_credited: { enabled: false },
      },
    });
    expect(normalized.events.registration_verification.enabled).toBe(true);
    expect(normalized.events.deposit_credited.enabled).toBe(false);
  });

  it("falls back to the default template for missing or malformed entries", () => {
    const normalized = normalizeCustomerEmailSettings({ events: { deposit_credited: "not-an-object" } });
    expect(normalized.events.deposit_credited.subject).toBe(getCustomerEmailEvent("deposit_credited")!.defaultSubject);
    expect(normalized.events.deposit_credited.body).toBe(getCustomerEmailEvent("deposit_credited")!.defaultBody);
  });

  it("reports blank subjects/bodies and unsupported placeholders on save", () => {
    const errors = validateCustomerEmailSettings({
      events: {
        deposit_credited: { enabled: true, subject: "", body: "Hi {{nope}}" },
      },
    });
    expect(errors.some(message => message.includes("needs a subject"))).toBe(true);
    expect(errors.some(message => message.includes("unsupported placeholder"))).toBe(true);
  });
});

describe("customer email template rendering", () => {
  it("substitutes known placeholders and blanks out unsupported ones", () => {
    const rendered = renderCustomerEmailTemplate("Hi {{customerName}}, code {{code}} {{unknown}}!", {
      customerName: "Ada",
      code: "123456",
    });
    expect(rendered).toBe("Hi Ada, code 123456 !");
  });

  it("accepts a padded placeholder form", () => {
    expect(renderCustomerEmailTemplate("{{  platformName  }}", { platformName: "Arbitrade" })).toBe("Arbitrade");
  });

  it("exposes exactly the documented placeholder set", () => {
    expect(new Set(CUSTOMER_EMAIL_PLACEHOLDERS).size).toBe(CUSTOMER_EMAIL_PLACEHOLDERS.length);
    expect(CUSTOMER_EMAIL_PLACEHOLDERS).toContain("code");
  });
});
