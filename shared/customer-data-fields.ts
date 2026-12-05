// Shared contract for the "Edit Content → Customer Database" editor.
//
// The administrator edits an individual customer's *safe* records — profile,
// account controls and preferences — one field at a time, selected by the
// customer's e-mail. This module is the single allow-list of what may be edited
// and how each value is validated, so the client (which fields to show) and the
// server (what to accept and store) can never drift.
//
// Money is deliberately absent: wallet balances, ledger rows and settled trades
// are never edited here — they only move through the audited credit/debit ledger
// paths. See docs/EDIT_CONTENT_ADMIN_ROADMAP.md.

export const CUSTOMER_DATA_GROUPS = ["profile", "controls", "preferences"] as const;
export type CustomerDataGroup = (typeof CUSTOMER_DATA_GROUPS)[number];

/** Which stored record a field lives on. Each record has its own version token. */
export const CUSTOMER_DATA_STORES = ["profile", "controls", "preferences"] as const;
export type CustomerDataStore = (typeof CUSTOMER_DATA_STORES)[number];

export type CustomerDataKind = "text" | "boolean" | "enum" | "stringList";

export interface CustomerDataFieldDef {
  /** Stable id used by the API, e.g. "profile.telephone". */
  key: string;
  group: CustomerDataGroup;
  label: string;
  kind: CustomerDataKind;
  store: CustomerDataStore;
  /** Property name on the stored record. */
  column: string;
  /** Maximum length for text/stringList entries. */
  maxLength?: number;
  /** Allowed values for an enum field. */
  options?: readonly string[];
  /** Requires an explicit confirmation before the change is accepted. */
  sensitive?: boolean;
  help?: string;
}

export const GROUP_LABELS: Record<CustomerDataGroup, string> = {
  profile: "Profile",
  controls: "Account controls",
  preferences: "Preferences",
};

export const CUSTOMER_DATA_FIELDS: readonly CustomerDataFieldDef[] = [
  { key: "profile.firstName", group: "profile", label: "First name", kind: "text", store: "profile", column: "firstName", maxLength: 80 },
  { key: "profile.lastName", group: "profile", label: "Last name", kind: "text", store: "profile", column: "lastName", maxLength: 80 },
  { key: "profile.gender", group: "profile", label: "Gender", kind: "enum", store: "profile", column: "gender", options: ["Male", "Female", "Other", "Prefer not to say"] },
  { key: "profile.country", group: "profile", label: "Country", kind: "text", store: "profile", column: "country", maxLength: 80 },
  { key: "profile.state", group: "profile", label: "State / region", kind: "text", store: "profile", column: "state", maxLength: 120 },
  { key: "profile.telephone", group: "profile", label: "Telephone", kind: "text", store: "profile", column: "telephone", maxLength: 40 },
  { key: "profile.address", group: "profile", label: "Address", kind: "text", store: "profile", column: "address", maxLength: 255 },
  { key: "controls.accountStatus", group: "controls", label: "Account status", kind: "enum", store: "controls", column: "accountStatus", options: ["active", "suspended", "restricted"], sensitive: true, help: "Suspending or restricting an account immediately limits the customer's access." },
  { key: "controls.kycRequired", group: "controls", label: "KYC required", kind: "boolean", store: "controls", column: "kycRequired" },
  { key: "controls.twoFactorRequired", group: "controls", label: "Two-factor required", kind: "boolean", store: "controls", column: "twoFactorRequired" },
  { key: "controls.emailVerified", group: "controls", label: "E-mail verified", kind: "boolean", store: "controls", column: "emailVerified" },
  { key: "controls.riskTier", group: "controls", label: "Risk tier", kind: "text", store: "controls", column: "riskTier", maxLength: 24 },
  { key: "controls.adminNote", group: "controls", label: "Administrator note", kind: "text", store: "controls", column: "adminNote", maxLength: 2000 },
  { key: "controls.companyCountryRestrictions", group: "controls", label: "Company country restrictions", kind: "stringList", store: "controls", column: "companyCountryRestrictions", maxLength: 100, help: "Comma-separated country names or codes shown to the customer." },
  { key: "preferences.tradingCurrency", group: "preferences", label: "Trading currency", kind: "text", store: "preferences", column: "tradingCurrency", maxLength: 32 },
  { key: "preferences.swapCurrency", group: "preferences", label: "Swap currency", kind: "text", store: "preferences", column: "swapCurrency", maxLength: 32 },
  { key: "preferences.autoTopUpEnabled", group: "preferences", label: "Auto top-up", kind: "boolean", store: "preferences", column: "autoTopUpEnabled" },
  { key: "preferences.withdrawalWhitelistEnabled", group: "preferences", label: "Withdrawal whitelist", kind: "boolean", store: "preferences", column: "withdrawalWhitelistEnabled" },
];

const FIELD_MAP = new Map(CUSTOMER_DATA_FIELDS.map((field) => [field.key, field]));

export function isCustomerDataField(key: unknown): key is string {
  return typeof key === "string" && FIELD_MAP.has(key);
}

export function customerDataField(key: string): CustomerDataFieldDef | undefined {
  return FIELD_MAP.get(key);
}

export type NormalizedFieldValue =
  | { ok: true; value: string | boolean | string[] }
  | { ok: false; error: string };

/**
 * Validate and normalise a raw value for a field. Fail-closed: an unknown shape,
 * an over-long string or an out-of-range enum is rejected rather than coerced.
 */
export function normalizeCustomerDataFieldValue(def: CustomerDataFieldDef, raw: unknown): NormalizedFieldValue {
  switch (def.kind) {
    case "boolean": {
      if (typeof raw === "boolean") return { ok: true, value: raw };
      if (raw === "true" || raw === "1") return { ok: true, value: true };
      if (raw === "false" || raw === "0" || raw === "") return { ok: true, value: false };
      return { ok: false, error: `${def.label} must be true or false.` };
    }
    case "enum": {
      const text = String(raw ?? "").trim();
      const options = def.options ?? [];
      if (options.includes(text)) return { ok: true, value: text };
      return { ok: false, error: `${def.label} must be one of: ${options.join(", ")}.` };
    }
    case "stringList": {
      const list = Array.isArray(raw)
        ? raw.map((item) => String(item ?? ""))
        : String(raw ?? "").split(/[\n,]/);
      const seen = new Set<string>();
      const output: string[] = [];
      for (const item of list) {
        const text = item.trim().slice(0, def.maxLength ?? 100);
        if (!text || seen.has(text)) continue;
        seen.add(text);
        output.push(text);
        if (output.length >= 100) break;
      }
      return { ok: true, value: output };
    }
    default: {
      const text = String(raw ?? "").trim();
      if (def.maxLength !== undefined && text.length > def.maxLength) {
        return { ok: false, error: `${def.label} must be ${def.maxLength} characters or fewer.` };
      }
      return { ok: true, value: text };
    }
  }
}
