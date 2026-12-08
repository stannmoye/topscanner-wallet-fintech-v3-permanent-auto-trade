/**
 * Customer Terms & Conditions contract.
 *
 * Every new customer is greeted with a full-page Terms & Conditions screen on
 * their first sign-in and must actively accept it before the customer main
 * portal opens. The wording is administrator-editable from the admin portal;
 * the persisted document lives as one JSON row in the `app_settings` table
 * under `customer.terms_of_service`.
 *
 * This module is the single shared source of truth for:
 *   - the safe default document shipped with the platform (so a fresh install
 *     greets a customer with real, complete copy instead of an empty page);
 *   - the strict shape/limits used to validate whatever an administrator saves;
 *   - the small pure helpers used to decide whether a customer has already
 *     accepted the current version.
 *
 * The acceptance itself is recorded per customer (see `customer_controls`), so
 * the gate appears on the first login and never again for the same version.
 */

/** `app_settings` key holding the persisted Terms document. */
export const CUSTOMER_TERMS_SETTING_KEY = "customer.terms_of_service";

/** Bumped only by an administrator; the acceptance is version-scoped. */
export const DEFAULT_CUSTOMER_TERMS_VERSION = "1.0";

export type CustomerTermsSection = {
  /** Short section heading. */
  heading: string;
  /** Multi-paragraph body. Blank lines separate paragraphs on screen. */
  body: string;
};

export type CustomerTermsContent = {
  /** Version string the acceptance is recorded against. */
  version: string;
  /** Small label above the title, e.g. "Legal · Customer agreement". */
  eyebrow: string;
  title: string;
  subtitle: string;
  /** Short lead paragraph shown before the sections. */
  intro: string;
  sections: CustomerTermsSection[];
  /** The question the customer answers with yes / no. */
  acceptanceQuestion: string;
  yesLabel: string;
  noLabel: string;
  acceptButtonLabel: string;
  declineTitle: string;
  declineMessage: string;
  footnote: string;
  /** ISO timestamp of the last administrator save (null for the shipped default). */
  updatedAt: string | null;
};

export const MAX_TERMS_SECTIONS = 40;
export const MAX_TERMS_HEADING_LENGTH = 200;
export const MAX_TERMS_BODY_LENGTH = 8000;
export const MAX_TERMS_TEXT_LENGTH = 600;
export const MAX_TERMS_VERSION_LENGTH = 40;

/**
 * The complete default document. It is intentionally a full, ready-to-read
 * agreement so a brand-new platform still greets the customer with a genuine
 * Terms page. An administrator can rewrite every field from the admin portal.
 */
export const DEFAULT_CUSTOMER_TERMS: CustomerTermsContent = {
  version: DEFAULT_CUSTOMER_TERMS_VERSION,
  eyebrow: "Legal · Customer agreement",
  title: "Terms & Conditions",
  subtitle: "Please read this agreement carefully before you enter the platform.",
  intro:
    "Welcome to Arbitrade. These Terms & Conditions govern your access to and use of the Arbitrade customer platform, your account, and every service we make available to you. By selecting “Yes, I agree” below you confirm that you have read, understood, and accepted this agreement, and that you consent to be bound by it.",
  sections: [
    {
      heading: "1. Who we are and what this agreement covers",
      body:
        "Arbitrade operates a digital investment and portfolio workspace that lets you review opportunities, manage a multi-currency wallet, and track activity on your account. This agreement is between you and Arbitrade and applies to your customer account, the customer portal, and all related features.\n\nWhere a specific product, campaign, or desk carries additional terms, those terms form part of this agreement and prevail only to the extent of any conflict.",
    },
    {
      heading: "2. Your account and eligibility",
      body:
        "You must be at least the age of majority in your jurisdiction and legally able to enter into a binding contract to open an account. You agree to provide accurate, current, and complete information during registration and to keep it up to date.\n\nYou are responsible for maintaining the confidentiality of your password, one-time codes, and any device you use to sign in. You must notify us immediately if you believe your account has been accessed without your authorisation.",
    },
    {
      heading: "3. Services, opportunities and information",
      body:
        "The portal presents information, tools, and opportunities that administrators configure. Figures such as indicative rates, projections, and modelled outcomes are illustrative and are not a promise of any particular result. Nothing on the platform constitutes personalised financial, legal, or tax advice.\n\nYou are solely responsible for evaluating any opportunity and for the decisions you take on your account.",
    },
    {
      heading: "4. Wallet balances and processing",
      body:
        "Your wallet balances and every movement — credits, debits, holds, conversions, returns and fees — are recorded in our internal ledger. Entries are durable and are never edited or deleted; corrections are made through compensating entries.\n\nProcessing is all-or-nothing: if a required amount cannot be fully covered, the action is not applied and the affected item is recorded as unavailable rather than being partially processed.",
    },
    {
      heading: "5. Deposits, withdrawals and identity checks",
      body:
        "Deposits and withdrawals are subject to the payment methods, limits, and review windows the administrator configures, and to the identity verification (KYC) requirements that apply to your account. We may request additional information, or pause a transaction, to protect you and to meet our legal and regulatory obligations.",
        },
    {
      heading: "6. Prohibited use",
      body:
        "You agree not to use the platform for any unlawful purpose, to attempt to gain unauthorised access to any account or system, to interfere with the normal operation of the service, or to use automated means to scrape or overload the platform. We may suspend or restrict access where we reasonably believe misuse has occurred.",
    },
    {
      heading: "7. Availability, changes and suspension",
      body:
        "We aim to keep the platform available, but we do not guarantee uninterrupted or error-free access. Features may be added, changed, paused, or withdrawn. We may suspend or close an account where required by law, where we detect risk or misuse, or where an account is inactive for a prolonged period.",
    },
    {
      heading: "8. Fees",
      body:
        "Any applicable platform or processing fee is disclosed on the relevant screen or in the administrator-configured policy before it is applied, and is recorded as its own ledger entry. Fee rates are set by the administrator and are visible to you in the applicable product or activity record.",
    },
    {
      heading: "9. Liability",
      body:
        "To the maximum extent permitted by law, the platform is provided on an “as available” basis and we are not liable for indirect or consequential losses, or for losses arising from market movements, third-party services, or your own decisions. Nothing in this agreement excludes liability that cannot lawfully be excluded.",
    },
    {
      heading: "10. Privacy and data",
      body:
        "We process your personal data to operate your account, meet our legal obligations, and keep the service secure. The details of what we collect, why, and the rights available to you are set out in the Privacy Notice published in the Privacy Centre and form part of this agreement.",
    },
    {
      heading: "11. Governing terms and acceptance",
      body:
        "This agreement, together with the Privacy Notice and any product-specific terms, is the entire agreement between you and Arbitrade regarding the platform. If any provision is found unenforceable, the remaining provisions continue in force.\n\nBy choosing “Yes, I agree” you record your acceptance of this version. Your acceptance is stored against your account and is required once per version before the customer portal unlocks.",
    },
  ],
  acceptanceQuestion: "Do you agree to these Terms & Conditions?",
  yesLabel: "Yes, I agree",
  noLabel: "No, I do not agree",
  acceptButtonLabel: "Accept & enter the portal",
  declineTitle: "You must accept to continue",
  declineMessage:
    "You indicated that you do not agree to these Terms & Conditions. The customer portal can only open once you accept. You may sign out and return, or select “Yes, I agree” to continue.",
  footnote:
    "This agreement is recorded against your account with the date and time of acceptance. Arbitrade will never ask for your password or one-time codes.",
  updatedAt: null,
};

const clampText = (value: unknown, max: number, fallback: string): string => {
  const text = typeof value === "string" ? value.replace(/\r\n/g, "\n").trim() : "";
  return (text || fallback).slice(0, max);
};

/**
 * Coerce any stored/submitted value into a complete, safe Terms document.
 * Unknown fields are dropped, over-long text is truncated, and missing fields
 * fall back to the shipped default so the customer never sees a broken page.
 */
export function normalizeCustomerTermsContent(value: unknown): CustomerTermsContent {
  const input = (value && typeof value === "object" ? value : {}) as Partial<CustomerTermsContent>;
  const rawSections = Array.isArray(input.sections) ? input.sections : [];
  const sections: CustomerTermsSection[] = rawSections
    .slice(0, MAX_TERMS_SECTIONS)
    .map((section, index) => {
      const fallback = DEFAULT_CUSTOMER_TERMS.sections[index] ?? { heading: `Section ${index + 1}`, body: "" };
      const source = (section && typeof section === "object" ? section : {}) as Partial<CustomerTermsSection>;
      const heading = clampText(source.heading, MAX_TERMS_HEADING_LENGTH, fallback.heading);
      const body = clampText(source.body, MAX_TERMS_BODY_LENGTH, fallback.body);
      return { heading, body };
    });

  return {
    version: clampText(input.version, MAX_TERMS_VERSION_LENGTH, DEFAULT_CUSTOMER_TERMS.version),
    eyebrow: clampText(input.eyebrow, MAX_TERMS_TEXT_LENGTH, DEFAULT_CUSTOMER_TERMS.eyebrow),
    title: clampText(input.title, MAX_TERMS_HEADING_LENGTH, DEFAULT_CUSTOMER_TERMS.title),
    subtitle: clampText(input.subtitle, MAX_TERMS_BODY_LENGTH, DEFAULT_CUSTOMER_TERMS.subtitle),
    intro: clampText(input.intro, MAX_TERMS_BODY_LENGTH, DEFAULT_CUSTOMER_TERMS.intro),
    sections: sections.length ? sections : DEFAULT_CUSTOMER_TERMS.sections,
    acceptanceQuestion: clampText(input.acceptanceQuestion, MAX_TERMS_TEXT_LENGTH, DEFAULT_CUSTOMER_TERMS.acceptanceQuestion),
    yesLabel: clampText(input.yesLabel, MAX_TERMS_TEXT_LENGTH, DEFAULT_CUSTOMER_TERMS.yesLabel),
    noLabel: clampText(input.noLabel, MAX_TERMS_TEXT_LENGTH, DEFAULT_CUSTOMER_TERMS.noLabel),
    acceptButtonLabel: clampText(input.acceptButtonLabel, MAX_TERMS_TEXT_LENGTH, DEFAULT_CUSTOMER_TERMS.acceptButtonLabel),
    declineTitle: clampText(input.declineTitle, MAX_TERMS_TEXT_LENGTH, DEFAULT_CUSTOMER_TERMS.declineTitle),
    declineMessage: clampText(input.declineMessage, MAX_TERMS_BODY_LENGTH, DEFAULT_CUSTOMER_TERMS.declineMessage),
    footnote: clampText(input.footnote, MAX_TERMS_BODY_LENGTH, DEFAULT_CUSTOMER_TERMS.footnote),
    updatedAt: typeof input.updatedAt === "string" && input.updatedAt.trim() ? input.updatedAt.trim() : null,
  };
}

/** Human-readable problems with a submitted document, or an empty array. */
export function validateCustomerTermsContent(value: unknown): string[] {
  const errors: string[] = [];
  const input = (value && typeof value === "object" ? value : {}) as Partial<CustomerTermsContent>;
  if (!input.title || !String(input.title).trim()) errors.push("A page title is required.");
  if (!input.version || !String(input.version).trim()) errors.push("A version is required so acceptances can be tracked.");
  if (!Array.isArray(input.sections) || input.sections.length === 0) {
    errors.push("At least one Terms section is required.");
  } else {
    for (const section of input.sections) {
      const body = (section && typeof section === "object" ? (section as Partial<CustomerTermsSection>).body : "") || "";
      if (!String(body).trim()) errors.push("Every section needs body text.");
    }
  }
  return errors;
}

/**
 * Whether a stored acceptance satisfies the current version. A customer must
 * accept once per version: matching versions skip the gate on later logins.
 */
export function isTermsAcceptanceCurrent(
  acceptedVersion: string | null | undefined,
  currentVersion: string | null | undefined,
): boolean {
  const accepted = String(acceptedVersion || "").trim();
  const current = String(currentVersion || "").trim();
  if (!accepted || !current) return false;
  return accepted === current;
}
