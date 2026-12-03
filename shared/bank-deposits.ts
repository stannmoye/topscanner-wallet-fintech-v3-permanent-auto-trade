// Bank-transfer deposit catalogue (USD / EUR / GBP).
//
// This module is shared by the server (validation, persistence defaults) and the
// customer/admin portals (labels, form layout, instruction rendering). It is
// dependency-free so it can be imported from the Vite client bundle.
//
// Every value here is only a DEFAULT. The administrator edits the live banking
// details and payment instructions from the admin portal; those edits are stored
// server-side and take precedence over these defaults. Nothing in this file
// moves funds.

export const BANK_DEPOSIT_CURRENCIES = ["USD", "EUR", "GBP"] as const;
export type BankDepositCurrency = (typeof BANK_DEPOSIT_CURRENCIES)[number];

export function isBankDepositCurrency(value: unknown): value is BankDepositCurrency {
  return (BANK_DEPOSIT_CURRENCIES as readonly string[]).includes(String(value ?? "").trim().toUpperCase());
}

export function normalizeBankDepositCurrency(value: unknown): BankDepositCurrency {
  const code = String(value ?? "").trim().toUpperCase();
  if (!isBankDepositCurrency(code)) throw new Error("Deposits are supported in USD, EUR and GBP only.");
  return code;
}

/**
 * One rendered banking field. `copyable` fields get a copy-to-clipboard control
 * and monospaced rendering in the portal so a customer cannot mistype an IBAN.
 */
export type BankDetailField = {
  key: string;
  label: string;
  value: string;
  copyable: boolean;
  monospace: boolean;
};

/** The editable banking-details record for a single currency. */
export type BankDepositDetails = {
  currency: BankDepositCurrency;
  currencyName: string;
  /** The beneficiary/account holder name a customer must deposit to. */
  accountName: string;
  bankName: string;
  bankCountry: string;
  bankAddress: string;
  /** Domestic account number (US), or the national account number where used. */
  accountNumber: string;
  /** IBAN for EUR (and GBP international transfers where published). */
  iban: string;
  /** SWIFT / BIC for international wires. */
  swiftBic: string;
  /** US ABA / routing number. */
  routingNumber: string;
  /** UK sort code. */
  sortCode: string;
  /** Local/clearing network name (e.g. SEPA, ACH, Faster Payments, Fedwire). */
  network: string;
  /** Ordered, administrator-editable sending instructions. */
  instructions: string[];
  /** Short caution notes rendered under the instructions. */
  notes: string[];
};

/** Values the administrator may override. Anything blank falls back to default. */
export type BankDepositDetailsOverride = Partial<Omit<BankDepositDetails, "currency" | "currencyName">>;

export const BANK_DEPOSIT_CURRENCY_NAMES: Record<BankDepositCurrency, string> = {
  USD: "US Dollar",
  EUR: "Euro",
  GBP: "Pound Sterling",
};

/**
 * Standard banking details per currency. These are deliberately generic example
 * values describing the fields a customer must be told. The administrator must
 * replace them with the platform's real receiving accounts before going live;
 * the portal labels any un-replaced default clearly.
 */
export const STANDARD_BANK_DETAILS: Record<BankDepositCurrency, BankDepositDetails> = {
  USD: {
    currency: "USD",
    currencyName: "US Dollar",
    accountName: "[Set the receiving account name in the admin portal]",
    bankName: "[Set the receiving bank name]",
    bankCountry: "United States",
    bankAddress: "[Set the bank's branch address]",
    accountNumber: "[Set the receiving USD account number]",
    iban: "",
    swiftBic: "[Set the SWIFT / BIC for international wires]",
    routingNumber: "[Set the 9-digit ABA / routing number]",
    sortCode: "",
    network: "ACH / Fedwire (domestic) · SWIFT (international)",
    instructions: [
      "Log in to your own bank and start a standard bank transfer (ACH or wire) for the exact amount.",
      "Enter the receiving account name and bank shown above as the beneficiary.",
      "Use the routing number and account number above for domestic transfers, or the SWIFT / BIC plus account number for international wires.",
      "Paste your unique deposit reference below into the payment reference, memo, or narrative field so we can match your payment automatically.",
      "Send the transfer from a bank account held in your own registered name.",
    ],
    notes: [
      "This is a bank-transfer deposit only. Cards, cash, cheques and third-party transfers are not accepted.",
      "Deposits are credited only after the receiving bank confirms the funds. This can take one to three business days.",
    ],
  },
  EUR: {
    currency: "EUR",
    currencyName: "Euro",
    accountName: "[Set the receiving account name in the admin portal]",
    bankName: "[Set the receiving bank name]",
    bankCountry: "European Union",
    bankAddress: "[Set the bank's branch address]",
    accountNumber: "",
    iban: "[Set the receiving IBAN]",
    swiftBic: "[Set the SWIFT / BIC for international wires]",
    routingNumber: "",
    sortCode: "",
    network: "SEPA (SEPA Credit Transfer) · SWIFT (international)",
    instructions: [
      "Log in to your own bank and start a SEPA credit transfer (or an international wire) for the exact amount.",
      "Enter the receiving account name and IBAN shown above as the beneficiary.",
      "For transfers from outside the SEPA area, also provide the SWIFT / BIC above.",
      "Paste your unique deposit reference below into the payment reference / remittance field so we can match your payment automatically.",
      "Send the transfer from a bank account held in your own registered name.",
    ],
    notes: [
      "This is a bank-transfer deposit only. Cards, cash, cheques and third-party transfers are not accepted.",
      "SEPA transfers normally settle within one business day; international wires may take longer. Funds are credited only after the receiving bank confirms them.",
    ],
  },
  GBP: {
    currency: "GBP",
    currencyName: "Pound Sterling",
    accountName: "[Set the receiving account name in the admin portal]",
    bankName: "[Set the receiving bank name]",
    bankCountry: "United Kingdom",
    bankAddress: "[Set the bank's branch address]",
    accountNumber: "[Set the receiving GBP account number]",
    iban: "",
    swiftBic: "[Set the SWIFT / BIC for international wires]",
    routingNumber: "",
    sortCode: "[Set the 6-digit sort code, e.g. 00-00-00]",
    network: "Faster Payments / BACS (domestic) · SWIFT (international)",
    instructions: [
      "Log in to your own bank and start a bank transfer (Faster Payments or BACS) for the exact amount.",
      "Enter the receiving account name and bank shown above as the beneficiary.",
      "Use the sort code and account number above for domestic transfers, or the SWIFT / BIC plus account number (or IBAN) for international wires.",
      "Paste your unique deposit reference below into the payment reference field so we can match your payment automatically.",
      "Send the transfer from a bank account held in your own registered name.",
    ],
    notes: [
      "This is a bank-transfer deposit only. Cards, cash, cheques and third-party transfers are not accepted.",
      "Faster Payments usually arrive the same business day; BACS and international wires may take longer. Funds are credited only after the receiving bank confirms them.",
    ],
  },
};

/** Default per-currency deposit limits, in minor units (cents/pence). */
export const DEFAULT_BANK_DEPOSIT_LIMITS: Record<BankDepositCurrency, { minimumMinor: number; maximumMinor: number }> = {
  USD: { minimumMinor: 1_000, maximumMinor: 5_000_000_00 },
  EUR: { minimumMinor: 1_000, maximumMinor: 5_000_000_00 },
  GBP: { minimumMinor: 1_000, maximumMinor: 5_000_000_00 },
};

/** How long an auto-generated deposit reference stays valid before rotation is advised (days). */
export const DEFAULT_DEPOSIT_REFERENCE_VALIDITY_DAYS = 365;

/** Prefix on every auto-generated account-style deposit reference (e.g. WBUSD…). */
export const BANK_DEPOSIT_REFERENCE_PREFIX = "WB";

/**
 * Default per-customer velocity caps for each currency, in minor units. These are
 * a fraud brake, not a product limit: an administrator can raise or lower them
 * per currency. A deposit that would push a customer past either cap is refused
 * (fail closed) rather than silently queued.
 */
export const DEFAULT_BANK_DEPOSIT_VELOCITY: Record<BankDepositCurrency, { dailyMinor: number; monthlyMinor: number }> = {
  USD: { dailyMinor: 250_000_00, monthlyMinor: 2_000_000_00 },
  EUR: { dailyMinor: 250_000_00, monthlyMinor: 2_000_000_00 },
  GBP: { dailyMinor: 250_000_00, monthlyMinor: 2_000_000_00 },
};

/** Default one-tap quick-amount chips shown on the customer form, in minor units. */
export const DEFAULT_BANK_DEPOSIT_PRESETS: Record<BankDepositCurrency, number[]> = {
  USD: [100_00, 500_00, 1_000_00, 5_000_00],
  EUR: [100_00, 500_00, 1_000_00, 5_000_00],
  GBP: [100_00, 500_00, 1_000_00, 5_000_00],
};

/** Default hours a deposit may sit awaiting review before it is flagged overdue. */
export const DEFAULT_BANK_DEPOSIT_SLA_HOURS = 48;

/**
 * Default hours an unconfirmed deposit stays open before the automatic sweep
 * cancels it. This protects the reconciliation queue from records a customer
 * abandoned before actually sending the transfer. 0 disables the sweep.
 */
export const DEFAULT_BANK_DEPOSIT_EXPIRY_HOURS = 336;

/**
 * Per-currency dual-approval (maker–checker) thresholds, in minor units. A
 * confirmed amount at or above the threshold is not credited by a single
 * administrator: it is held for a second administrator to approve. 0 disables
 * dual approval for that currency.
 */
export const DEFAULT_BANK_DEPOSIT_APPROVAL_THRESHOLDS: Record<BankDepositCurrency, number> = {
  USD: 0,
  EUR: 0,
  GBP: 0,
};

/** Maximum size of a single proof-of-payment upload (megabytes). */
export const DEPOSIT_PROOF_MAX_MB = 15;

/** Accepted proof-of-payment content types. Screenshots/PDF receipts only. */
export const DEPOSIT_PROOF_ALLOWED_MIME_TYPES = ["image/*", "application/pdf"] as const;

/** Value for the file input `accept` attribute on the proof picker. */
export const DEPOSIT_PROOF_ACCEPT = "image/*,application/pdf";

/** Human labels for the deposit audit-trail events (shared by both portals). */
export const BANK_DEPOSIT_EVENT_LABELS: Record<string, string> = {
  submitted: "Deposit recorded",
  proof_uploaded: "Proof of payment uploaded",
  proof_removed: "Proof of payment removed",
  processing: "Marked as processing",
  approval_requested: "Held for a second approval",
  approved: "Approved and credited",
  rejected: "Second approval declined",
  credited: "Credited to wallet",
  declined: "Declined",
  cancelled: "Cancelled by the customer",
  dispute_reported: "Payment discrepancy reported",
  dispute_resolved: "Payment discrepancy resolved",
  expired: "Auto-cancelled after the expiry window",
};

export type CsvColumn = { key: string; label: string };

/**
 * Serialize deposit rows to CSV. Escaping is shared so the customer and admin
 * portals export byte-identical files for the same data.
 */
export function bankDepositsToCsv(rows: Array<Record<string, unknown>>, columns: CsvColumn[]): string {
  const escape = (value: unknown): string => {
    const text = value == null ? "" : String(value);
    return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  const header = columns.map((column) => escape(column.label)).join(",");
  const body = rows.map((row) => columns.map((column) => escape(row[column.key])).join(",")).join("\r\n");
  return `${header}\r\n${body}`;
}

function clean(value: unknown): string {
  return String(value ?? "").replace(/\r\n/g, "\n").trim();
}

function cleanList(value: unknown): string[] {
  if (Array.isArray(value)) return value.map((entry) => clean(entry)).filter(Boolean);
  return clean(value)
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
}

/**
 * Merge an administrator override over the standard defaults for a currency.
 * A blank override value always falls back to the default so an accidental empty
 * field never hides a required instruction from the customer.
 */
export function resolveBankDepositDetails(
  currency: BankDepositCurrency,
  override?: BankDepositDetailsOverride | null,
): BankDepositDetails {
  const base = STANDARD_BANK_DETAILS[currency];
  if (!override) return { ...base, instructions: [...base.instructions], notes: [...base.notes] };
  const pick = (key: keyof BankDepositDetailsOverride, fallback: string): string => {
    const candidate = clean(override?.[key]);
    return candidate || fallback;
  };
  const instructions = override.instructions !== undefined ? cleanList(override.instructions) : base.instructions;
  const notes = override.notes !== undefined ? cleanList(override.notes) : base.notes;
  return {
    currency,
    currencyName: base.currencyName,
    accountName: pick("accountName", base.accountName),
    bankName: pick("bankName", base.bankName),
    bankCountry: pick("bankCountry", base.bankCountry),
    bankAddress: pick("bankAddress", base.bankAddress),
    accountNumber: pick("accountNumber", base.accountNumber),
    iban: pick("iban", base.iban),
    swiftBic: pick("swiftBic", base.swiftBic),
    routingNumber: pick("routingNumber", base.routingNumber),
    sortCode: pick("sortCode", base.sortCode),
    network: pick("network", base.network),
    instructions: instructions.length ? instructions : base.instructions,
    notes: notes.length ? notes : base.notes,
  };
}

/**
 * The ordered, copyable banking fields shown to the customer, omitting fields
 * the administrator has not published for that currency (e.g. no IBAN on USD).
 */
export function bankDepositDetailFields(details: BankDepositDetails): BankDetailField[] {
  const fields: BankDetailField[] = [
    { key: "accountName", label: "Account name", value: details.accountName, copyable: true, monospace: false },
    { key: "bankName", label: "Bank name", value: details.bankName, copyable: true, monospace: false },
    { key: "bankCountry", label: "Bank country", value: details.bankCountry, copyable: true, monospace: false },
    { key: "bankAddress", label: "Bank address", value: details.bankAddress, copyable: true, monospace: false },
    { key: "accountNumber", label: "Account number", value: details.accountNumber, copyable: true, monospace: true },
    { key: "iban", label: "IBAN", value: details.iban, copyable: true, monospace: true },
    { key: "routingNumber", label: "Routing / ABA number", value: details.routingNumber, copyable: true, monospace: true },
    { key: "sortCode", label: "Sort code", value: details.sortCode, copyable: true, monospace: true },
    { key: "swiftBic", label: "SWIFT / BIC", value: details.swiftBic, copyable: true, monospace: true },
    { key: "network", label: "Clearing network", value: details.network, copyable: false, monospace: false },
  ];
  return fields.filter((field) => clean(field.value).length > 0);
}

/** True while any field still carries the "[Set ...]" placeholder text. */
export function bankDepositDetailsArePlaceholders(details: BankDepositDetails): boolean {
  return bankDepositDetailFields(details).some((field) => /^\[set\b/i.test(field.value));
}
