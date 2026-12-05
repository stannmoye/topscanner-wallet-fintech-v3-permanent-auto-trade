// Canonical catalogue of the customer-portal pages the Edit Content admin
// console lists as sub-menus. Each entry pairs the customer section id (the same
// id the customer navigation and the `?section=` URL parameter use) with the
// menu title a customer actually sees, grouped exactly like the customer menu.
//
// This is the single source of truth: the admin navigation sub-menu, the admin
// UI editor and the server-side scope validation all read from here, so a page
// can never drift between the editor and the customer workspace.

export type CustomerUiPage = {
  /** Customer section id (matches the customer navigation and the URL section param). */
  id: string;
  /** Menu title, exactly as the customer sees it. */
  label: string;
};

export type CustomerUiPageGroup = {
  id: string;
  label: string;
  pages: CustomerUiPage[];
};

export const CUSTOMER_UI_PAGE_GROUPS: CustomerUiPageGroup[] = [
  {
    id: "workspace",
    label: "Workspace & Investments",
    pages: [
      { id: "dashboard", label: "Home" },
      { id: "crypto-mining", label: "Crypto Mining" },
      { id: "tender-bid", label: "Tender Bid" },
      { id: "treasury-bond", label: "Treasury Bond" },
      { id: "cooperate-dept", label: "Cooperate Dept" },
      { id: "litigation-funds", label: "Litigation Funds" },
      { id: "ip-royalties", label: "IP Royalties" },
      { id: "music-royalties", label: "Music Royalties" },
      { id: "agro-investment", label: "Agro Investment" },
      { id: "carbon-credit", label: "Carbon Credit" },
      { id: "green-energy", label: "Green Energy" },
      { id: "lending", label: "Lending" },
    ],
  },
  {
    id: "tools",
    label: "Workspace Tools",
    pages: [
      { id: "advanced", label: "Power tools" },
      { id: "intelligence", label: "Portfolio intelligence" },
      { id: "wallet", label: "Wallet" },
      { id: "deposit", label: "Deposit funds" },
      { id: "withdraw", label: "Withdraw funds" },
      { id: "opportunities", label: "Opportunities" },
      { id: "yield", label: "Yield Strategies" },
      { id: "activity", label: "Activity" },
      { id: "console", label: "Customer console" },
    ],
  },
  {
    id: "information",
    label: "Information Centre",
    pages: [
      { id: "whitepaper", label: "Whitepaper" },
      { id: "tokenomics", label: "Tokenomics" },
      { id: "roadmap", label: "Roadmap" },
      { id: "investment-research", label: "Research" },
      { id: "knowledge-base", label: "Knowledge Base" },
      { id: "documentation", label: "Documentation" },
      { id: "faqs", label: "FAQs" },
      { id: "trading-guides", label: "Trading Guides" },
      { id: "risk-disclosure", label: "Risk Disclosure" },
      { id: "legal-documents", label: "Legal Documents" },
      { id: "news-updates", label: "News & Updates" },
    ],
  },
  {
    id: "account",
    label: "Account & Security",
    pages: [
      { id: "account", label: "Account Settings" },
      { id: "security", label: "Security" },
      { id: "kyc", label: "Identity verification" },
      { id: "notifications", label: "Notifications" },
      { id: "support", label: "Support" },
      { id: "personal-details", label: "Personal Details" },
      { id: "language-region", label: "Language & time" },
      { id: "statements", label: "Statements" },
      { id: "signin-authentication", label: "Authentication" },
      { id: "devices-sessions", label: "Devices & sessions" },
      { id: "login-activity", label: "Sign-in activity" },
      { id: "withdrawal-security", label: "Withdrawal PIN" },
      { id: "api-access", label: "API Access" },
      { id: "privacy", label: "Privacy" },
      { id: "close-account", label: "Close Account" },
    ],
  },
];

export const CUSTOMER_UI_PAGES: CustomerUiPage[] = CUSTOMER_UI_PAGE_GROUPS.flatMap((group) => group.pages);

export const CUSTOMER_UI_PAGE_IDS: ReadonlySet<string> = new Set(CUSTOMER_UI_PAGES.map((page) => page.id));

export function isCustomerUiPageId(value: unknown): boolean {
  return typeof value === "string" && CUSTOMER_UI_PAGE_IDS.has(value);
}

/** The menu title for a page id, falling back to the id itself. */
export function customerUiPageLabel(id: string): string {
  return CUSTOMER_UI_PAGES.find((page) => page.id === id)?.label ?? id;
}
