/**
 * Canonical registry of automatic customer email events.
 *
 * Every event the platform can email a customer about is declared here exactly
 * once. The admin portal renders one editable default template per event (see
 * the "Default Email Templates" menu); the server renders and enqueues the
 * matching template whenever the event fires on a customer account.
 *
 * This module is shared by the server (rendering/validation) and the client
 * (the template editor) so the two can never drift apart.
 */

export const CUSTOMER_EMAIL_PLACEHOLDERS = [
  "customerName",
  "customerEmail",
  "platformName",
  "date",
  "amount",
  "currency",
  "reference",
  "title",
  "message",
  "code",
  "packageName",
  "asset",
  "status",
  "reason",
] as const;

export type CustomerEmailPlaceholder = (typeof CUSTOMER_EMAIL_PLACEHOLDERS)[number];

/** Preference channel an event honours.None = always send regardless of prefs. */
export type CustomerEmailPreference = "transactionAlerts" | "systemAlerts" | "dailyTradingReports" | "none";

export type CustomerEmailEventDefinition = {
  key: string;
  label: string;
  description: string;
  /** In-app notification category this event maps to (for the notification feed). */
  category: string;
  /** Preference the customer can use to opt out; "none" means transactional/always-send. */
  preference: CustomerEmailPreference;
  /** Transactional events ignore customer opt-out and render even when disabled. */
  transactional: boolean;
  defaultSubject: string;
  defaultBody: string;
};

const ALL: CustomerEmailPlaceholder[] = [...CUSTOMER_EMAIL_PLACEHOLDERS];

/**
 * The ordered event catalogue. Ordering drives the menu order in the admin
 * editor: account/security, then money movement, then products/trading.
 */
export const CUSTOMER_EMAIL_EVENTS: CustomerEmailEventDefinition[] = [
  {
    key: "registration_verification",
    label: "Registration verification code",
    description: "The secure 6-digit code a new customer must confirm before their account can be accessed.",
    category: "security",
    preference: "none",
    transactional: true,
    defaultSubject: "{{platformName}} — confirm your email to activate your account",
    defaultBody:
      "Hello {{customerName}},\n\nThanks for registering with {{platformName}}. Use the secure code below to confirm your email address and activate your account:\n\n{{code}}\n\nThis code expires in 15 minutes. If you did not create this account, ignore this email — no account will be activated.",
  },
  {
    key: "password_reset",
    label: "Password reset code",
    description: "The one-time code a customer uses to set a new password.",
    category: "security",
    preference: "none",
    transactional: true,
    defaultSubject: "{{platformName}} — your password reset code",
    defaultBody:
      "Hello {{customerName}},\n\nWe received a request to reset the password for your {{platformName}} account ({{customerEmail}}).\n\nYour one-time reset code is:\n\n{{code}}\n\nIt expires in 30 minutes. If you did not request this, ignore this email — your password will not change.",
  },
  {
    key: "login_new_device",
    label: "New device sign-in alert",
    description: "Sent when a customer signs in from a device that has not been seen before.",
    category: "security",
    preference: "systemAlerts",
    transactional: false,
    defaultSubject: "{{platformName}} — new sign-in on your account",
    defaultBody:
      "Hello {{customerName}},\n\nA new sign-in to your account was recorded on {{date}}.\n\n{{message}}\n\nIf this was not you, review Account Settings → Trusted Devices immediately and change your password.",
  },
  {
    key: "account_security_alert",
    label: "Account security alert",
    description: "Security notices such as account restrictions, suspensions or policy holds.",
    category: "security",
    preference: "none",
    transactional: true,
    defaultSubject: "{{platformName}} — security notice on your account",
    defaultBody: "Hello {{customerName}},\n\nA security update was recorded on your account:\n\n{{message}}\n\nIf you did not expect this, contact support immediately.",
  },
  {
    key: "deposit_received",
    label: "Deposit received for review",
    description: "Acknowledges a deposit submission while it awaits confirmation.",
    category: "deposit",
    preference: "transactionAlerts",
    transactional: false,
    defaultSubject: "{{platformName}} — deposit received for review",
    defaultBody:
      "Hello {{customerName}},\n\nWe received your deposit and logged it for review.\n\nAmount: {{amount}} {{currency}}\nReference: {{reference}}\n\nIt will be credited once the receiving institution confirms the funds.",
  },
  {
    key: "deposit_credited",
    label: "Deposit credited",
    description: "Sent when a deposit is credited to the customer's wallet.",
    category: "deposit",
    preference: "transactionAlerts",
    transactional: false,
    defaultSubject: "{{platformName}} — deposit credited ({{amount}} {{currency}})",
    defaultBody:
      "Hello {{customerName}},\n\nA deposit has been credited to your account.\n\nAmount: {{amount}} {{currency}}\nReference: {{reference}}\nDate: {{date}}\n\nYou can review the balance and ledger in your account.",
  },
  {
    key: "deposit_declined",
    label: "Deposit declined",
    description: "Sent when a submitted deposit cannot be credited.",
    category: "deposit",
    preference: "transactionAlerts",
    transactional: false,
    defaultSubject: "{{platformName}} — deposit could not be credited",
    defaultBody:
      "Hello {{customerName}},\n\nA deposit on your account could not be credited.\n\nReference: {{reference}}\nReason: {{reason}}\n\nPlease review the details and contact support if you believe this is an error.",
  },
  {
    key: "withdrawal_requested",
    label: "Withdrawal requested",
    description: "Confirms a withdrawal request was received and is being reviewed.",
    category: "withdrawal",
    preference: "transactionAlerts",
    transactional: false,
    defaultSubject: "{{platformName}} — withdrawal request received ({{amount}} {{currency}})",
    defaultBody:
      "Hello {{customerName}},\n\nWe received your withdrawal request.\n\nAmount: {{amount}} {{currency}}\nReference: {{reference}}\nStatus: {{status}}\n\nApproved withdrawals are processed by the operations team; you will be emailed again once it completes.",
  },
  {
    key: "withdrawal_completed",
    label: "Withdrawal completed",
    description: "Sent when a withdrawal is completed.",
    category: "withdrawal",
    preference: "transactionAlerts",
    transactional: false,
    defaultSubject: "{{platformName}} — withdrawal completed ({{amount}} {{currency}})",
    defaultBody: "Hello {{customerName}},\n\nYour withdrawal has been completed.\n\nAmount: {{amount}} {{currency}}\nReference: {{reference}}\nDate: {{date}}",
  },
  {
    key: "withdrawal_declined",
    label: "Withdrawal declined",
    description: "Sent when a withdrawal request is declined.",
    category: "withdrawal",
    preference: "transactionAlerts",
    transactional: false,
    defaultSubject: "{{platformName}} — withdrawal request declined",
    defaultBody: "Hello {{customerName}},\n\nYour withdrawal request was declined.\n\nReference: {{reference}}\nReason: {{reason}}\n\nContact support if you need clarification.",
  },
  {
    key: "kyc_approved",
    label: "KYC verification approved",
    description: "Confirms that identity verification was completed successfully.",
    category: "account",
    preference: "systemAlerts",
    transactional: false,
    defaultSubject: "{{platformName}} — identity verification approved",
    defaultBody:
      "Hello {{customerName}},\n\nYour identity verification (KYC) has been approved. Your account now has the access level associated with a verified customer, including eligible deposit and withdrawal features.\n\nApproved on: {{date}}",
  },
  {
    key: "kyc_rejected",
    label: "KYC verification declined",
    description: "Explains that identity verification needs to be resubmitted.",
    category: "account",
    preference: "systemAlerts",
    transactional: false,
    defaultSubject: "{{platformName}} — identity verification needs attention",
    defaultBody:
      "Hello {{customerName}},\n\nYour identity verification could not be approved.\n\n{{reason}}\n\nYou can resubmit the requested documents from the verification area of your account.",
  },
  {
    key: "mining_daily_earning",
    label: "Daily mining earning",
    description: "Daily mining reward notification for active mining packages.",
    category: "mining_reward",
    preference: "transactionAlerts",
    transactional: false,
    defaultSubject: "{{platformName}} — mining earning credited ({{amount}} {{asset}})",
    defaultBody:
      "Hello {{customerName}},\n\nA mining earning has been credited to your account.\n\nAmount: {{amount}} {{asset}}\nDate: {{date}}\n\nKeeps your entitlement active to continue earning.",
  },
  {
    key: "package_purchased",
    label: "Package purchased",
    description: "Confirms a mining/trading package purchase.",
    category: "account",
    preference: "transactionAlerts",
    transactional: false,
    defaultSubject: "{{platformName}} — package purchased: {{packageName}}",
    defaultBody: "Hello {{customerName}},\n\nYour package purchase was recorded.\n\nPackage: {{packageName}}\nReference: {{reference}}\nDate: {{date}}\n\nYour entitlement details are available in your account.",
  },
  {
    key: "package_activated",
    label: "Package activated",
    description: "Sent when a purchased package becomes active.",
    category: "account",
    preference: "transactionAlerts",
    transactional: false,
    defaultSubject: "{{platformName}} — your {{packageName}} package is active",
    defaultBody: "Hello {{customerName}},\n\nYour {{packageName}} package is now active.\n\n{{message}}\n\nActivated on: {{date}}",
  },
  {
    key: "bid_submitted",
    label: "Tender bid submitted",
    description: "Confirms a customer's bid was submitted.",
    category: "transaction",
    preference: "transactionAlerts",
    transactional: false,
    defaultSubject: "{{platformName}} — tender bid submitted",
    defaultBody: "Hello {{customerName}},\n\nYour tender bid has been submitted.\n\nReference: {{reference}}\n{{message}}\n\nYou will be notified when the outcome is known.",
  },
  {
    key: "bid_won",
    label: "Tender bid won",
    description: "Sent when a customer's tender bid wins.",
    category: "transaction",
    preference: "transactionAlerts",
    transactional: false,
    defaultSubject: "{{platformName}} — congratulations, your tender bid won",
    defaultBody: "Hello {{customerName}},\n\nYour tender bid was successful.\n\nReference: {{reference}}\n{{message}}\n\nNext steps are available in your account.",
  },
  {
    key: "bid_lost",
    label: "Tender bid outcome recorded",
    description: "Sent when a tender bid is recorded as unsuccessful.",
    category: "transaction",
    preference: "transactionAlerts",
    transactional: false,
    defaultSubject: "{{platformName}} — tender bid outcome",
    defaultBody: "Hello {{customerName}},\n\nAn outcome has been recorded for your tender bid.\n\nReference: {{reference}}\n{{message}}",
  },
  {
    key: "bonus_credited",
    label: "Bonus credited",
    description: "Sent when a promo or bonus credit is applied.",
    category: "ledger_credit",
    preference: "transactionAlerts",
    transactional: false,
    defaultSubject: "{{platformName}} — bonus credited ({{amount}} {{currency}})",
    defaultBody: "Hello {{customerName}},\n\nA bonus has been credited to your account.\n\nAmount: {{amount}} {{currency}}\n{{message}}\n\nDate: {{date}}",
  },
  {
    key: "external_wallet_verified",
    label: "Linked wallet verified",
    description: "Sent when a linked bank/crypto/e-wallet is verified.",
    category: "account",
    preference: "systemAlerts",
    transactional: false,
    defaultSubject: "{{platformName}} — linked wallet verified",
    defaultBody: "Hello {{customerName}},\n\nA linked wallet on your account has been verified.\n\n{{message}}\n\nDate: {{date}}",
  },
  {
    key: "account_update",
    label: "Account update (general)",
    description: "Fallback template used for account notifications that do not have a dedicated event.",
    category: "account",
    preference: "systemAlerts",
    transactional: false,
    defaultSubject: "{{platformName}} — {{title}}",
    defaultBody: "Hello {{customerName}},\n\n{{message}}\n\nDate: {{date}}",
  },
];

export const CUSTOMER_EMAIL_EVENT_KEYS = CUSTOMER_EMAIL_EVENTS.map(event => event.key);

export function getCustomerEmailEvent(key: string): CustomerEmailEventDefinition | undefined {
  return CUSTOMER_EMAIL_EVENTS.find(event => event.key === key);
}

export type CustomerEmailTemplate = {
  enabled: boolean;
  subject: string;
  body: string;
};

export type CustomerEmailSettings = {
  events: Record<string, CustomerEmailTemplate>;
};

export const CUSTOMER_EMAIL_SUBJECT_MAX = 200;
export const CUSTOMER_EMAIL_BODY_MAX = 8000;

export const DEFAULT_CUSTOMER_EMAIL_SETTINGS: CustomerEmailSettings = {
  events: Object.fromEntries(
    CUSTOMER_EMAIL_EVENTS.map(event => [
      event.key,
      { enabled: true, subject: event.defaultSubject, body: event.defaultBody },
    ]),
  ),
};

export function getUnknownCustomerEmailPlaceholders(value: string): string[] {
  const allowed = new Set<string>(ALL);
  const found = Array.from(value.matchAll(/\{\{\s*([a-zA-Z][a-zA-Z0-9_]*)\s*\}\}/g), match => match[1]);
  return Array.from(new Set(found.filter(key => !allowed.has(key))));
}

function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function readString(value: unknown, fallback: string, maxLength: number): string {
  return typeof value === "string" ? value.slice(0, maxLength) : fallback;
}

export function normalizeCustomerEmailSettings(value: unknown): CustomerEmailSettings {
  const raw = asRecord(value);
  const eventsRaw = asRecord(raw.events);
  const events: Record<string, CustomerEmailTemplate> = {};
  for (const definition of CUSTOMER_EMAIL_EVENTS) {
    const fallback = DEFAULT_CUSTOMER_EMAIL_SETTINGS.events[definition.key];
    const entry = asRecord(eventsRaw[definition.key]);
    events[definition.key] = {
      enabled: definition.transactional ? true : (typeof entry.enabled === "boolean" ? entry.enabled : fallback.enabled),
      subject: readString(entry.subject, fallback.subject, CUSTOMER_EMAIL_SUBJECT_MAX),
      body: readString(entry.body, fallback.body, CUSTOMER_EMAIL_BODY_MAX),
    };
  }
  return { events };
}

export function validateCustomerEmailSettings(settings: CustomerEmailSettings): string[] {
  const errors: string[] = [];
  for (const definition of CUSTOMER_EMAIL_EVENTS) {
    const template = settings.events[definition.key];
    if (!template) continue;
    if (!template.subject.trim()) errors.push(definition.label + " needs a subject.");
    if (!template.body.trim()) errors.push(definition.label + " needs a message body.");
    const unknownSubject = getUnknownCustomerEmailPlaceholders(template.subject);
    const unknownBody = getUnknownCustomerEmailPlaceholders(template.body);
    const unknown = Array.from(new Set([...unknownSubject, ...unknownBody]));
    if (unknown.length) errors.push(definition.label + " contains unsupported placeholder(s): " + unknown.join(", ") + ".");
  }
  return errors;
}

export function renderCustomerEmailTemplate(template: string, values: Record<string, string | undefined>): string {
  const allowed = new Set<string>(ALL);
  return template.replace(/\{\{\s*([a-zA-Z][a-zA-Z0-9_]*)\s*\}\}/g, (_match, key: string) => {
    if (!allowed.has(key)) return "";
    const value = values[key];
    return typeof value === "string" ? value : "";
  });
}
