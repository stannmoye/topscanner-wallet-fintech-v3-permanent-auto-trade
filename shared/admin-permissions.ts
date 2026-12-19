/**
 * Server-enforced administrator permission model.
 *
 * A permission unit is one top-level admin menu (one `adminNavigationGroups`
 * entry in the client registry). Every administrator account is created with
 * the full set of units. The first administrator ever created is the *main
 * administrator*: it always keeps full access and is the only account allowed to
 * edit another administrator's permissions. Every other administrator keeps full
 * access unless the main administrator deliberately removes a menu.
 *
 * Enforcement is server-side: `adminProcedure` resolves the invoked tRPC path to
 * its menu unit and denies the call when the caller's stored permission set does
 * not include that unit. This module is the single source of truth for the unit
 * ids and the path → unit map, shared by the server gate and the client gate.
 */

/** Canonical menu unit ids — exactly the `id` of every `adminNavigationGroups` entry. */
export const ADMIN_PERMISSION_GROUP_IDS = [
  "overview",
  "operations-command",
  "analytics",
  "access-control",
  "data-views",
  "customers",
  "administrators",
  "finance",
  "stake-earn",
  "mining",
  "trade-settings",
  "diagnostics-health",
  "worker-health",
  "tender-bid",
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
  "publish",
  "edit-content",
  "theme-colors",
  "bonuses",
  "integrations",
  "governance-reports",
] as const;

export type AdminPermissionGroupId = (typeof ADMIN_PERMISSION_GROUP_IDS)[number];

const ADMIN_PERMISSION_GROUP_ID_SET: ReadonlySet<string> = new Set(ADMIN_PERMISSION_GROUP_IDS);

export function isAdminPermissionGroupId(value: unknown): value is AdminPermissionGroupId {
  return typeof value === "string" && ADMIN_PERMISSION_GROUP_ID_SET.has(value);
}

/** The complete permission set every administrator receives the moment it is created. */
export const FULL_ADMIN_PERMISSIONS: AdminPermissionGroupId[] = [...ADMIN_PERMISSION_GROUP_IDS];

/** Drop unknown ids, de-duplicate and keep the canonical menu order. */
export function normalizeAdminPermissionSelection(value: readonly unknown[] | null | undefined): AdminPermissionGroupId[] {
  const chosen = new Set((value ?? []).filter(isAdminPermissionGroupId));
  return ADMIN_PERMISSION_GROUP_IDS.filter((id) => chosen.has(id));
}

/** True when the selection grants every menu unit. */
export function isFullAdminPermissionSelection(value: readonly unknown[] | null | undefined): boolean {
  return normalizeAdminPermissionSelection(value).length === ADMIN_PERMISSION_GROUP_IDS.length;
}

/**
 * Whether a stored permission set allows a menu unit. A `null`/`undefined` set
 * means "not restricted" (the account was never edited), which is intentionally
 * full access so an account is never accidentally locked out.
 */
export function adminPermissionAllows(granted: readonly string[] | null | undefined, groupId: AdminPermissionGroupId): boolean {
  if (granted === null || granted === undefined) return true;
  return granted.includes(groupId);
}

/** Top-level routers that are gated per menu but are not `adminOperations`. */
const ADMIN_ROOT_ROUTER_GROUPS: Record<string, AdminPermissionGroupId> = {
  companyCatalogueReference: "trade-settings",
  bonuses: "bonuses",
  publish: "publish",
};

/** `adminOperations` sub-routers → their owning menu unit. */
const ADMIN_SUBROUTER_GROUPS: Record<string, AdminPermissionGroupId> = {
  apiAccess: "integrations",
  customerData: "edit-content",
  customerTerms: "edit-content",
  editContent: "edit-content",
  providerApiKeys: "integrations",
  scheduledJobs: "general-settings",
  stakeEarn: "stake-earn",
  tenderApiKeys: "tender-bid",
  tenderAutoWizard: "tender-bid",
  tenderBids: "tender-bid",
  tenderCorrections: "tender-bid",
  tenderDeadlines: "tender-bid",
  tenderSources: "tender-bid",
  themeColors: "theme-colors",
  uiContent: "edit-content",
};

/** Flat `adminOperations.<name>` procedures → their owning menu unit. */
const ADMIN_FLAT_PROCEDURE_GROUPS: Record<string, AdminPermissionGroupId> = {
  // Customers — directory, account access, balances, withdrawal PINs.
  adjustCustomerBalance: "customers",
  createCustomer: "customers",
  customerBalances: "customers",
  customers: "customers",
  decideAccountClosure: "customers",
  deleteCustomer: "customers",
  deleteCustomers: "customers",
  updateCustomer: "customers",
  updateCustomerControls: "customers",
  withdrawalPins: "customers",
  clearWithdrawalPin: "customers",

  // Administrators — who can sign in and manage the portal.
  adminAccounts: "administrators",
  createAdminAccount: "administrators",
  removeAdminAccount: "administrators",
  updateAdminPermissions: "administrators",

  // Verification & Risk — KYC, devices and sign-in oversight.
  kycAuditEvents: "verification-risk",
  kycCustomers: "verification-risk",
  kycDashboard: "verification-risk",
  kycDecision: "verification-risk",
  kycOverride: "verification-risk",
  kycQueue: "verification-risk",
  kycSettings: "verification-risk",
  kycVerifyAudit: "verification-risk",
  updateKycSettings: "verification-risk",
  kycAccessConfig: "verification-risk",
  updateKycCaptureConfig: "verification-risk",
  updateKycWithdrawalLimits: "verification-risk",
  kycAdminConfig: "verification-risk",
  updateKycStageConfig: "verification-risk",
  updateKycProviderStrategies: "verification-risk",
  updateKycRiskRules: "verification-risk",
  updateKycRejectionReasons: "verification-risk",
  kycScreeningConfig: "verification-risk",
  updateKycScreeningConfig: "verification-risk",
  runKycScreening: "verification-risk",
  blockedDevices: "verification-risk",
  devices: "verification-risk",
  restoreDevice: "verification-risk",
  deviceOversightSummary: "verification-risk",
  signInActivity: "verification-risk",

  // Finance — wallets, ledger, deposits, payouts and settlement.
  bankDepositAnalytics: "finance",
  bankDepositEvents: "finance",
  bankDepositSettings: "finance",
  bankDeposits: "finance",
  saveBankDepositPolicy: "finance",
  saveBankDepositSettings: "finance",
  saveBankDepositSla: "finance",
  resolveBankDeposit: "finance",
  resolveBankDepositDispute: "finance",
  cryptoDepositAnalytics: "finance",
  cryptoDepositEvents: "finance",
  cryptoDepositSettings: "finance",
  cryptoDepositWatcherStatus: "finance",
  cryptoDeposits: "finance",
  saveCryptoDepositSettings: "finance",
  creditCryptoDeposit: "finance",
  recordCryptoDeposit: "finance",
  dismissCryptoDeposit: "finance",
  externalWalletAnalytics: "finance",
  externalWalletEvents: "finance",
  externalWalletSettings: "finance",
  externalWallets: "finance",
  saveExternalWalletSettings: "finance",
  reviewExternalWallet: "finance",
  payoutRequests: "finance",
  resolvePayoutRequest: "finance",
  pendingSettlements: "finance",
  confirmManualSettlement: "finance",
  settlementEvidence: "finance",
  submitSettlementEvidence: "finance",
  settlementIntegrityIssues: "finance",
  reviewSettlementEvidence: "finance",
  ledgerActivity: "finance",
  walletLedgerReconciliation: "finance",
  walletFundingPriority: "finance",
  updateWalletFundingPriority: "finance",
  currencies: "finance",
  upsertCurrency: "finance",

  // Tender Bid — investment desks (moved from Finance alongside the Tender Bid menu).
  deskEconomics: "tender-bid",
  deskEconomicsBatch: "tender-bid",
  setDeskEconomics: "tender-bid",
  reassignDeskEconomics: "tender-bid",
  reassignDeskEconomicsBulk: "tender-bid",
  syncDeskEconomics: "tender-bid",
  treasuryInstruments: "tender-bid",
  createTreasuryInstrument: "tender-bid",
  updateTreasuryInstrument: "tender-bid",
  deleteTreasuryInstrument: "tender-bid",
  setTreasuryInstrumentEnabled: "tender-bid",
  lenderReserves: "tender-bid",
  createLenderReserve: "tender-bid",
  updateLenderReserve: "tender-bid",
  deleteLenderReserve: "tender-bid",
  setLenderReserveEnabled: "tender-bid",
  lendingLoans: "tender-bid",
  lendingLoanBids: "tender-bid",
  lendingLoansForSettlement: "tender-bid",
  createLendingLoan: "tender-bid",
  updateLendingLoan: "tender-bid",
  deleteLendingLoan: "tender-bid",
  setLendingLoanEnabled: "tender-bid",
  setLendingLoanSchedule: "tender-bid",
  setLendingLoanStage: "tender-bid",
  meetLendingCondition: "tender-bid",
  disburseLendingLoan: "tender-bid",
  settleLendingLoan: "tender-bid",
  seedLendingExamples: "tender-bid",
  setLendingConditions: "tender-bid",
  agroDossiers: "tender-bid",
  agroOpenInstruments: "tender-bid",
  createAgroDossier: "tender-bid",
  updateAgroDossier: "tender-bid",
  deleteAgroDossier: "tender-bid",
  setAgroDossierEnabled: "tender-bid",
  setAgroDossierStatus: "tender-bid",
  reachAgroMilestone: "tender-bid",
  recordAgroDistribution: "tender-bid",
  settleAgroInstrument: "tender-bid",
  carbonDossiers: "tender-bid",
  carbonOpenInstruments: "tender-bid",
  createCarbonDossier: "tender-bid",
  updateCarbonDossier: "tender-bid",
  deleteCarbonDossier: "tender-bid",
  setCarbonDossierEnabled: "tender-bid",
  setCarbonDossierStatus: "tender-bid",
  reachCarbonMilestone: "tender-bid",
  recordCarbonDistribution: "tender-bid",
  settleCarbonInstrument: "tender-bid",
  greenEnergyDossiers: "tender-bid",
  greenEnergyOpenInstruments: "tender-bid",
  createGreenEnergyDossier: "tender-bid",
  updateGreenEnergyDossier: "tender-bid",
  deleteGreenEnergyDossier: "tender-bid",
  setGreenEnergyDossierEnabled: "tender-bid",
  setGreenEnergyDossierStatus: "tender-bid",
  reachGreenEnergyMilestone: "tender-bid",
  recordGreenEnergyDistribution: "tender-bid",
  settleGreenEnergyInstrument: "tender-bid",
  ipRoyaltyDossiers: "tender-bid",
  ipRoyaltyOpenInstruments: "tender-bid",
  ipRoyaltyPortfolios: "tender-bid",
  createIpRoyaltyDossier: "tender-bid",
  createIpRoyaltyPortfolio: "tender-bid",
  updateIpRoyaltyDossier: "tender-bid",
  updateIpRoyaltyPortfolio: "tender-bid",
  deleteIpRoyaltyDossier: "tender-bid",
  deleteIpRoyaltyPortfolio: "tender-bid",
  setIpRoyaltyDossierEnabled: "tender-bid",
  setIpRoyaltyDossierStatus: "tender-bid",
  setIpRoyaltyPortfolioEnabled: "tender-bid",
  recordIpRoyaltyDistribution: "tender-bid",
  settleIpRoyaltyInstrument: "tender-bid",
  litigationBundles: "tender-bid",
  litigationDossiers: "tender-bid",
  litigationOpenCases: "tender-bid",
  createLitigationBundle: "tender-bid",
  createLitigationDossier: "tender-bid",
  updateLitigationBundle: "tender-bid",
  updateLitigationDossier: "tender-bid",
  deleteLitigationBundle: "tender-bid",
  deleteLitigationDossier: "tender-bid",
  setLitigationBundleEnabled: "tender-bid",
  setLitigationDossierEnabled: "tender-bid",
  setLitigationDossierStatus: "tender-bid",
  recordLitigationOutcome: "tender-bid",
  settleLitigationCase: "tender-bid",
  reachLitigationMilestone: "tender-bid",
  musicDossiers: "tender-bid",
  musicOpenInstruments: "tender-bid",
  createMusicDossier: "tender-bid",
  updateMusicDossier: "tender-bid",
  deleteMusicDossier: "tender-bid",
  setMusicDossierEnabled: "tender-bid",
  setMusicDossierStatus: "tender-bid",
  reachMusicMilestone: "tender-bid",
  recordMusicDistribution: "tender-bid",
  settleMusicInstrument: "tender-bid",
  catalogueBulkSetEnabled: "tender-bid",
  cooperateDeptCompanies: "tender-bid",
  createCooperateDeptCompany: "tender-bid",
  updateCooperateDeptCompany: "tender-bid",
  deleteCooperateDeptCompany: "tender-bid",
  setCooperateDeptCompanyEnabled: "tender-bid",

  // Crypto Mining.
  miningAdjustmentQueue: "mining",
  miningBulkOperations: "mining",
  miningCustomerDetail: "mining",
  miningCustomers: "mining",
  miningDashboard: "mining",
  miningEconomics: "mining",
  miningPackages: "mining",
  miningPriceFeeds: "mining",
  cloneMiningPackage: "mining",
  grantSandboxMiningPackage: "mining",
  reconcileMiningLedger: "mining",
  reverseMiningTransaction: "mining",
  refreshMiningPriceFeeds: "mining",
  runBulkMiningCkiOperation: "mining",
  publishMiningPackage: "mining",
  setCustomerMiningEntitlementState: "mining",
  createMiningAdjustment: "mining",
  resolveMiningAdjustment: "mining",
  saveMiningPackageDraft: "mining",
  saveMiningEconomics: "mining",
  setMiningPackageStatus: "mining",

  // Trade Settings — tier rules, opportunity delivery, trade records.
  tradingPackages: "trade-settings",
  createTradingPackage: "trade-settings",
  updateTradingPackage: "trade-settings",
  tradeFeePolicy: "trade-settings",
  updatePackageFeePolicy: "trade-settings",
  packageFeePolicies: "trade-settings",
  packageFeeHistory: "trade-settings",
  packagePolicies: "trade-settings",
  updatePackagePolicies: "trade-settings",
  overviewPackagePolicies: "trade-settings",
  globalTradeControls: "trade-settings",
  updateGlobalTradeControl: "trade-settings",
  tradeAllocationControls: "trade-settings",
  updateTradeAllocationControls: "trade-settings",
  tradingHistory: "trade-settings",
  tradeAuditHistory: "trade-settings",
  resetOpportunityUsage: "trade-settings",
  clearTrade: "trade-settings",
  clearTradePreview: "trade-settings",
  offers: "trade-settings",
  createOffer: "trade-settings",
  closeOffer: "trade-settings",
  bulkCreateOffers: "trade-settings",
  bulkSetDeskEconomics: "trade-settings",
  opportunityGenerationControl: "trade-settings",
  opportunityGenerationMonitor: "trade-settings",
  opportunityGenerationTemplates: "trade-settings",
  saveOpportunityGenerationTemplate: "trade-settings",
  updateOpportunityGenerationControl: "trade-settings",
  opportunityDeliveryScheduleStatus: "trade-settings",
  buildOpportunityDeliverySchedule: "trade-settings",
  opportunityDeliveryCustomer: "trade-settings",
  opportunityDeliveryCustomerSearch: "trade-settings",
  opportunityDeliveryDetails: "trade-settings",
  opportunityDeliveryQueueDiagnostics: "trade-settings",
  opportunityDeliveryRecords: "trade-settings",
  exportOpportunityDeliveryRecords: "trade-settings",
  deliveryRetryPolicy: "trade-settings",
  updateDeliveryRetryPolicy: "trade-settings",
  popupLifecycleSummary: "trade-settings",
  runPopupRetention: "trade-settings",

  // Health — crash, resource and API diagnostics.
  apiHealth: "diagnostics-health",
  systemDiagnostics: "diagnostics-health",
  resourceReport: "diagnostics-health",
  probeApiProvider: "diagnostics-health",
  incidents: "diagnostics-health",
  incidentList: "diagnostics-health",
  deleteIncident: "diagnostics-health",
  clearIncidents: "diagnostics-health",
  purgeIncidents: "diagnostics-health",

  // Workers.
  workerHealth: "worker-health",
  requeueDeadQualificationJob: "worker-health",

  // Email & SMTP.
  emailAdminConfig: "email-smtp",
  emailRecipients: "email-smtp",
  emailStatus: "email-smtp",
  saveEmailConfig: "email-smtp",
  sendTestEmail: "email-smtp",
  testEmail: "email-smtp",
  composeEmail: "email-smtp",
  sendCustomerEmail: "email-smtp",

  // WhatsApp.
  whatsappConfig: "whatsapp",
  saveWhatsAppConfig: "whatsapp",
  whatsappRecipients: "whatsapp",
  sendWhatsAppMessage: "whatsapp",
  testWhatsApp: "whatsapp",

  // Support Tickets.
  addTicketNote: "support-tickets",
  assignTicket: "support-tickets",
  cannedResponses: "support-tickets",
  saveCannedResponse: "support-tickets",
  deleteCannedResponse: "support-tickets",
  reopenTicket: "support-tickets",
  replyTicket: "support-tickets",
  starTicket: "support-tickets",
  supportAssignees: "support-tickets",
  ticketAttachments: "support-tickets",
  ticketMessages: "support-tickets",
  ticketNotes: "support-tickets",
  tickets: "support-tickets",

  // Notifications & Announcements.
  announcementHistory: "notifications",
  notificationCategoryVisibility: "notifications",
  notifications: "notifications",
  markNotificationsRead: "notifications",
  publishAnnouncement: "notifications",
  retryAnnouncement: "notifications",
  withdrawAnnouncement: "notifications",
  updateNotificationCategoryVisibility: "notifications",
  sendCustomerBroadcast: "notifications",

  // Messaging & Templates.
  communicationSettings: "messaging",
  updateCommunicationSettings: "messaging",
  customerEmailTemplates: "messaging",
  updateCustomerEmailTemplates: "messaging",

  // General Settings.
  settings: "general-settings",
  updateSettings: "general-settings",

  // Banners & Promotions.
  promotionalBanners: "banners-promotions",
  savePromotionalBanner: "banners-promotions",
  deletePromotionalBanner: "banners-promotions",
  savePromotionalBannerSettings: "banners-promotions",

  // Publish — customer pages, privacy notice and privacy requests.
  privacyPolicyState: "publish",
  privacyRequestDetail: "publish",
  privacyRequests: "publish",
  updatePrivacyRequest: "publish",
  savePrivacyPolicyDraft: "publish",
  publishPrivacyPolicy: "publish",

  // Access Control — the stored administrator audit timeline.
  audit: "access-control",

  // Overview — visitor analytics summary.
  visitorAnalytics: "overview",

  // Integrations — OAuth providers and provider keys ($EDIT sub-routers above).
  oauthProviderSettings: "integrations",
  updateOAuthProviderSettings: "integrations",

  // Governance & Reports.
  runDailyReports: "governance-reports",
};

/**
 * Resolve a tRPC procedure path to the admin menu unit that owns it. Returns
 * `null` for any path that is not a gated administrator surface (customer
 * procedures, public procedures, or a surface that is not menu-scoped).
 */
export function resolveAdminPermissionGroupId(procedurePath: string): AdminPermissionGroupId | null {
  const separator = procedurePath.indexOf(".");
  if (separator <= 0) return null;
  const root = procedurePath.slice(0, separator);
  const rest = procedurePath.slice(separator + 1);
  if (root === "adminOperations") {
    const sub = rest.indexOf(".");
    if (sub >= 0) return ADMIN_SUBROUTER_GROUPS[rest.slice(0, sub)] ?? null;
    return ADMIN_FLAT_PROCEDURE_GROUPS[rest] ?? null;
  }
  return ADMIN_ROOT_ROUTER_GROUPS[root] ?? null;
}
