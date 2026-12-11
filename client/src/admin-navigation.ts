import {
  Activity,
  BarChart3,
  BookMarked,
  BookOpen,
  Building2,
  Bell,
  Bitcoin,
  CircleDollarSign,
  CircleHelp,
  Clock3,
  Coins,
  Cpu,
  Database,
  Inbox,
  FileCheck2,
  FileClock,
  FileText,
  Gauge,
  Gavel,
  Gift,
  Globe2,
  HandCoins,
  History,
  KeyRound,
  Landmark,
  Layers3,
  Library,
  Mail,
  Map as MapIcon,
  MessageCircle,
  MessageSquare,
  Music,
  Newspaper,
  PackageCheck,
  Palette,
  PenLine,
  PlugZap,
  ReceiptText,
  Scale,
  ScrollText,
  Search,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Sprout,
  TicketCheck,
  Users,
  WalletCards,
  Zap,
  type LucideIcon,
} from "lucide-react";

export type AdminNavigationItem = {
  id: string;
  target: string;
  focus?: string;
  label: string;
  detail: string;
  icon: LucideIcon;
  children?: Array<{ label: string; detail: string }>;
};

export type AdminNavigationGroup = {
  id: string;
  label: string;
  detail: string;
  items: AdminNavigationItem[];
};

/** Canonical destination registry. Drawer actions deep-link to target and never render a second page. */
export const adminNavigationGroups: AdminNavigationGroup[] = [
  { id: "overview", label: "Overview", detail: "Read-mostly operational summary", items: [
    { id: "overview-dashboard", target: "overview", label: "Dashboard", detail: "Health, totals, alerts and live summaries", icon: Gauge },
    { id: "visitor-analytics", target: "visitorAnalytics", label: "Visitor Analytics", detail: "Daily visits, logins, sign-ups and the countries visitors came from, by count", icon: Activity, children: [
      { label: "Daily Growth", detail: "Visits, distinct visitors, logins and sign-ups per UTC day" },
      { label: "Today vs Yesterday", detail: "Day-over-day change for each growth metric" },
      { label: "Countries", detail: "Where visitors came from, ranked by visit count" },
    ]},
    { id: "global-customer-map", target: "globalMap", label: "Global Customer Map", detail: "The whole world shaded by where customers arrive from, with per-country detail and the region carrying the most traffic", icon: Globe2, children: [
      { label: "World map", detail: "Every country drawn and shaded by the selected traffic metric" },
      { label: "Region ranking", detail: "Which region carries the most customer traffic" },
      { label: "Top countries", detail: "Countries ranked by visits, visitors, logins and sign-ups" },
    ]},
  ]},
  { id: "operations-command", label: "Command Center", detail: "Real-time operational KPIs and an actionable alert rail, polled live and paused while the tab is hidden", items: [
    { id: "operations-command-centre", target: "operationsCommand", label: "Command Center", detail: "Live KPI grid and alert rail read from existing operations queries", icon: Activity },
  ]},
  { id: "analytics", label: "Analytics", detail: "Read-only charts over stored records — activity trend, lifecycle funnel and sign-up cohort retention", items: [
    { id: "analytics-charts", target: "analyticsCharts", label: "Analytics & Trends", detail: "Deposits/withdrawals/trades trend, stored lifecycle funnel and sign-up cohort retention from existing queries", icon: BarChart3 },
  ]},
  { id: "access-control", label: "Access Control", detail: "The role gate behind every admin surface plus a read-only timeline of stored audit events", items: [
    { id: "permissions-matrix", target: "permissionsMatrix", label: "Permissions & Audit", detail: "Per-surface role matrix read from the navigation registry, plus the stored administrator audit timeline", icon: KeyRound },
  ]},
  { id: "data-views", label: "Saved Views", detail: "Reusable filter presets, column control, client paging and bulk export/tagging over the customer directory", items: [
    { id: "saved-views", target: "savedViews", label: "Saved Views & Bulk Actions", detail: "Save named filter/sort/column presets in this browser, show or hide columns, page the directory and bulk-export or tag selected customers", icon: Layers3 },
  ]},
  { id: "customers", label: "Customers", detail: "Accounts, access and customer controls", items: [
    { id: "customer-directory", target: "customers", label: "Customer Directory", detail: "Search, create and manage customer accounts", icon: Users, children: [
      { label: "Add Customer", detail: "Create a database-backed account" },
      { label: "Customer Profile", detail: "Summary, access, verification, risk, notes and activity" },
    ]},
    { id: "customer-withdrawal-pins", target: "withdrawalPins", label: "Withdrawal PINs", detail: "View every customer's 6-digit withdrawal PIN, masked until you reveal it", icon: KeyRound },
  ]},
  { id: "administrators", label: "Administrators", detail: "Who can sign in here and receive operational alerts", items: [
    { id: "admin-accounts", target: "administrators", label: "Administrators", detail: "Add or remove administrator accounts — every administrator receives the crypto-deposit detection email on the shared SMTP transport", icon: ShieldCheck, children: [
      { label: "Notification recipients", detail: "Every administrator account that is emailed when a crypto deposit is detected or recorded" },
      { label: "Add administrator", detail: "Create a portal sign-in that is notified on every detected deposit" },
    ]},
  ]},
  { id: "finance", label: "Finance", detail: "Wallets, ledger and asset controls", items: [
    { id: "wallet-ledger", target: "transactionReview", focus: "ledger", label: "Wallet & Ledger", detail: "Read-only wallet balances and transaction history", icon: WalletCards },
    { id: "bank-deposits", target: "bankDeposits", label: "Bank Deposits", detail: "Publish the receiving bank account, instructions, limits and availability each currency shows, and review the bank-transfer deposit queue", icon: Landmark, children: [
      { label: "Banking details", detail: "Per-currency receiving account, IBAN/SWIFT, instructions and caution notes" },
      { label: "Limits & availability", detail: "Minimum/maximum, per-customer velocity caps, quick-amount presets and pause per currency" },
      { label: "Review queue", detail: "Match a bank transfer, then mark processing, credit the wallet or decline" },
      { label: "Deposit policy", detail: "Reference rotation validity and the review SLA used to flag overdue deposits" },
    ]},
    { id: "crypto-deposits", target: "cryptoDeposits", label: "Crypto Deposits", detail: "Set BTC, ETH and USDT deposit settings, review detected payments and credit customer wallets manually", icon: Bitcoin, children: [
      { label: "Wallet settings", detail: "Open or pause each chain, set the minimum deposit per wallet and the confirmations required" },
      { label: "USDT contract", detail: "The single ERC-20 USDT contract that is credited; other tokens are ignored" },
      { label: "Review queue", detail: "Detected payments with the transaction, confirmations and a manual credit action" },
      { label: "Credit manually", detail: "Post one immutable ledger entry per deposit after confirmations; sweeping stays offline" },
    ]},
    { id: "external-wallets", target: "externalWallets", label: "Linked Wallets", detail: "Review the bank, crypto and e-wallet accounts customers link — verify, reject, lock or flag; read-only references, never a withdrawal", icon: PlugZap, children: [
      { label: "Type availability", detail: "Open or pause each of the three link types customers can add" },
      { label: "Review queue", detail: "Verify, reject, lock or flag a linked wallet, with a required note" },
      { label: "Audit trail", detail: "Every link, review and status change, oldest first" },
    ]},
    { id: "credit-adjustment", target: "credit", label: "Credit Adjustment", detail: "Auditable wallet credit action", icon: CircleDollarSign },
    { id: "debit-adjustment", target: "debit", label: "Debit Adjustment", detail: "Validated wallet debit action", icon: ReceiptText },
    { id: "currencies-assets", target: "currencies", label: "Currencies & Assets", detail: "Currency registry and valuation rates", icon: Coins },
  ]},
  { id: "stake-earn", label: "Stake & Earn", detail: "Publish stake products customers can buy, control the desk-wide staking rules and oversee every position and reward", items: [
    { id: "stake-products", target: "stakeProducts", label: "Stake Products", detail: "Create, edit, publish, pause and delete the stake products customers buy", icon: Coins, children: [
      { label: "Product catalogue", detail: "Every published and paused product with its active principal, positions and rewards" },
      { label: "Create or edit", detail: "Name, category, asset, rate, duration, limits, reward frequency, lock and risk" },
      { label: "Publish / pause", detail: "Make a product purchasable or take it off the customer desk" },
    ]},
    { id: "stake-positions", target: "stakePositions", label: "Customer Positions", detail: "Every customer stake position with its principal, rewards, status and maturity", icon: HandCoins, children: [
      { label: "Position register", detail: "Search by customer, product or position reference" },
      { label: "Status & maturity", detail: "Active, reward-accruing, settling, completed and cancelled positions" },
    ]},
    { id: "stake-settings", target: "stakeSettings", label: "Stake & Earn Settings", detail: "Desk-wide staking rules — availability, limits, boosts, referral commission and the customer announcement", icon: SlidersHorizontal, children: [
      { label: "Availability & limits", detail: "Switch the desk on or off and cap each customer's active positions and minimum allocation" },
      { label: "Boosts & incentives", detail: "Rate boost, boost duration, referral commission and early-exit penalty" },
      { label: "Customer announcement", detail: "Optional message shown on the customer Stake & Earn page" },
    ]},
    { id: "stake-referrals", target: "stakeReferrals", label: "Referral Commissions", detail: "Every referral commission earned across the desk, with the referrer, referred customer and principal", icon: Gift, children: [
      { label: "Referral register", detail: "Referred customers who opened a position and the commission paid" },
      { label: "Programme totals", detail: "Referral positions and total commission across the desk" },
    ]},
    { id: "stake-waitlist", target: "stakeWaitlist", label: "Stake Waitlist", detail: "Customers waiting on paused or capacity-limited products", icon: Inbox, children: [
      { label: "Waitlist register", detail: "Every customer waiting on a product, with contact details and product" },
    ]},
    { id: "stake-audit", target: "stakeAudit", label: "Stake Audit Trail", detail: "Every administrative stake-product change with the actor, action and reason", icon: FileClock },
  ]},
  { id: "mining", label: "Crypto Mining", detail: "Dedicated mining control room: packages, engine speed, earnings, customer contracts and ledger", items: [
    { id: "mining-overview", target: "miningOverview", label: "Mining Overview", detail: "Live engine status, KPIs, price feeds and readiness", icon: Cpu, children: [
      { label: "Engine Status", detail: "Administrator hashpower preview and reward-processing state" },
      { label: "Price Feeds & Readiness", detail: "Trusted provider snapshots and the internal conversion reference" },
      { label: "Reconciliation", detail: "Journal integrity checks and eligible snapshot rebuilds" },
    ]},
    { id: "mining-packages", target: "miningPackages", label: "Mining Packages", detail: "Create, version, publish, pause and clone customer packages", icon: PackageCheck, children: [
      { label: "Package Catalogue", detail: "Draft and published versions with price, TH/s, term and availability" },
      { label: "Create, Version or Clone", detail: "New package, new version, or clone an existing package as a draft" },
    ]},
    { id: "mining-controls", target: "miningControls", label: "Speed & Economics", detail: "Mining speed multiplier, earning method, boosts, swaps and fees", icon: SlidersHorizontal, children: [
      { label: "Mining Speed Multiplier", detail: "One control scaling the animated fan/turbine speed and CKI mined per eligible second" },
      { label: "Earning Method & Rate", detail: "Fixed daily CKI per package or package TH/s × CKI per TH/s per day" },
      { label: "Boosts, Swaps & Fees", detail: "Boost cycles and bonuses, swap limits and fee basis points" },
    ]},
    { id: "mining-coin-branding", target: "miningCoinBranding", label: "Coin & Branding", detail: "Rename the coin, upload its icon and choose the fixed or live rate per dollar", icon: Palette, children: [
      { label: "Coin Name & Symbol", detail: "Display-only rename; the internal ledger denomination stays CKI" },
      { label: "Coin Icon / Logo", detail: "https image URL or inline data:image used across the customer portal" },
      { label: "Rate per Dollar", detail: "Administrator-configured internal reference, or an instantly updated live market rate" },
    ]},
    { id: "mining-customers", target: "miningCustomers", label: "Customer Mining", detail: "Find customers, control live entitlements and adjust balances", icon: Users, children: [
      { label: "Customer Detail & Entitlements", detail: "Pause, resume, extend or stop one customer's mining" },
      { label: "Balance Adjustment", detail: "Audited CKI or wallet credit/debit" },
      { label: "Adjustment Approvals", detail: "Dual-control queue for high-value changes" },
    ]},
    { id: "mining-bulk-ops", target: "miningBulkOperations", label: "Bulk CKI Operations", detail: "Credit or debit every customer's CKI in one audited, reported batch", icon: Coins, children: [
      { label: "Credit All / Debit All", detail: "One amount applied to every open customer with a per-customer report" },
      { label: "Bulk Operation History", detail: "Durable header and itemised outcome for each batch" },
    ]},
    { id: "mining-audit", target: "miningAudit", label: "Mining Audit Trail", detail: "Recent administrative mining actions, actors and reasons", icon: FileClock, children: [
      { label: "Recent Actions", detail: "Who changed what, when and with what recorded reason" },
    ]},
  ]},
  { id: "trade-settings", label: "Trade Settings", detail: "One place for tier rules, opportunity delivery, trade records and system health", items: [
    { id: "trade-settings-overview", target: "tradeSystemOverview", label: "Trading Overview", detail: "View current delivery, open work and system status", icon: Gauge },
    { id: "trade-package-configuration", target: "tradePackageConfiguration", label: "Package Configuration", detail: "Manage package-policy controls and the system-wide allocation safety gate", icon: Settings2 },
    { id: "trade-tiers-eligibility", target: "packages", focus: "tiers", label: "Tiers & Eligibility", detail: "Create and edit admin-managed tiers, thresholds, duration and assigned entitlements", icon: PackageCheck },
    { id: "trade-daily-delivery-caps", target: "packages", focus: "quotas", label: "Per-tier Daily Delivery Caps", detail: "Set per-tier hard pop-up ceilings, simultaneous display limits and counting windows", icon: Layers3 },
    { id: "trade-delivery-policy", target: "packages", focus: "policy", label: "Per-tier Offer Rules & Capital Limits", detail: "Configure per-tier capital bounds and published offer limits; ON/OFF switches stay in the shared Trading controls panel", icon: SlidersHorizontal },
    { id: "trade-opportunity-publishing", target: "opportunity", label: "Opportunity Generation & Management", detail: "Approve reusable templates, monitor automatic worker batches and inspect customer-specific package assignments", icon: Zap },
    { id: "trade-delivery-schedule", target: "packages", focus: "delivery", label: "Per-tier Delivery Schedule", detail: "Set per-tier spacing between pop-ups; global default timing is managed under Global Trade Timing & Settlement", icon: Clock3 },
    { id: "trade-duration-closing", target: "tradeDurationRules", label: "Global Trade Timing & Settlement", detail: "Manage the global settlement-review delay, wallet-credit delay and market-data refresh interval", icon: Clock3 },
    { id: "trade-popup-display", target: "tradeCustomerDisplay", label: "Post-completion Display Delay", detail: "Set the short per-tier completed-card display delay; opportunity expiry and popup countdown use the package duration range", icon: SlidersHorizontal },
    { id: "trade-company-rotation", target: "packages", focus: "rotation", label: "Per-tier Company Rotation Rules", detail: "Set per-tier approved-company filters and repeat-avoidance rules for pop-ups", icon: Globe2 },
    { id: "trade-company-catalogue", target: "companyCatalogue", label: "Company Catalogue", detail: "Search and manage the saved company reference records and approval status", icon: Search },
    { id: "trade-capital-funding", target: "transactionReview", focus: "capital", label: "Capital & Wallet Funding Rules", detail: "Funding queue unavailable; read-only status, no payout or settlement actions", icon: WalletCards },
    { id: "trade-fees-earnings", target: "transactionReview", focus: "fees", label: "Fees & Earnings Limits", detail: "Review the legacy global fee record; active fee editing is package-owned under Tiers & Eligibility", icon: CircleDollarSign },
    { id: "trade-retries", target: "tradeRetryPolicy", label: "Retries & Carry-Forward", detail: "Configure the single shared delivery retry policy and review carry-forward availability", icon: Activity },
    { id: "trade-active-pending", target: "deliveryMonitor", label: "Active & Pending Opportunities", detail: "Review opportunities waiting for delivery, customer action or further processing", icon: Activity },
    { id: "trade-opportunity-usage-reset", target: "tradeOpportunityReset", label: "Opportunity Usage Reset", detail: "Reset one customer’s or all customers’ opportunity usage with audit logging and financial safeguards", icon: Activity },
    { id: "trade-manual-payouts", target: "manualPayouts", label: "Manual Payouts", detail: "Review and resolve manual payout requests; external transfers happen outside Arbitrade", icon: CircleDollarSign },
    { id: "trade-settlement", target: "transactionReview", focus: "reconciliation", label: "Settlement & Reconciliation", detail: "Confirm trade outcomes and reconcile trade settlement records only", icon: ReceiptText },
    { id: "trade-history", target: "tradeHistory", label: "Trading History", detail: "Read-only bounded history of persisted trade lifecycle and confirmed-result evidence", icon: History },
    { id: "trade-audit-policy-history", target: "audit", label: "Audit & Policy History", detail: "Review who changed Trading settings, why they changed and the saved versions", icon: FileText },
    { id: "trade-admin-guide", target: "tradeAdminGuide", label: "Trade Settings Guide", detail: "Read the menu guide and explanations for each Trading control", icon: BookOpen },
  ]},
  { id: "diagnostics-health", label: "Health", detail: "Crash causes, memory and disk usage, improvement tiers and API health", items: [
    { id: "crash-diagnostics", target: "crashDiagnostics", label: "Crash & Incident Diagnostics", detail: "Why the application crashed, pinned to the exact error and kept across restarts", icon: ShieldAlert, children: [
      { label: "Crashes & Boots", detail: "Every recorded incident grouped by restart session, newest first" },
      { label: "Uncaught Errors & Rejections", detail: "Uncaught exceptions and unhandled promise rejections" },
      { label: "Startup & Exit Failures", detail: "Failed boot phases and unexpected process exits" },
      { label: "Resource Exhaustion (OOM)", detail: "Out-of-memory and heap-pressure records captured before a restart" },
      { label: "Worker Failures", detail: "Background worker cycles that failed their task" },
    ]},
    { id: "resource-health", target: "resourceHealth", label: "Resource & Improvement", detail: "What is eating memory and disk, and what needs critical, major or minor improvement", icon: Activity, children: [
      { label: "Memory & Process", detail: "Heap, resident memory and the container memory limit" },
      { label: "Disk & Volume", detail: "Used, free and percentage used of the uploads volume" },
      { label: "Critical Improvements", detail: "Fix first — recent fatal incidents, failed market data, a nearly full disk" },
      { label: "Major Improvements", detail: "Fix soon — degraded APIs, worker degradation and high memory or disk usage" },
      { label: "Minor Improvements", detail: "Keep an eye on — comfort-band and rising usage" },
    ]},
    { id: "api-health", target: "apiHealth", label: "API Health & Providers", detail: "Which API works, which fails, which pulls too many resources and how to reduce it", icon: PlugZap, children: [
      { label: "Provider Status", detail: "Every outbound provider with its live passive status" },
      { label: "Working & Not Working", detail: "Reachable providers versus failing or unconfigured ones" },
      { label: "High-Resource Providers", detail: "Providers measured pulling too much latency or payload size" },
      { label: "Reduce Resource Use", detail: "A concrete reduction note for each provider" },
      { label: "Test Now", detail: "Run one on-demand probe that measures latency and payload size" },
    ]},
  ]},
  { id: "worker-health", label: "Workers", detail: "Dedicated operations console for background worker heartbeats, delayed work, dead-lettered jobs and audited recovery", items: [
    { id: "trade-worker-health", target: "tradeWorkerHealth", label: "Worker Health & Recovery", detail: "Check background worker heartbeats, delayed work and recovery queues", icon: Activity, children: [
      { label: "Worker Status", detail: "Current-instance and historical worker heartbeats with status classification" },
      { label: "Queue & Latency", detail: "Qualification queue depth, job age and dead-lettered job review" },
      { label: "Recovery Actions", detail: "Guarded, audited retry of a reviewed dead-lettered qualification job" },
      { label: "Full Diagnostics", detail: "Export a fresh read-only system diagnostics snapshot as JSON, CSV or PDF" },
    ]},
  ]},
  { id: "tender-bid", label: "Tender Bid", detail: "Public-tender bidding desk, corrections and ingestion health", items: [
    { id: "tender-bids", target: "tenderBids", label: "Tender Bids", detail: "Every customer bid on a real ingested tender with the balance they held at bid time; apply the charge, decline or record the outcome", icon: Gavel, children: [
      { label: "Bid Queue", detail: "Apply the classified charge, decline the bid or record won/lost" },
      { label: "Audited Actions", detail: "Each administrator action is recorded with its reason" },
    ]},
    { id: "tender-corrections", target: "tenderCorrections", label: "Tender Corrections", detail: "Edit any tender field with an audit trail; overrides survive re-ingestion and revert to the source value", icon: FileText, children: [
      { label: "Find a Tender", detail: "Search by title, buyer or external id and narrow by source and country" },
      { label: "Edit Fields", detail: "Change any field; each change is audited old → new with a note" },
      { label: "Correcting History", detail: "Review the append-only correction history and revert to source" },
    ]},
    { id: "tender-auto-wizard", target: "tenderAutoWizard", label: "Auto Wizard", detail: "Fill the blanks thousands of tenders arrive with: set the contract-value and qualification-amount ranges, read what is still unassigned, and run the wizard", icon: Sparkles, children: [
      { label: "Assignment Report", detail: "How many tenders are still unassigned versus already assigned" },
      { label: "Ranges", detail: "Set the contract-value and qualification-amount USD ranges" },
      { label: "Run Wizard", detail: "Fill every blank once; assigned values are never re-assigned" },
    ]},
    { id: "tender-deadlines", target: "tenderDeadlines", label: "Tender Deadlines", detail: "Extend the bidding-expiry date of every tender closing soon: set the window and the days to add, preview, and run the extension", icon: FileClock, children: [
      { label: "Closing Soon", detail: "How many tenders close within the configured window" },
      { label: "Window & Extension", detail: "Set the expiring-soon window and how many days to add" },
      { label: "Run Extension", detail: "Extend every tender in the window; the source date is kept as an override" },
    ]},
    { id: "tender-api-keys", target: "apis", label: "Tender API Keys", detail: "Save, rotate and live-test the tender providers that require an API key", icon: KeyRound },
    { id: "tender-sources", target: "tenderSources", label: "Tender Sources", detail: "Enable or disable each source and read its sync health and per-source tender count", icon: Activity, children: [
      { label: "Sources", detail: "Each configured country and supranational source with its health" },
      { label: "Enable / Disable", detail: "Stop or resume future polling; stored tenders remain visible" },
    ]},
    { id: "desk-economics", target: "deskEconomics", label: "Desk Economics", detail: "Load any desk's offers and bulk-edit their amounts, interest, deadlines and payout dates", icon: SlidersHorizontal },
    { id: "treasury-instruments", target: "treasuryInstruments", label: "Treasury Instruments", detail: "Create treasury-bond instruments and publish them to the customer desk", icon: Landmark },
    { id: "cooperate-dept-companies", target: "cooperateDeptCompanies", label: "Cooperate Dept", detail: "Publish distressed companies and start-ups that need investors to buy, recapitalise or take ownership", icon: Building2 },
    { id: "litigation-funds", target: "litigationFundDossiers", label: "Litigation Funds", detail: "Publish cited case dossiers and bundles with modelled outcome scenarios, milestones and funding targets", icon: Gavel },
    { id: "ip-royalties", target: "ipRoyaltyDossiers", label: "IP Royalties", detail: "Publish sourced IP-right dossiers and portfolios with royalty basis, modelled distribution scenarios and funding targets", icon: Layers3 },
    { id: "music-royalties", target: "musicRoyaltyDossiers", label: "Music Royalties", detail: "Publish music-only opportunities in 14 types — shows, concerts, festivals, tours, artists, albums, endorsements, brand labels, masters, publishing, sync, merchandise, videos, catalogue and royalty streams", icon: Music },
    { id: "agro-investment", target: "agroInvestmentDossiers", label: "Agro Investment", detail: "Publish agriculture-only opportunities in 14 types — row crops, orchard & vineyard, livestock, dairy, poultry, aquaculture, greenhouse, farmland, irrigation, machinery, storage & logistics, agri inputs, agritech and processing", icon: Sprout },
    { id: "carbon-credit", target: "carbonCreditDossiers", label: "Carbon Credit", detail: "Publish carbon-only opportunities in 14 types — reforestation, forest conservation, soil carbon, blue carbon, cookstoves, biochar, direct air capture, BECCS, enhanced weathering, ocean alkalinity, renewable energy, methane capture, waste management and industrial efficiency", icon: Globe2 },
    { id: "green-energy", target: "greenEnergyDossiers", label: "Green Energy", detail: "Publish green-energy opportunities in 14 types — solar PV, concentrated solar, onshore wind, offshore wind, hydropower, geothermal, tidal & wave, biomass & bioenergy, battery storage, green hydrogen, waste-to-energy, grid infrastructure, energy efficiency and EV charging", icon: Zap },
    { id: "lending", target: "lendingDossiers", label: "Lending", detail: "Run the two-sided lending desk — publish loans with their amount, tenure range, starting interest and repayment terms, post each lender's reserve, control the live borrower auction countdown and disburse and settle", icon: HandCoins },
  ]},
  { id: "verification-risk", label: "Verification & Risk", detail: "KYC review, risk and access oversight", items: [
    { id: "kyc-overview", target: "kycCenter", label: "KYC Overview", detail: "Stages, metrics, settings, the signed audit chain and review posture", icon: ShieldCheck },
    { id: "verification-queue", target: "verificationOversight", label: "Verification Queue", detail: "Searchable customer verification directory with human decisions and status", icon: FileCheck2 },
    { id: "risk-watchlist", target: "riskWatchlist", label: "Risk Watchlist", detail: "Risk tiers, governed alerts and customer sessions in one register", icon: ShieldAlert },
    { id: "risk-console", target: "riskConsole", label: "Fraud & Risk Console", detail: "Advisory rule-based risk scoring, transparent flags and a review queue over stored account controls and device records", icon: ShieldAlert },
    { id: "device-oversight", target: "deviceOversight", label: "Device Oversight", detail: "All registered devices and the devices each customer has blocked", icon: ShieldAlert },
    { id: "sign-in-activity", target: "signInActivity", label: "Sign in Activity", detail: "Every customer and administrator sign-in for the last 30 days, cleared automatically as it ages out", icon: History, children: [
      { label: "Recent Sign-ins", detail: "Who signed in, from where and on which device, newest first" },
      { label: "30-day Window", detail: "Only the last 30 days are kept — older records are cleared automatically" },
    ]},
  ]},
  { id: "email-smtp", label: "Email & SMTP", detail: "One server-side mail transport: configuration in one menu, message sending in the other", items: [
    { id: "smtp-transport", target: "smtpCenter", label: "Email & SMTP Settings", detail: "Configure and securely store the mail transport only (local sendmail, local relay, SendGrid, Amazon SES or any SMTP host) with sender identity and a test send — composing lives in Email Sending & Status", icon: Mail },
    { id: "email-activity-queue", target: "emailCenter", label: "Email Sending & Status", detail: "The single composer and sender for customer email: transport readiness, one customer or every customer, saved templates and attachments", icon: Mail, children: [
      { label: "Transport readiness", detail: "Whether the shared mail transport is configured, plus the daily digest schedule" },
      { label: "Compose & send", detail: "Write rich HTML or plain text with attachments, then send to one customer or all customers" },
      { label: "Saved templates", detail: "Load a reusable template saved under Messaging & Templates → Message Templates" },
    ]},
  ]},
  { id: "whatsapp", label: "WhatsApp", detail: "Configure the WhatsApp Business Cloud API and send WhatsApp messages", items: [
    { id: "whatsapp-sending", target: "whatsappCenter", label: "WhatsApp", detail: "Configure the WhatsApp Business Cloud API and the customer contact link, then send WhatsApp messages to one customer or all customers using saved templates", icon: MessageCircle, children: [
      { label: "API configuration", detail: "Phone-number ID, Graph API version, encrypted access token and default country code" },
      { label: "Customer contact link", detail: "The WhatsApp number customers start a support conversation from" },
      { label: "Compose & send", detail: "Load a saved template, choose one customer or all customers, and send plain-text WhatsApp" },
    ]},
  ]},
  { id: "support-tickets", label: "Support Tickets", detail: "The canonical customer support queue", items: [
    { id: "support-tickets", target: "suiteTickets", label: "Support Tickets", detail: "Triage, reply to and resolve every customer support conversation", icon: TicketCheck },
  ]},
  { id: "notifications", label: "Notifications & Announcements", detail: "Publish customer updates and review operational alerts", items: [
    { id: "customer-notifications", target: "notificationCenter", label: "Announcements & Notifications", detail: "Publish audience-targeted customer updates and review delivery, categories and alerts", icon: Bell },
  ]},
  { id: "messaging", label: "Messaging & Templates", detail: "Compose and save reusable message templates for email and WhatsApp", items: [
    { id: "communication-settings", target: "communicationSettings", label: "Message Templates", detail: "Compose and save reusable templates in a rich editor, then load them in Email sending and the WhatsApp sender", icon: MessageSquare, children: [
      { label: "Saved templates", detail: "Reusable templates with a name, channel and rich message body" },
      { label: "Support templates", detail: "The customer-facing support message copy" },
    ]},
    { id: "default-email-templates", target: "defaultEmailTemplates", label: "Default Email Templates", detail: "Compose the automatic email sent for each account event — registration confirmation, deposits, withdrawals, KYC, mining earnings, packages, bids, password reset and security alerts — using the same SMTP transport", icon: PenLine, children: [
      { label: "Account & security", detail: "Registration confirmation code, password reset, new-device and security notices" },
      { label: "Money movement", detail: "Deposit and withdrawal received, credited, completed and declined emails" },
      { label: "Products & trading", detail: "Daily mining earnings, package purchase/activation and tender bid emails" },
    ]},
  ]},
  { id: "signup-onboarding", label: "Signup & Onboarding", detail: "Customer sign-up rules, gates and jurisdiction coverage", items: [
    { id: "signup-onboarding", target: "signup", label: "Signup & Onboarding", detail: "Signup rules, gates and jurisdiction matrix", icon: Globe2 },
  ]},
  { id: "security", label: "Security & Policies", detail: "KYC, withdrawal, 2FA and facial-verification defaults", items: [
    { id: "security-policies", target: "policies", label: "Security Policies", detail: "KYC, withdrawals, 2FA and facial defaults", icon: ShieldCheck },
  ]},
  { id: "general-settings", label: "General Settings", detail: "Shared operational settings used across the platform", items: [
    { id: "general-settings", target: "settings", label: "General Settings", detail: "Shared operational settings", icon: Settings2 },
  ]},
  { id: "alert-sounds", label: "Alert Sounds", detail: "The administrator browser notification sound and its volume", items: [
    { id: "sound-notifications", target: "sound", label: "Alert Sounds", detail: "Choose the admin browser notification sound and its volume", icon: Bell },
  ]},
  { id: "branding", label: "Branding & Identity", detail: "Brand and identity presentation for the customer portal", items: [
    { id: "branding-identity", target: "branding", label: "Branding & Identity", detail: "Brand and identity presentation", icon: Settings2 },
  ]},
  { id: "banners-promotions", label: "Banners & Promotions", detail: "The single owner for every customer-rail banner", items: [
    { id: "promotional-banners", target: "promotionalBanners", label: "Banners & Promotions", detail: "The single owner for every customer-rail banner — the rotating promotion advert and the bonus-claim banner, with rotation speed and up to 100 stored adverts", icon: Sparkles, children: [
      { label: "Rotation policy", detail: "Switch the rotation on or off, choose how many banners rotate and how often they change" },
      { label: "Banner library", detail: "Upload, edit and remove banners — up to 100 stored in rotation" },
      { label: "Bonus-claim banner", detail: "Switch the bonus-claim banner on or off, write its headline and subheading and choose whether claimable codes are revealed" },
    ]},
  ]},
  { id: "publish", label: "Publish", detail: "One command centre for every customer-drawer information menu — author, style, preview and publish each page independently, and add sub-pages", items: [
    { id: "publish-whitepaper", target: "publishWhitepaper", label: "White Paper", detail: "Author the project thesis, architecture and operating-model page shown in the White Paper drawer menu", icon: BookOpen, children: [
      { label: "Page builder", detail: "Drag-and-drop blocks, containers, forms and dropdowns" },
      { label: "Style & theme", detail: "Colours, fonts, bold, italic, alignment, spacing and page breaks" },
      { label: "Sub-pages", detail: "Add nested pages beneath this menu entry" },
      { label: "Preview & publish", detail: "Sandboxed preview, then publish a versioned snapshot" },
    ]},
    { id: "publish-roadmap", target: "publishRoadmap", label: "Roadmap", detail: "Author the delivery phases, milestones and priorities page for the Roadmap drawer menu", icon: MapIcon },
    { id: "publish-research", target: "publishResearch", label: "Research", detail: "Author research notes, market signals and decision-support context for the Research drawer menu", icon: Library },
    { id: "publish-knowledge-base", target: "publishKnowledgeBase", label: "Knowledge Base", detail: "Author the answers-to-common-questions page for the Knowledge Base drawer menu", icon: BookMarked },
    { id: "publish-documentation", target: "publishDocumentation", label: "Documentation", detail: "Author how-the-platform-operates documentation for the Documentation drawer menu", icon: FileText },
    { id: "publish-faqs", target: "publishFaqs", label: "FAQs", detail: "Author fast answers built from accordions and callouts for the FAQs drawer menu", icon: CircleHelp },
    { id: "publish-trading-guides", target: "publishTradingGuides", label: "Trading Guide", detail: "Author practical market-workflow guides for the Trading Guides drawer menu", icon: Activity },
    { id: "publish-risk-disclosure", target: "publishRiskDisclosure", label: "Risk Disclosure", detail: "Author the important-risks page for the Risk Disclosure drawer menu", icon: ShieldAlert },
    { id: "publish-legal-documents", target: "publishLegalDocuments", label: "Legal Documents", detail: "Author terms, policies and formal notices for the Legal Documents drawer menu", icon: Scale },
    { id: "publish-news-updates", target: "publishNewsUpdates", label: "News & Updates", detail: "Author platform announcements and release notes for the News & Updates drawer menu", icon: Newspaper },
    { id: "publish-privacy-notice", target: "publishPrivacyNotice", label: "Privacy Notice", detail: "Author and publish the customer Privacy Notice shown in the Privacy Centre — the notice customers read is exactly what is stored here", icon: Scale, children: [
      { label: "Notice editor", detail: "Write the structured sections or paste reviewed HTML notice content" },
      { label: "Preview & publish", detail: "Sandboxed preview, then publish to replace the live customer notice" },
      { label: "Publication history", detail: "Each published notice with the date it replaced the previous one" },
    ]},
    { id: "publish-privacy-requests", target: "publishPrivacyRequests", label: "Privacy Requests", detail: "Review customer privacy rights requests, update their status and keep the recorded history", icon: Inbox },
  ]},
  { id: "edit-content", label: "Edit Content", detail: "Where every customer-facing page and every customer's stored database details are edited", items: [
    { id: "edit-customer-ui", target: "editCustomerUI", label: "Customer UI", detail: "Choose any customer page as a sub-menu, find a word or phrase and replace it across the live customer interface", icon: PenLine, children: [
      { label: "Choose a page", detail: "Every customer menu appears as a sub-menu named with its menu title" },
      { label: "Find & replace", detail: "Search for the text, type the replacement and submit to update the customer UI" },
      { label: "Active rules", detail: "Review, disable, re-enable or remove the stored replacement rules" },
    ]},
    { id: "edit-customer-data", target: "editCustomerData", label: "Customer Database", detail: "Select a customer by email and edit the records the platform stores for that customer", icon: Database, children: [
      { label: "Find by email", detail: "Pick the customer whose stored records you want to edit" },
      { label: "Edit records", detail: "Change safe account records field by field, each with a recorded reason" },
    ]},
    { id: "customer-terms", target: "customerTerms", label: "Terms & Conditions", detail: "Author the full-page agreement every customer is greeted with on their first sign-in and must accept before the portal opens, and review each save and acceptance in the audit history", icon: ScrollText, children: [
      { label: "Page header", detail: "Version, title and introductory copy shown at the top of the agreement" },
      { label: "Sections", detail: "Add, reorder and edit every numbered section of the agreement body" },
      { label: "Consent wording", detail: "The yes/no question, the answer labels and the accept and decline buttons" },
      { label: "Audit history", detail: "Every administrator save and every customer acceptance or decline" },
    ]},
  ]},
  { id: "theme-colors", label: "Theme Colors", detail: "The single owner for customer-portal theming — edit every theme's colours and choose the published default and which themes customers may select", items: [
    { id: "theme-colors-editor", target: "themeColors", label: "Theme Colors", detail: "Choose a theme as a sub-menu, then recolour its tokens for the customer portal; every theme keeps its own colours and each change can be restored to the shipped default", icon: Palette, children: [
      { label: "Choose a theme", detail: "Every customer theme appears as a sub-menu named with its theme name" },
      { label: "Recolour", detail: "Pick a colour for each text, background, border and accent token; the change applies to the customer portal only" },
      { label: "Restore to default", detail: "Fall back to the shipped colour for a single slot or for the whole theme" },
    ]},
    { id: "appearance-themes", target: "appearance", label: "Default & Enabled Themes", detail: "Preview themes, publish the customer default and choose which themes customers may select; the individual colours are edited above in Theme Colors", icon: Palette, children: [
      { label: "Preview", detail: "Try each theme in your own session before publishing" },
      { label: "Published default", detail: "Set the theme every customer starts with" },
      { label: "Enabled themes", detail: "Choose which themes customers may switch between" },
    ]},
  ]},
  { id: "bonuses", label: "Bonus & Promo Codes", detail: "Mint universal or single-use promo codes, credit or percentage rewards and bulk batches", items: [
    { id: "bonus-programme", target: "bonuses", label: "Bonus Programme", detail: "Design, schedule and publish bonus codes with expiry, budgets and redemption limits — the customer-rail banner itself lives in Banners & Promotions", icon: Gift, children: [
      { label: "Campaign designer", detail: "Eleven bonus types, universal or single-use scope, fixed credit or capped percentage" },
      { label: "Bulk generation", detail: "Mint up to 500 distinct codes in one audited batch" },
      { label: "Eligibility & budgets", detail: "Per-customer limits, global claim caps, minimum funded balance and value caps" },
      { label: "Scheduling & expiry", detail: "Open and expiry windows with honest live status per code" },
      { label: "Redemption ledger", detail: "Every claim with the customer, code, credit and bucket" },
    ]},
  ]},
  { id: "integrations", label: "Integrations", detail: "Providers and operational readiness", items: [
    { id: "customer-api-access", target: "apiAccess", label: "Customer API", detail: "Create, update and revoke customer API keys, set each customer's access policy and review the request and delivery audit", icon: PlugZap },
    { id: "oauth-providers", target: "oauthProviders", label: "Google & Microsoft Sign-in", detail: "Save the Google and Microsoft OAuth client credentials customers sign in and sign up with, and require a first and last name before the customer portal opens", icon: KeyRound },
  ]},
  { id: "governance-reports", label: "Governance & Reports", detail: "Audit records and operational exports", items: [
    { id: "reports-exports", target: "reportsExports", label: "Reports & Exports", detail: "Customer, finance, KYC and admin records", icon: FileText },
  ]},
];

/** Groups shown in the right-side secondary navigation drawer. */
export const adminSecondaryNavigationGroupIds = [
  "verification-risk",
  "email-smtp",
  "whatsapp",
  "support-tickets",
  "notifications",
  "messaging",
  "signup-onboarding",
  "security",
  "general-settings",
  "alert-sounds",
  "branding",
  "banners-promotions",
  "integrations",
  "governance-reports",
] as const;

export const adminSecondaryNavigationGroups = adminNavigationGroups.filter((group) =>
  adminSecondaryNavigationGroupIds.includes(group.id as typeof adminSecondaryNavigationGroupIds[number])
);

/** Groups surfaced as quick menu buttons on the Overview dashboard instead of the left rail. */
export const adminOverviewNavigationGroupIds = [
  "operations-command",
  "analytics",
  "access-control",
  "data-views",
] as const;

export const adminOverviewNavigationGroups = adminNavigationGroups.filter((group) =>
  adminOverviewNavigationGroupIds.includes(group.id as typeof adminOverviewNavigationGroupIds[number])
);

/** Groups surfaced as quick menu buttons in the admin portal top header instead of the left rail. */
export const adminHeaderNavigationGroupIds = [
  "diagnostics-health",
  "worker-health",
] as const;

export const adminHeaderNavigationGroups = adminNavigationGroups.filter((group) =>
  adminHeaderNavigationGroupIds.includes(group.id as typeof adminHeaderNavigationGroupIds[number])
);

export const adminPrimaryNavigationGroups = adminNavigationGroups.filter((group) =>
  !adminSecondaryNavigationGroupIds.includes(group.id as typeof adminSecondaryNavigationGroupIds[number]) &&
  !adminOverviewNavigationGroupIds.includes(group.id as typeof adminOverviewNavigationGroupIds[number]) &&
  !adminHeaderNavigationGroupIds.includes(group.id as typeof adminHeaderNavigationGroupIds[number])
);

export const allAdminNavigationItems = adminNavigationGroups.flatMap((group) => group.items);

/**
 * The signed-in administrator's per-menu permission summary, exactly as returned
 * by `auth.me` for an administrator account. `null` on the caller means the
 * summary is not available yet (still loading, or the caller is not an
 * administrator), and every gate below treats that as full access so a slow
 * `auth.me` never flashes an empty console.
 */
export type AdminPermissionSummary = {
  isMainAdmin: boolean;
  fullAccess: boolean;
  grantedGroups: readonly string[] | null;
};

/**
 * Narrows a navigation group list to the menu units the administrator may open.
 * The first-created (main) administrator and any account with `fullAccess` keep
 * everything; a restricted account sees only the groups that are explicitly
 * granted. Group ids in this registry are identical to the menu unit ids in
 * `shared/admin-permissions.ts`, so the filter is an exact id match — the server
 * enforces the same units per procedure path.
 */
export function filterAdminNavigationGroups(
  groups: AdminNavigationGroup[],
  permissions: AdminPermissionSummary | null | undefined,
): AdminNavigationGroup[] {
  if (!permissions || permissions.isMainAdmin || permissions.fullAccess) return groups;
  if (!Array.isArray(permissions.grantedGroups)) return groups;
  const granted = new Set<string>(permissions.grantedGroups);
  return groups.filter((group) => granted.has(group.id));
}

/** Every section target reachable through the groups the administrator may open. */
export function permittedAdminNavigationTargets(permissions: AdminPermissionSummary | null | undefined): Set<string> {
  return new Set(
    filterAdminNavigationGroups(adminNavigationGroups, permissions).flatMap((group) => group.items.map((item) => item.target)),
  );
}
