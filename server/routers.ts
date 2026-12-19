import { COOKIE_NAME } from "@shared/const";
import { ADMIN_PERMISSION_GROUP_IDS } from "@shared/admin-permissions";
import { decodeCompanyCatalogueSelection } from "@shared/company-catalogue-selection";
import { MINING_PACKAGE_THEME_KEYS } from "@shared/mining-package-themes";
import { parse as parseCookieHeader } from "cookie";
import { getSessionCookieOptions } from "./_core/cookies";
import { systemRouter } from "./_core/systemRouter";
import { adminProcedure, protectedProcedure, publicProcedure, router } from "./_core/trpc";
import { listAdminTradeAuditHistory, listAdminTradingHistory, resetTradeOpportunityUsage, resolveCustomerPackageName, clearTradeRecords, previewTradeRecordClear } from "./db";
import { countCompanyReferences, findCompanyReferencesBySymbol, getCompanyReferenceById, getCompanyReferenceSummary, getRandomCompanyReference, searchCompanyReferences } from "./modules/company-catalogue-reference";
import { z } from "zod";
import { communicationSettingsInput, getAdminCommunicationSettings, getCustomerCommunicationOptions, saveAdminCommunicationSettings, validateCommunicationSettingsInput } from "./communicationSettings";
import { getAdminOAuthProviderSettings, oauthProviderSettingsInput, saveAdminOAuthProviderSettings, validateOAuthProviderSettingsInput } from "./oauth/settings";
import { getCustomerTermsContent, getCustomerTermsStatus, listCustomerTermsAudit, recordCustomerTermsDecision, saveCustomerTermsContent } from "./customerTerms";
import { customerEmailSettingsInput, getAdminCustomerEmailSettings, saveAdminCustomerEmailSettings } from "./customerEmails";
import { getAdminPromotionalBannerState, getCustomerPromotionalBanners, promotionalBannerInput, promotionalBannerSettingsInput, removeAdminPromotionalBanner, saveAdminPromotionalBanner, saveAdminPromotionalBannerSettings } from "./promotionalBanners";
import { bonusBulkInput, bonusCampaignInput, bonusRedeemInput, bonusSettingsInput, generateAdminBulkBonuses, getAdminBonusState, getCustomerBonuses, previewAdminBonusCode, redeemCustomerBonus, removeAdminBonusCampaign, saveAdminBonusCampaign, saveAdminBonusSettings } from "./bonuses";
import { TRPCError } from "@trpc/server";
import { ACCOUNT_CLOSURE_TICKET_SUBJECT, AccountClosureDecisionError, applyAccountClosureDecision, assignSupportTicket, createAccountClosureTicket, listSupportAssignees, addTicketAttachment, addTicketMessage, adjustCustomerBalance, createAdminTradingPackage, broadcastCustomerNotification, listAdminNotificationCampaigns, retryNotificationCampaign, withdrawNotificationCampaign, createAdminCustomer, createAdminAccount, listAdminAccounts, removeAdminAccount, updateAdminPermissions, resolveAdminPermissionSnapshot, createNotification, createRiskReport, createTicket, deleteAdminCustomer, deleteAdminCustomers, getCustomerTicket, getSupportTicketById, getAppSetting, getTradeSettlementPolicy, TradeTimingPolicyVersionConflictError, getTradeFeePolicy, getTradeAllocationControls, setTradeAllocationControls, listAdminTradingPackages, updateAdminTradingPackage, TradingPackageTermsVersionConflictError, getCustomerTradingEligibility, previewNextCustomerCompanySpotlight, getCustomerBalanceSummary, getCustomerFxRates, listCustomerWalletLedger, getCustomerWalletPreferences, getCustomerTimeZonePreference, updateCustomerTimeZonePreference, getCustomerPayoutEligibility, getCustomerWithdrawalLimits, getCustomerAuthenticatorStatus, startCustomerAuthenticatorEnrollment, confirmCustomerAuthenticatorEnrollment, generateCustomerAuthenticatorRecoveryCodes, startCustomerAuthenticatorRecoveryReplacement, startCustomerAuthenticatorReplacement, confirmCustomerAuthenticatorReplacement, createCustomerPayoutRequest, listCustomerPayoutRequests, cancelCustomerPayoutRequest, listAdminPayoutRequests, resolveCustomerPayoutRequest, getCustomerWithdrawalPinStatus, getCustomerWithdrawalPin, setCustomerWithdrawalPin, listCustomerWithdrawalPins, clearCustomerWithdrawalPin, manuallySettleTrade, listPendingSettlements, listTradeSettlementIntegrityIssues, listWalletLedgerReconciliation, markCustomerNotificationsRead,deleteCustomerNotification, updateCustomerWalletPreferences, getCustomerPersonalDetails, updateCustomerPersonalDetails, getTicketUploadPolicy, setTradeSettlementPolicy, getNotificationCategoryVisibility, getCustomerNotificationUnreadCount, listCustomerNotificationPage, setNotificationCategoryVisibility, getUserById, getUserForSessionRevocation, listAdminCustomers, listAdminAuditEvents, listAdminRecentLedgerActivity, listAllTickets, listBalances, listCurrencies, listCustomerOpportunities, listCustomerSessions, listCustomerTickets, listCustomerNotifications, listNotifications, listNotificationEventCursor, listOpenOffers, listOpportunityPackagePolicies, listPersistedOpportunityPackagePolicies, listRiskReports, listTicketAttachments, listTicketMessages, listTrades, setTicketStarred, listTicketNotes, addTicketNote, rateSupportTicket, listCannedResponses, saveCannedResponse, deleteCannedResponse, provisionSignupCredit, revokeCustomerSession, reopenSupportTicket, setAppSetting, updateCompanyCatalogueAdminState, updateAdminCustomer, updateCustomerControls, updateOpportunityPackagePolicies, upsertCustomerSession, upsertCurrency, listSettlementEvidence, submitSettlementEvidence, reviewSettlementEvidence } from "./db";
import { allocateStake, cancelStake, createStakeGoal, deleteStakeGoal, getStakeDashboard, joinStakeWaitlist, leaveStakeWaitlist, projectStake, setPositionMaturityAction, topUpStake } from "./stakeEarn";
import { createAdminStakeProduct, deleteAdminStakeProduct, getAdminStakeOverview, getStakeEarnSettings, listAdminStakeAudit, listAdminStakePositions, listAdminStakeProducts, listAdminStakeReferrals, listAdminStakeWaitlist, setAdminStakeProductStatus, updateAdminStakeProduct, updateStakeEarnSettings, STAKE_CATEGORIES, STAKE_FREQUENCIES, STAKE_RISK_LEVELS } from "./stakeEarnAdmin";
import { getTreasuryBondDashboard, purchaseTreasuryBond, quoteTreasuryBondPurchase } from "./treasuryBonds";
import { projectTreasuryBondProfit } from "./treasuryBondProvider";
import { createAdminTreasuryBondInstrument, deleteAdminTreasuryBondInstrument, listAdminTreasuryBondInstruments, setAdminTreasuryBondInstrumentEnabled, updateAdminTreasuryBondInstrument, TREASURY_INSTRUMENT_CATEGORIES } from "./treasuryBondInstruments";
import { getCooperateDeptDashboard, purchaseCooperateDeptCompany, quoteCooperateDeptPurchase } from "./cooperateDept";
import { createAdminCooperateDeptCompany, deleteAdminCooperateDeptCompany, listAdminCooperateDeptCompanies, setAdminCooperateDeptCompanyEnabled, updateAdminCooperateDeptCompany } from "./cooperateDeptCompanies";
import { getLitigationFundsDashboard, listLitigationOpenCases, purchaseLitigationFund, quoteLitigationFundPurchase, recordLitigationOutcome, settleLitigationCase } from "./litigationFunds";
import { createAdminLitigationBundle, createAdminLitigationDossier, deleteAdminLitigationBundle, deleteAdminLitigationDossier, listAdminLitigationBundles, listAdminLitigationDossiers, reachAdminLitigationMilestone, setAdminLitigationBundleEnabled, setAdminLitigationDossierEnabled, setAdminLitigationDossierStatus, updateAdminLitigationBundle, updateAdminLitigationDossier } from "./litigationFundDossiers";
import { getIpRoyaltiesDashboard, listIpRoyaltyOpenInstruments, purchaseIpRoyalty, quoteIpRoyaltyPurchase, recordIpRoyaltyDistribution, settleIpRoyaltyInstrument } from "./ipRoyalties";
import { createAdminIpRoyaltyDossier, createAdminIpRoyaltyPortfolio, deleteAdminIpRoyaltyDossier, deleteAdminIpRoyaltyPortfolio, listAdminIpRoyaltyDossiers, listAdminIpRoyaltyPortfolios, setAdminIpRoyaltyDossierEnabled, setAdminIpRoyaltyDossierStatus, setAdminIpRoyaltyPortfolioEnabled, updateAdminIpRoyaltyDossier, updateAdminIpRoyaltyPortfolio } from "./ipRoyaltiesDossiers";
import { getMusicRoyaltiesDashboard, listMusicOpenInstruments, purchaseMusicOpportunity, quoteMusicPurchase, recordMusicDistribution, settleMusicInstrument } from "./musicRoyalties";
import { createAdminMusicDossier, deleteAdminMusicDossier, listAdminMusicDossiers, reachAdminMusicMilestone, setAdminMusicDossierEnabled, setAdminMusicDossierStatus, updateAdminMusicDossier } from "./musicRoyaltyDossiers";
import { getAgroInvestmentDashboard, listAgroOpenInstruments, purchaseAgroOpportunity, quoteAgroPurchase, recordAgroDistribution, settleAgroInstrument } from "./agroInvestments";
import { createAdminAgroDossier, deleteAdminAgroDossier, listAdminAgroDossiers, reachAdminAgroMilestone, setAdminAgroDossierEnabled, setAdminAgroDossierStatus, updateAdminAgroDossier } from "./agroInvestmentDossiers";
import { getDeskEconomicsMap, listDeskEconomics, reassignDeskEconomics, reassignDeskEconomicsBulk, setDeskEconomicsBulkOverride, setDeskEconomicsOverride } from "./deskEconomics";
import { syncDeskEconomicsFromSource } from "./deskEconomicsSources";
import { getCarbonInvestmentDashboard, listCarbonOpenInstruments, purchaseCarbonOpportunity, quoteCarbonPurchase, recordCarbonDistribution, settleCarbonInstrument } from "./carbonCredits";
import { createAdminCarbonDossier, deleteAdminCarbonDossier, listAdminCarbonDossiers, reachAdminCarbonMilestone, setAdminCarbonDossierEnabled, setAdminCarbonDossierStatus, updateAdminCarbonDossier } from "./carbonCreditDossiers";
import { getGreenEnergyInvestmentDashboard, listGreenEnergyOpenInstruments, purchaseGreenEnergyOpportunity, quoteGreenEnergyPurchase, recordGreenEnergyDistribution, settleGreenEnergyInstrument } from "./greenEnergy";
import { createAdminGreenEnergyDossier, deleteAdminGreenEnergyDossier, listAdminGreenEnergyDossiers, reachAdminGreenEnergyMilestone, setAdminGreenEnergyDossierEnabled, setAdminGreenEnergyDossierStatus, updateAdminGreenEnergyDossier } from "./greenEnergyDossiers";
import { disburseLendingLoan, fundLendingLoan, getLendingDesk, getLendingLoanView, listLendingLoanBids, listLendingLoansForSettlement, placeLendingBid, quoteLendingFunding, raiseLendingBid, settleLendingLoan, withdrawLendingBid } from "./lending";
import { CATALOGUE_BULK_DESKS, setAdminCatalogueEnabledBulk, type CatalogueBulkDesk } from "./catalogueBulk";
import { getCustomerTender, getTenderDeskCoverage, getTenderDeskHead, getTenderDeskOverview, getTenderDeskPage, getTenderDeskSnapshot, TENDER_DESK_MAX_ROWS, TENDER_DESK_PAGE_ROWS } from "./modules/tender/customerDesk";
import { applyTenderBidCharge, declineTenderBid, getTenderBidContext, listTenderBidsForAdmin, placeTenderBid, recordTenderBidOutcome } from "./modules/tender/bidding";
import { correctTenderField, getTenderForAdmin, listTenderCorrectionFields, listTenderSourcesForAdmin, listTendersForAdmin, listTendersForAdminHead, revertTenderField, runTenderIngestNow, setTenderSourceEnabled, setTenderSourcesEnabledBulk } from "./modules/tender/admin";
import { clearTenderApiCredential, listTenderApiCredentialsForAdmin, saveTenderApiCredential, testTenderApiCredential } from "./modules/tender/credentials";
import { getTenderWizardReport, runTenderWizard, updateTenderWizardSettings } from "./modules/tender/autoWizard";
import { TENDER_BID_DOCUMENT_CATALOGUE, TENDER_BID_DOCUMENT_TYPES, addTenderBidDocument, listTenderBidDocumentsForCustomer } from "./modules/tender/bidDocuments";
import { extendTenderDeadlines, getTenderDeadlineReport, updateTenderDeadlineSettings } from "./modules/tender/deadlines";
import { clearProviderApiKey, listProviderApiKeysForAdmin, saveProviderApiKey } from "./_core/providerApiKeys";
import { createAdminLenderReserve, createAdminLendingLoan, deleteAdminLenderReserve, deleteAdminLendingLoan, listAdminLenderReserves, listAdminLendingLoans, meetAdminLendingCondition, seedExampleLendingDesk, setAdminLenderReserveEnabled, setAdminLendingConditions, setAdminLendingLoanEnabled, setAdminLendingLoanSchedule, setAdminLendingLoanStage, updateAdminLenderReserve, updateAdminLendingLoan } from "./lendingDossiers";
import {
  LENDING_CONDITION_STATUSES,
  LENDING_CONDITION_TYPES,
  LENDING_LOAN_TYPES,
  LENDING_OUTCOMES,
  LENDING_REPAYMENT_FREQUENCIES,
  LENDING_RISK_GRADES,
  LENDING_SECTORS,
  LENDING_STAGES,
  LENDING_TERRITORY_BANDS,
} from "@shared/lending-catalogue";
import { closeTransactionConsoleSession, listTransactionConsoleEvents, recordTransactionConsoleEvent, recordTransactionConsolePulse } from "./transactionConsole";
import { buildCustomerDeskHeads } from "./deskHeads";
import { getOpportunityLifecycleSummary, runOpportunityRetention, updatePopupLifecycle, updatePopupDeliveryStatus } from "./opportunityLifecycle";
import { confirmEmailVerification, requestEmailVerification } from "./emailAuth";
import { enqueueAdminMessage, getCustomerEmailPreferences, updateCustomerEmailPreferences, sendEmailTest, getDailyDigestSchedule } from "./emailQueue";
import { isEmailDeliveryConfigured } from "./email";
import { ensureCustomerControls } from "./db";
import { changeCustomerPassword } from "./db";
import { adminAuditEvents, adminCustomerDirectory, adminDashboard, adminDecision, adminOverride, adminQueue, getAdminKycSettings, getCenter, getCustomerCaptureConfig, getKycAccessConfig, getKycAdminConfig, getKycScreeningConfig, issueEmail, issuePhone, recordConsent, runScreening, startStage, submitAddress, submitDocument, submitLiveness, updateAdminKycSettings, updateKycCaptureConfig, updateKycProviderStrategies, updateKycRejectionReasons, updateKycRiskRules, updateKycScreeningConfig, updateKycStageConfig, updateKycWithdrawalLimits, verifyAuditChain, verifyEmail, verifyPhone } from "./kyc";
import { enforceKycRateLimit } from "./_core/customerKycRateLimit";
import { isEmailAdminConfigured, listEmailRecipients, publicEmailConfig, runDailyEmailReports, saveEmailConfig, sendAdminComposedEmail, sendCustomerBroadcast, testEmailConnection } from "./emailAdmin";
import { listWhatsAppRecipients, publicWhatsAppConfig, saveWhatsAppConfig, sendWhatsAppBroadcast, sendWhatsAppTest } from "./whatsappAdmin";
import * as mining from "./mining";
import * as miningAdmin from "./mining-admin";
import { normalizeAppearanceSettings } from "./appearance-settings";
import { ADMIN_BROADCAST_CATEGORIES } from "./modules/notification-events";
import { stripCustomerFeedInternalObjects } from "./modules/customer-feed-payload";
import { isValidSupportAttachmentStorageKey } from "./_core/attachmentPolicy";
import { invalidateUserSessions } from "./authSessions";
import { getLocalSessionFromRequest, createLocalSession, passwordHash, verifyPassword } from "./_core/localAuth";
import * as privacyService from "./privacy";
import * as publishingService from "./publishing";
import * as customerUiOverridesService from "./customerUiOverrides";
import * as customerUiStringsService from "./customerUiStrings";
import * as themeColorsService from "./themeColors";
import { getMarketTickerSnapshot } from "./marketTicker";
import * as themeColorHistoryService from "./themeColorHistory";
import * as customerDataService from "./customerData";
import * as editContentHistoryService from "./editContentHistory";
import type { ContentCollectionKey, SaveContentPageInput } from "@shared/publishing";
import { adminRestoreDevice, blockDevice, getDeviceOversightSummary, listBlockedDevicesForAdmin, listDeviceEvents, listDevicesForAdmin, listTrustedDevices, renameDevice } from "./trusted-devices";
import { localIdentityService } from "./_core/localIdentityService";
import { createHeartbeatJob, deleteHeartbeatJob, listHeartbeatJobs, updateHeartbeatJob } from "./_core/heartbeat";
import { getWorkerHealthSummary, requeueDeadQualificationJob } from "./_core/workerHealth";
import { getVisitorAnalyticsReport } from "./site-analytics";
import { getSignInActivityReport, getCustomerSignInActivity } from "./sign-in-activity";
import { getTradeGlobalControls, setTradeGlobalControl, TradeGlobalControlVersionConflictError } from "./db";
import { getPackageFeePolicies, getPackageFeeHistory, updatePackageFeePolicy } from "./db";
import { getDeliveryRetryPolicy, updateDeliveryRetryPolicy, DeliveryRetryPolicyVersionConflictError } from "./db";
import { closeOpportunityOffer } from "./db";
import { getWalletFundingPriority, setWalletFundingPriority, WalletFundingPriorityVersionConflictError } from "./db";
import { getOpportunityDeliveryScheduleStatus, getOpportunityGenerationControl, getOpportunityGenerationMonitor, listOpportunityGenerationTemplates, OpportunityGenerationControlVersionConflictError, saveOpportunityGenerationTemplate, setOpportunityGenerationControl, startOpportunityDeliveryWizard } from "./db";
import { getSystemDiagnosticsReport } from "./_core/systemDiagnostics";
import { getApiHealthReport, probeApiProvider } from "./_core/apiHealth";
import { getResourceReport } from "./_core/resourceReport";
import { clearIncidents, deleteIncident, getIncidentReport, listIncidents, purgeIncidentLog } from "./incident-log";
import { exportOpportunityDeliveryRecords, getOpportunityDeliveryCustomer, getOpportunityDeliveryDetails, getOpportunityDeliveryQueueDiagnostics, listOpportunityDeliveryRecords, searchOpportunityDeliveryCustomers } from "./opportunityDeliveryDiagnostics";
import { createAdminApiKey, getAdminApiOverview, listAdminApiCustomerOptions, listAdminApiKeys, listAdminApiRequests, listAdminApiWebhookDeliveries, revokeAdminApiKey, updateAdminApiKey } from "./customer-api/admin";
import { getCustomerApiSettings, updateCustomerApiSettings, ApiAccessPolicyError } from "./customer-api/settings";
import { ApiKeyError } from "./customer-api/keys";
import { getCustomerBankDepositInstructions, listCustomerDepositReferences, regenerateDepositReference, listDepositReferenceHistory, createCustomerBankDeposit, listCustomerBankDeposits, cancelCustomerBankDeposit, attachCustomerDepositProof, removeCustomerDepositProof, reportDepositDiscrepancy, listDepositEvents, getAdminBankDepositSettings, saveBankDepositSettings, saveBankDepositSlaHours, saveBankDepositPolicy, listAdminBankDeposits, resolveCustomerBankDeposit, resolveDepositDispute, getBankDepositAnalytics } from "./bankDeposits";
// Crypto deposits (BTC / ETH / USDT). Watch-only: the platform can derive a
// customer's permanent address but can never spend. Nothing auto-credits — an
// administrator credits each detected payment manually, and sweeping is done
// offline outside this program.
import { listCustomerCryptoDepositAddresses, getCryptoDepositSettings, listCustomerCryptoDeposits, listAdminCryptoDeposits, listCryptoDepositEvents, saveCryptoDepositSettings, recordCryptoDepositAsAdmin, creditCryptoDeposit, dismissCryptoDeposit, getCryptoDepositAnalytics } from "./cryptoDeposits";
import { getCryptoDepositWatcherStatus } from "./cryptoDepositsWatcher";
// Linked external wallets (customer-owned). Read-only references to accounts a
// customer controls: linking never grants the platform or an administrator any
// custody, and there is no route that moves money out of a linked wallet.
import { getExternalWalletSettings, saveExternalWalletSettings, listCustomerExternalWallets, linkExternalWallet, updateExternalWalletLabel, removeExternalWallet, listExternalWalletEvents, listAdminExternalWallets, reviewExternalWallet, getExternalWalletAnalytics } from "./externalWallets";

/** Map customer-API domain validation failures onto a 400 for the admin console. */
async function runApiAccessAction<T>(action: () => Promise<T>): Promise<T> {
  try {
    return await action();
  } catch (error) {
    if (error instanceof ApiKeyError || error instanceof ApiAccessPolicyError) {
      throw new TRPCError({ code: "BAD_REQUEST", message: error.message });
    }
    throw error;
  }
}


const opportunityDeliveryFiltersSchema = z.object({
  customerName: z.string().trim().min(2).max(100).optional(),
  customerId: z.number().int().positive().max(2_147_483_647).optional(),
  opportunityId: z.number().int().positive().max(2_147_483_647).optional(),
  packageName: z.string().trim().min(1).max(80).optional(),
  companyName: z.string().trim().min(1).max(120).optional(),
  status: z.enum(["queued","in_progress","retry_wait","delivered","received","rendered","failed","dismissed","expired","generated","cancelled","queue_record_unavailable","unknown"]).optional(),
  from: z.string().datetime({ offset: true }).optional(),
  to: z.string().datetime({ offset: true }).optional(),
  failedOnly: z.boolean().optional(),
  failureAnalysisOnly: z.boolean().optional(),
  expiredOnly: z.boolean().optional(),
  queuedOnly: z.boolean().optional(),
  stalledOnly: z.boolean().optional(),
  minRetries: z.number().int().min(0).max(20).optional(),
}).strict().superRefine((value, context) => {
  if (value.from && value.to && Date.parse(value.from) > Date.parse(value.to)) {
    context.addIssue({ code: "custom", message: "Start date must not be after end date.", path: ["from"] });
  }
});

// "Clear Trade" maintenance tool. Balances, the ledger and customer data are
// never in scope; only the four record groups below can be cleared.
const tradeRecordClearCategoriesSchema = z.object({
  tradeHistory: z.boolean(),
  opportunityRecords: z.boolean(),
  customerNotifications: z.boolean(),
  notificationCampaigns: z.boolean(),
}).strict();
const tradeRecordClearPreviewSchema = z.object({
  from: z.string().datetime({ offset: true }).nullable().optional(),
  to: z.string().datetime({ offset: true }).nullable().optional(),
  categories: tradeRecordClearCategoriesSchema,
  userId: z.number().int().positive().nullable().optional(),
}).strict()
  .refine(value => Object.values(value.categories).some(Boolean), { message: "Select at least one record group to clear." })
  .refine(value => !value.from || !value.to || Date.parse(value.from) <= Date.parse(value.to), { message: "Start of the clear window must not be after the end." });
const tradeRecordClearInputSchema = z.object({
  from: z.string().datetime({ offset: true }).nullable().optional(),
  to: z.string().datetime({ offset: true }).nullable().optional(),
  categories: tradeRecordClearCategoriesSchema,
  userId: z.number().int().positive().nullable().optional(),
  operationId: z.string().uuid(),
}).strict()
  .refine(value => Object.values(value.categories).some(Boolean), { message: "Select at least one record group to clear." })
  .refine(value => !value.from || !value.to || Date.parse(value.from) <= Date.parse(value.to), { message: "Start of the clear window must not be after the end." });

// Administrator-authored treasury-bond instruments. Country, rate, tenor and
// minimum are all administrator-supplied and validated server-side; the flag is
// derived from the country code, never typed.
const treasuryInstrumentFieldsSchema = {
  name: z.string().trim().min(3).max(120),
  issuer: z.string().trim().min(2).max(120),
  countryCode: z.string().trim().length(2).regex(/^[A-Za-z]{2}$/),
  category: z.enum(TREASURY_INSTRUMENT_CATEGORIES),
  tenorYears: z.number().gt(0).max(60),
  tenorLabel: z.string().trim().max(40).optional(),
  couponRatePct: z.number().min(0).max(100),
  couponFrequency: z.string().trim().max(32).optional(),
  nativeCurrency: z.string().trim().max(12).optional(),
  minInvestmentMinor: z.number().int().min(100).max(100_000_000),
  creditQuality: z.string().trim().max(48).optional(),
  riskLabel: z.string().trim().max(80).optional(),
  paymentMethod: z.string().trim().max(64).optional(),
  summary: z.string().trim().max(2000).optional(),
  highlights: z.array(z.string().trim().min(1).max(160)).max(8).optional(),
  reason: z.string().trim().max(500).optional(),
};
const createTreasuryInstrumentSchema = z.object(treasuryInstrumentFieldsSchema);
const updateTreasuryInstrumentSchema = z.object({ instrumentId: z.string().trim().min(2).max(80), ...treasuryInstrumentFieldsSchema });

// Administrator-published Stake & Earn products. These rows are the exact
// catalogue the customer portal sells from, so a published product is instantly
// purchasable. Rates are integer basis points; money is integer minor units.
const stakeProductFieldsSchema = {
  name: z.string().trim().min(3).max(160),
  category: z.enum(STAKE_CATEGORIES),
  asset: z.string().trim().min(2).max(12).regex(/^[A-Za-z0-9]{2,12}$/),
  annualRateBps: z.number().int().min(0).max(100_000),
  durationDays: z.number().int().min(1).max(3650),
  minMinor: z.number().int().min(100).max(Number.MAX_SAFE_INTEGER),
  maxMinor: z.number().int().min(100).max(Number.MAX_SAFE_INTEGER),
  rewardFrequency: z.enum(STAKE_FREQUENCIES),
  lockDays: z.number().int().min(0).max(3650),
  riskLevel: z.enum(STAKE_RISK_LEVELS),
  supportsCompounding: z.boolean().optional(),
  capacityMinor: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).optional(),
  status: z.enum(["AVAILABLE", "PAUSED"]).optional(),
  reason: z.string().trim().max(500).optional(),
};
const createStakeProductSchema = z.object(stakeProductFieldsSchema);
const updateStakeProductSchema = z.object({ productId: z.number().int().positive(), ...stakeProductFieldsSchema });
const stakeSettingsInputSchema = z.object({
  enabled: z.boolean().optional(),
  defaultCompounding: z.boolean().optional(),
  autoCompoundEligible: z.boolean().optional(),
  maxActivePositionsPerCustomer: z.number().int().min(1).max(1000).optional(),
  minAllocationMinor: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).optional(),
  announcement: z.string().trim().max(400).optional(),
  earlyExitPenaltyBps: z.number().int().min(0).max(10_000).optional(),
  boostRateBps: z.number().int().min(0).max(100_000).optional(),
  boostDurationDays: z.number().int().min(0).max(3650).optional(),
  boostEndsAt: z.string().trim().max(40).optional(),
  referralCommissionBps: z.number().int().min(0).max(10_000).optional(),
  referralProgramEnabled: z.boolean().optional(),
  gracePeriodDays: z.number().int().min(0).max(365).optional(),
  featuredProductIds: z.array(z.number().int().positive()).max(12).optional(),
  lockBonusBps: z.number().int().min(0).max(100_000).optional(),
  lockBonusMinDays: z.number().int().min(0).max(3650).optional(),
  volumeTiers: z.array(z.object({ minMinor: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER), bonusBps: z.number().int().min(0).max(100_000) })).max(20).optional(),
  topUpEnabled: z.boolean().optional(),
  goalsEnabled: z.boolean().optional(),
  achievementsEnabled: z.boolean().optional(),
  maturityDefaultAction: z.enum(["SETTLE", "ROLLOVER"]).optional(),
}).strict();

// Administrator-authored Cooperate Dept companies. Every displayed field is
// administrator-supplied and validated server-side; the country flag is derived
// from the country code, never typed.
const cooperateDeptCompanyFieldsSchema = {
  name: z.string().trim().min(3).max(160),
  legalName: z.string().trim().max(200).optional(),
  countryCode: z.string().trim().length(2).regex(/^[A-Za-z]{2}$/),
  city: z.string().trim().max(80).optional(),
  state: z.string().trim().max(80).optional(),
  region: z.string().trim().max(80).optional(),
  foundedYear: z.number().int().min(1500).max(2100).nullable().optional(),
  foundedMonth: z.number().int().min(1).max(12).nullable().optional(),
  founders: z.array(z.string().trim().min(1).max(120)).max(6).optional(),
  keyPeople: z.array(z.string().trim().min(1).max(120)).max(6).optional(),
  companyType: z.string().trim().min(2).max(80),
  sectors: z.array(z.string().trim().min(1).max(80)).max(8).optional(),
  regulator: z.string().trim().max(160).optional(),
  problem: z.string().trim().min(8).max(2000),
  staffCount: z.number().int().min(0).max(5_000_000).nullable().optional(),
  staffRange: z.string().trim().max(80).optional(),
  financialStatus: z.string().trim().min(2).max(120),
  netWorthNote: z.string().trim().max(1000).optional(),
  regulatorStatus: z.string().trim().max(120).optional(),
  status: z.enum(["INSOLVENT", "WINDING_UP", "DISTRESSED", "DISSOLVED", "SEEKING_ACQUIRER", "STARTUP"]),
  severity: z.enum(["CRITICAL", "HIGH", "ELEVATED", "WATCH"]),
  countdownLabel: z.string().trim().max(120).optional(),
  countdownDate: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  countdownDirection: z.enum(["until", "since"]).optional(),
  ownershipOpportunity: z.string().trim().min(3).max(160),
  capitalAskMinor: z.number().int().min(0).max(100_000_000_000).nullable().optional(),
  sourceUrl: z.string().trim().url().max(300).optional(),
  summary: z.string().trim().max(2000).optional(),
  highlights: z.array(z.string().trim().min(1).max(160)).max(8).optional(),
  registrationNumber: z.string().trim().max(40).optional(),
  lei: z.string().trim().max(24).optional(),
  ticker: z.string().trim().max(12).optional(),
  cik: z.string().trim().max(12).optional(),
  reason: z.string().trim().max(500).optional(),
};
const createCooperateDeptCompanySchema = z.object(cooperateDeptCompanyFieldsSchema);
const updateCooperateDeptCompanySchema = z.object({ companyId: z.string().trim().min(2).max(80), ...cooperateDeptCompanyFieldsSchema });

// Administrator-authored Litigation Funds dossiers and bundles. Every displayed
// economics field is administrator-supplied and validated server-side; evidence
// must be cited. Scenarios, when present, must be complete and sum to 100%.
const litigationScenarioSchema = z.object({
  outcome: z.enum(["SETTLE", "WIN", "LOSE"]),
  label: z.string().trim().max(80).optional(),
  probabilityBps: z.number().int().min(0).max(10000),
  grossRecoveryMinor: z.number().int().min(0).max(100_000_000_000),
  durationMonths: z.number().int().min(0).max(600),
  funderMultipleBps: z.number().int().min(0).max(1_000_000),
});
const litigationMilestoneSchema = z.object({
  stage: z.enum(["FILED", "DISCOVERY", "MEDIATION", "TRIAL", "JUDGMENT", "ENFORCEMENT", "DISTRIBUTION"]),
  label: z.string().trim().min(1).max(60),
  releaseBps: z.number().int().min(0).max(10000),
  status: z.enum(["PENDING", "REACHED"]),
  reachedAt: z.string().trim().max(40).nullable(),
});
const litigationDossierFieldsSchema = {
  caseName: z.string().trim().min(3).max(200),
  claimant: z.string().trim().min(2).max(160),
  defendant: z.string().trim().min(2).max(160),
  claimType: z.string().trim().min(2).max(120),
  countryCode: z.string().trim().length(2).regex(/^[A-Za-z]{2}$/),
  court: z.string().trim().min(2).max(160),
  counsel: z.string().trim().max(160).optional(),
  caseClass: z.enum(["COMMERCIAL_CONTRACT", "SECURITIES", "ANTITRUST_COMPETITION", "IP_PATENT", "PRODUCT_LIABILITY", "FRAUD_RESTITUTION", "REGULATORY_ENFORCEMENT", "INSOLVENCY", "OTHER_CIVIL"]).nullable().optional(),
  causeOfAction: z.string().trim().max(160).optional(),
  caseNumber: z.string().trim().max(80).optional(),
  filedAt: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  courtDetail: z.string().trim().max(160).optional(),
  claimValueBand: z.enum(["UNDER_1M", "1M_10M", "10M_100M", "OVER_100M"]).nullable().optional(),
  meritGrade: z.enum(["A", "B", "C", "D", "E"]).nullable().optional(),
  riskGrade: z.enum(["PRIME", "BALANCED", "SPECULATIVE", "HIGH_RISK"]).nullable().optional(),
  estimatedDamagesMinor: z.number().int().min(0).max(100_000_000_000).nullable().optional(),
  capitalAtRiskMinor: z.number().int().min(0).max(100_000_000_000).nullable().optional(),
  expectedMultipleBps: z.number().int().min(0).max(1_000_000).nullable().optional(),
  expectedDurationMonths: z.number().int().min(0).max(600).nullable().optional(),
  fundingAskMinor: z.number().int().min(0).max(100_000_000_000).nullable().optional(),
  fundingDeadline: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  stage: z.enum(["FILED", "DISCOVERY", "MEDIATION", "TRIAL", "JUDGMENT", "ENFORCEMENT", "DISTRIBUTION"]),
  status: z.enum(["FUNDING", "ESCROW", "ACTIVE", "RESOLVED", "WITHDRAWN"]),
  problem: z.string().trim().min(8).max(2000),
  highlights: z.array(z.string().trim().min(1).max(160)).max(8).optional(),
  scenarios: z.array(litigationScenarioSchema).max(3).optional(),
  milestones: z.array(litigationMilestoneSchema).max(10).optional(),
  bundleId: z.string().trim().max(80).optional(),
  source: z.string().trim().max(160).optional(),
  sourceUrl: z.string().trim().url().max(300).optional(),
  asOf: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  reason: z.string().trim().max(500).optional(),
};
const createLitigationDossierSchema = z.object(litigationDossierFieldsSchema);
const updateLitigationDossierSchema = z.object({ dossierId: z.string().trim().min(2).max(80), ...litigationDossierFieldsSchema });
const litigationBundleFieldsSchema = {
  name: z.string().trim().min(3).max(160),
  claimType: z.string().trim().min(2).max(120),
  jurisdiction: z.string().trim().min(2).max(120),
  riskGrade: z.enum(["PRIME", "BALANCED", "SPECULATIVE", "HIGH_RISK"]),
  targetMinor: z.number().int().min(1).max(100_000_000_000),
  unitPriceMinor: z.number().int().min(1).max(100_000_000_000),
  unitCount: z.number().int().min(1).max(1_000_000),
  caseIds: z.array(z.string().trim().min(1).max(80)).max(50).optional(),
  allocationBpsByCase: z.record(z.string(), z.number().int().min(0).max(10000)).optional(),
  expectedMultipleBps: z.number().int().min(0).max(1_000_000),
  expectedDurationMonths: z.number().int().min(0).max(600).nullable().optional(),
  summary: z.string().trim().max(2000).optional(),
  source: z.string().trim().max(160).optional(),
  asOf: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  reason: z.string().trim().max(500).optional(),
};
const createLitigationBundleSchema = z.object(litigationBundleFieldsSchema);
const updateLitigationBundleSchema = z.object({ bundleId: z.string().trim().min(2).max(80), ...litigationBundleFieldsSchema });

// Administrator-authored IP Royalties dossiers and portfolios. Public IP
// registers publish no royalty economics, so every displayed number is
// administrator-supplied, validated server-side and cited. Payment-history and
// distribution scenarios, when present, must be complete; scenarios must sum to 100%.
const ipRoyaltyScenarioSchema = z.object({
  label: z.string().trim().min(1).max(60),
  probabilityBps: z.number().int().min(0).max(10000),
  expectedAnnualDistributionMinor: z.number().int().min(0).max(100_000_000_000),
  durationMonths: z.number().int().min(0).max(600),
  funderMultipleBps: z.number().int().min(0).max(100_000),
});
const ipRoyaltyPaymentHistorySchema = z.object({
  onTimeBps: z.number().int().min(0).max(10000),
  averageCollectionDays: z.number().int().min(0).max(3650),
  periodsObserved: z.number().int().min(0).max(10000),
});
const ipRoyaltyDossierFieldsSchema = {
  rightName: z.string().trim().min(3).max(200),
  rightType: z.enum(["PATENT", "TRADEMARK", "BRAND", "COPYRIGHT", "SOFTWARE", "FILM_TV", "CHARACTER", "IMAGE_LIKENESS", "FRANCHISE", "KNOW_HOW", "DESIGN"]),
  licensor: z.string().trim().min(2).max(160),
  licenseeSummary: z.string().trim().max(200).optional(),
  assetClass: z.string().trim().max(120).optional(),
  countryCode: z.string().trim().length(2).regex(/^[A-Za-z]{2}$/),
  jurisdiction: z.string().trim().max(120).optional(),
  royaltyBasis: z.enum(["PERCENT_OF_NET_SALES", "PER_UNIT", "FIXED_FEE", "REVENUE_SHARE"]),
  royaltyRateBps: z.number().int().min(0).max(10000).nullable().optional(),
  perUnitMinor: z.number().int().min(0).max(100_000_000_000).nullable().optional(),
  cadence: z.enum(["MONTHLY", "QUARTERLY", "SEMI_ANNUAL", "ANNUAL"]),
  termMonths: z.number().int().min(0).max(600).nullable().optional(),
  minimumGuaranteeMinor: z.number().int().min(0).max(100_000_000_000).nullable().optional(),
  licenseeCount: z.number().int().min(0).max(100_000).nullable().optional(),
  topLicenseeConcentrationBps: z.number().int().min(0).max(10000).nullable().optional(),
  paymentHistory: ipRoyaltyPaymentHistorySchema.nullable().optional(),
  riskGrade: z.enum(["PRIME", "BALANCED", "SPECULATIVE", "HIGH_RISK"]).nullable().optional(),
  capitalAtRiskMinor: z.number().int().min(0).max(100_000_000_000).nullable().optional(),
  expectedAnnualDistributionMinor: z.number().int().min(0).max(100_000_000_000).nullable().optional(),
  expectedMultipleBps: z.number().int().min(0).max(100_000).nullable().optional(),
  expectedDurationMonths: z.number().int().min(0).max(600).nullable().optional(),
  fundingAskMinor: z.number().int().min(0).max(100_000_000_000).nullable().optional(),
  fundingDeadline: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  status: z.enum(["FUNDING", "ACTIVE", "DISTRIBUTING", "COMPLETED", "WITHDRAWN"]).optional(),
  problem: z.string().trim().min(8).max(4000),
  highlights: z.array(z.string().trim().min(1).max(300)).max(12).optional(),
  scenarios: z.array(ipRoyaltyScenarioSchema).max(4).optional(),
  source: z.string().trim().max(160).optional(),
  sourceUrl: z.string().trim().url().max(300).optional(),
  asOf: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/),
  reason: z.string().trim().max(500).optional(),
};
const createIpRoyaltyDossierSchema = z.object(ipRoyaltyDossierFieldsSchema);
const updateIpRoyaltyDossierSchema = z.object({ dossierId: z.string().trim().min(2).max(80), ...ipRoyaltyDossierFieldsSchema });
const ipRoyaltyPortfolioFieldsSchema = {
  name: z.string().trim().min(3).max(160),
  rightType: z.enum(["PATENT", "TRADEMARK", "BRAND", "COPYRIGHT", "SOFTWARE", "FILM_TV", "CHARACTER", "IMAGE_LIKENESS", "FRANCHISE", "KNOW_HOW", "DESIGN"]),
  jurisdiction: z.string().trim().min(2).max(120),
  riskGrade: z.enum(["PRIME", "BALANCED", "SPECULATIVE", "HIGH_RISK"]),
  targetMinor: z.number().int().min(1).max(100_000_000_000),
  unitPriceMinor: z.number().int().min(1).max(100_000_000_000),
  unitCount: z.number().int().min(1).max(1_000_000),
  rightIds: z.array(z.string().trim().min(1).max(80)).min(1).max(50),
  allocationBpsByRight: z.record(z.string(), z.number().int().min(0).max(10000)).optional(),
  expectedMultipleBps: z.number().int().min(0).max(100_000),
  expectedDurationMonths: z.number().int().min(0).max(600).nullable().optional(),
  expectedAnnualDistributionMinor: z.number().int().min(0).max(100_000_000_000).nullable().optional(),
  summary: z.string().trim().max(2000).optional(),
  source: z.string().trim().max(160).optional(),
  sourceUrl: z.string().trim().url().max(300).optional(),
  asOf: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/),
  reason: z.string().trim().max(500).optional(),
};
const createIpRoyaltyPortfolioSchema = z.object(ipRoyaltyPortfolioFieldsSchema);
const updateIpRoyaltyPortfolioSchema = z.object({ portfolioId: z.string().trim().min(2).max(80), ...ipRoyaltyPortfolioFieldsSchema });

// Administrator-authored Music Royalties dossiers. Music-only: every displayed
// economics field is administrator-supplied and validated server-side, evidence
// must be cited, and the three modelled outcomes (HIT / RECOUP / WRITE_OFF),
// when present, must be complete and sum to 100%.
const musicScenarioSchema = z.object({
  outcome: z.enum(["HIT", "RECOUP", "WRITE_OFF"]),
  label: z.string().trim().max(80).optional(),
  probabilityBps: z.number().int().min(0).max(10000),
  grossRevenueMinor: z.number().int().min(0).max(100_000_000_000),
  durationMonths: z.number().int().min(0).max(600),
  funderMultipleBps: z.number().int().min(0).max(1_000_000),
});
const musicMilestoneSchema = z.object({
  stage: z.enum(["ANNOUNCED", "FUNDING", "IN_PRODUCTION", "RELEASED", "TOURING", "PAYING", "CLOSED"]),
  label: z.string().trim().min(1).max(60),
  releaseBps: z.number().int().min(0).max(10000),
  status: z.enum(["PENDING", "REACHED"]),
  reachedAt: z.string().trim().max(40).nullable(),
});
const musicDossierFieldsSchema = {
  title: z.string().trim().min(3).max(200),
  artist: z.string().trim().min(2).max(160),
  musicType: z.enum(["SHOW_CONCERT", "FESTIVAL", "TOUR", "NEW_ARTIST", "NEW_ALBUM", "ENDORSEMENT_DEAL", "BRAND_LABEL", "MASTER_RIGHTS", "PUBLISHING_CATALOGUE", "SYNC_LICENSING", "MERCHANDISE", "MUSIC_VIDEO", "CATALOGUE_ACQUISITION", "ROYALTY_STREAM"]),
  genre: z.enum(["POP", "HIP_HOP", "ROCK", "ELECTRONIC", "R_AND_B", "COUNTRY", "JAZZ", "CLASSICAL", "LATIN", "AFROBEATS", "GOSPEL", "INDIE", "OTHER"]),
  countryCode: z.string().trim().length(2).regex(/^[A-Za-z]{2}$/),
  territory: z.string().trim().max(120).nullable().optional(),
  territoryBand: z.enum(["LOCAL", "REGIONAL", "NATIONAL", "GLOBAL"]).nullable().optional(),
  label: z.string().trim().max(160).nullable().optional(),
  description: z.string().trim().min(8).max(2000),
  dealType: z.string().trim().max(120).nullable().optional(),
  revenueSharesBps: z.number().int().min(0).max(10000).nullable().optional(),
  expectedMultipleBps: z.number().int().min(0).max(1_000_000).nullable().optional(),
  expectedDurationMonths: z.number().int().min(0).max(600).nullable().optional(),
  projectedRevenueMinor: z.number().int().min(0).max(100_000_000_000).nullable().optional(),
  capitalAtRiskMinor: z.number().int().min(0).max(100_000_000_000).nullable().optional(),
  fundingAskMinor: z.number().int().min(0).max(100_000_000_000).nullable().optional(),
  minimumInvestmentMinor: z.number().int().min(0).max(100_000_000_000).nullable().optional(),
  unitPriceMinor: z.number().int().min(0).max(100_000_000_000).nullable().optional(),
  eventDate: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  fundingDeadline: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  stage: z.enum(["ANNOUNCED", "FUNDING", "IN_PRODUCTION", "RELEASED", "TOURING", "PAYING", "CLOSED"]),
  status: z.enum(["FUNDING", "ESCROW", "IN_PRODUCTION", "ACTIVE", "PAYING", "COMPLETED", "WITHDRAWN"]),
  riskGrade: z.enum(["PRIME", "BALANCED", "SPECULATIVE", "HIGH_RISK"]).nullable().optional(),
  highlights: z.array(z.string().trim().min(1).max(200)).max(12).nullable().optional(),
  scenarios: z.array(musicScenarioSchema).max(3).nullable().optional(),
  milestones: z.array(musicMilestoneSchema).max(10).nullable().optional(),
  source: z.string().trim().max(160).nullable().optional(),
  sourceUrl: z.string().trim().url().max(300).nullable().optional(),
  asOf: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  reason: z.string().trim().max(500).nullable().optional(),
};
const createMusicDossierSchema = z.object(musicDossierFieldsSchema);
const updateMusicDossierSchema = z.object({ dossierId: z.string().trim().min(2).max(80), ...musicDossierFieldsSchema });

// Administrator-authored Agro Investment dossiers. Agriculture-only: every
// displayed economics field is administrator-supplied and validated server-side,
// evidence must be cited, and the three modelled outcomes (STRONG_SEASON /
// ON_PLAN / WRITE_OFF), when present, must be complete and sum to 100%.
const agroScenarioSchema = z.object({
  outcome: z.enum(["STRONG_SEASON", "ON_PLAN", "WRITE_OFF"]),
  label: z.string().trim().max(80).optional(),
  probabilityBps: z.number().int().min(0).max(10000),
  grossRevenueMinor: z.number().int().min(0).max(100_000_000_000),
  durationMonths: z.number().int().min(0).max(600),
  funderMultipleBps: z.number().int().min(0).max(1_000_000),
});
const agroMilestoneSchema = z.object({
  stage: z.enum(["PLANNED", "FUNDING", "IN_PRODUCTION", "HARVESTING", "OFF_TAKE", "PAYING", "CLOSED"]),
  label: z.string().trim().min(1).max(60),
  releaseBps: z.number().int().min(0).max(10000),
  status: z.enum(["PENDING", "REACHED"]),
  reachedAt: z.string().trim().max(40).nullable(),
});
const agroDossierFieldsSchema = {
  title: z.string().trim().min(3).max(200),
  operator: z.string().trim().min(2).max(160),
  agroType: z.enum(["ROW_CROP", "ORCHARD_VINEYARD", "LIVESTOCK", "DAIRY", "POULTRY", "AQUACULTURE", "GREENHOUSE", "FARMLAND", "IRRIGATION_WATER", "FARM_MACHINERY", "STORAGE_LOGISTICS", "AGRI_INPUTS", "AGRITECH", "AGRI_PROCESSING"]),
  sector: z.enum(["GRAINS", "OILSEEDS", "PULSES", "VEGETABLES", "FRUIT_NUTS", "VITICULTURE", "SUGAR", "BEVERAGE_CROPS", "FIBRE", "LIVESTOCK", "DAIRY", "POULTRY", "AQUACULTURE", "FLORICULTURE", "OTHER"]),
  countryCode: z.string().trim().length(2).regex(/^[A-Za-z]{2}$/),
  territory: z.string().trim().max(120).nullable().optional(),
  territoryBand: z.enum(["LOCAL", "REGIONAL", "NATIONAL", "GLOBAL"]).nullable().optional(),
  offtaker: z.string().trim().max(160).nullable().optional(),
  description: z.string().trim().min(8).max(2000),
  dealType: z.string().trim().max(120).nullable().optional(),
  revenueSharesBps: z.number().int().min(0).max(10000).nullable().optional(),
  expectedMultipleBps: z.number().int().min(0).max(1_000_000).nullable().optional(),
  expectedDurationMonths: z.number().int().min(0).max(600).nullable().optional(),
  projectedRevenueMinor: z.number().int().min(0).max(100_000_000_000).nullable().optional(),
  capitalAtRiskMinor: z.number().int().min(0).max(100_000_000_000).nullable().optional(),
  fundingAskMinor: z.number().int().min(0).max(100_000_000_000).nullable().optional(),
  minimumInvestmentMinor: z.number().int().min(0).max(100_000_000_000).nullable().optional(),
  unitPriceMinor: z.number().int().min(0).max(100_000_000_000).nullable().optional(),
  eventDate: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  fundingDeadline: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  stage: z.enum(["PLANNED", "FUNDING", "IN_PRODUCTION", "HARVESTING", "OFF_TAKE", "PAYING", "CLOSED"]),
  status: z.enum(["FUNDING", "ESCROW", "IN_PRODUCTION", "ACTIVE", "PAYING", "COMPLETED", "WITHDRAWN"]),
  riskGrade: z.enum(["PRIME", "BALANCED", "SPECULATIVE", "HIGH_RISK"]).nullable().optional(),
  highlights: z.array(z.string().trim().min(1).max(200)).max(12).nullable().optional(),
  scenarios: z.array(agroScenarioSchema).max(3).nullable().optional(),
  milestones: z.array(agroMilestoneSchema).max(10).nullable().optional(),
  source: z.string().trim().max(160).nullable().optional(),
  sourceUrl: z.string().trim().url().max(300).nullable().optional(),
  asOf: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  reason: z.string().trim().max(500).nullable().optional(),
};
const createAgroDossierSchema = z.object(agroDossierFieldsSchema);
const updateAgroDossierSchema = z.object({ dossierId: z.string().trim().min(2).max(80), ...agroDossierFieldsSchema });

// Administrator overrides for a desk opportunity's auto-assigned economics. The
// desk is assigned deterministic values by default; every field here is optional
// so an administrator can patch a single value from the admin portal. The zod
// ranges are deliberately loose at the edges and the shared ECONOMICS_BOUNDS
// validator is the single source of truth (it throws a readable reason for any
// out-of-band value, including non-integer or unsupported currency).
const DESK_KEY_VALUES = ["treasury", "litigation", "agro", "ipRoyalty", "music", "cooperate", "carbon", "greenEnergy", "lending"] as const;
const deskKeySchema = z.enum(DESK_KEY_VALUES);
const deskEconomicsOverrideSchema = {
  currency: z.string().trim().min(3).max(8).optional(),
  ticketMinMinor: z.number().int().min(1).max(100_000_000).optional(),
  fundingTargetMinor: z.number().int().min(1).max(1_000_000_000_000).optional(),
  profitBps: z.number().int().min(2_500).max(3_800).optional(),
  termDays: z.number().int().min(30).max(365).optional(),
  platformFeeBps: z.number().int().min(700).max(1_000).optional(),
  settlementDelayDays: z.number().int().min(0).max(365).nullable().optional(),
  closeDate: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  maturityDate: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
};

// Administrator-authored Carbon Credit dossiers. Carbon-only: every displayed
// economics field is administrator-supplied and validated server-side, evidence
// must be cited, and the three modelled outcomes (HIGH_ISSUANCE / ON_PLAN /
// WRITE_OFF), when present, must be complete and sum to 100%.
const carbonScenarioSchema = z.object({
  outcome: z.enum(["HIGH_ISSUANCE", "ON_PLAN", "WRITE_OFF"]),
  label: z.string().trim().max(80).optional(),
  probabilityBps: z.number().int().min(0).max(10000),
  grossRevenueMinor: z.number().int().min(0).max(100_000_000_000),
  durationMonths: z.number().int().min(0).max(600),
  funderMultipleBps: z.number().int().min(0).max(1_000_000),
});
const carbonMilestoneSchema = z.object({
  stage: z.enum(["PLANNED", "FUNDING", "DEVELOPMENT", "VALIDATION", "ISSUANCE", "RETIRING", "CLOSED"]),
  label: z.string().trim().min(1).max(60),
  releaseBps: z.number().int().min(0).max(10000),
  status: z.enum(["PENDING", "REACHED"]),
  reachedAt: z.string().trim().max(40).nullable(),
});
const carbonDossierFieldsSchema = {
  title: z.string().trim().min(3).max(200),
  operator: z.string().trim().min(2).max(160),
  creditType: z.enum(["REFORESTATION", "FOREST_CONSERVATION", "SOIL_CARBON", "BLUE_CARBON", "COOKSTOVES", "BIOCHAR", "DIRECT_AIR_CAPTURE", "BECCS", "ENHANCED_WEATHERING", "OCEAN_ALKALINITY", "RENEWABLE_ENERGY", "METHANE_CAPTURE", "WASTE_MANAGEMENT", "INDUSTRIAL_EFFICIENCY"]),
  sector: z.enum(["FORESTRY", "AGRICULTURE", "ENERGY", "WASTE", "INDUSTRIAL", "OCEAN", "GEOLOGICAL", "OTHER"]),
  standard: z.enum(["VERRA_VCS", "GOLD_STANDARD", "CDM", "ACR", "CAR", "PLAN_VIVO", "PURO_EARTH", "OTHER"]).nullable().optional(),
  countryCode: z.string().trim().length(2).regex(/^[A-Za-z]{2}$/),
  territory: z.string().trim().max(120).nullable().optional(),
  territoryBand: z.enum(["LOCAL", "REGIONAL", "NATIONAL", "GLOBAL"]).nullable().optional(),
  offtaker: z.string().trim().max(160).nullable().optional(),
  description: z.string().trim().min(8).max(2000),
  dealType: z.string().trim().max(120).nullable().optional(),
  revenueSharesBps: z.number().int().min(0).max(10000).nullable().optional(),
  expectedMultipleBps: z.number().int().min(0).max(1_000_000).nullable().optional(),
  expectedDurationMonths: z.number().int().min(0).max(600).nullable().optional(),
  projectedRevenueMinor: z.number().int().min(0).max(100_000_000_000).nullable().optional(),
  capitalAtRiskMinor: z.number().int().min(0).max(100_000_000_000).nullable().optional(),
  fundingAskMinor: z.number().int().min(0).max(100_000_000_000).nullable().optional(),
  creditVolumeTonnes: z.number().int().min(0).max(100_000_000_000).nullable().optional(),
  pricePerTonneMinor: z.number().int().min(0).max(100_000_000_000).nullable().optional(),
  minimumInvestmentMinor: z.number().int().min(0).max(100_000_000_000).nullable().optional(),
  unitPriceMinor: z.number().int().min(0).max(100_000_000_000).nullable().optional(),
  eventDate: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  fundingDeadline: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  stage: z.enum(["PLANNED", "FUNDING", "DEVELOPMENT", "VALIDATION", "ISSUANCE", "RETIRING", "CLOSED"]),
  status: z.enum(["FUNDING", "ESCROW", "DEVELOPMENT", "ACTIVE", "ISSUING", "COMPLETED", "WITHDRAWN"]),
  riskGrade: z.enum(["PRIME", "BALANCED", "SPECULATIVE", "HIGH_RISK"]).nullable().optional(),
  highlights: z.array(z.string().trim().min(1).max(200)).max(12).nullable().optional(),
  scenarios: z.array(carbonScenarioSchema).max(3).nullable().optional(),
  milestones: z.array(carbonMilestoneSchema).max(10).nullable().optional(),
  source: z.string().trim().max(160).nullable().optional(),
  sourceUrl: z.string().trim().url().max(300).nullable().optional(),
  asOf: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  reason: z.string().trim().max(500).nullable().optional(),
};
const createCarbonDossierSchema = z.object(carbonDossierFieldsSchema);
const updateCarbonDossierSchema = z.object({ dossierId: z.string().trim().min(2).max(80), ...carbonDossierFieldsSchema });

// Administrator-authored Green Energy dossiers. Green-energy only: every displayed
// economics field is administrator-supplied and validated server-side, evidence
// must be cited, and the three modelled outcomes (OUTPERFORM / ON_PLAN /
// WRITE_OFF), when present, must be complete and sum to 100%.
const greenEnergyScenarioSchema = z.object({
  outcome: z.enum(["OUTPERFORM", "ON_PLAN", "WRITE_OFF"]),
  label: z.string().trim().max(80).optional(),
  probabilityBps: z.number().int().min(0).max(10000),
  grossRevenueMinor: z.number().int().min(0).max(100_000_000_000),
  durationMonths: z.number().int().min(0).max(600),
  funderMultipleBps: z.number().int().min(0).max(1_000_000),
});
const greenEnergyMilestoneSchema = z.object({
  stage: z.enum(["PLANNED", "FUNDING", "DEVELOPMENT", "CONSTRUCTION", "COMMISSIONING", "OPERATING", "CLOSED"]),
  label: z.string().trim().min(1).max(60),
  releaseBps: z.number().int().min(0).max(10000),
  status: z.enum(["PENDING", "REACHED"]),
  reachedAt: z.string().trim().max(40).nullable(),
});
const greenEnergyDossierFieldsSchema = {
  title: z.string().trim().min(3).max(200),
  operator: z.string().trim().min(2).max(160),
  energyType: z.enum(["SOLAR_PV", "CONCENTRATED_SOLAR", "ONSHORE_WIND", "OFFSHORE_WIND", "HYDROPOWER", "GEOTHERMAL", "TIDAL_WAVE", "BIOMASS_BIOENERGY", "BATTERY_STORAGE", "GREEN_HYDROGEN", "WASTE_TO_ENERGY", "GRID_INFRASTRUCTURE", "ENERGY_EFFICIENCY", "EV_CHARGING"]),
  sector: z.enum(["SOLAR", "WIND", "HYDRO", "GEOTHERMAL", "MARINE", "BIOENERGY", "STORAGE", "HYDROGEN", "GRID", "EFFICIENCY", "TRANSPORT", "OTHER"]),
  standard: z.enum(["IFC_PERFORMANCE", "EQUATOR_PRINCIPLES", "GOLD_STANDARD", "VERRA_VCS", "ISO_14064", "RE100", "SBTI", "OTHER"]).nullable().optional(),
  countryCode: z.string().trim().length(2).regex(/^[A-Za-z]{2}$/),
  territory: z.string().trim().max(120).nullable().optional(),
  territoryBand: z.enum(["LOCAL", "REGIONAL", "NATIONAL", "GLOBAL"]).nullable().optional(),
  offtaker: z.string().trim().max(160).nullable().optional(),
  description: z.string().trim().min(8).max(2000),
  dealType: z.string().trim().max(120).nullable().optional(),
  revenueSharesBps: z.number().int().min(0).max(10000).nullable().optional(),
  expectedMultipleBps: z.number().int().min(0).max(1_000_000).nullable().optional(),
  expectedDurationMonths: z.number().int().min(0).max(600).nullable().optional(),
  projectedRevenueMinor: z.number().int().min(0).max(100_000_000_000).nullable().optional(),
  capitalAtRiskMinor: z.number().int().min(0).max(100_000_000_000).nullable().optional(),
  fundingAskMinor: z.number().int().min(0).max(100_000_000_000).nullable().optional(),
  capacityMw: z.number().int().min(0).max(100_000_000_000).nullable().optional(),
  tariffPerMwhMinor: z.number().int().min(0).max(100_000_000_000).nullable().optional(),
  minimumInvestmentMinor: z.number().int().min(0).max(100_000_000_000).nullable().optional(),
  unitPriceMinor: z.number().int().min(0).max(100_000_000_000).nullable().optional(),
  eventDate: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  fundingDeadline: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  stage: z.enum(["PLANNED", "FUNDING", "DEVELOPMENT", "CONSTRUCTION", "COMMISSIONING", "OPERATING", "CLOSED"]),
  status: z.enum(["FUNDING", "ESCROW", "DEVELOPMENT", "ACTIVE", "OPERATING", "COMPLETED", "WITHDRAWN"]),
  riskGrade: z.enum(["PRIME", "BALANCED", "SPECULATIVE", "HIGH_RISK"]).nullable().optional(),
  highlights: z.array(z.string().trim().min(1).max(200)).max(12).nullable().optional(),
  scenarios: z.array(greenEnergyScenarioSchema).max(3).nullable().optional(),
  milestones: z.array(greenEnergyMilestoneSchema).max(10).nullable().optional(),
  source: z.string().trim().max(160).nullable().optional(),
  sourceUrl: z.string().trim().url().max(300).nullable().optional(),
  asOf: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  reason: z.string().trim().max(500).nullable().optional(),
};
const createGreenEnergyDossierSchema = z.object(greenEnergyDossierFieldsSchema);
const updateGreenEnergyDossierSchema = z.object({ dossierId: z.string().trim().min(2).max(80), ...greenEnergyDossierFieldsSchema });

// Administrator-authored Lending loans and lender reserves. Lending only: every
// displayed field is administrator-supplied and validated server-side, the
// auction window and disbursement conditions are administrator controlled, and
// the lender reserve is the administrator's statement of a lender's capacity.
// The live borrower auction itself lives in server/lending.ts.
function lendingEnum<T extends string>(values: readonly T[]) {
  return z.enum(values as unknown as [T, ...T[]]);
}
const lendingDisbursementConditionSchema = z.object({
  type: lendingEnum(LENDING_CONDITION_TYPES),
  label: z.string().trim().max(90).nullable().optional(),
  required: z.boolean().optional(),
  status: lendingEnum(LENDING_CONDITION_STATUSES).nullable().optional(),
  detail: z.string().trim().max(240).nullable().optional(),
  metAt: z.string().trim().max(40).nullable().optional(),
});
const lendingLoanFieldsSchema = {
  title: z.string().trim().min(3).max(200),
  borrower: z.string().trim().min(2).max(160),
  loanType: lendingEnum(LENDING_LOAN_TYPES),
  sector: lendingEnum(LENDING_SECTORS),
  countryCode: z.string().trim().length(2).regex(/^[A-Za-z]{2}$/),
  territory: z.string().trim().max(120).nullable().optional(),
  territoryBand: lendingEnum(LENDING_TERRITORY_BANDS).nullable().optional(),
  purpose: z.string().trim().max(300).nullable().optional(),
  description: z.string().trim().min(8).max(2000),
  principalMinor: z.number().int().min(0).max(100_000_000_000).nullable().optional(),
  currency: z.string().trim().min(3).max(12).nullable().optional(),
  startingInterestBps: z.number().int().min(0).max(100_000).nullable().optional(),
  minimumTenureMonths: z.number().int().min(0).max(600).nullable().optional(),
  maximumTenureMonths: z.number().int().min(0).max(600).nullable().optional(),
  repaymentFrequency: lendingEnum(LENDING_REPAYMENT_FREQUENCIES).nullable().optional(),
  platformFeeBps: z.number().int().min(0).max(100_000).nullable().optional(),
  riskGrade: lendingEnum(LENDING_RISK_GRADES).nullable().optional(),
  collateral: z.string().trim().max(300).nullable().optional(),
  highlights: z.array(z.string().trim().min(1).max(200)).max(12).nullable().optional(),
  conditions: z.array(lendingDisbursementConditionSchema).max(15).nullable().optional(),
  stage: lendingEnum(LENDING_STAGES),
  auctionOpensAt: z.string().trim().max(40).nullable().optional(),
  auctionClosesAt: z.string().trim().max(40).nullable().optional(),
  reserveId: z.string().trim().max(80).nullable().optional(),
  source: z.string().trim().max(160).nullable().optional(),
  sourceUrl: z.string().trim().url().max(300).nullable().optional(),
  asOf: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  reason: z.string().trim().max(500).nullable().optional(),
};
const createLendingLoanSchema = z.object(lendingLoanFieldsSchema);
const updateLendingLoanSchema = z.object({ loanId: z.string().trim().min(1).max(80), ...lendingLoanFieldsSchema });

const lenderReserveFieldsSchema = {
  lender: z.string().trim().min(2).max(160),
  capacityMinor: z.number().int().min(1).max(100_000_000_000),
  currency: z.string().trim().min(3).max(12).nullable().optional(),
  countryCode: z.string().trim().length(2).regex(/^[A-Za-z]{2}$/),
  territory: z.string().trim().max(120).nullable().optional(),
  minimumTicketMinor: z.number().int().min(0).max(100_000_000_000).nullable().optional(),
  maximumTicketMinor: z.number().int().min(0).max(100_000_000_000).nullable().optional(),
  minimumTenureMonths: z.number().int().min(0).max(600).nullable().optional(),
  maximumTenureMonths: z.number().int().min(0).max(600).nullable().optional(),
  startingInterestBps: z.number().int().min(0).max(100_000).nullable().optional(),
  loanTypes: z.array(lendingEnum(LENDING_LOAN_TYPES)).max(14).nullable().optional(),
  note: z.string().trim().max(300).nullable().optional(),
  enabled: z.boolean().optional(),
  source: z.string().trim().max(160).nullable().optional(),
  asOf: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  reason: z.string().trim().max(500).nullable().optional(),
};
const createLenderReserveSchema = z.object(lenderReserveFieldsSchema);
const updateLenderReserveSchema = z.object({ reserveId: z.string().trim().min(1).max(80), ...lenderReserveFieldsSchema });

// The Publish command centre saves a whole page document in a single request.
// The nested block/theme payloads are re-validated and sanitised by the
// publishing service, so the transport schema stays deliberately permissive
// for those two trees and strict about every scalar field.
const saveContentPageInput = z.object({
  pageId: z.number().int().positive().optional(),
  collection: z.string().trim().min(1).max(40),
  slug: z.string().trim().max(96),
  title: z.string().trim().min(1).max(200),
  summary: z.string().max(500).optional().default(""),
  parentId: z.number().int().positive().nullable().optional().default(null),
  icon: z.string().max(40).optional().default(""),
  showInMenu: z.boolean().optional().default(true),
  blocks: z.array(z.unknown()).max(400).optional().default([]),
  theme: z.unknown().optional(),
  htmlContent: z.string().max(60000).optional().default(""),
  seoTitle: z.string().max(200).optional().default(""),
  seoDescription: z.string().max(320).optional().default(""),
  publish: z.boolean().optional(),
  reviewAcknowledged: z.boolean().optional(),
}).strict();

export const appRouter = router({
    // if you need to use socket.io, read and register route in server/_core/index.ts, all api should start with '/api/' so that the gateway can route correctly
  system: systemRouter,
  appearanceConfig: publicProcedure.query(async () =>
    normalizeAppearanceSettings(await getAppSetting("appearance.settings"))
  ),
  // Published per-theme colour overrides (see shared/theme-color-tokens.ts). The
  // customer portal applies them at runtime; colours are not sensitive, so this is
  // public and works before the visitor signs in.
  themeColors: publicProcedure.query(() => themeColorsService.listPublishedThemeColorOverrides()),
  // Live market ticker for the public sign-in / registration screen. Third-party
  // market APIs are unreachable from the browser (CSP `connect-src 'self'`), so
  // the server proxies them same-origin. Values are real provider output only.
  marketTicker: publicProcedure.query(() => getMarketTickerSnapshot()),

  companyCatalogueReference: router({
    // The complete source catalogue and its status controls are administrator-only.
    summary: adminProcedure.query(() => getCompanyReferenceSummary()),
    count: adminProcedure.input(z.object({
      search: z.string().trim().max(100).optional(),
      countryName: z.string().trim().min(1).max(100).optional(),
    }).optional()).query(({ input }) => countCompanyReferences(input ?? {})),
    search: adminProcedure.input(z.object({
      search: z.string().trim().max(100).optional(),
      countryName: z.string().trim().min(1).max(100).optional(),
      offset: z.number().int().min(0).max(1810).optional(),
      limit: z.number().int().min(1).max(1811).optional(),
    }).optional()).query(({ input }) => searchCompanyReferences(input ?? {})),
    adminState: adminProcedure.query(async () => {
      const raw = await getAppSetting("trade.companyCatalogue.adminState", "{}");
      try {
        const parsed = JSON.parse(raw || "{}") as { verifiedIds?: string[]; archivedIds?: string[]; disabledIds?: string[] };
        const verifiedIds = (parsed.verifiedIds ?? []).filter(id => /^logo-brand-\d{4}$/.test(id));
        const archivedIds = (parsed.archivedIds ?? []).filter(id => /^logo-brand-\d{4}$/.test(id));
        const disabledIds = (parsed.disabledIds ?? []).filter(id => /^logo-brand-\d{4}$/.test(id));
        const statusById: Record<string, { status: "verified" | "archived" | "disabled" }> = {};
        for (const id of verifiedIds) statusById[id] = { status: "verified" };
        for (const id of disabledIds) statusById[id] = { status: "disabled" };
        for (const id of archivedIds) statusById[id] = { status: "archived" };
        return { statusById };
      } catch {
        return { statusById: {} };
      }
    }),
    updateAdminState: adminProcedure.input(z.object({
      // Keep legacy ID-array clients compatible while current clients send a compact
      // 1,811-bit selection bitmap (304 base64 characters) through restrictive proxies.
      ids: z.array(z.string().regex(/^logo-brand-\d{4}$/)).min(1).max(1811).optional(),
      selectionBitmap: z.string().length(304).optional(),
      status: z.enum(["verified", "unverified", "archived", "restored", "disabled", "enabled"]),
      reason: z.string().trim().min(8).max(500),
    }).refine(input => Boolean(input.ids) !== Boolean(input.selectionBitmap), {
      message: "Provide exactly one company selection representation.",
    })).mutation(async ({ ctx, input }) => {
      const selectedIds = input.selectionBitmap
        ? decodeCompanyCatalogueSelection(input.selectionBitmap)
        : input.ids!;
      const ids = [...new Set(selectedIds)];
      if (ids.some(id => !getCompanyReferenceById(id))) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "One or more selected company IDs do not exist in the catalogue." });
      }
      return updateCompanyCatalogueAdminState({ ids, status: input.status, reason: input.reason, updatedBy: ctx.user.id });
    }),
    byId: adminProcedure.input(z.object({
      id: z.string().trim().min(1).max(180),
    })).query(({ input }) => getCompanyReferenceById(input.id) ?? null),
    bySymbol: adminProcedure.input(z.object({
      symbol: z.string().trim().min(1).max(40),
    })).query(({ input }) => findCompanyReferencesBySymbol(input.symbol)),
    random: adminProcedure.query(() => getRandomCompanyReference()),
    next: adminProcedure.input(z.object({
      excludeId: z.string().trim().min(1).max(180).optional(),
    }).optional()).mutation(({ input }) => getRandomCompanyReference(Math.random, input?.excludeId ? [input.excludeId] : [])),
  }),

  privacy: router({
    currentPolicy: protectedProcedure.query(({ ctx }) => {
      if (ctx.user.role !== "user") throw new TRPCError({ code: "FORBIDDEN", message: "Privacy Centre customer views require a customer account." });
      return privacyService.getCurrentPrivacyPolicy();
    }),
    policyHistory: protectedProcedure.query(({ ctx }) => {
      if (ctx.user.role !== "user") throw new TRPCError({ code: "FORBIDDEN", message: "Privacy Centre customer views require a customer account." });
      return privacyService.getPrivacyPolicyHistory();
    }),
    myRequests: protectedProcedure.query(({ ctx }) => {
      if (ctx.user.role !== "user") throw new TRPCError({ code: "FORBIDDEN", message: "Privacy requests are available to customer accounts." });
      return privacyService.listMyPrivacyRequests(ctx.user.id);
    }),
    myAccountSummary: protectedProcedure.query(({ ctx }) => {
      if (ctx.user.role !== "user") throw new TRPCError({ code: "FORBIDDEN", message: "The account summary is available to customer accounts." });
      return privacyService.getAccountPrivacySummary(ctx.user.id);
    }),
    createRequest: protectedProcedure.input(z.object({
      requestType: z.enum(["access", "correction", "deletion", "restriction", "objection", "other"]),
      subject: z.string().trim().min(5).max(180),
      details: z.string().max(3000).optional(),
      idempotencyKey: z.string().trim().min(8).max(80),
    })).mutation(async ({ ctx, input }) => {
      if (ctx.user.role !== "user") throw new TRPCError({ code: "FORBIDDEN", message: "Only customer accounts can submit privacy requests." });
      const result = await privacyService.createPrivacyRequest(ctx.user.id, input);
      if (!result.duplicate) {
        try {
          const admins = await privacyService.listAdminPrivacyRequesters();
          await Promise.allSettled(admins.map((admin) => createNotification(
            admin.id,
            "New privacy request",
            "A customer submitted privacy request " + result.requestReference + ". Open Privacy Requests under the Publish menu to review it.",
            {
              eventKey: "privacy-request-received:" + result.requestReference + ":" + admin.id,
              category: "account",
              priority: "normal",
              href: "/ops-console-7f3a",
            },
          )));
        } catch (error) {
          console.error("[Privacy] Administrator notification failed after request persistence:", error instanceof Error ? error.name : "UnknownError");
        }
      }
      return result;
    }),
    cancelRequest: protectedProcedure.input(z.object({ requestId: z.number().int().positive() })).mutation(({ ctx, input }) => {
      if (ctx.user.role !== "user") throw new TRPCError({ code: "FORBIDDEN", message: "Only the customer can cancel their privacy request." });
      return privacyService.cancelMyPrivacyRequest(ctx.user.id, input.requestId);
    }),
  }),

  auth: router({
    me: publicProcedure.query(async opts => {
      if (!opts.ctx.user) return null;
      const { passwordHash: _passwordHash, ...safeUser } = opts.ctx.user;
      // Item 64: the package name shown here must agree with customer.tradingEligibility.
      const base = { ...safeUser, packageName: await resolveCustomerPackageName(opts.ctx.user.id) };
      if (opts.ctx.user.role !== "admin") return base;
      // Administrators also receive their per-menu permission set so the portal can
      // hide the menu units they were not granted. Enforcement is still server-side.
      const snapshot = await resolveAdminPermissionSnapshot(opts.ctx.user.id);
      return {
        ...base,
        adminPermissions: {
          isMainAdmin: snapshot?.isMainAdmin ?? false,
          fullAccess: snapshot === null || snapshot.isMainAdmin || snapshot.grantedGroups === null,
          grantedGroups: snapshot?.grantedGroups ?? null,
        },
      };
    }),
    requestEmailVerification: protectedProcedure.mutation(({ ctx }) => requestEmailVerification(ctx.user.id)),
    confirmEmailVerification: protectedProcedure.input(z.object({ code: z.string().regex(/^\d{6}$/) })).mutation(({ ctx, input }) => confirmEmailVerification(ctx.user.id, input.code)),
    logout: publicProcedure.mutation(async ({ ctx }) => {
      const cookieOptions = getSessionCookieOptions(ctx.req);
      let user = ctx.user;
      let shouldRevoke = Boolean(ctx.user);

      // Recover a valid token when context construction could not attach its user.
      if (!user) {
        const localSession = getLocalSessionFromRequest(ctx.req);
        if (localSession) {
          const localUser = await getUserById(localSession.userId);
          if (localUser) {
            user = localUser;
            shouldRevoke = localUser.loginMethod !== "closed" &&
              Number(localSession.authVersion) === Number(localUser.authVersion ?? 0);
          }
        } else {
          const cookies = parseCookieHeader(ctx.req.headers.cookie ?? "");
          const cookieToken = cookies[COOKIE_NAME];
          const authHeader = ctx.req.headers.authorization;
          const bearerToken = typeof authHeader === "string" && authHeader.startsWith("Bearer ")
            ? authHeader.slice(7)
            : undefined;
          let session = await localIdentityService.verifySession(cookieToken);
          if (!session && bearerToken && bearerToken !== cookieToken) {
            session = await localIdentityService.verifySession(bearerToken);
          }

          if (session) {
            // Never auto-provision an OAuth identity just because logout was requested.
            const sessionUser = await getUserForSessionRevocation(session.openId);
            if (!sessionUser) {
              throw new Error("Could not verify the account associated with this session. Retry logout.");
            }
            user = sessionUser;
            shouldRevoke = sessionUser.loginMethod !== "closed" &&
              !sessionUser.openId.startsWith("closed:") &&
              Number(session.authVersion ?? 0) === Number(sessionUser.authVersion ?? 0);
          }
        }
      }

      if (user) {
        // A stale or closed token is already invalid. If lookup or revocation fails,
        // do not clear the cookie; the customer's retry action needs the current token.
        if (shouldRevoke) await invalidateUserSessions(user.id);
        try {
          await closeTransactionConsoleSession(ctx.req, ctx.res, user.id);
        } catch (error) {
          // Auxiliary console cleanup must not undo successful revocation.
          console.error(
            "[Auth] Transaction-console cleanup failed after logout",
            error instanceof Error ? error.name : "UnknownError",
          );
        }
      }

      ctx.res.clearCookie(COOKIE_NAME, { ...cookieOptions, maxAge: -1 });
      return { success: true } as const;
    }),
  }),

  // First-login Terms & Conditions gate. `status` returns the document and
  // whether the signed-in customer still needs to accept it; `accept` records
  // the yes/no answer. Only an acceptance for the live version unlocks the
  // customer portal.
  customerTerms: router({
    status: protectedProcedure.query(({ ctx }) => getCustomerTermsStatus(ctx.user.id)),
    accept: protectedProcedure
      .input(z.object({ version: z.string().trim().min(1).max(40), accepted: z.boolean() }).strict())
      .mutation(({ ctx, input }) => recordCustomerTermsDecision(ctx.user.id, input)),
  }),

  customer: router({
    tradingEligibility: protectedProcedure.query(({ ctx }) => {
      if (ctx.user.role !== "user") throw new TRPCError({ code: "FORBIDDEN", message: "Trading eligibility is available to customer accounts." });
      return getCustomerTradingEligibility(ctx.user.id);
    }),
    companySpotlightPreview: protectedProcedure.query(({ ctx }) => {
      if (ctx.user.role !== "user") throw new TRPCError({ code: "FORBIDDEN", message: "Company spotlight preview is available to customer accounts." });
      return previewNextCustomerCompanySpotlight(ctx.user.id);
    }),
    communicationOptions: protectedProcedure.query(({ ctx }) => getCustomerCommunicationOptions(ctx.user.name, ctx.user.email)),
    promotionalBanners: protectedProcedure.query(() => getCustomerPromotionalBanners()),
    bonuses: protectedProcedure.query(({ ctx }) => {
      if (ctx.user.role !== "user") throw new TRPCError({ code: "FORBIDDEN", message: "The bonus programme is available to customer accounts." });
      return getCustomerBonuses(ctx.user.id);
    }),
    redeemBonus: protectedProcedure
      .input(bonusRedeemInput)
      .mutation(({ ctx, input }) => {
        if (ctx.user.role !== "user") throw new TRPCError({ code: "FORBIDDEN", message: "The bonus programme is available to customer accounts." });
        return redeemCustomerBonus(ctx.user.id, input);
      }),
    changePassword: protectedProcedure.input(z.object({
      currentPassword: z.string().min(1).max(200),
      newPassword: z.string().min(12).max(200),
    })).mutation(async ({ ctx, input }) => {
      if (ctx.user.role !== "user") throw new TRPCError({ code: "FORBIDDEN", message: "Password changes are available to customer accounts." });
      if (!ctx.user.passwordHash || !verifyPassword(input.currentPassword, ctx.user.passwordHash)) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Your current password is incorrect." });
      }
      if (input.newPassword === input.currentPassword) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Your new password must be different from your current password." });
      }
      const { authVersion } = await changeCustomerPassword(ctx.user.id, passwordHash(input.newPassword));
      // Keep the device that performed the change signed in; every other session is now invalid.
      const currentDevice = getLocalSessionFromRequest(ctx.req)?.deviceKey;
      ctx.res.cookie(COOKIE_NAME, createLocalSession(ctx.user.id, authVersion, currentDevice), { ...getSessionCookieOptions(ctx.req), maxAge: 30 * 24 * 60 * 60 * 1000 });
      return { success: true as const };
    }),
    authenticatorStatus: protectedProcedure.query(({ ctx }) => getCustomerAuthenticatorStatus(ctx.user.id)),
    startAuthenticatorEnrollment: protectedProcedure.mutation(({ ctx }) => startCustomerAuthenticatorEnrollment(ctx.user.id)),
    confirmAuthenticatorEnrollment: protectedProcedure.input(z.object({ code: z.string().regex(/^\d{6}$/) })).mutation(({ ctx, input }) => confirmCustomerAuthenticatorEnrollment(ctx.user.id, input.code)),
    generateAuthenticatorRecoveryCodes: protectedProcedure.input(z.object({ currentCode: z.string().regex(/^\d{6}$/) })).mutation(({ ctx, input }) => generateCustomerAuthenticatorRecoveryCodes(ctx.user.id, input.currentCode)),
    startAuthenticatorRecovery: protectedProcedure.input(z.object({ recoveryCode: z.string().trim().min(16).max(40) })).mutation(({ ctx, input }) => startCustomerAuthenticatorRecoveryReplacement(ctx.user.id, input.recoveryCode)),
    startAuthenticatorReplacement: protectedProcedure.input(z.object({ currentCode: z.string().regex(/^\d{6}$/) })).mutation(({ ctx, input }) => startCustomerAuthenticatorReplacement(ctx.user.id, input.currentCode)),
    confirmAuthenticatorReplacement: protectedProcedure.input(z.object({ code: z.string().regex(/^\d{6}$/) })).mutation(({ ctx, input }) => confirmCustomerAuthenticatorReplacement(ctx.user.id, input.code)),
    kycCenter: protectedProcedure.query(({ ctx }) => getCenter(ctx.user.id)),
    kycCaptureConfig: protectedProcedure.query(() => getCustomerCaptureConfig()),
    kycStartStage: protectedProcedure.input(z.object({ stage: z.enum(["EMAIL", "PHONE", "ADDRESS", "IDENTITY_DOCUMENT", "FACE_LIVENESS"]), idempotencyKey: z.string().min(8).max(160), deviceMetadata: z.record(z.string(), z.unknown()).optional() })).mutation(async ({ ctx, input }) => { try { await enforceKycRateLimit(ctx.user.id, "stage-start"); return await startStage(ctx.user.id, input.stage, input.idempotencyKey, input.deviceMetadata); } catch (error) { if (error instanceof TRPCError) throw error; throw new TRPCError({ code: "BAD_REQUEST", message: error instanceof Error ? error.message : "This KYC stage is not available yet." }); } }),
    kycIssueEmail: protectedProcedure.mutation(async ({ ctx }) => { await enforceKycRateLimit(ctx.user.id, "otp"); return issueEmail(ctx.user.id); }),
    kycVerifyEmail: protectedProcedure.input(z.object({ token: z.string().min(8).max(128) })).mutation(async ({ ctx, input }) => { await enforceKycRateLimit(ctx.user.id, "verify"); return verifyEmail(ctx.user.id, input.token); }),
    kycIssuePhone: protectedProcedure.input(z.object({ phone: z.string().min(7).max(40) })).mutation(async ({ ctx, input }) => { await enforceKycRateLimit(ctx.user.id, "otp"); return issuePhone(ctx.user.id, input.phone); }),
    kycVerifyPhone: protectedProcedure.input(z.object({ otp: z.string().regex(/^\d{6}$/) })).mutation(async ({ ctx, input }) => { await enforceKycRateLimit(ctx.user.id, "verify"); return verifyPhone(ctx.user.id, input.otp); }),
    kycSubmitAddress: protectedProcedure.input(z.object({ countryCode: z.string().min(2).max(8), stateProvince: z.string().max(120).optional(), city: z.string().min(1).max(120), district: z.string().max(120).optional(), addressLine: z.string().min(3).max(255), postalCode: z.string().max(40).optional(), method: z.enum(["DECLARATION", "PROOF_DOCUMENT", "ADMIN", "PROVIDER"]).optional() })).mutation(async ({ ctx, input }) => { await enforceKycRateLimit(ctx.user.id, "capture"); return submitAddress(ctx.user.id, input); }),
    kycConsent: protectedProcedure.input(z.object({ purpose: z.string().min(3).max(120), version: z.string().min(1).max(40) })).mutation(async ({ ctx, input }) => { await enforceKycRateLimit(ctx.user.id, "verify"); return recordConsent(ctx.user.id, input.purpose, input.version, ctx.req.ip); }),
    kycSubmitDocument: protectedProcedure.input(z.object({ documentType: z.string().min(2).max(80), countryCode: z.string().min(2).max(8), frontStorageKey: z.string().min(1).max(512), backStorageKey: z.string().max(512).optional(), captureMode: z.enum(["CAMERA", "UPLOAD"]).optional(), ocrText: z.string().max(40000).optional(), documentNumber: z.string().max(120).optional(), portraitDescriptor: z.array(z.number().finite()).length(128).optional(), quality: z.record(z.string(), z.unknown()).optional(), fields: z.record(z.string(), z.unknown()).optional() })).mutation(async ({ ctx, input }) => { await enforceKycRateLimit(ctx.user.id, "capture"); return submitDocument(ctx.user.id, input); }),
    kycSubmitLiveness: protectedProcedure.input(z.object({ sessionId: z.string().min(16).max(64), singleFace: z.boolean(), results: z.array(z.object({ code: z.string().min(2).max(32), passed: z.boolean().optional(), confidence: z.number().min(0).max(1).optional(), durationMs: z.number().int().min(0).max(600000).optional(), metrics: z.record(z.string(), z.unknown()).optional() })).max(20), faceMatch: z.object({ selfieDescriptor: z.array(z.number().finite()).length(128).optional(), selfieStorageKey: z.string().max(512).optional() }).optional() })).mutation(async ({ ctx, input }) => { await enforceKycRateLimit(ctx.user.id, "capture"); return submitLiveness(ctx.user.id, input); }),
    session: protectedProcedure.input(z.object({ deviceLabel: z.string().max(160), countryCode: z.string().max(8).optional() })).mutation(async ({ ctx, input }) => {
      // Express resolves the client IP using the explicitly configured trusted-proxy topology.
      // Never trust a caller-supplied X-Forwarded-For value directly in audit records.
      const ipAddress = ctx.req.ip || ctx.req.socket.remoteAddress;
      const deviceLabel = input.deviceLabel || "Authenticated browser";
      await upsertCustomerSession(ctx.user.id, { deviceLabel, ipAddress, countryCode: input.countryCode, userAgent: ctx.req.headers["user-agent"] });
      return listCustomerSessions(ctx.user.id);
    }),
    sessions: protectedProcedure.query(({ ctx }) => listCustomerSessions(ctx.user.id)),
    revokeSession: protectedProcedure.input(z.object({ id: z.number().int().positive() })).mutation(async ({ ctx, input }) => {
      const sessions = await listCustomerSessions(ctx.user.id);
      const target = sessions.find((session: any) => Number(session.id) === input.id);
      if (!target) throw new TRPCError({ code: "NOT_FOUND", message: "Session not found" });
      await revokeCustomerSession(ctx.user.id, input.id);
      // The security action is authoritative; notification delivery is best-effort.
      // The last-seen cursor distinguishes a later revocation after this session is reused.
      const sessionCursor = target.lastSeenAt instanceof Date
        ? target.lastSeenAt.getTime()
        : String(target.lastSeenAt || "unknown");
      try {
        await createNotification(ctx.user.id, "Security: session revoked",
          "A device session was revoked from your account security settings.", {
            eventKey: `security-session-revoked:${input.id}:${sessionCursor}`,
            category: "security",
            priority: "high",
            href: "/customer",
          });
      } catch (error) {
        console.error("[Notifications] Session revocation notice failed after security change:", error instanceof Error ? error.name : "UnknownError");
      }
      return { success: true };
    }),
    trustedDevices: protectedProcedure.query(({ ctx }) => listTrustedDevices(ctx.user.id, getLocalSessionFromRequest(ctx.req)?.deviceKey)),
    renameTrustedDevice: protectedProcedure.input(z.object({ id: z.number().int().positive(), deviceName: z.string().trim().min(1).max(120) })).mutation(async ({ ctx, input }) => {
      await renameDevice(ctx.user.id, input.id, input.deviceName, "customer").then(
        () => undefined,
        (error) => { throw new TRPCError({ code: "NOT_FOUND", message: error instanceof Error ? error.message : "Device not found" }); },
      );
      return { success: true as const };
    }),
    blockTrustedDevice: protectedProcedure.input(z.object({ id: z.number().int().positive(), reason: z.string().trim().min(3).max(255) })).mutation(async ({ ctx, input }) => {
      const target = await blockDevice(ctx.user.id, input.id, {
        reason: input.reason,
        actorRole: "customer",
        actorId: ctx.user.id,
        ipAddress: ctx.req.ip || ctx.req.socket.remoteAddress,
        userAgent: ctx.req.headers["user-agent"],
      }).then(
        (value) => value,
        (error) => { throw new TRPCError({ code: "NOT_FOUND", message: error instanceof Error ? error.message : "Device not found" }); },
      );
      // The security action is authoritative; the notification is best-effort.
      try {
        await createNotification(ctx.user.id, "Security: device blocked",
          `${target.deviceName} was blocked and signed out. It can no longer access the portal until an administrator restores it.`, {
            eventKey: `device-blocked:${input.id}:${Date.now()}`,
            category: "security",
            priority: "high",
            href: "/customer",
          });
      } catch (error) {
        console.error("[Notifications] Device block notice failed after security change:", error instanceof Error ? error.name : "UnknownError");
      }
      return { success: true as const };
    }),
    deviceAccessEvents: protectedProcedure.query(({ ctx }) => listDeviceEvents(ctx.user.id, 40)),
    signInActivity: protectedProcedure.input(z.object({
      limit: z.number().int().min(1).max(500).optional(),
    }).strict().optional()).query(({ ctx, input }) => getCustomerSignInActivity(ctx.user.id, input?.limit ?? 100)),
    requestDeviceUnblock: protectedProcedure.input(z.object({ deviceId: z.number().int().positive(), reason: z.string().trim().min(10).max(1000) })).mutation(async ({ ctx, input }) => {
      const { devices } = await listTrustedDevices(ctx.user.id);
      const device = devices.find((item) => Number(item.id) === input.deviceId);
      if (!device) throw new TRPCError({ code: "NOT_FOUND", message: "Device not found" });
      return createTicket(ctx.user.id, {
        subject: `Restore access for blocked device: ${device.deviceName}`.slice(0, 200),
        body: [
          "An administrator is requested to review and restore a blocked device.",
          "",
          `Device name: ${device.deviceName}`,
          `Device ID: ${device.deviceIdShort}`,
          `Type: ${device.deviceType} · ${device.platform} · ${device.browser}`,
          `Last seen IP: ${device.lastIpAddress ?? "unknown"}`,
          `Blocked reason on file: ${device.blockedReason ?? "reported by the customer as unrecognised"}`,
          "",
          "Customer explanation:",
          input.reason,
        ].join("\n"),
        priority: "high",
        category: "security",
      });
    }),
    requestRiskReport: protectedProcedure.input(z.object({ title: z.string().min(3).max(200), requestedFor: z.string().max(200).optional() })).mutation(({ ctx, input }) => createRiskReport(ctx.user.id, input.title, input.requestedFor)),
    riskReports: protectedProcedure.query(({ ctx }) => listRiskReports(ctx.user.id)),
    requestAccountClosure: protectedProcedure.input(z.object({
      reasons: z.array(z.enum(["not-using", "experience", "fees", "privacy", "support"]))
        .min(3, "Select at least three closure reasons.")
        .max(5)
        .refine(reasons => new Set(reasons).size === reasons.length, "Each closure reason can only be selected once."),
      acknowledged: z.literal(true),
    })).mutation(async ({ ctx, input }) => {
      if (ctx.user.role !== "user") throw new TRPCError({ code: "FORBIDDEN", message: "Only customer accounts can request closure." });
      return createAccountClosureTicket(ctx.user.id, input.reasons);
    }),
    createTicket: protectedProcedure.input(z.object({ subject: z.string().min(3).max(200), body: z.string().min(1).max(20000), category: z.enum(["account","wallet","opportunity","security","technical"]).default("account"), priority: z.enum(["low", "normal", "high", "urgent"]) })).mutation(async ({ ctx, input }) => {
      if (/^\s*account closure request\b/i.test(input.subject)) throw new TRPCError({ code: "BAD_REQUEST", message: "Use the dedicated account-closure request form." });
      const created=await createTicket(ctx.user.id,input); return created;
    }),
    tickets: protectedProcedure.query(({ ctx }) => listCustomerTickets(ctx.user.id)),
    ticketMessages: protectedProcedure.input(z.object({ ticketId: z.number().int().positive() })).query(async ({ ctx, input }) => { if (!(await getCustomerTicket(ctx.user.id,input.ticketId))) throw new TRPCError({ code: "NOT_FOUND", message: "Ticket not found" }); return listTicketMessages(input.ticketId); }),
    ticketAttachments: protectedProcedure.input(z.object({ ticketId: z.number().int().positive() })).query(async ({ ctx, input }) => { if (!(await getCustomerTicket(ctx.user.id,input.ticketId))) throw new TRPCError({ code: "NOT_FOUND", message: "Ticket not found" }); return listTicketAttachments(input.ticketId); }),
    replyTicket: protectedProcedure.input(z.object({ ticketId: z.number().int().positive(), body: z.string().trim().min(1).max(20000) })).mutation(async ({ ctx, input }) => { if (!(await getCustomerTicket(ctx.user.id,input.ticketId))) throw new TRPCError({ code: "NOT_FOUND", message: "Ticket not found" }); await addTicketMessage(ctx.user.id,input.ticketId,input.body); return { success:true }; }),
    reopenTicket: protectedProcedure.input(z.object({ ticketId: z.number().int().positive() })).mutation(({ ctx, input }) => reopenSupportTicket(ctx.user.id,input.ticketId)),
    rateTicket: protectedProcedure.input(z.object({ ticketId: z.number().int().positive(), rating: z.number().int().min(1).max(5), comment: z.string().trim().max(2000).optional() })).mutation(async ({ ctx, input }) => { if (!(await getCustomerTicket(ctx.user.id,input.ticketId))) throw new TRPCError({ code: "NOT_FOUND", message: "Ticket not found" }); return rateSupportTicket(ctx.user.id,input.ticketId,input.rating,input.comment); }),
    addAttachment: protectedProcedure.input(z.object({ ticketId: z.number().int().positive(), fileName: z.string().max(255), mimeType: z.string().max(160), sizeBytes: z.number().int().positive().max(25_000_000), storageKey: z.string().max(512) })).mutation(({ ctx, input }) => { if (!isValidSupportAttachmentStorageKey(input.storageKey)) throw new TRPCError({ code: "BAD_REQUEST", message: "Invalid support attachment storage key" }); return addTicketAttachment(ctx.user.id, input); }),
    uploadPolicy: protectedProcedure.query(() => getTicketUploadPolicy()),
    balances: protectedProcedure.query(({ ctx }) => getCustomerBalanceSummary(ctx.user.id)),
    fxRates: protectedProcedure.query(() => getCustomerFxRates()),
    walletLedger: protectedProcedure.query(({ ctx }) => {
      if (ctx.user.role !== "user") throw new TRPCError({ code: "FORBIDDEN", message: "Wallet history is available only to customer accounts." });
      return listCustomerWalletLedger(ctx.user.id);
    }),
    payoutEligibility: protectedProcedure.query(({ ctx }) => getCustomerPayoutEligibility(ctx.user.id)),
    withdrawalLimits: protectedProcedure.input(z.object({ currency: z.string().trim().min(1).max(12) })).query(({ ctx, input }) => getCustomerWithdrawalLimits(ctx.user.id, input.currency)),
    payoutRequests: protectedProcedure.input(z.object({ cursor: z.string().regex(/^[A-Za-z0-9_-]{1,200}$/).optional(), pageSize: z.number().int().min(1).max(100).optional() }).strict().optional()).query(({ ctx, input }) => listCustomerPayoutRequests(ctx.user.id, input ?? {})),
    withdrawalPinStatus: protectedProcedure.query(({ ctx }) => getCustomerWithdrawalPinStatus(ctx.user.id)),
    revealWithdrawalPin: protectedProcedure.query(({ ctx }) => getCustomerWithdrawalPin(ctx.user.id)),
    setWithdrawalPin: protectedProcedure.input(z.object({ pin: z.string().regex(/^\d{6}$/) })).mutation(({ ctx, input }) => setCustomerWithdrawalPin(ctx.user.id, input.pin)),
    requestPayout: protectedProcedure.input(z.object({
      currency: z.enum(["USD", "EUR", "GBP", "BTC", "ETH", "USDT"]),
      amountMinor: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
      destinationType: z.enum(["bank_transfer", "crypto_transfer"]),
      destinationDetails: z.string().trim().min(8).max(1000),
      idempotencyKey: z.string().trim().min(8).max(160),
      pin: z.string().regex(/^\d{6}$/),
      totpCode: z.string().regex(/^\d{6}$/).optional(),
    })).mutation(({ ctx, input }) => createCustomerPayoutRequest(ctx.user.id, input)),
    cancelPayoutRequest: protectedProcedure.input(z.object({ requestId: z.number().int().positive() }))
      .mutation(({ ctx, input }) => cancelCustomerPayoutRequest(ctx.user.id, input.requestId)),
    // Bank-transfer deposits (USD / EUR / GBP). The customer sends money from
    // their own bank account to the platform's receiving account, quoting the
    // auto-generated reference. No card or third-party provider is involved.
    depositBankDetails: protectedProcedure.input(z.object({ currency: z.enum(["USD", "EUR", "GBP"]) })).query(({ ctx, input }) => getCustomerBankDepositInstructions(ctx.user.id, input.currency)),
    depositReferences: protectedProcedure.query(({ ctx }) => listCustomerDepositReferences(ctx.user.id)),
    regenerateDepositReference: protectedProcedure.input(z.object({ currency: z.enum(["USD", "EUR", "GBP"]) })).mutation(({ ctx, input }) => regenerateDepositReference(ctx.user.id, input.currency)),
    depositReferenceHistory: protectedProcedure.input(z.object({ limit: z.number().int().min(1).max(100).optional() }).optional()).query(({ ctx, input }) => listDepositReferenceHistory(ctx.user.id, input?.limit)),
    createDeposit: protectedProcedure.input(z.object({
      currency: z.enum(["USD", "EUR", "GBP"]),
      amountMinor: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
      customerReference: z.string().trim().min(4).max(120),
      senderName: z.string().trim().max(160).optional(),
      proofNote: z.string().trim().max(500).optional(),
      proof: z.object({
        storageKey: z.string().trim().max(320),
        fileName: z.string().trim().min(1).max(200),
        mimeType: z.string().trim().min(1).max(120),
        sizeBytes: z.number().int().positive(),
        sha256: z.string().regex(/^[a-fA-F0-9]{64}$/).optional(),
      }).optional(),
      idempotencyKey: z.string().trim().min(8).max(160),
    })).mutation(({ ctx, input }) => createCustomerBankDeposit(ctx.user.id, input)),
    bankDeposits: protectedProcedure.input(z.object({ cursor: z.string().regex(/^\d{1,20}$/).optional(), pageSize: z.number().int().min(1).max(100).optional(), currency: z.enum(["USD", "EUR", "GBP"]).optional() }).strict().optional()).query(({ ctx, input }) => listCustomerBankDeposits(ctx.user.id, input ?? {})),
    cancelDeposit: protectedProcedure.input(z.object({ depositId: z.number().int().positive() })).mutation(({ ctx, input }) => cancelCustomerBankDeposit(ctx.user.id, input.depositId)),
    attachDepositProof: protectedProcedure.input(z.object({
      depositId: z.number().int().positive(),
      storageKey: z.string().trim().max(320),
      fileName: z.string().trim().min(1).max(200),
      mimeType: z.string().trim().min(1).max(120),
      sizeBytes: z.number().int().positive(),
      sha256: z.string().regex(/^[a-fA-F0-9]{64}$/).optional(),
    }).strict()).mutation(({ ctx, input }) => attachCustomerDepositProof(ctx.user.id, input.depositId, input)),
    removeDepositProof: protectedProcedure.input(z.object({ depositId: z.number().int().positive() }).strict()).mutation(({ ctx, input }) => removeCustomerDepositProof(ctx.user.id, input.depositId)),
    disputeDeposit: protectedProcedure.input(z.object({ depositId: z.number().int().positive(), note: z.string().trim().min(10).max(1000) }).strict()).mutation(({ ctx, input }) => reportDepositDiscrepancy(ctx.user.id, input.depositId, input.note)),
    depositEvents: protectedProcedure.input(z.object({ depositId: z.number().int().positive() }).strict()).query(({ ctx, input }) => listDepositEvents(input.depositId, ctx.user.id)),
    // Crypto deposits (BTC / ETH / USDT). Each customer gets one permanent,
    // non-expiring address per enabled chain, derived watch-only from the
    // platform public key. There is intentionally no withdrawal route here.
    cryptoDepositAddresses: protectedProcedure.query(({ ctx }) => listCustomerCryptoDepositAddresses(ctx.user.id)),
    cryptoDepositSettings: protectedProcedure.query(() => getCryptoDepositSettings()),
    cryptoDeposits: protectedProcedure.input(z.object({ cursor: z.string().regex(/^\d{1,20}$/).optional(), pageSize: z.number().int().min(1).max(100).optional(), chain: z.enum(["BTC", "ETH", "USDT"]).optional() }).strict().optional()).query(({ ctx, input }) => listCustomerCryptoDeposits(ctx.user.id, input ?? {})),
    cryptoDepositEvents: protectedProcedure.input(z.object({ depositId: z.number().int().positive() }).strict()).query(({ ctx, input }) => listCryptoDepositEvents(input.depositId, ctx.user.id)),
    // Linked external wallets (BANK / CRYPTO / EWALLET). A customer links up to
    // three accounts they own. These are read-only references: no route moves
    // money out of a linked wallet, and an administrator can only review it.
    externalWallets: protectedProcedure.query(({ ctx }) => {
      if (ctx.user.role !== "user") throw new TRPCError({ code: "FORBIDDEN", message: "Linked wallets are available only to customer accounts." });
      return listCustomerExternalWallets(ctx.user.id);
    }),
    linkExternalWallet: protectedProcedure.input(z.object({
      walletType: z.enum(["BANK", "CRYPTO", "EWALLET"]),
      label: z.string().trim().max(80).optional(),
      identifier: z.string().trim().min(4).max(160),
      network: z.enum(["BTC", "ETH", "USDT"]).optional(),
      provider: z.string().trim().max(80).optional(),
      holderName: z.string().trim().max(120).optional(),
    }).strict()).mutation(({ ctx, input }) => {
      if (ctx.user.role !== "user") throw new TRPCError({ code: "FORBIDDEN", message: "Linked wallets are available only to customer accounts." });
      return linkExternalWallet(ctx.user.id, input);
    }),
    updateExternalWalletLabel: protectedProcedure.input(z.object({ walletId: z.number().int().positive(), label: z.string().trim().min(1).max(80) }).strict()).mutation(({ ctx, input }) => {
      if (ctx.user.role !== "user") throw new TRPCError({ code: "FORBIDDEN", message: "Linked wallets are available only to customer accounts." });
      return updateExternalWalletLabel(ctx.user.id, input.walletId, input.label);
    }),
    removeExternalWallet: protectedProcedure.input(z.object({ walletId: z.number().int().positive() }).strict()).mutation(({ ctx, input }) => {
      if (ctx.user.role !== "user") throw new TRPCError({ code: "FORBIDDEN", message: "Linked wallets are available only to customer accounts." });
      return removeExternalWallet(ctx.user.id, input.walletId);
    }),
    externalWalletEvents: protectedProcedure.input(z.object({ walletId: z.number().int().positive() }).strict()).query(({ ctx, input }) => listExternalWalletEvents(input.walletId, ctx.user.id)),
    walletPreferences: protectedProcedure.query(({ ctx }) => getCustomerWalletPreferences(ctx.user.id)),
    updateWalletPreferences: protectedProcedure.input(z.object({ tradingCurrency: z.string().min(2).max(32).optional(), swapCurrency: z.string().min(2).max(32).optional(), autoTopUpEnabled: z.boolean().optional(), withdrawalWhitelistEnabled: z.boolean().optional() })).mutation(({ ctx, input }) => updateCustomerWalletPreferences(ctx.user.id, input)),
    personalDetails: protectedProcedure.query(({ ctx }) => getCustomerPersonalDetails(ctx.user.id)),
    updatePersonalDetails: protectedProcedure.input(z.object({ firstName: z.string().trim().max(80).optional(), lastName: z.string().trim().max(80).optional(), gender: z.enum(["Male", "Female", "Other", "Prefer not to say"]).optional(), country: z.string().trim().max(80).optional(), state: z.string().trim().max(120).optional(), address: z.string().trim().max(255).optional(), telephone: z.string().trim().max(40).optional() })).mutation(({ ctx, input }) => updateCustomerPersonalDetails(ctx.user.id, input)),
    soundSettings: protectedProcedure.query(async () => { const raw = await getAppSetting("sound.settings"); try { return JSON.parse(raw || "{}"); } catch { return {}; } }),
    // Administrator-authored customer UI copy overrides. The customer workspace
    // fetches the enabled rules and applies them to the live DOM so an
    // administrator can edit existing customer copy without a redeploy.
    uiOverrides: protectedProcedure.query(({ ctx }) => {
      if (ctx.user.role !== "user") throw new TRPCError({ code: "FORBIDDEN", message: "Customer UI overrides are only read by the customer workspace." });
      return customerUiOverridesService.listEnabledCustomerUiOverrides();
    }),
    // The customer workspace reports the de-identified strings a page rendered so
    // the administrator editor can offer the exact strings to edit. Filtering,
    // de-duplication and capping happen server-side (see shared/customer-ui-strings.ts).
    reportUiStrings: protectedProcedure.input(z.object({
      section: z.string().trim().min(1).max(64),
      strings: z.array(z.string().max(400)).max(600),
    }).strict()).mutation(({ ctx, input }) => {
      if (ctx.user.role !== "user") throw new TRPCError({ code: "FORBIDDEN", message: "Customer UI strings are only reported by the customer workspace." });
      return customerUiStringsService.reportCustomerUiStrings(input.section, input.strings);
    }),
    transactionConsole: protectedProcedure.query(({ ctx }) => listTransactionConsoleEvents(ctx.user.id, ctx.req)),
    transactionConsolePulse: protectedProcedure.mutation(({ ctx }) => recordTransactionConsolePulse(ctx.user.id, ctx.req)),
    // Session primer: the first page of every investment-desk catalogue in one
    // bounded read, so the customer's menus paint instantly when they switch
    // between them while each desk's full catalogue loads on demand.
    deskHeads: protectedProcedure.query(({ ctx }) => buildCustomerDeskHeads(ctx.user.id)),
    popupLifecycle: protectedProcedure.input(z.object({ eventId: z.number().int().positive(), action: z.enum(["noticed","opened","dismissed"]) }).strict()).mutation(({ ctx, input }) => updatePopupLifecycle(ctx.user.id, input.eventId, input.action)),
    popupDeliveryStatus: protectedProcedure.input(z.object({ eventId: z.number().int().positive(), status: z.enum(["received","rendered"]), leaseToken: z.string().uuid() }).strict()).mutation(({ ctx, input }) => updatePopupDeliveryStatus(ctx.user.id, input.eventId, input.status, input.leaseToken)),
    opportunities: protectedProcedure.query(async ({ ctx }) => { const result=await listCustomerOpportunities(ctx.user.id,{customerSessionExecution:true,allowAutomaticExecution:true,consumeDelivery:true}); for (const trade of result.autoTrades||[]) { await recordTransactionConsoleEvent(ctx.user.id,ctx.req,{eventType:"DEBIT",status:"COMPLETED",title:"Automatic wallet debit posted",message:`${trade.symbol} available balance was debited for an automatic allocation under the saved controls.`,transactionCode:`auto-debit:${trade.tradeId}`,amountMinor:-trade.amountMinor,asset:trade.currency}); await recordTransactionConsoleEvent(ctx.user.id,ctx.req,{eventType:"INVESTMENT",status:"COMPLETED",title:"Automatic investment confirmed",message:`${trade.symbol} was allocated automatically from the available wallet balance under the saved customer and administrator controls.`,transactionCode:`auto-investment:${trade.tradeId}`,amountMinor:trade.amountMinor,asset:trade.currency}); const allocationNoticeResults=await Promise.allSettled([createNotification(ctx.user.id,"Automatic trading allocation confirmed",`${trade.symbol} was allocated from your available ${trade.currency} balance.`,{eventKey:`auto-trade-allocation:${trade.tradeId}`,category:"trading",priority:"normal",silent:true}),createNotification(ctx.user.id,"Balance debited",`Capital locked into trade: ${trade.amountMinor} minor units of ${trade.currency} were deducted from available balance.`,{eventKey:`auto-trade-debit:${trade.tradeId}`,category:"ledger_debit",priority:"normal",silent:true})]); if(allocationNoticeResults.some(outcome=>outcome.status==="rejected")) console.error("[Notifications] Automatic allocation notices failed after ledger commit."); } for (const settlement of result.settled||[]) { await recordTransactionConsoleEvent(ctx.user.id,ctx.req,{eventType:"CREDIT",status:"COMPLETED",title:"Trade earnings credited",message:`Trade ${settlement.tradeId} matured and ${settlement.rewardMinor} minor units of earnings were credited to the ${settlement.currency} wallet.`,transactionCode:`trade-reward:${settlement.tradeId}`,amountMinor:settlement.rewardMinor,asset:settlement.currency}); await recordTransactionConsoleEvent(ctx.user.id,ctx.req,{eventType:"TRADE_SETTLEMENT",status:"COMPLETED",title:"Trade principal released",message:`Trade ${settlement.tradeId} completed its duration and released principal plus earnings to your wallet.`,transactionCode:`trade-settlement:${settlement.tradeId}`,amountMinor:settlement.totalMinor,asset:settlement.currency}); const settlementNoticeResults=await Promise.allSettled([createNotification(ctx.user.id,"Trading reward confirmed",`Trade ${settlement.tradeId} completed and the recorded reward was credited to your ${settlement.currency} wallet.`,{eventKey:`trade-reward:${settlement.tradeId}`,category:"trading_reward",priority:"high"}),createNotification(ctx.user.id,"Balance credited",`Trade ${settlement.tradeId} settlement was recorded for ${settlement.currency}.`,{eventKey:`trade-settlement-credit:${settlement.tradeId}`,category:"ledger_credit",priority:"normal",silent:true})]); if(settlementNoticeResults.some(outcome=>outcome.status==="rejected")) console.error("[Notifications] Automatic settlement notices failed after ledger commit."); } for (const missed of result.missed||[]) await recordTransactionConsoleEvent(ctx.user.id,ctx.req,{eventType:"MISSED_OPPORTUNITY",status:"MISSED",title:`Missed opportunity · ${missed.symbol}`,message:`The opportunity was recorded because the required wallet balance was unavailable. Estimated reward only; no debit occurred.`,transactionCode:`missed-opportunity:${missed.id}`,amountMinor:missed.potentialRewardMinor,asset:missed.currency}); const safeObject=(value:any)=>{if(!value||typeof value!=="object")return value;const safe:any=stripCustomerFeedInternalObjects(value);delete safe.packageName;delete safe.packageId;delete safe.packageSubscriptionId;delete safe.activationKey;delete safe.packageTermsVersion;delete safe.termsSnapshotJson;delete safe.qualifyingBalanceUsdMinor;delete safe.packageMinimumTradeMinor;delete safe.packageMaximumTradeMinor;delete safe.packageQuota;return safe;}; return {...result,customerPackageName:await resolveCustomerPackageName(ctx.user.id),offers:result.offers.map(safeObject),missed:result.missed.map(safeObject),autoTrades:result.autoTrades.map(safeObject),settled:result.settled.map(safeObject),delivery:safeObject(result.delivery)}; }),
    trades: protectedProcedure.query(async ({ ctx }) => (await listTrades(ctx.user.id)).map((value:any) => { const safe:any=stripCustomerFeedInternalObjects(value); delete safe.packageName; delete safe.packageId; delete safe.packageSubscriptionId; delete safe.activationKey; delete safe.packageTermsVersion; delete safe.termsSnapshotJson; delete safe.qualifyingBalanceUsdMinor; delete safe.packageMinimumTradeMinor; delete safe.packageMaximumTradeMinor; delete safe.packageQuota; return safe; })),
    settle: protectedProcedure.input(z.object({ tradeId: z.number().int().positive() })).mutation(async () => { throw new TRPCError({ code: "FORBIDDEN", message: "Settlement is performed manually by an administrator after the external payment is confirmed." }); }),
    notifications: protectedProcedure.query(({ ctx }) => listCustomerNotifications(ctx.user.id)),
    notificationHistory: protectedProcedure.input(z.object({ cursor: z.string().max(100).optional(), limit: z.number().int().min(1).max(100).optional() }).optional()).query(({ ctx, input }) => listCustomerNotificationPage(ctx.user.id, input?.cursor, input?.limit)),
    notificationUnreadCount: protectedProcedure.query(({ ctx }) => getCustomerNotificationUnreadCount(ctx.user.id)),
    notificationCategoryVisibility: protectedProcedure.query(() => getNotificationCategoryVisibility()),
    notificationEventCursor: protectedProcedure.query(({ ctx }) => listNotificationEventCursor(ctx.user.id)),
    markNotificationsRead: protectedProcedure.input(z.object({ id: z.number().int().positive().optional() }).optional()).mutation(({ ctx, input }) => markCustomerNotificationsRead(ctx.user.id, input?.id)),
    deleteNotification: protectedProcedure.input(z.object({ id: z.number().int().positive() })).mutation(({ ctx, input }) => deleteCustomerNotification(ctx.user.id, input.id)),
    emailPreferences: protectedProcedure.query(({ ctx }) => getCustomerEmailPreferences(ctx.user.id)),
    updateEmailPreferences: protectedProcedure.input(z.object({ dailyTradingReports: z.boolean().optional(), systemAlerts: z.boolean().optional(), transactionAlerts: z.boolean().optional(), adminMessages: z.boolean().optional() })).mutation(({ ctx, input }) => updateCustomerEmailPreferences(ctx.user.id, input)),
    // The customer's own time zone, used server-side so the daily opportunity
    // allowance and remaining-offer count reset at their local midnight.
    timezonePreference: protectedProcedure.query(({ ctx }) => getCustomerTimeZonePreference(ctx.user.id)),
    updateTimezonePreference: protectedProcedure.input(z.object({ timezone: z.string().trim().min(1).max(80) })).mutation(({ ctx, input }) => updateCustomerTimeZonePreference(ctx.user.id, input.timezone)),
    emailStatus: protectedProcedure.query(async ({ ctx }) => ({ emailVerified: (await ensureCustomerControls(ctx.user.id)).emailVerified })),
    stakeEarn: router({
      dashboard: protectedProcedure.query(async ({ ctx }) => { const result=await getStakeDashboard(ctx.user.id); for (const event of result.events.filter((item:any)=>["reward.posted","position.completed"].includes(item.eventType))) await recordTransactionConsoleEvent(ctx.user.id,ctx.req,{eventType:event.eventType === "reward.posted" ? "REWARD_POSTED" : "POSITION_SETTLED",status:"COMPLETED",title:event.eventType === "reward.posted" ? "Reward posting completed" : "Position settlement completed",message:`${event.eventType} was committed to your account.`,transactionCode:`stake-event:${event.id}`,amountMinor:event.amountMinor,asset:event.asset,metadata:{positionId:event.positionId}}); return result; }),
      allocate: protectedProcedure.input(z.object({ productId: z.number().int().positive(), amountMinor: z.number().int().positive(), idempotencyKey: z.string().min(8).max(160), compounding: z.boolean().optional(), maturityAction: z.enum(["SETTLE", "ROLLOVER"]).optional(), referralCode: z.string().trim().max(20).optional() })).mutation(async ({ ctx, input }) => { const result=await allocateStake(ctx.user.id,input); await recordTransactionConsoleEvent(ctx.user.id,ctx.req,{eventType:"DEBIT",status:"COMPLETED",title:"Wallet debit posted",message:`${result.asset} available balance was debited and locked for the Stake & Earn position.`,transactionCode:`debit:${result.positionCode}`,amountMinor:-result.principalMinor,asset:result.asset,metadata:{positionId:result.positionId}}); await recordTransactionConsoleEvent(ctx.user.id,ctx.req,{eventType:"INVESTMENT",status:"COMPLETED",title:"Stake investment confirmed",message:`${result.asset} principal was reserved from the available balance and the position is active.`,transactionCode:`investment:${result.positionCode}`,amountMinor:result.principalMinor,asset:result.asset,metadata:{positionId:result.positionId}}); return result; }),
      cancel: protectedProcedure.input(z.object({ positionId: z.number().int().positive(), idempotencyKey: z.string().min(8).max(160) })).mutation(async ({ ctx, input }) => { const result=await cancelStake(ctx.user.id, input.positionId, input.idempotencyKey); await recordTransactionConsoleEvent(ctx.user.id,ctx.req,{eventType:"CREDIT",status:"COMPLETED",title:"Wallet credit posted",message:`Position ${input.positionId} was cancelled and principal was released back to the available wallet balance.`,transactionCode:`credit:stake:${input.positionId}`,asset:"USD",metadata:{positionId:input.positionId}}); return result; }),
      topUp: protectedProcedure.input(z.object({ positionId: z.number().int().positive(), amountMinor: z.number().int().positive(), idempotencyKey: z.string().min(8).max(160) })).mutation(async ({ ctx, input }) => { const result=await topUpStake(ctx.user.id, input); await recordTransactionConsoleEvent(ctx.user.id,ctx.req,{eventType:"DEBIT",status:"COMPLETED",title:"Stake top-up posted",message:`Position ${result.positionId} was topped up by ${result.addedMinor} minor units of ${(result as any).asset||"USD"}.`,transactionCode:`stake-topup:${result.positionId}`,amountMinor:-result.addedMinor,asset:(result as any).asset||"USD",metadata:{positionId:result.positionId}}); return result; }),
      setMaturityAction: protectedProcedure.input(z.object({ positionId: z.number().int().positive(), maturityAction: z.enum(["SETTLE", "ROLLOVER"]) })).mutation(({ ctx, input }) => setPositionMaturityAction(ctx.user.id, input.positionId, input.maturityAction)),
      createGoal: protectedProcedure.input(z.object({ label: z.string().trim().min(2).max(120), targetMinor: z.number().int().positive().max(Number.MAX_SAFE_INTEGER), productId: z.number().int().positive() })).mutation(({ ctx, input }) => createStakeGoal(ctx.user.id, input)),
      deleteGoal: protectedProcedure.input(z.object({ goalId: z.number().int().positive() })).mutation(({ ctx, input }) => deleteStakeGoal(ctx.user.id, input.goalId)),
      joinWaitlist: protectedProcedure.input(z.object({ productId: z.number().int().positive() })).mutation(({ ctx, input }) => joinStakeWaitlist(ctx.user.id, input.productId)),
      leaveWaitlist: protectedProcedure.input(z.object({ productId: z.number().int().positive() })).mutation(({ ctx, input }) => leaveStakeWaitlist(ctx.user.id, input.productId)),
      project: protectedProcedure.input(z.object({ amountMinor: z.number().int().positive(), annualRateBps: z.number().int().min(0).max(100000), durationDays: z.number().int().positive(), compounding: z.boolean().optional() })).query(({ input }) => projectStake(input)),
    }),
    treasuryBonds: router({
      market: protectedProcedure.query(({ ctx }) => getTreasuryBondDashboard(ctx.user.id)),
      fundingQuote: protectedProcedure.input(z.object({
        amountMinor: z.number().int().min(0).max(100_000_000),
        fundingSource: z.string().trim().min(2).max(24).optional(),
      })).query(({ ctx, input }) => quoteTreasuryBondPurchase(ctx.user.id, input)),
      purchase: protectedProcedure.input(z.object({
        instrumentId: z.string().min(2).max(80),
        amountMinor: z.number().int().positive().max(100_000_000),
        fundingSource: z.string().trim().min(2).max(24).optional(),
        idempotencyKey: z.string().min(8).max(160),
      })).mutation(async ({ ctx, input }) => {
        const result = await purchaseTreasuryBond(ctx.user.id, input);
        await recordTransactionConsoleEvent(ctx.user.id, ctx.req, {
          eventType: "INVESTMENT",
          status: "COMPLETED",
          title: "Treasury bond purchased",
          message: `${result.instrumentName} was purchased and ${result.principalMinor} minor units of ${result.currency} principal were reserved from the available balance (funding source: ${result.fundingSource}).`,
          transactionCode: `treasury-bond:${result.positionCode}`,
          amountMinor: result.principalMinor,
          asset: result.currency,
          metadata: { positionCode: result.positionCode, instrumentId: result.instrumentId, fundingSource: result.fundingSource },
        });
        return result;
      }),
      project: protectedProcedure.input(z.object({
        amountMinor: z.number().int().positive().max(100_000_000),
        ratePct: z.number().min(0).max(100),
        years: z.number().positive().max(60),
      })).query(({ input }) => ({
        projectedProfitMinor: projectTreasuryBondProfit(input.amountMinor, input.ratePct, input.years),
        projectedEndingMinor: input.amountMinor + projectTreasuryBondProfit(input.amountMinor, input.ratePct, input.years),
      })),
    }),
    cooperateDept: router({
      market: protectedProcedure.query(({ ctx }) => getCooperateDeptDashboard(ctx.user.id)),
      fundingQuote: protectedProcedure.input(z.object({
        amountMinor: z.number().int().min(0).max(100_000_000),
        fundingSource: z.string().trim().min(2).max(24).optional(),
      })).query(({ ctx, input }) => quoteCooperateDeptPurchase(ctx.user.id, input)),
      purchase: protectedProcedure.input(z.object({
        companyId: z.string().min(2).max(80),
        amountMinor: z.number().int().positive().max(100_000_000),
        ownershipBasis: z.enum(["SHARES", "FULL_OWNERSHIP", "ASSET_PURCHASE"]),
        fundingSource: z.string().trim().min(2).max(24).optional(),
        idempotencyKey: z.string().min(8).max(160),
      })).mutation(async ({ ctx, input }) => {
        const result = await purchaseCooperateDeptCompany(ctx.user.id, input);
        await recordTransactionConsoleEvent(ctx.user.id, ctx.req, {
          eventType: "INVESTMENT",
          status: "COMPLETED",
          title: "Cooperate Dept purchase recorded",
          message: `${result.companyName} received a ${result.ownershipBasis} purchase of ${result.amountMinor} minor units of ${result.currency}, funded from ${result.fundingSource === "COMBINED" ? "combined wallets" : result.fundingSource} from the available balance.`,
          transactionCode: `cooperate-dept:${result.positionCode}`,
          amountMinor: result.amountMinor,
          asset: result.currency,
          metadata: { positionCode: result.positionCode, companyId: result.companyId, fundingSource: result.fundingSource },
        });
        return result;
      }),
    }),
    litigationFunds: router({
      market: protectedProcedure.query(({ ctx }) => getLitigationFundsDashboard(ctx.user.id)),
      fundingQuote: protectedProcedure.input(z.object({
        amountMinor: z.number().int().min(0).max(100_000_000),
        fundingSource: z.string().trim().min(2).max(24).optional(),
      })).query(({ ctx, input }) => quoteLitigationFundPurchase(ctx.user.id, input)),
      purchase: protectedProcedure.input(z.object({
        instrumentType: z.enum(["CASE", "BUNDLE"]),
        instrumentId: z.string().min(2).max(80),
        amountMinor: z.number().int().positive().max(100_000_000),
        fundingSource: z.string().trim().min(2).max(24).optional(),
        idempotencyKey: z.string().min(8).max(160),
      })).mutation(async ({ ctx, input }) => {
        const result = await purchaseLitigationFund(ctx.user.id, input);
        await recordTransactionConsoleEvent(ctx.user.id, ctx.req, {
          eventType: "INVESTMENT",
          status: "COMPLETED",
          title: "Litigation Funds commitment recorded",
          message: `${result.instrumentName} received a ${result.instrumentType === "CASE" ? "case-share" : "bundle"} commitment of ${result.amountMinor} minor units of ${result.currency}, funded from ${result.fundingSource === "COMBINED" ? "combined wallets" : result.fundingSource} from the available balance.`,
          transactionCode: `litigation-funds:${result.positionCode}`,
          amountMinor: result.amountMinor,
          asset: result.currency,
          metadata: { positionCode: result.positionCode, instrumentId: result.instrumentId, instrumentType: result.instrumentType, fundingSource: result.fundingSource },
        });
        return result;
      }),
    }),
    ipRoyalties: router({
      market: protectedProcedure.query(({ ctx }) => getIpRoyaltiesDashboard(ctx.user.id)),
      fundingQuote: protectedProcedure.input(z.object({
        amountMinor: z.number().int().min(0).max(100_000_000),
        fundingSource: z.string().trim().min(2).max(24).optional(),
      })).query(({ ctx, input }) => quoteIpRoyaltyPurchase(ctx.user.id, input)),
      purchase: protectedProcedure.input(z.object({
        instrumentType: z.enum(["RIGHT", "PORTFOLIO"]),
        instrumentId: z.string().min(2).max(80),
        amountMinor: z.number().int().positive().max(100_000_000),
        fundingSource: z.string().trim().min(2).max(24).optional(),
        idempotencyKey: z.string().min(8).max(160),
      })).mutation(async ({ ctx, input }) => {
        const result = await purchaseIpRoyalty(ctx.user.id, input);
        await recordTransactionConsoleEvent(ctx.user.id, ctx.req, {
          eventType: "INVESTMENT",
          status: "COMPLETED",
          title: "IP Royalties commitment recorded",
          message: `${result.instrumentName} received a ${result.instrumentType === "RIGHT" ? "right-share" : "portfolio"} commitment of ${result.amountMinor} minor units of ${result.currency}, funded from ${result.fundingSource === "COMBINED" ? "combined wallets" : result.fundingSource} from the available balance.`,
          transactionCode: `ip-royalties:${result.positionCode}`,
          amountMinor: result.amountMinor,
          asset: result.currency,
          metadata: { positionCode: result.positionCode, instrumentId: result.instrumentId, instrumentType: result.instrumentType, fundingSource: result.fundingSource },
        });
        return result;
      }),
    }),
    musicRoyalties: router({
      market: protectedProcedure.query(({ ctx }) => getMusicRoyaltiesDashboard(ctx.user.id)),
      fundingQuote: protectedProcedure.input(z.object({
        amountMinor: z.number().int().min(0).max(100_000_000),
        fundingSource: z.string().trim().min(2).max(24).optional(),
      })).query(({ ctx, input }) => quoteMusicPurchase(ctx.user.id, input)),
      purchase: protectedProcedure.input(z.object({
        instrumentId: z.string().min(2).max(80),
        amountMinor: z.number().int().positive().max(100_000_000),
        fundingSource: z.string().trim().min(2).max(24).optional(),
        idempotencyKey: z.string().min(8).max(160),
      })).mutation(async ({ ctx, input }) => {
        const result = await purchaseMusicOpportunity(ctx.user.id, input);
        await recordTransactionConsoleEvent(ctx.user.id, ctx.req, {
          eventType: "INVESTMENT",
          status: "COMPLETED",
          title: "Music Royalties investment recorded",
          message: `${result.instrumentName} received a music opportunity commitment of ${result.amountMinor} minor units of ${result.currency}, funded from ${result.fundingSource === "COMBINED" ? "combined wallets" : result.fundingSource} from the available balance.`,
          transactionCode: `music-royalties:${result.positionCode}`,
          amountMinor: result.amountMinor,
          asset: result.currency,
          metadata: { positionCode: result.positionCode, instrumentId: result.instrumentId, musicType: result.musicType, fundingSource: result.fundingSource },
        });
        return result;
      }),
    }),
    agroInvestment: router({
      market: protectedProcedure.query(({ ctx }) => getAgroInvestmentDashboard(ctx.user.id)),
      fundingQuote: protectedProcedure.input(z.object({
        amountMinor: z.number().int().min(0).max(100_000_000),
        fundingSource: z.string().trim().min(2).max(24).optional(),
      })).query(({ ctx, input }) => quoteAgroPurchase(ctx.user.id, input)),
      purchase: protectedProcedure.input(z.object({
        instrumentId: z.string().min(2).max(80),
        amountMinor: z.number().int().positive().max(100_000_000),
        fundingSource: z.string().trim().min(2).max(24).optional(),
        idempotencyKey: z.string().min(8).max(160),
      })).mutation(async ({ ctx, input }) => {
        const result = await purchaseAgroOpportunity(ctx.user.id, input);
        await recordTransactionConsoleEvent(ctx.user.id, ctx.req, {
          eventType: "INVESTMENT",
          status: "COMPLETED",
          title: "Agro Investment recorded",
          message: `${result.instrumentName} received an agriculture opportunity commitment of ${result.amountMinor} minor units of ${result.currency}, funded from ${result.fundingSource === "COMBINED" ? "combined wallets" : result.fundingSource} from the available balance.`,
          transactionCode: `agro-investments:${result.positionCode}`,
          amountMinor: result.amountMinor,
          asset: result.currency,
          metadata: { positionCode: result.positionCode, instrumentId: result.instrumentId, agroType: result.agroType, fundingSource: result.fundingSource },
        });
        return result;
      }),
    }),
    carbonCredit: router({
      market: protectedProcedure.query(({ ctx }) => getCarbonInvestmentDashboard(ctx.user.id)),
      fundingQuote: protectedProcedure.input(z.object({
        amountMinor: z.number().int().min(0).max(100_000_000),
        fundingSource: z.string().trim().min(2).max(24).optional(),
      })).query(({ ctx, input }) => quoteCarbonPurchase(ctx.user.id, input)),
      purchase: protectedProcedure.input(z.object({
        instrumentId: z.string().min(2).max(80),
        amountMinor: z.number().int().positive().max(100_000_000),
        fundingSource: z.string().trim().min(2).max(24).optional(),
        idempotencyKey: z.string().min(8).max(160),
      })).mutation(async ({ ctx, input }) => {
        const result = await purchaseCarbonOpportunity(ctx.user.id, input);
        await recordTransactionConsoleEvent(ctx.user.id, ctx.req, {
          eventType: "INVESTMENT",
          status: "COMPLETED",
          title: "Carbon Credit recorded",
          message: `${result.instrumentName} received a carbon-credit commitment of ${result.amountMinor} minor units of ${result.currency}, funded from ${result.fundingSource === "COMBINED" ? "combined wallets" : result.fundingSource} from the available balance.`,
          transactionCode: `carbon-credits:${result.positionCode}`,
          amountMinor: result.amountMinor,
          asset: result.currency,
          metadata: { positionCode: result.positionCode, instrumentId: result.instrumentId, creditType: result.creditType, fundingSource: result.fundingSource },
        });
        return result;
      }),
    }),
    greenEnergy: router({
      market: protectedProcedure.query(({ ctx }) => getGreenEnergyInvestmentDashboard(ctx.user.id)),
      fundingQuote: protectedProcedure.input(z.object({
        amountMinor: z.number().int().min(0).max(100_000_000),
        fundingSource: z.string().trim().min(2).max(24).optional(),
      })).query(({ ctx, input }) => quoteGreenEnergyPurchase(ctx.user.id, input)),
      purchase: protectedProcedure.input(z.object({
        instrumentId: z.string().min(2).max(80),
        amountMinor: z.number().int().positive().max(100_000_000),
        fundingSource: z.string().trim().min(2).max(24).optional(),
        idempotencyKey: z.string().min(8).max(160),
      })).mutation(async ({ ctx, input }) => {
        const result = await purchaseGreenEnergyOpportunity(ctx.user.id, input);
        await recordTransactionConsoleEvent(ctx.user.id, ctx.req, {
          eventType: "INVESTMENT",
          status: "COMPLETED",
          title: "Green Energy recorded",
          message: `${result.instrumentName} received a green-energy commitment of ${result.amountMinor} minor units of ${result.currency}, funded from ${result.fundingSource === "COMBINED" ? "combined wallets" : result.fundingSource} from the available balance.`,
          transactionCode: `green-energy:${result.positionCode}`,
          amountMinor: result.amountMinor,
          asset: result.currency,
          metadata: { positionCode: result.positionCode, instrumentId: result.instrumentId, energyType: result.energyType, fundingSource: result.fundingSource },
        });
        return result;
      }),
    }),
    lending: router({
      desk: protectedProcedure.query(({ ctx }) => getLendingDesk(ctx.user.id)),
      loan: protectedProcedure.input(z.object({ loanId: z.string().trim().min(1).max(80) })).query(({ ctx, input }) => getLendingLoanView(ctx.user.id, input.loanId)),
      fundingQuote: protectedProcedure.input(z.object({
        loanId: z.string().trim().min(1).max(80),
        amountMinor: z.number().int().min(0).max(100_000_000),
        fundingSource: z.string().trim().min(2).max(24).optional(),
      })).query(({ ctx, input }) => quoteLendingFunding(ctx.user.id, input)),
      fund: protectedProcedure.input(z.object({
        loanId: z.string().trim().min(1).max(80),
        amountMinor: z.number().int().positive().max(100_000_000),
        fundingSource: z.string().trim().min(2).max(24).optional(),
        idempotencyKey: z.string().min(8).max(160),
      })).mutation(async ({ ctx, input }) => {
        const result = await fundLendingLoan(ctx.user.id, input);
        await recordTransactionConsoleEvent(ctx.user.id, ctx.req, {
          eventType: "INVESTMENT",
          status: "COMPLETED",
          title: "Lending position opened",
          message: `${result.loanTitle} received a lending commitment of ${result.amountMinor} minor units of ${result.currency}, funded from ${result.fundingSource === "COMBINED" ? "combined wallets" : result.fundingSource} from the available balance.`,
          transactionCode: `lending:${result.positionCode}`,
          amountMinor: result.amountMinor,
          asset: result.currency,
          metadata: { positionCode: result.positionCode, loanId: result.loanId, expectedInterestBps: result.expectedInterestBps, fundingSource: result.fundingSource },
        });
        return result;
      }),
      placeBid: protectedProcedure.input(z.object({
        loanId: z.string().trim().min(1).max(80),
        bidInterestBps: z.number().int().positive().max(100_000),
        amountMinor: z.number().int().positive().max(100_000_000),
        tenureMonths: z.number().int().positive().max(600),
        idempotencyKey: z.string().min(8).max(160),
      })).mutation(async ({ ctx, input }) => {
        const result = await placeLendingBid(ctx.user.id, input);
        await recordTransactionConsoleEvent(ctx.user.id, ctx.req, {
          eventType: "BID",
          status: "PENDING",
          title: "Lending bid placed",
          message: `Your bid of ${result.bid.bidInterestBps} bps over ${result.bid.tenureMonths} months${result.isLeading ? " now leads the auction" : " was recorded"} with ${result.bidCount} live bid${result.bidCount === 1 ? "" : "s"}.`,
          amountMinor: result.bid.amountMinor,
          asset: "USD",
          metadata: { bidId: result.bid.id, loanId: input.loanId, isLeading: result.isLeading, topBidBps: result.topBidBps },
        });
        return result;
      }),
      raiseBid: protectedProcedure.input(z.object({
        bidId: z.string().trim().min(1).max(80),
        bidInterestBps: z.number().int().positive().max(100_000),
        idempotencyKey: z.string().min(8).max(160),
      })).mutation(({ ctx, input }) => raiseLendingBid(ctx.user.id, input)),
      withdrawBid: protectedProcedure.input(z.object({ bidId: z.string().trim().min(1).max(80) })).mutation(({ ctx, input }) => withdrawLendingBid(ctx.user.id, input.bidId)),
    }),
    tender: router({
      // Customer Tender Bid desk: real ingested tenders only.
      overview: protectedProcedure.query(() => getTenderDeskOverview()),
      // Instant head: the newest rows, painted the moment the menu opens while
      // the full catalogue is still being read. A strict prefix of `overview`.
      overviewHead: protectedProcedure.query(() => getTenderDeskHead()),
      // Incremental catalogue: the customer desk reads every country's newest
      // rows first, then streams the rest page by page, painting each page as it
      // arrives so the grid fills and the summary counts climb live.
      deskCoverage: protectedProcedure.query(() => getTenderDeskCoverage()),
      deskPage: protectedProcedure.input(z.object({
        offset: z.number().int().min(0).max(TENDER_DESK_MAX_ROWS),
        limit: z.number().int().min(1).max(TENDER_DESK_PAGE_ROWS).optional(),
      })).query(({ input }) => getTenderDeskPage(input)),
      // Browser-memory window: the newest rows plus a content version. The desk
      // caches this in the browser so re-opening the menu paints instantly, and
      // a caller that already holds `version` gets `notModified` (no rows) so an
      // unchanged catalogue never triggers a fresh read.
      deskSnapshot: protectedProcedure.input(z.object({
        version: z.string().trim().max(120).optional(),
      })).query(({ input }) => getTenderDeskSnapshot({ version: input.version })),
      detail: protectedProcedure.input(z.object({ tenderId: z.number().int().positive() })).query(({ input }) => getCustomerTender(input.tenderId)),
      // The customer's own bids and combined eligible balance, for the bid panel.
      bidContext: protectedProcedure.query(({ ctx }) => getTenderBidContext(ctx.user.id)),
      // Fail-closed, idempotent bid placement. Records no bid when the balance is short.
      placeBid: protectedProcedure.input(z.object({
        tenderId: z.number().int().positive(),
        idempotencyKey: z.string().min(8).max(160),
      })).mutation(({ ctx, input }) => placeTenderBid(ctx.user.id, input)),
      // Optional PDF supporting documents for a bid the customer owns. The
      // document catalogue and the customer's own documents; registration runs
      // only after the bytes have been uploaded to the private store.
      documentTypes: protectedProcedure.query(() => TENDER_BID_DOCUMENT_CATALOGUE),
      documents: protectedProcedure.query(({ ctx }) => listTenderBidDocumentsForCustomer(ctx.user.id)),
      addDocument: protectedProcedure.input(z.object({
        bidId: z.number().int().positive(),
        documentType: z.enum(TENDER_BID_DOCUMENT_TYPES),
        storageKey: z.string().trim().min(1).max(512),
        fileName: z.string().trim().min(1).max(255),
      })).mutation(({ ctx, input }) => addTenderBidDocument(ctx.user.id, input)),
    }),
    mining: router({
      dashboard: protectedProcedure.query(({ ctx }) => mining.getCustomerMiningDashboard(ctx.user.id)),
      packages: protectedProcedure.query(({ ctx }) => mining.listCustomerMiningPackages(ctx.user.id)),
      boostStatus: protectedProcedure.query(({ ctx }) => mining.getCustomerMiningBoostStatus(ctx.user.id)),
      purchasePackage: protectedProcedure.input(z.object({ packageVersionId: z.number().int().positive(), idempotencyKey: z.string().min(8).max(160), paymentAsset: z.string().min(2).max(12).optional() })).mutation(({ ctx, input }) => mining.purchaseCustomerMiningPackage(ctx.user.id, input)),
      quotePurchase: protectedProcedure.input(z.object({ packageVersionId: z.number().int().positive(), paymentAsset: z.string().min(2).max(12).optional() })).mutation(({ ctx, input }) => mining.createCustomerMiningPurchaseQuote(ctx.user.id, input)),
      confirmPurchase: protectedProcedure.input(z.object({ quoteId: z.number().int().positive(), idempotencyKey: z.string().min(8).max(160), acceptedTerms: z.boolean() })).mutation(({ ctx, input }) => mining.confirmCustomerMiningPurchase(ctx.user.id, input)),
      activateBoost: protectedProcedure.input(z.object({ idempotencyKey: z.string().min(8).max(160) })).mutation(({ ctx, input }) => mining.activateCustomerMiningBoost(ctx.user.id, input)),
      updateConversionPreference: protectedProcedure.input(z.object({ enabled: z.boolean(), targetDenomination: z.string().min(2).max(12), minimumThreshold: z.string().min(1).max(64) })).mutation(({ ctx, input }) => mining.updateCustomerMiningConversionPreference(ctx.user.id, input)),
      quoteSwap: protectedProcedure.input(z.object({ tokenAmount: z.string().min(1).max(64), targetAsset: z.string().min(2).max(12) })).mutation(({ ctx, input }) => mining.createCustomerMiningSwapQuote(ctx.user.id, input)),
      confirmSwap: protectedProcedure.input(z.object({ quoteId: z.number().int().positive(), idempotencyKey: z.string().min(8).max(160) })).mutation(({ ctx, input }) => mining.confirmCustomerMiningSwap(ctx.user.id, input)),
      transactions: protectedProcedure.query(({ ctx }) => mining.listCustomerMiningTransactions(ctx.user.id)),
    }),
  }),

  adminOperations: router({
    // "Edit Content → Customer UI": administrator-authored search/replace rules
    // applied to the live customer DOM. Every write is audited with a reason.
    uiContent: router({
      list: adminProcedure.query(() => customerUiOverridesService.listAdminUiOverrides()),
      save: adminProcedure.input(z.object({
        id: z.number().int().positive().optional(),
        scopeType: z.enum(["section", "global"]),
        section: z.string().trim().max(64).nullable().optional(),
        searchText: z.string().min(1).max(400),
        replaceText: z.string().max(400),
        matchMode: z.enum(["contains", "exact"]),
        enabled: z.boolean().optional(),
        reason: z.string().trim().min(5).max(500),
      }).strict()).mutation(({ ctx, input }) => customerUiOverridesService.saveUiOverride(ctx.user.id, input)),
      remove: adminProcedure.input(z.object({
        id: z.number().int().positive(),
        reason: z.string().trim().min(5).max(500),
      }).strict()).mutation(({ ctx, input }) => customerUiOverridesService.deleteUiOverride(ctx.user.id, input.id, input.reason)),
      setEnabled: adminProcedure.input(z.object({
        id: z.number().int().positive(),
        enabled: z.boolean(),
        reason: z.string().trim().min(5).max(500),
      }).strict()).mutation(({ ctx, input }) => customerUiOverridesService.setUiOverrideEnabled(ctx.user.id, input.id, input.enabled, input.reason)),
      // The exact de-identified strings the customer portal reported for a page,
      // so the editor can offer them instead of a blind search box.
      strings: adminProcedure.input(z.object({
        section: z.string().trim().min(1).max(64),
      }).strict()).query(({ input }) => customerUiStringsService.listCustomerUiStrings(input.section)),
      // Cross-page search over the whole catalogue: proves the copy really
      // exists — and on which page — before a change can be submitted, so a
      // rule can never target text that is not there.
      search: adminProcedure.input(z.object({
        query: z.string().trim().min(2).max(120),
        limit: z.number().int().min(1).max(100).optional(),
      }).strict()).query(({ input }) => customerUiStringsService.searchCustomerUiStrings(input.query, input.limit)),
      // The recent administrator changes that affected a page (append-only audit).
      history: adminProcedure.input(z.object({
        section: z.string().trim().min(1).max(64),
        limit: z.number().int().min(1).max(200).optional(),
      }).strict()).query(({ input }) => customerUiOverridesService.listUiOverrideHistory(input.section, input.limit)),
    }),
    // "Theme Colors": per-theme customer-portal colour overrides. Every write is
    // audited with a reason and inherits the administrator role gate + mutation
    // rate limit from adminProcedure.
    themeColors: router({
      list: adminProcedure.query(() => themeColorsService.listAdminThemeColorOverrides()),
      save: adminProcedure.input(z.object({
        theme: z.string().trim().min(1).max(40),
        scopeType: z.enum(["token", "region"]).optional(),
        tokenKey: z.string().trim().max(40).optional(),
        regionKey: z.string().trim().max(60).optional(),
        slot: z.string().trim().max(40).optional(),
        colorValue: z.string().trim().min(1).max(64),
        enabled: z.boolean().optional(),
        reason: z.string().trim().min(5).max(500),
      }).strict()).mutation(({ ctx, input }) => themeColorsService.saveThemeColorOverride(ctx.user.id, input)),
      resetToken: adminProcedure.input(z.object({
        theme: z.string().trim().min(1).max(40),
        tokenKey: z.string().trim().min(1).max(40),
        reason: z.string().trim().min(5).max(500),
      }).strict()).mutation(({ ctx, input }) => themeColorsService.resetThemeColorToken(ctx.user.id, input)),
      resetRegion: adminProcedure.input(z.object({
        theme: z.string().trim().min(1).max(40),
        regionKey: z.string().trim().min(1).max(60),
        slot: z.string().trim().min(1).max(40),
        reason: z.string().trim().min(5).max(500),
      }).strict()).mutation(({ ctx, input }) => themeColorsService.resetThemeColorRegion(ctx.user.id, input)),
      resetTheme: adminProcedure.input(z.object({
        theme: z.string().trim().min(1).max(40),
        reason: z.string().trim().min(5).max(500),
      }).strict()).mutation(({ ctx, input }) => themeColorsService.resetThemeColors(ctx.user.id, input)),
      copyFromTheme: adminProcedure.input(z.object({
        fromTheme: z.string().trim().min(1).max(40),
        toTheme: z.string().trim().min(1).max(40),
        includeRegions: z.boolean().optional(),
        reason: z.string().trim().min(5).max(500),
      }).strict()).mutation(({ ctx, input }) => themeColorsService.copyThemePalette(ctx.user.id, input)),
      history: adminProcedure.input(z.object({
        limit: z.number().int().min(1).max(200).optional(),
      }).strict().optional()).query(({ input }) => themeColorHistoryService.listThemeColorHistory(input ?? {})),
      revert: adminProcedure.input(z.object({
        auditId: z.number().int().positive(),
        reason: z.string().trim().min(5).max(500),
      }).strict()).mutation(({ ctx, input }) => themeColorsService.revertThemeColorChange(ctx.user.id, input)),
    }),
    // "Terms & Conditions": the administrator authors the full-page document
    // every customer must accept on first sign-in. Every save is audited with a
    // reason and inherits the administrator role gate + mutation rate limit.
    customerTerms: router({
      get: adminProcedure.query(() => getCustomerTermsContent()),
      save: adminProcedure.input(z.object({
        content: z.unknown(),
        reason: z.string().trim().min(5).max(500),
      }).strict()).mutation(({ ctx, input }) => saveCustomerTermsContent(ctx.user.id, input.content, input.reason)),
      history: adminProcedure.input(z.object({
        limit: z.number().int().min(1).max(200).optional(),
      }).strict().optional()).query(({ input }) => listCustomerTermsAudit(input?.limit)),
    }),
    // "Stake & Earn": the dedicated administrator menu for the staking desk.
    // Products created here are the exact rows the customer portal sells from,
    // so publishing a product makes it immediately purchasable. Every write is
    // audited and inherits the administrator role gate + mutation rate limit.
    stakeEarn: router({
      overview: adminProcedure.query(() => getAdminStakeOverview()),
      products: adminProcedure.query(() => listAdminStakeProducts()),
      positions: adminProcedure.input(z.object({
        status: z.string().trim().max(40).optional(),
        search: z.string().trim().max(120).optional(),
        limit: z.number().int().min(1).max(200).optional(),
        cursor: z.number().int().positive().optional(),
      }).strict().optional()).query(({ input }) => listAdminStakePositions(input ?? {})),
      audit: adminProcedure.input(z.object({
        limit: z.number().int().min(1).max(200).optional(),
      }).strict().optional()).query(({ input }) => listAdminStakeAudit(input?.limit)),
      referrals: adminProcedure.input(z.object({
        limit: z.number().int().min(1).max(200).optional(),
      }).strict().optional()).query(({ input }) => listAdminStakeReferrals(input?.limit)),
      waitlist: adminProcedure.input(z.object({
        limit: z.number().int().min(1).max(200).optional(),
      }).strict().optional()).query(({ input }) => listAdminStakeWaitlist(input?.limit)),
      settings: adminProcedure.query(() => getStakeEarnSettings()),
      createProduct: adminProcedure.input(createStakeProductSchema).mutation(({ ctx, input }) => createAdminStakeProduct(ctx.user!.id, input)),
      updateProduct: adminProcedure.input(updateStakeProductSchema).mutation(({ ctx, input }) => {
        const { productId, ...fields } = input;
        return updateAdminStakeProduct(ctx.user!.id, productId, fields);
      }),
      setProductStatus: adminProcedure.input(z.object({
        productId: z.number().int().positive(),
        status: z.enum(["AVAILABLE", "PAUSED"]),
        reason: z.string().trim().max(500).optional(),
      }).strict()).mutation(({ ctx, input }) => setAdminStakeProductStatus(ctx.user!.id, input.productId, input.status, input.reason)),
      deleteProduct: adminProcedure.input(z.object({
        productId: z.number().int().positive(),
        reason: z.string().trim().max(500).optional(),
      }).strict()).mutation(({ ctx, input }) => deleteAdminStakeProduct(ctx.user!.id, input.productId, input.reason)),
      updateSettings: adminProcedure.input(stakeSettingsInputSchema).mutation(({ ctx, input }) => updateStakeEarnSettings(ctx.user!.id, input)),
    }),
    workerHealth: adminProcedure.query(() => getWorkerHealthSummary()),
    deviceOversightSummary: adminProcedure.query(() => getDeviceOversightSummary()),
    blockedDevices: adminProcedure.query(() => listBlockedDevicesForAdmin()),
    devices: adminProcedure.input(z.object({ limit: z.number().int().min(1).max(500).optional() }).optional()).query(({ input }) => listDevicesForAdmin(input?.limit)),
    restoreDevice: adminProcedure.input(z.object({ id: z.number().int().positive(), note: z.string().trim().max(500).optional() })).mutation(({ ctx, input }) => adminRestoreDevice(ctx.user.id, input.id, input.note)),
    systemDiagnostics: adminProcedure.query(() => getSystemDiagnosticsReport()),
    // Crash & incident diagnostics: the durable log of why the application
    // crashed, retained across restarts and grouped by boot so a crash from a
    // previous run is obvious after the process comes back up.
    incidents: adminProcedure.input(z.object({
      limit: z.number().int().min(1).max(500).optional(),
    }).strict().optional()).query(({ input }) => getIncidentReport(input?.limit ?? 150)),
    incidentList: adminProcedure.input(z.object({
      limit: z.number().int().min(1).max(500).optional(),
      category: z.enum(["uncaught_exception", "unhandled_rejection", "startup_failure", "unexpected_exit", "resource_exhaustion", "worker_failure", "http_server_error"]).optional(),
      severity: z.enum(["info", "warning", "error", "fatal"]).optional(),
    }).strict().optional()).query(({ input }) => listIncidents(input ?? {})),
    purgeIncidents: adminProcedure.input(z.object({
      olderThanDays: z.number().int().min(1).max(365).optional(),
    }).strict().optional()).mutation(({ input }) => purgeIncidentLog(input?.olderThanDays)),
    // Manually remove recorded incidents. `deleteIncident` removes one specific
    // crash report (for example the fatal record that caused a restart) and
    // `clearIncidents` removes a whole restart session, or all retained records
    // when no boot id is supplied. Journal-backed records use negative ids, so
    // the id is any non-zero integer rather than strictly positive.
    deleteIncident: adminProcedure.input(z.object({
      id: z.number().int().refine((value) => value !== 0, "id must be a non-zero integer"),
    }).strict()).mutation(({ input }) => deleteIncident(input.id)),
    clearIncidents: adminProcedure.input(z.object({
      bootId: z.string().trim().min(1).max(64).optional(),
    }).strict().optional()).mutation(({ input }) => clearIncidents(input ?? {})),
    // Memory/disk usage plus the prioritised critical/major/minor improvement list.
    resourceReport: adminProcedure.query(() => getResourceReport()),
    // Outbound provider health: passive status by default, and an explicit
    // administrator-triggered on-demand probe that measures latency and payload.
    apiHealth: adminProcedure.query(() => getApiHealthReport()),
    probeApiProvider: adminProcedure.input(z.object({ providerId: z.string().trim().min(1).max(64) })).mutation(({ input }) => probeApiProvider(input.providerId)),
    requeueDeadQualificationJob: adminProcedure.input(z.object({
      jobId: z.number().int().positive(),
      reason: z.string().trim().min(8).max(500),
    })).mutation(({ ctx, input }) => requeueDeadQualificationJob({
      jobId: input.jobId,
      adminId: ctx.user.id,
      reason: input.reason,
    })),
    scheduledJobs: router({
      list: adminProcedure.input(z.object({ page: z.number().int().positive().optional(), pageSize: z.number().int().min(1).max(100).optional() }).optional()).query(({ ctx, input }) => {
        const token = parseCookieHeader(ctx.req.headers.cookie ?? "")[COOKIE_NAME] ?? "";
        return listHeartbeatJobs(token, input);
      }),
      create: adminProcedure.input(z.object({
        name: z.string().trim().min(1).max(160),
        cron: z.string().trim().min(1).max(120),
        path: z.string().trim().min(1).max(512),
        method: z.enum(["POST", "PUT"]).optional(),
        payload: z.unknown().optional(),
        description: z.string().max(1000).optional(),
      })).mutation(({ ctx, input }) => {
        const token = parseCookieHeader(ctx.req.headers.cookie ?? "")[COOKIE_NAME] ?? "";
        return createHeartbeatJob(input, token);
      }),
      update: adminProcedure.input(z.object({
        taskUid: z.string().trim().min(1).max(64),
        patch: z.object({
          cron: z.string().trim().min(1).max(120).optional(),
          path: z.string().trim().min(1).max(512).optional(),
          method: z.enum(["POST", "PUT"]).optional(),
          payload: z.unknown().optional(),
          description: z.string().max(1000).optional(),
          enable: z.boolean().optional(),
        }).refine((value) => Object.keys(value).length > 0, "At least one field to update is required"),
      })).mutation(({ ctx, input }) => {
        const token = parseCookieHeader(ctx.req.headers.cookie ?? "")[COOKIE_NAME] ?? "";
        return updateHeartbeatJob(input.taskUid, input.patch, token);
      }),
      delete: adminProcedure.input(z.object({ taskUid: z.string().trim().min(1).max(64) })).mutation(({ ctx, input }) => {
        const token = parseCookieHeader(ctx.req.headers.cookie ?? "")[COOKIE_NAME] ?? "";
        return deleteHeartbeatJob(input.taskUid, token).then(() => ({ success: true }));
      }),
    }),

    globalTradeControls: adminProcedure.query(() => getTradeGlobalControls()),
    deliveryRetryPolicy: adminProcedure.query(() => getDeliveryRetryPolicy()),
    updateDeliveryRetryPolicy: adminProcedure.input(z.object({
      expectedVersion: z.number().int().min(1),
      policy: z.enum(["none", "temporary"]),
      maxAttempts: z.number().int().min(1).max(20),
      intervalsSeconds: z.array(z.number().int().min(5).max(3600)).max(19),
      effectiveAt: z.string().datetime(),
      reason: z.string().trim().min(5).max(500),
    }).strict().superRefine((value, ctx) => {
      const valid = value.policy === "none"
        ? value.maxAttempts === 1 && value.intervalsSeconds.length === 0
        : value.maxAttempts >= 2 && value.intervalsSeconds.length === value.maxAttempts - 1;
      if (!valid) ctx.addIssue({ code: "custom", message: "Policy none requires one initial attempt and no intervals; temporary retry policy requires 2–20 attempts and exactly one 5–3,600 second interval per retry." });
    })).mutation(async ({ ctx, input }) => {
      try { return await updateDeliveryRetryPolicy(input, ctx.user.id); }
      catch (error) {
        if (error instanceof DeliveryRetryPolicyVersionConflictError) throw new TRPCError({ code: "CONFLICT", message: error.message });
        throw error;
      }
    }),
    updateGlobalTradeControl: adminProcedure.input(z.object({
      key: z.enum(["tierPolicyMasterEnabled","informationalPopupDeliveryEnabled","companyRotationEnabled","randomizedTimingEnabled","burstDeliveryEnabled","automaticFinancialExecutionEnabled"]),
      enabled: z.boolean(),
      reason: z.string().trim().min(5).max(500),
      expectedPolicyVersion: z.number().int().positive(),
    }).strict()).mutation(async ({ ctx, input }) => {
      try { return await setTradeGlobalControl(input, ctx.user.id); }
      catch (error) {
        if (error instanceof TradeGlobalControlVersionConflictError) throw new TRPCError({ code: "CONFLICT", message: error.message });
        throw error;
      }
    }),
    tradeAllocationControls: adminProcedure.query(() => getTradeAllocationControls()),
    updateTradeAllocationControls: adminProcedure.input(z.object({
      allocationsPaused: z.boolean(),
      reason: z.string().trim().min(8).max(500),
    }).strict()).mutation(({ ctx, input }) => setTradeAllocationControls(ctx.user.id, input)),
    walletFundingPriority: adminProcedure.query(() => getWalletFundingPriority()),
    updateWalletFundingPriority: adminProcedure.input(z.object({
      order: z.array(z.string().trim().min(2).max(12)).max(50),
      reason: z.string().trim().min(5).max(500),
      expectedPolicyVersion: z.number().int().min(0),
    }).strict()).mutation(async ({ ctx, input }) => {
      try { return await setWalletFundingPriority(ctx.user.id, input); }
      catch (error) {
        if (error instanceof WalletFundingPriorityVersionConflictError) throw new TRPCError({ code: "CONFLICT", message: error.message });
        throw error;
      }
    }),
    tradingPackages: adminProcedure.query(() => listAdminTradingPackages()),
    createTradingPackage: adminProcedure.input(z.object({
      name: z.string().trim().min(1).max(80),
      reason: z.string().trim().min(5).max(500),
      minimumQualifyingBalanceUsdMinor: z.number().int().positive().max(9007199254740991),
      durationMonths: z.number().int().min(1).max(1200),
      opportunitiesPerDay: z.number().int().min(1).max(10000),
      maxPopupsPerDay: z.number().int().min(0).max(10000),
      maxActiveInvestments: z.number().int().min(0).max(10000),
      startsAt: z.string().datetime().nullable(),
      expiresAt: z.string().datetime().nullable(),
      enabled: z.boolean(),
    }).refine(input => !input.startsAt || !input.expiresAt || Date.parse(input.expiresAt) > Date.parse(input.startsAt), {
      message: "Package expiry must be later than its start time",
      path: ["expiresAt"],
    })).mutation(({ ctx, input }) => createAdminTradingPackage(ctx.user.id, {
      ...input, startsAt:input.startsAt?new Date(input.startsAt):null, expiresAt:input.expiresAt?new Date(input.expiresAt):null,
    })),
    updateTradingPackage: adminProcedure.input(z.object({
      id: z.number().int().positive(),
      expectedTermsVersion: z.number().int().positive().max(2_147_483_647),
      reason: z.string().trim().min(5).max(500),
      name: z.string().trim().min(1).max(80),
      minimumQualifyingBalanceUsdMinor: z.number().int().positive().max(9007199254740991),
      durationMonths: z.number().int().min(1).max(1200),
      opportunitiesPerDay: z.number().int().min(1).max(10000),
      maxPopupsPerDay: z.number().int().min(0).max(10000),
      maxActiveInvestments: z.number().int().min(0).max(10000),
      startsAt: z.string().datetime().nullable(),
      expiresAt: z.string().datetime().nullable(),
      enabled: z.boolean(),
    }).refine(input => !input.startsAt || !input.expiresAt || Date.parse(input.expiresAt) > Date.parse(input.startsAt), {
      message: "Package expiry must be later than its start time",
      path: ["expiresAt"],
    })).mutation(async ({ ctx, input }) => {
      try {
        return await updateAdminTradingPackage(ctx.user.id, {
          ...input, startsAt:input.startsAt?new Date(input.startsAt):null, expiresAt:input.expiresAt?new Date(input.expiresAt):null,
        });
      } catch (error) {
        if (error instanceof TradingPackageTermsVersionConflictError) throw new TRPCError({ code: "CONFLICT", message: error.message });
        throw error;
      }
    }),
    communicationSettings: adminProcedure.query(() => getAdminCommunicationSettings()),
    updateCommunicationSettings: adminProcedure.input(communicationSettingsInput).mutation(async ({ ctx, input }) => {
      const errors = validateCommunicationSettingsInput(input);
      if (errors.length) throw new TRPCError({ code: "BAD_REQUEST", message: errors.join(" ") });
      return saveAdminCommunicationSettings(ctx.user.id, input);
    }),
    oauthProviderSettings: adminProcedure.query(() => getAdminOAuthProviderSettings()),
    updateOAuthProviderSettings: adminProcedure.input(oauthProviderSettingsInput).mutation(async ({ ctx, input }) => {
      const errors = validateOAuthProviderSettingsInput(input);
      if (errors.length) throw new TRPCError({ code: "BAD_REQUEST", message: errors.join(" ") });
      try {
        return await saveAdminOAuthProviderSettings(ctx.user.id, input);
      } catch (error) {
        throw new TRPCError({ code: "BAD_REQUEST", message: error instanceof Error ? error.message : "Sign-in provider settings could not be saved." });
      }
    }),
    customerEmailTemplates: adminProcedure.query(() => getAdminCustomerEmailSettings()),
    updateCustomerEmailTemplates: adminProcedure.input(customerEmailSettingsInput).mutation(async ({ ctx, input }) => {
      try {
        return await saveAdminCustomerEmailSettings(ctx.user.id, input);
      } catch (error) {
        throw new TRPCError({ code: "BAD_REQUEST", message: error instanceof Error ? error.message : "Default email templates could not be saved." });
      }
    }),

    privacyPolicyState: adminProcedure.query(() => privacyService.getAdminPrivacyPolicyState()),
    savePrivacyPolicyDraft: adminProcedure.input(z.object({
      draftId: z.number().int().positive().optional(),
      title: z.string().trim().min(5).max(200),
      summary: z.string().trim().min(20).max(700),
      controllerName: z.string().trim().min(3).max(200),
      controllerAddress: z.string().max(500),
      privacyContact: z.string().trim().min(5).max(320),
      applicableJurisdiction: z.string().max(180),
      htmlContent: z.string(),
      sections: z.array(z.object({
        id: z.string(),
        title: z.string(),
        body: z.string(),
      })).max(16),
    })).mutation(({ ctx, input }) => privacyService.savePrivacyPolicyDraft(ctx.user.id, input)),
    publishPrivacyPolicy: adminProcedure.input(z.object({ draftId: z.number().int().positive(), reviewAcknowledged: z.literal(true) }))
      .mutation(({ ctx, input }) => privacyService.publishPrivacyPolicy(ctx.user.id, input.draftId, input.reviewAcknowledged)),
    privacyRequests: adminProcedure.input(z.object({
      status: z.enum(["submitted", "identity_check", "in_review", "awaiting_customer", "completed", "declined", "cancelled"]).optional(),
    }).optional()).query(({ input }) => privacyService.listAdminPrivacyRequests(input?.status)),
    privacyRequestDetail: adminProcedure.input(z.object({ requestId: z.number().int().positive() }))
      .query(({ input }) => privacyService.getAdminPrivacyRequestDetail(input.requestId)),
    updatePrivacyRequest: adminProcedure.input(z.object({
      requestId: z.number().int().positive(),
      status: z.enum(["submitted", "identity_check", "in_review", "awaiting_customer", "completed", "declined", "cancelled"]),
      customerMessage: z.string().max(1500).optional(),
      internalNote: z.string().max(3000).optional(),
    })).mutation(async ({ ctx, input }) => {
      const result = await privacyService.updatePrivacyRequest(ctx.user.id, input);
      if (result.customerMessage) {
        try {
          await createNotification(result.userId, "Privacy request update",
            result.requestReference + ": " + result.customerMessage, {
              eventKey: "privacy-request-update:" + result.requestReference + ":" + Date.now(),
              category: "account",
              priority: "normal",
              href: "/customer",
            });
        } catch (error) {
          console.error("[Privacy] Customer update notice failed after request persistence:", error instanceof Error ? error.name : "UnknownError");
        }
      }
      return result;
    }),
    payoutRequests: adminProcedure.input(z.object({ cursor: z.string().regex(/^[A-Za-z0-9_-]{1,200}$/).optional(), pageSize: z.number().int().min(1).max(100).optional() }).strict().optional()).query(({ input }) => listAdminPayoutRequests(input ?? {})),
    resolvePayoutRequest: adminProcedure.input(z.object({
      requestId: z.number().int().positive(),
      action: z.enum(["completed", "declined"]),
      externalReference: z.string().trim().max(160).optional(),
      note: z.string().trim().min(3).max(1000),
    })).mutation(({ ctx, input }) => resolveCustomerPayoutRequest(ctx.user.id, input)),
    // Tender Bids queue: review a bid, apply the classified charge, decline it, or record an outcome.
    tenderBids: router({
      list: adminProcedure.query(() => listTenderBidsForAdmin()),
      applyCharge: adminProcedure.input(z.object({
        bidId: z.number().int().positive(),
        idempotencyKey: z.string().min(8).max(160),
        reason: z.string().trim().min(3).max(500),
      })).mutation(({ ctx, input }) => applyTenderBidCharge(ctx.user.id, input)),
      decline: adminProcedure.input(z.object({
        bidId: z.number().int().positive(),
        reason: z.string().trim().min(3).max(500),
      })).mutation(({ ctx, input }) => declineTenderBid(ctx.user.id, input)),
      recordOutcome: adminProcedure.input(z.object({
        bidId: z.number().int().positive(),
        outcome: z.enum(["won", "lost"]),
        reason: z.string().trim().min(3).max(500),
      })).mutation(({ ctx, input }) => recordTenderBidOutcome(ctx.user.id, input)),
    }),
    // Tender corrections: edit any tender field with an audit trail, and revert to source.
    tenderCorrections: router({
      fields: adminProcedure.query(() => listTenderCorrectionFields()),
      list: adminProcedure.input(z.object({
        query: z.string().trim().max(160).optional(),
        sourceId: z.number().int().positive().optional(),
        countryCode: z.string().trim().max(8).optional(),
      }).optional()).query(({ input }) => listTendersForAdmin(input)),
      // Instant head: the newest tenders, painted while a filtered list loads.
      listHead: adminProcedure.query(() => listTendersForAdminHead()),
      detail: adminProcedure.input(z.object({ tenderId: z.number().int().positive() })).query(({ input }) => getTenderForAdmin(input.tenderId)),
      correct: adminProcedure.input(z.object({
        tenderId: z.number().int().positive(),
        field: z.string().trim().min(1).max(64),
        value: z.string().max(60000),
        note: z.string().trim().min(3).max(500),
      })).mutation(({ ctx, input }) => correctTenderField(ctx.user.id, input)),
      revert: adminProcedure.input(z.object({
        tenderId: z.number().int().positive(),
        field: z.string().trim().min(1).max(64),
        note: z.string().trim().min(3).max(500),
      })).mutation(({ ctx, input }) => revertTenderField(ctx.user.id, input)),
    }),
    // Tender sources: enable/disable each source, read its health and tender count,
    // and run an audited immediate ingestion cycle instead of waiting for the weekly run.
    tenderSources: router({
      list: adminProcedure.query(() => listTenderSourcesForAdmin()),
      setEnabled: adminProcedure.input(z.object({
        sourceId: z.number().int().positive(),
        enabled: z.boolean(),
        reason: z.string().trim().min(3).max(500),
      })).mutation(({ ctx, input }) => setTenderSourceEnabled(ctx.user.id, input)),
      setEnabledBulk: adminProcedure.input(z.object({
        sourceIds: z.array(z.number().int().positive()).min(1).max(500),
        enabled: z.boolean(),
        reason: z.string().trim().min(3).max(500),
      })).mutation(({ ctx, input }) => setTenderSourcesEnabledBulk(ctx.user.id, input)),
      fetchNow: adminProcedure.input(z.object({
        reason: z.string().trim().min(3).max(500),
      })).mutation(({ ctx, input }) => runTenderIngestNow(ctx.user.id, input)),
    }),
    // Tender Auto Wizard: fill the blanks thousands of ingested tenders arrive with.
    // The administrator sets the contract-value and qualification-amount USD ranges,
    // reads a report of what is still unassigned, and runs the wizard. Values are
    // varied, never re-assigned, and survive the next ingestion cycle.
    tenderAutoWizard: router({
      report: adminProcedure.query(() => getTenderWizardReport()),
      updateSettings: adminProcedure.input(z.object({
        contractValueMinUsdMinor: z.number().int().min(0),
        contractValueMaxUsdMinor: z.number().int().min(0),
        qualificationMinUsdMinor: z.number().int().min(0),
        qualificationMaxUsdMinor: z.number().int().min(0),
      })).mutation(({ ctx, input }) => updateTenderWizardSettings(ctx.user.id, input)),
      run: adminProcedure.input(z.object({
        reason: z.string().trim().min(3).max(500),
      })).mutation(({ ctx, input }) => runTenderWizard(ctx.user.id, input)),
    }),
    // Tender deadlines: extend the bidding-expiry date of every tender whose
    // window is closing soon. The administrator configures the "expiring soon"
    // window and the number of days to add, previews the report, and runs the
    // extension; each extended date is recorded as an override so ingestion
    // never reverts it and the corrections menu can restore the source date.
    tenderDeadlines: router({
      report: adminProcedure.query(() => getTenderDeadlineReport()),
      updateSettings: adminProcedure.input(z.object({
        windowDays: z.number().int().min(1).max(365),
        extendDays: z.number().int().min(1).max(3650),
      })).mutation(({ ctx, input }) => updateTenderDeadlineSettings(ctx.user.id, input)),
      run: adminProcedure.input(z.object({
        reason: z.string().trim().min(3).max(500),
      })).mutation(({ ctx, input }) => extendTenderDeadlines(ctx.user.id, input)),
    }),
    // Tender API keys: enter, save, clear and live-test the provider credentials
    // the tender adapters use. A saved key is encrypted at rest and takes effect
    // on the next request, so the administrator does not redeploy to rotate one.
    tenderApiKeys: router({
      list: adminProcedure.query(() => listTenderApiCredentialsForAdmin()),
      save: adminProcedure.input(z.object({
        id: z.string().trim().min(1).max(64),
        value: z.string().trim().min(8).max(512),
        reason: z.string().trim().min(3).max(500),
      })).mutation(({ ctx, input }) => saveTenderApiCredential(ctx.user.id, input)),
      clear: adminProcedure.input(z.object({
        id: z.string().trim().min(1).max(64),
        reason: z.string().trim().min(3).max(500),
      })).mutation(({ ctx, input }) => clearTenderApiCredential(ctx.user.id, input)),
      test: adminProcedure.input(z.object({
        id: z.string().trim().min(1).max(64),
      })).mutation(({ input }) => testTenderApiCredential(input.id)),
    }),
    providerApiKeys: router({
      list: adminProcedure.query(() => listProviderApiKeysForAdmin()),
      save: adminProcedure.input(z.object({
        id: z.string().trim().min(1).max(64),
        value: z.string().trim().min(8).max(512),
        reason: z.string().trim().min(3).max(500),
      })).mutation(({ ctx, input }) => saveProviderApiKey(ctx.user.id, input)),
      clear: adminProcedure.input(z.object({
        id: z.string().trim().min(1).max(64),
        reason: z.string().trim().min(3).max(500),
      })).mutation(({ ctx, input }) => clearProviderApiKey(ctx.user.id, input)),
    }),
    withdrawalPins: adminProcedure.query(() => listCustomerWithdrawalPins()),
    clearWithdrawalPin: adminProcedure.input(z.object({ userId: z.number().int().positive() })).mutation(({ input }) => clearCustomerWithdrawalPin(input.userId)),
    // Bank-transfer deposit desk: edit the banking details customers see per
    // currency, review the deposit queue and credit a confirmed deposit.
    bankDepositSettings: adminProcedure.query(() => getAdminBankDepositSettings()),
    saveBankDepositSettings: adminProcedure.input(z.object({
      currency: z.enum(["USD", "EUR", "GBP"]),
      details: z.object({
        accountName: z.string().max(2000).optional(),
        bankName: z.string().max(2000).optional(),
        bankCountry: z.string().max(2000).optional(),
        bankAddress: z.string().max(2000).optional(),
        accountNumber: z.string().max(2000).optional(),
        iban: z.string().max(2000).optional(),
        swiftBic: z.string().max(2000).optional(),
        routingNumber: z.string().max(2000).optional(),
        sortCode: z.string().max(2000).optional(),
        network: z.string().max(2000).optional(),
        instructions: z.union([z.array(z.string().max(500)).max(30), z.string().max(20000)]).optional(),
        notes: z.union([z.array(z.string().max(500)).max(30), z.string().max(20000)]).optional(),
      }),
      limits: z.object({ minimumMinor: z.number().int().positive(), maximumMinor: z.number().int().positive() }),
      referenceValidityDays: z.number().int().min(1).max(3650).optional(),
      availability: z.object({ enabled: z.boolean(), note: z.string().max(300) }).optional(),
      velocity: z.object({ dailyMinor: z.number().int().min(0), monthlyMinor: z.number().int().min(0) }).optional(),
      presets: z.array(z.number().int().positive().max(Number.MAX_SAFE_INTEGER)).max(8).optional(),
    })).mutation(({ ctx, input }) => saveBankDepositSettings(ctx.user.id, input as any)),
    saveBankDepositSla: adminProcedure.input(z.object({ hours: z.number().int().min(1).max(720) })).mutation(({ ctx, input }) => saveBankDepositSlaHours(ctx.user.id, input.hours)),
    saveBankDepositPolicy: adminProcedure.input(z.object({
      slaHours: z.number().int().min(1).max(720).optional(),
      expiryHours: z.number().int().min(0).max(8760).optional(),
      referenceValidityDays: z.number().int().min(1).max(3650).optional(),
      approvalThresholds: z.object({
        USD: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).optional(),
        EUR: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).optional(),
        GBP: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).optional(),
      }).strict().optional(),
    }).strict()).mutation(({ ctx, input }) => saveBankDepositPolicy(ctx.user.id, input)),
    bankDeposits: adminProcedure.input(z.object({ cursor: z.string().regex(/^\d{1,20}$/).optional(), pageSize: z.number().int().min(1).max(100).optional(), status: z.enum(["submitted", "processing", "awaiting_approval", "credited", "declined", "cancelled"]).optional() }).strict().optional()).query(({ input }) => listAdminBankDeposits(input ?? {})),
    resolveBankDeposit: adminProcedure.input(z.object({
      depositId: z.number().int().positive(),
      action: z.enum(["processing", "credited", "declined", "approved", "rejected"]),
      amountMinor: z.number().int().positive().max(Number.MAX_SAFE_INTEGER).optional(),
      externalReference: z.string().trim().max(160).optional(),
      note: z.string().trim().min(3).max(1000),
    })).mutation(({ ctx, input }) => resolveCustomerBankDeposit(ctx.user.id, input)),
    resolveBankDepositDispute: adminProcedure.input(z.object({ depositId: z.number().int().positive(), note: z.string().trim().min(3).max(1000) }).strict()).mutation(({ ctx, input }) => resolveDepositDispute(ctx.user.id, input.depositId, input.note)),
    bankDepositEvents: adminProcedure.input(z.object({ depositId: z.number().int().positive() }).strict()).query(({ input }) => listDepositEvents(input.depositId)),
    bankDepositAnalytics: adminProcedure.query(() => getBankDepositAnalytics()),
    // Crypto deposit desk (BTC / ETH / USDT). The administrator owns every
    // setting, reviews detected payments and credits them manually. Sweeping is
    // deliberately absent: it is performed offline and can never be triggered
    // from this portal, so a compromise here cannot move funds out.
    cryptoDepositSettings: adminProcedure.query(() => getCryptoDepositSettings()),
    saveCryptoDepositSettings: adminProcedure.input(z.object({
      chains: z.object({
        BTC: z.object({ enabled: z.boolean().optional(), minimumMinor: z.number().int().positive().max(Number.MAX_SAFE_INTEGER).optional(), confirmations: z.number().int().min(1).max(100).optional() }).strict().optional(),
        ETH: z.object({ enabled: z.boolean().optional(), minimumMinor: z.number().int().positive().max(Number.MAX_SAFE_INTEGER).optional(), confirmations: z.number().int().min(1).max(100).optional() }).strict().optional(),
        USDT: z.object({ enabled: z.boolean().optional(), minimumMinor: z.number().int().positive().max(Number.MAX_SAFE_INTEGER).optional(), confirmations: z.number().int().min(1).max(100).optional() }).strict().optional(),
      }).strict().optional(),
      usdtContract: z.string().regex(/^0x[0-9a-fA-F]{40}$/).optional(),
      watchPolicy: z.object({
        activeIntervalSeconds: z.number().int().min(15).max(86_400).optional(),
        quietIntervalSeconds: z.number().int().min(60).max(604_800).optional(),
        quietAfterHours: z.number().int().min(1).max(8_760).optional(),
      }).strict().optional(),
    }).strict()).mutation(({ ctx, input }) => saveCryptoDepositSettings(ctx.user.id, input)),
    cryptoDeposits: adminProcedure.input(z.object({ cursor: z.string().regex(/^\d{1,20}$/).optional(), pageSize: z.number().int().min(1).max(100).optional(), status: z.enum(["detected", "confirmed", "credited", "dismissed"]).optional(), chain: z.enum(["BTC", "ETH", "USDT"]).optional(), userId: z.number().int().positive().optional() }).strict().optional()).query(({ input }) => listAdminCryptoDeposits(input ?? {})),
    recordCryptoDeposit: adminProcedure.input(z.object({
      userId: z.number().int().positive(),
      chain: z.enum(["BTC", "ETH", "USDT"]),
      txHash: z.string().trim().min(10).max(120),
      logIndex: z.number().int().min(0).optional(),
      amountMinor: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
      confirmations: z.number().int().min(0).max(1_000_000).optional(),
      blockNumber: z.number().int().positive().optional(),
      fromAddress: z.string().trim().max(120).optional(),
      tokenContract: z.string().trim().max(80).optional(),
    }).strict()).mutation(({ ctx, input }) => recordCryptoDepositAsAdmin(ctx.user.id, input)),
    creditCryptoDeposit: adminProcedure.input(z.object({ depositId: z.number().int().positive(), amountMinor: z.number().int().positive().max(Number.MAX_SAFE_INTEGER).optional(), note: z.string().trim().min(3).max(1000) }).strict()).mutation(({ ctx, input }) => creditCryptoDeposit(ctx.user.id, input)),
    dismissCryptoDeposit: adminProcedure.input(z.object({ depositId: z.number().int().positive(), note: z.string().trim().min(3).max(1000) }).strict()).mutation(({ ctx, input }) => dismissCryptoDeposit(ctx.user.id, input)),
    cryptoDepositEvents: adminProcedure.input(z.object({ depositId: z.number().int().positive() }).strict()).query(({ input }) => listCryptoDepositEvents(input.depositId)),
    cryptoDepositAnalytics: adminProcedure.query(() => getCryptoDepositAnalytics()),
    cryptoDepositWatcherStatus: adminProcedure.query(() => getCryptoDepositWatcherStatus()),
    // Linked external wallets (customer-owned). The administrator reviews each
    // link (verify / reject / lock / flag) and controls which of the three types
    // are open. There is deliberately NO withdrawal, transfer or sweep action:
    // an administrator can never move a customer's external funds.
    externalWalletSettings: adminProcedure.query(() => getExternalWalletSettings()),
    saveExternalWalletSettings: adminProcedure.input(z.object({
      types: z.object({
        BANK: z.object({ enabled: z.boolean().optional() }).strict().optional(),
        CRYPTO: z.object({ enabled: z.boolean().optional() }).strict().optional(),
        EWALLET: z.object({ enabled: z.boolean().optional() }).strict().optional(),
      }).strict().optional(),
    }).strict()).mutation(({ ctx, input }) => saveExternalWalletSettings(ctx.user.id, input)),
    externalWallets: adminProcedure.input(z.object({ cursor: z.string().regex(/^\d{1,20}$/).optional(), pageSize: z.number().int().min(1).max(100).optional(), status: z.enum(["pending_verification", "verified", "rejected", "locked"]).optional(), walletType: z.enum(["BANK", "CRYPTO", "EWALLET"]).optional(), userId: z.number().int().positive().optional(), flaggedOnly: z.boolean().optional() }).strict().optional()).query(({ input }) => listAdminExternalWallets(input ?? {})),
    reviewExternalWallet: adminProcedure.input(z.object({ walletId: z.number().int().positive(), action: z.enum(["verify", "reject", "lock", "unlock", "flag", "unflag", "note"]), note: z.string().trim().min(3).max(500).optional() }).strict()).mutation(({ ctx, input }) => reviewExternalWallet(ctx.user.id, input)),
    externalWalletEvents: adminProcedure.input(z.object({ walletId: z.number().int().positive() }).strict()).query(({ input }) => listExternalWalletEvents(input.walletId)),
    externalWalletAnalytics: adminProcedure.query(() => getExternalWalletAnalytics()),
    notifications: adminProcedure.query(({ctx})=>listNotifications(ctx.user.id)),
    markNotificationsRead: adminProcedure.input(z.object({id:z.number().int().positive().optional()}).optional()).mutation(({ctx,input})=>markCustomerNotificationsRead(ctx.user.id,input?.id)),
    notificationCategoryVisibility: adminProcedure.query(() => getNotificationCategoryVisibility()),
    updateNotificationCategoryVisibility: adminProcedure.input(z.object({account:z.boolean(),transaction:z.boolean(),deposit:z.boolean(),withdrawal:z.boolean(),ledger_credit:z.boolean(),ledger_debit:z.boolean(),trading:z.boolean(),trading_reward:z.boolean(),mining:z.boolean(),mining_reward:z.boolean(),support:z.boolean(),announcement:z.boolean(),promotion:z.boolean(),platform_update:z.boolean(),security:z.boolean()})).mutation(({ctx,input})=>setNotificationCategoryVisibility(input,ctx.user.id)),
    publishAnnouncement: adminProcedure.input(z.object({title:z.string().trim().min(3).max(200),body:z.string().trim().min(1).max(10000),eventKey:z.string().trim().min(8).max(120),category:z.enum(ADMIN_BROADCAST_CATEGORIES),priority:z.enum(["low","normal","high","urgent"]).default("normal"),href:z.string().max(512).optional(),targetUserId:z.number().int().positive().nullable().optional(),scheduledAt:z.string().datetime().optional(),expiresAt:z.string().datetime().optional()})).mutation(({ctx,input})=>broadcastCustomerNotification(ctx.user.id,input)),
    announcementHistory: adminProcedure.query(() => listAdminNotificationCampaigns()),
    retryAnnouncement: adminProcedure.input(z.object({campaignId:z.number().int().positive()})).mutation(({ctx,input})=>retryNotificationCampaign(ctx.user.id,input.campaignId)),
    withdrawAnnouncement: adminProcedure.input(z.object({campaignId:z.number().int().positive()})).mutation(({ctx,input})=>withdrawNotificationCampaign(ctx.user.id,input.campaignId)),
    miningDashboard: adminProcedure.query(() => miningAdmin.getMiningAdminDashboard()),
    miningPackages: adminProcedure.query(() => miningAdmin.getMiningAdminPackages()),
    miningEconomics: adminProcedure.query(() => miningAdmin.getMiningAdminEconomics()),
    saveMiningEconomics: adminProcedure.input(z.object({ packagePurchasesEnabled:z.boolean(),boostsEnabled:z.boolean(),tokenName:z.string().trim().min(2).max(64),tokenSymbol:z.string().trim().min(2).max(16),tokenIconUrl:z.string().trim().max(1000).optional().default(""),tokenRateSource:z.enum(["fixed","live"]).optional().default("fixed"),tokenExternalSymbol:z.string().trim().max(64).optional().default(""),tokenRateProvider:z.string().trim().max(64).optional().default(""),defaultContractDurationMonths:z.number().int().min(1).max(120),calculationModel:z.enum(["package_daily","hashrate_daily"]),ckiPerThsPerDay:z.string().min(1).max(64),effectiveAt:z.string().min(1).max(64).optional(),difficultyBaselineThs:z.string().min(1).max(64),tokenUnitsPerUsd:z.string().min(1).max(64),rewardTokensPerThsHour:z.string().min(1).max(64),swapFeeBps:z.number().int().min(0).max(10000),purchaseFeeBps:z.number().int().min(0).max(10000),minSwapTokens:z.string().min(1).max(64),maxSwapTokens:z.string().min(1).max(64),defaultAutoConversionThreshold:z.string().min(1).max(64),boostCycleSeconds:z.number().int().min(60).max(31536000),boostDurationSeconds:z.number().int().min(10).max(31536000),boostRewardCkiPerDay:z.string().min(1).max(64),boostActivationBonusCki:z.string().min(1).max(64),quoteTtlSeconds:z.number().int().min(10).max(600),fiatMaxAgeSeconds:z.number().int().min(60).max(604800),cryptoMaxAgeSeconds:z.number().int().min(30).max(3600),maxRateDeviationBps:z.number().int().min(0).max(10000),dailyRewardCapTokens:z.string().min(1).max(64),dualApprovalThresholdUsd:z.string().min(1).max(64),globalHashPowerThs:z.string().min(1).max(64),miningSpeedMultiplier:z.string().min(1).max(64),reason:z.string().trim().min(10).max(2000) })).mutation(({ ctx,input }) => miningAdmin.saveMiningEconomics(ctx.user.id,input)),
    saveMiningPackageDraft: adminProcedure.input(z.object({ packageId:z.number().int().positive().optional(),versionId:z.number().int().positive().optional(),code:z.string().min(2).max(48),name:z.string().min(2).max(120),displayOrder:z.number().int().min(1).max(10000),durationMonths:z.number().int().min(1).max(120),expectedDailyRewardCki:z.string().max(64).nullable().optional(),priceAmount:z.string().min(1).max(64),priceAsset:z.string().min(2).max(12),baseThs:z.string().min(1).max(64),boostBonusThs:z.string().min(1).max(64),boostDurationSeconds:z.number().int().min(10).max(31536000).nullable().optional(),maxPerCustomer:z.number().int().min(0).max(100000),stackingPolicy:z.enum(["stack","replace"]),themeKey:z.enum(MINING_PACKAGE_THEME_KEYS).optional(),termsText:z.string().max(20000).optional(),simulationAcknowledgementRequired:z.boolean().optional(),reason:z.string().max(2000).optional() })).mutation(({ctx,input})=>miningAdmin.saveMiningPackageDraft(ctx.user.id,input)),
    publishMiningPackage: adminProcedure.input(z.object({packageId:z.number().int().positive(),versionId:z.number().int().positive(),reason:z.string().max(2000).optional()})).mutation(({ctx,input})=>miningAdmin.publishMiningPackage(ctx.user.id,input)),
    setMiningPackageStatus: adminProcedure.input(z.object({packageId:z.number().int().positive(),status:z.enum(["published","paused","retired"]),reason:z.string().max(2000).optional()})).mutation(({ctx,input})=>miningAdmin.setMiningPackageStatus(ctx.user.id,input)),
    cloneMiningPackage: adminProcedure.input(z.object({packageId:z.number().int().positive(),code:z.string().min(2).max(48),name:z.string().min(2).max(120),displayOrder:z.number().int().min(1).max(10000),reason:z.string().max(2000).optional()})).mutation(({ctx,input})=>miningAdmin.cloneMiningPackage(ctx.user.id,input)),
    setCustomerMiningEntitlementState: adminProcedure.input(z.object({purchaseId:z.number().int().positive(),action:z.enum(["pause","resume","stop","extend"]),extendSeconds:z.number().int().min(60).max(315360000).optional(),reason:z.string().trim().min(10).max(2000),idempotencyKey:z.string().min(8).max(160)})).mutation(({ctx,input})=>miningAdmin.setCustomerMiningEntitlementState(ctx.user.id,input)),
    miningPriceFeeds: adminProcedure.query(()=>miningAdmin.getMiningAdminPriceFeeds()),
    refreshMiningPriceFeeds: adminProcedure.mutation(()=>miningAdmin.refreshMiningPriceFeeds()),
    miningCustomers: adminProcedure.input(z.object({query:z.string().max(120).optional(),limit:z.number().int().min(1).max(100).optional()}).optional()).query(({input})=>miningAdmin.listMiningAdminCustomers(input||{})),
    miningCustomerDetail: adminProcedure.input(z.object({userId:z.number().int().positive()})).query(({input})=>miningAdmin.getMiningAdminCustomerDetail(input.userId)),
    grantSandboxMiningPackage: adminProcedure.input(z.object({userId:z.number().int().positive(),packageVersionId:z.number().int().positive(),reason:z.string().trim().min(10).max(2000),idempotencyKey:z.string().min(8).max(160)})).mutation(({ctx,input})=>miningAdmin.grantSandboxMiningPackage(ctx.user.id,input)),
    createMiningAdjustment: adminProcedure.input(z.object({userId:z.number().int().positive(),assetCode:z.string().min(2).max(12),amount:z.string().min(1).max(64),direction:z.enum(["credit","debit"]),reason:z.string().trim().min(10).max(2000),idempotencyKey:z.string().min(8).max(160)})).mutation(({ctx,input})=>miningAdmin.createMiningAdjustment(ctx.user.id,input)),
    miningAdjustmentQueue: adminProcedure.query(()=>miningAdmin.listMiningAdjustmentQueue()),
    resolveMiningAdjustment: adminProcedure.input(z.object({requestId:z.number().int().positive(),approve:z.boolean(),reason:z.string().trim().min(10).max(2000)})).mutation(({ctx,input})=>miningAdmin.resolveMiningAdjustment(ctx.user.id,input)),
    reverseMiningTransaction: adminProcedure.input(z.object({transactionId:z.number().int().positive(),reason:z.string().trim().min(10).max(2000)})).mutation(({ctx,input})=>miningAdmin.reverseMiningTransaction(ctx.user.id,input)),
    reconcileMiningLedger: adminProcedure.input(z.object({repair:z.boolean().optional(),reason:z.string().max(2000).optional()}).optional()).mutation(({ctx,input})=>miningAdmin.reconcileMiningLedger(ctx.user.id,input||{})),
    runBulkMiningCkiOperation: adminProcedure.input(z.object({direction:z.enum(["credit","debit"]),amount:z.string().min(1).max(64),reason:z.string().trim().min(10).max(2000),idempotencyKey:z.string().min(8).max(160),userIds:z.array(z.number().int().positive()).max(20000).optional(),query:z.string().max(120).optional()})).mutation(({ctx,input})=>miningAdmin.runBulkMiningCkiOperation(ctx.user.id,input)),
    miningBulkOperations: adminProcedure.input(z.object({limit:z.number().int().min(1).max(100).optional()}).optional()).query(({input})=>miningAdmin.listMiningBulkOperations(input||{})),
    kycDashboard: adminProcedure.query(() => adminDashboard()),
    kycCustomers: adminProcedure.input(z.object({ page: z.number().int().positive().optional(), pageSize: z.number().int().min(10).max(100).optional(), search: z.string().max(100).optional(), status: z.enum(["NOT_STARTED", "IN_PROGRESS", "VERIFIED", "REVIEW_REQUIRED", "RETRY_AVAILABLE", "REJECTED"]).optional() }).optional()).query(({ input }) => adminCustomerDirectory(input || {})),
    kycQueue: adminProcedure.query(() => adminQueue()),
    kycSettings: adminProcedure.query(async () => getAdminKycSettings(await isEmailDeliveryConfigured() || await isEmailAdminConfigured())),
    updateKycSettings: adminProcedure.input(z.object({ emailExpiryMinutes: z.number().int().min(5).max(60), phoneExpiryMinutes: z.number().int().min(1).max(30), rawRetentionDays: z.number().int().min(1).max(30), extractedRetentionDays: z.number().int().min(30).max(3650), resultRetentionDays: z.number().int().min(365).max(3650), faceMatchPassThreshold: z.number().min(0.7).max(0.99), faceMatchReviewThreshold: z.number().min(0.5).max(0.98), reviewSlaHours: z.number().int().min(1).max(168) })).mutation(({ ctx, input }) => updateAdminKycSettings(ctx.user.id, input)),
    kycDecision: adminProcedure.input(z.object({ profileId: z.number().int().positive(), stage: z.enum(["EMAIL", "PHONE", "ADDRESS", "IDENTITY_DOCUMENT", "FACE_LIVENESS"]), decision: z.enum(["APPROVE", "REJECT"]), reason: z.string().trim().min(5).max(2000) })).mutation(({ ctx, input }) => adminDecision(ctx.user.id, input.profileId, input.stage, input.decision, input.reason)),
    kycOverride: adminProcedure.input(z.object({ profileId: z.number().int().positive(), stage: z.enum(["EMAIL", "PHONE", "ADDRESS", "IDENTITY_DOCUMENT", "FACE_LIVENESS"]), reason: z.string().min(5).max(2000) })).mutation(({ ctx, input }) => adminOverride(ctx.user.id, input.profileId, input.stage, input.reason)),
    kycAuditEvents: adminProcedure.query(() => adminAuditEvents()),
    kycVerifyAudit: adminProcedure.query(() => verifyAuditChain()),
    kycAccessConfig: adminProcedure.query(() => getKycAccessConfig()),
    updateKycWithdrawalLimits: adminProcedure.input(z.object({ enforcementEnabled: z.boolean(), rows: z.array(z.object({ levelCode: z.enum(["NONE", "L0", "L1", "L2", "L3", "L4"]), currency: z.string().trim().min(1).max(12), perTransactionMinor: z.number().int().min(0), dailyMinor: z.number().int().min(0), monthlyMinor: z.number().int().min(0), enabled: z.boolean() })).max(200) })).mutation(({ ctx, input }) => updateKycWithdrawalLimits(ctx.user.id, input)),
    updateKycCaptureConfig: adminProcedure.input(z.object({ challenges: z.array(z.object({ code: z.string().trim().min(2).max(32), label: z.string().trim().min(1).max(120), instruction: z.string().trim().min(1).max(240), enabled: z.boolean(), rank: z.number().int().min(0).max(1000) })).max(50), instructions: z.array(z.object({ step: z.string().trim().min(2).max(48), locale: z.string().trim().min(2).max(12), title: z.string().trim().min(1).max(160), body: z.string().trim().min(1).max(400), enabled: z.boolean() })).max(200) })).mutation(({ ctx, input }) => updateKycCaptureConfig(ctx.user.id, input)),
    kycAdminConfig: adminProcedure.query(() => getKycAdminConfig()),
    updateKycStageConfig: adminProcedure.input(z.object({ stages: z.array(z.object({ code: z.string().trim().min(2).max(40), enabled: z.boolean() })).max(50), dependencies: z.array(z.object({ stageCode: z.string().trim().min(2).max(40), dependsOnStageCode: z.string().trim().min(2).max(40) })).max(200) })).mutation(({ ctx, input }) => updateKycStageConfig(ctx.user.id, input)),
    updateKycProviderStrategies: adminProcedure.input(z.object({ rows: z.array(z.object({ capability: z.string().trim().min(2).max(80), provider: z.string().trim().min(1).max(120), priority: z.number().int().min(1).max(1000), enabled: z.boolean() })).max(200) })).mutation(({ ctx, input }) => updateKycProviderStrategies(ctx.user.id, input)),
    updateKycRiskRules: adminProcedure.input(z.object({ rows: z.array(z.object({ ruleCode: z.string().trim().min(2).max(80), weight: z.number().min(0).max(1), enabled: z.boolean() })).max(200) })).mutation(({ ctx, input }) => updateKycRiskRules(ctx.user.id, input)),
    updateKycRejectionReasons: adminProcedure.input(z.object({ rows: z.array(z.object({ code: z.string().trim().min(2).max(80), label: z.string().trim().min(1).max(160), enabled: z.boolean() })).max(200) })).mutation(({ ctx, input }) => updateKycRejectionReasons(ctx.user.id, input)),
    // Screening & risk scoring (Phase 5). The watchlist is administrator-imported
    // from public government lists, so screening runs offline with no external API.
    kycScreeningConfig: adminProcedure.query(() => getKycScreeningConfig()),
    updateKycScreeningConfig: adminProcedure.input(z.object({ entries: z.array(z.object({ listCode: z.string().trim().min(2).max(80), name: z.string().trim().min(1).max(255), dateOfBirth: z.string().trim().max(16).optional().default(""), countryCode: z.string().trim().max(8).optional().default(""), source: z.string().trim().max(255).optional().default(""), enabled: z.boolean() })).max(20000) })).mutation(({ ctx, input }) => updateKycScreeningConfig(ctx.user.id, input)),
    runKycScreening: adminProcedure.input(z.object({ profileId: z.number().int().positive() })).mutation(({ ctx, input }) => runScreening(input.profileId, ctx.user.id)),
    emailAdminConfig: adminProcedure.query(async () => ({ email: { smtp: await publicEmailConfig(), smtpReady: await isEmailAdminConfigured(), dailyCloseHourUtc: Number(await getAppSetting("email.dailyCloseHourUtc", "23")), dailyCloseMinuteUtc: Number(await getAppSetting("email.dailyCloseMinuteUtc", "59")) } })),
    emailRecipients: adminProcedure.query(() => listEmailRecipients()),
    testEmail: adminProcedure.input(z.object({ to: z.string().email() })).mutation(({ input }) => testEmailConnection(input.to)),
    runDailyReports: adminProcedure.input(z.object({ force: z.boolean().optional() }).optional()).mutation(({ input }) => runDailyEmailReports(Boolean(input?.force))),
    saveEmailConfig: adminProcedure.input(z.object({ provider: z.enum(["local", "local-smtp", "sendgrid", "aws-ses", "other"]).optional(), region: z.string().max(64).optional(), clearPassword: z.boolean().optional(), mode: z.enum(["external", "direct"]), host: z.string().max(255), port: z.number().int().min(1).max(65535), secure: z.boolean(), authType: z.enum(["login", "plain", "none"]), user: z.string().max(255), password: z.string().max(2000).optional(), fromName: z.string().min(1).max(120), fromAddress: z.string().email(), replyTo: z.string().email().or(z.literal("")), dailyCloseHourUtc: z.number().int().min(0).max(23), dailyCloseMinuteUtc: z.number().int().min(0).max(59) })).mutation(async ({ ctx, input }) => { const { dailyCloseHourUtc, dailyCloseMinuteUtc, clearPassword, ...emailConfig } = input; const saved = await saveEmailConfig({ ...emailConfig, clearPassword }, ctx.user.id); await setAppSetting("email.dailyCloseHourUtc", String(dailyCloseHourUtc), ctx.user.id); await setAppSetting("email.dailyCloseMinuteUtc", String(dailyCloseMinuteUtc), ctx.user.id); return saved; }),
    composeEmail: adminProcedure.input(z.object({ recipients: z.array(z.string().email()).min(1).max(500), subject: z.string().trim().min(3).max(200), htmlBody: z.string().min(1).max(200000), textBody: z.string().max(200000).optional(), attachments: z.array(z.object({ filename: z.string().min(1).max(255), content: z.string().max(35000000), contentType: z.string().max(160).optional() })).max(10).optional() })).mutation(({ ctx, input }) => sendAdminComposedEmail(ctx.user.id, input)),
    emailStatus: adminProcedure.query(async () => ({ smtpConfigured: await isEmailDeliveryConfigured(), dailyDigestSchedule: getDailyDigestSchedule() })),
    sendTestEmail: adminProcedure.input(z.object({ userId: z.number().int().positive().optional() }).optional()).mutation(({ ctx, input }) => sendEmailTest(input?.userId || ctx.user.id)),
    sendCustomerEmail: adminProcedure.input(z.object({ userId: z.number().int().positive(), subject: z.string().trim().min(3).max(160), body: z.string().trim().min(1).max(8000) })).mutation(({ ctx, input }) => enqueueAdminMessage(input.userId, input.subject, input.body, `admin:${ctx.user.id}:${Date.now()}:${input.userId}`)),
    // Email Sending & Status composer: one customer or every customer, rich HTML
    // body plus attachments. Recipients are resolved server-side and delivered as BCC.
    sendCustomerBroadcast: adminProcedure.input(z.object({
      audience: z.enum(["all", "selected"]),
      userIds: z.array(z.number().int().positive()).max(20000).optional(),
      subject: z.string().trim().min(3).max(200),
      htmlBody: z.string().min(1).max(500000),
      textBody: z.string().max(500000).optional(),
      attachments: z.array(z.object({ filename: z.string().min(1).max(255), content: z.string().max(35000000), contentType: z.string().max(160).optional() })).max(10).optional(),
    })).mutation(({ ctx, input }) => sendCustomerBroadcast(ctx.user.id, input)),
    // Dedicated WhatsApp menu: encrypted Cloud API configuration plus message sending.
    whatsappConfig: adminProcedure.query(() => publicWhatsAppConfig()),
    whatsappRecipients: adminProcedure.query(() => listWhatsAppRecipients()),
    saveWhatsAppConfig: adminProcedure.input(z.object({
      enabled: z.boolean(),
      phoneNumberId: z.string().max(32),
      businessAccountId: z.string().max(32),
      apiVersion: z.string().max(12),
      accessToken: z.string().max(4000).optional(),
      clearAccessToken: z.boolean().optional(),
      defaultCountryCode: z.string().max(8),
      senderDisplayName: z.string().max(120),
    })).mutation(({ ctx, input }) => saveWhatsAppConfig(input, ctx.user.id)),
    testWhatsApp: adminProcedure.input(z.object({ to: z.string().trim().min(5).max(32) })).mutation(({ input }) => sendWhatsAppTest(input.to)),
    sendWhatsAppMessage: adminProcedure.input(z.object({
      audience: z.enum(["all", "selected"]),
      userIds: z.array(z.number().int().positive()).max(20000).optional(),
      body: z.string().trim().min(1).max(4096),
    })).mutation(({ input }) => sendWhatsAppBroadcast(input)),
    customers: adminProcedure.query(() => listAdminCustomers()),
    // Administrators menu: every account with role "admin" receives the
    // crypto-deposit detection email. Add an administrator here to notify another
    // mailbox; removing one revokes admin access without deleting its history.
    adminAccounts: adminProcedure.query(() => listAdminAccounts()),
    createAdminAccount: adminProcedure.input(z.object({ name: z.string().trim().min(2).max(160), email: z.string().trim().email().max(320), password: z.string().min(10).max(200) }).strict()).mutation(({ input }) => createAdminAccount(input)),
    removeAdminAccount: adminProcedure.input(z.object({ userId: z.number().int().positive() }).strict()).mutation(({ ctx, input }) => removeAdminAccount(ctx.user.id, input.userId)),
    // Main administrator only: set another administrator's granted menu units.
    updateAdminPermissions: adminProcedure.input(z.object({ userId: z.number().int().positive(), grantedGroups: z.array(z.enum(ADMIN_PERMISSION_GROUP_IDS)).max(ADMIN_PERMISSION_GROUP_IDS.length) }).strict()).mutation(({ ctx, input }) => updateAdminPermissions(ctx.user.id, input.userId, input.grantedGroups)),
    // Edit Content → Customer Database: find a customer by e-mail and edit the
    // safe record set (profile, controls, preferences), one field at a time.
    customerData: router({
      get: adminProcedure.input(z.object({ email: z.string().trim().email().max(320) }).strict())
        .query(({ input }) => customerDataService.findCustomerDataByEmail(input.email)),
      updateField: adminProcedure.input(z.object({
        email: z.string().trim().email().max(320),
        field: z.string().trim().min(1).max(80),
        value: z.union([z.string().max(4000), z.boolean(), z.array(z.string().max(200)).max(100)]),
        reason: z.string().trim().min(5).max(500),
        expectedVersion: z.string().max(40).optional(),
        confirm: z.boolean().optional(),
      }).strict()).mutation(({ ctx, input }) => customerDataService.updateCustomerDataField(ctx.user.id, input)),
      // Read-only visibility of the rest of the customer's records (KYC, wallets,
      // ledger, trades, devices/sessions, API access). Bounded; no money edits.
      records: adminProcedure.input(z.object({ email: z.string().trim().email().max(320) }).strict())
        .query(({ input }) => customerDataService.getCustomerRecords(input.email)),
      // One-click revert: restore the most recent previously-recorded value for a
      // field, re-validated and audited as its own reversible change.
      revertField: adminProcedure.input(z.object({
        email: z.string().trim().email().max(320),
        field: z.string().trim().min(1).max(80),
        reason: z.string().trim().min(5).max(500),
        confirm: z.boolean().optional(),
      }).strict()).mutation(({ ctx, input }) => customerDataService.revertCustomerDataField(ctx.user.id, input)),
      // The customer's field-level change history from the append-only audit trail.
      history: adminProcedure.input(z.object({
        email: z.string().trim().email().max(320),
        limit: z.number().int().min(1).max(200).optional(),
      }).strict()).query(({ input }) => customerDataService.listCustomerRecordHistory(input.email, input.limit)),
      // Stake & Earn ("yield"): the customer's stake figures, shown read-only,
      // plus the safe non-money records an administrator may edit (position
      // maturity action / compounding, savings-goal status, waitlist entry).
      // Money is never written here — principal/reward stay on the stake engine.
      stake: adminProcedure.input(z.object({ email: z.string().trim().email().max(320) }).strict())
        .query(({ input }) => customerDataService.getCustomerStakeRecords(input.email)),
      setStakeMaturityAction: adminProcedure.input(z.object({
        email: z.string().trim().email().max(320),
        positionId: z.number().int().positive(),
        maturityAction: z.enum(["SETTLE", "ROLLOVER"]),
        reason: z.string().trim().min(5).max(500),
      }).strict()).mutation(({ ctx, input }) => customerDataService.setCustomerStakeMaturityAction(ctx.user.id, input)),
      setStakeCompounding: adminProcedure.input(z.object({
        email: z.string().trim().email().max(320),
        positionId: z.number().int().positive(),
        compounding: z.boolean(),
        reason: z.string().trim().min(5).max(500),
      }).strict()).mutation(({ ctx, input }) => customerDataService.setCustomerStakeCompounding(ctx.user.id, input)),
      archiveStakeGoal: adminProcedure.input(z.object({
        email: z.string().trim().email().max(320),
        goalId: z.number().int().positive(),
        reason: z.string().trim().min(5).max(500),
      }).strict()).mutation(({ ctx, input }) => customerDataService.archiveCustomerStakeGoal(ctx.user.id, input)),
      removeStakeWaitlist: adminProcedure.input(z.object({
        email: z.string().trim().email().max(320),
        productId: z.number().int().positive(),
        reason: z.string().trim().min(5).max(500),
      }).strict()).mutation(({ ctx, input }) => customerDataService.removeCustomerStakeWaitlist(ctx.user.id, input)),
    }),
    // Unified governance view across both Edit Content menus: every customer UI
    // override change and every customer database change in one newest-first feed.
    editContent: router({
      history: adminProcedure.input(z.object({
        kind: z.enum(["ui", "database"]).optional(),
        limit: z.number().int().min(1).max(200).optional(),
      }).strict().optional()).query(({ input }) => editContentHistoryService.listEditContentHistory(input ?? {})),
    }),
    resetOpportunityUsage: adminProcedure.input(z.discriminatedUnion("scope", [
      z.object({ scope: z.literal("customer"), customerId: z.number().int().positive(), reason: z.string().trim().min(8).max(500), operationId: z.string().uuid() }).strict(),
      z.object({ scope: z.literal("all"), confirmAllCustomers: z.literal(true), reason: z.string().trim().min(8).max(500), operationId: z.string().uuid() }).strict(),
    ])).mutation(({ ctx, input }) => resetTradeOpportunityUsage({
      scope: input.scope,
      customerId: input.scope === "customer" ? input.customerId : undefined,
      reason: input.reason,
      operationId: input.operationId,
    }, ctx.user.id)),
    clearTradePreview: adminProcedure.input(tradeRecordClearPreviewSchema).query(({ input }) => previewTradeRecordClear(input)),
    clearTrade: adminProcedure.input(tradeRecordClearInputSchema).mutation(({ ctx, input }) => clearTradeRecords(input, ctx.user.id)),
    audit: adminProcedure.query(() => listAdminAuditEvents()),
    tradeAuditHistory: adminProcedure.input(z.object({
      actorUserId: z.number().int().positive().max(2_147_483_647).optional(),
      fromDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      toDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      key: z.string().trim().min(1).max(160).optional(),
      entityType: z.string().trim().min(1).max(80).optional(),
      entityId: z.string().trim().min(1).max(128).optional(),
      package: z.string().trim().min(1).max(100).optional(),
      scope: z.enum(["global", "package", "record"]).optional(),
      cursor: z.string().regex(/^[A-Za-z0-9_-]{1,200}$/).optional(),
      pageSize: z.number().int().min(1).max(100).default(50),
    }).strict()
      .refine(input => [input.fromDate, input.toDate].every(value => {
        if (!value) return true;
        const date = new Date(`${value}T00:00:00.000Z`);
        return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
      }), { message: "Dates must be valid UTC calendar dates." })
      .refine(input => !input.fromDate || !input.toDate || input.fromDate <= input.toDate, { message: "Start date must not follow end date." })
    ).query(({ input }) => listAdminTradeAuditHistory(input)),
    ledgerActivity: adminProcedure.input(z.object({
      userId: z.number().int().positive(),
      utcDay: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value => {
        const date = new Date(`${value}T00:00:00.000Z`);
        return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
      }, { message: "UTC day must be a valid YYYY-MM-DD calendar date." }),
      cursor: z.string().min(1).max(256).optional(),
      }).strict()).query(({ input }) => listAdminRecentLedgerActivity(input)),
    tradingHistory: adminProcedure.input(z.object({
      beforeTradeId: z.number().int().positive().max(2_147_483_647).optional(),
      userId: z.number().int().positive().max(2_147_483_647).optional(),
      status: z.enum(["pending", "confirmed", "settled", "cancelled"]).optional(),
      settlementStatus: z.enum(["pending", "confirmed_awaiting_credit", "completed"]).optional(),
      fromDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      toDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      scanLimit: z.number().int().min(25).max(250).default(100),
    }).strict()
      .refine(input => [input.fromDate, input.toDate].every(value => {
        if (!value) return true;
        const date = new Date(`${value}T00:00:00.000Z`);
        return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
      }), { message: "Dates must be valid UTC calendar dates." })
      .refine(input => !input.fromDate || !input.toDate || input.fromDate <= input.toDate, { message: "Start date must not follow end date." })
    ).query(({ input }) => listAdminTradingHistory(input)),
    packageFeePolicies: adminProcedure.query(() => getPackageFeePolicies()),
    packageFeeHistory: adminProcedure.input(z.object({ packageId: z.number().int().positive().max(2_147_483_647) }).strict())
      .query(({ input }) => getPackageFeeHistory(input.packageId)),
    updatePackageFeePolicy: adminProcedure.input(z.object({
      packageId: z.number().int().positive().max(2_147_483_647),
      expectedVersion: z.number().int().min(0).max(2_147_483_647),
      feeRateBps: z.number().int().min(0).max(10000),
      roundingMode: z.enum(["half_up","down","up","half_even"]),
      effectiveAt: z.string().datetime({ offset: false }),
      reason: z.string().trim().min(5).max(500),
    }).strict()).mutation(({ ctx, input }) => updatePackageFeePolicy(input, ctx.user.id)),
    tradeFeePolicy: adminProcedure.query(() => getTradeFeePolicy()),
    pendingSettlements: adminProcedure.query(() => listPendingSettlements()),
    settlementEvidence: adminProcedure.input(z.object({ tradeId: z.number().int().positive() }).strict()).query(({ input }) => listSettlementEvidence(input.tradeId)),
    submitSettlementEvidence: adminProcedure.input(z.object({
      tradeId: z.number().int().positive(), evidenceReference: z.string().trim().min(3).max(160),
      evidenceType: z.enum(["document","statement","screenshot","transaction_receipt","other"]),
      originalFilename: z.string().trim().max(255).optional(), mimeType: z.string().trim().max(160).optional(),
      sizeBytes: z.number().int().positive().max(25_000_000).optional(), sha256: z.string().regex(/^[a-f0-9]{64}$/).optional(),
      storageKey: z.string().trim().max(512).optional(), notes: z.string().trim().max(2000).optional(),
    }).strict()).mutation(({ ctx, input }) => submitSettlementEvidence(ctx.user.id, input)),
    reviewSettlementEvidence: adminProcedure.input(z.object({ evidenceId: z.number().int().positive(), decision: z.enum(["approve","reject"]), notes: z.string().trim().min(5).max(2000) }).strict()).mutation(({ ctx, input }) => reviewSettlementEvidence(ctx.user.id, input)),
    settlementIntegrityIssues: adminProcedure.input(z.object({
      limit: z.number().int().min(1).max(1000).optional(),
      beforeTradeId: z.number().int().positive().optional(),
    }).optional()).query(({ input }) => listTradeSettlementIntegrityIssues(input)),
    walletLedgerReconciliation: adminProcedure.input(z.object({
      limit: z.number().int().min(1).max(1000).optional(),
      afterUserId: z.number().int().positive().optional(),
      afterCurrency: z.string().trim().min(2).max(12).optional(),
      beforeTradeId: z.number().int().positive().optional(),
    }).refine((input) => (input.afterUserId === undefined) === (input.afterCurrency === undefined), {
      message: "Wallet reconciliation cursor requires both customer ID and currency",
    }).optional()).query(({ input }) => listWalletLedgerReconciliation(input)),
    confirmManualSettlement: adminProcedure.input(z.object({
      tradeId: z.number().int().positive(),
      grossProfitMinor: z.number().int().safe(),
      settlementReference: z.string().trim().min(3).max(160),
      evidenceId: z.number().int().positive(),
      notes: z.string().trim().max(2000).optional(),
    }).strict()).mutation(async ({ ctx, input }) => {
      // Confirmation records the evidence-backed result; wallet-credit notices are
      // intentionally not sent until the delayed posting worker commits the ledger.
      return await manuallySettleTrade(input.tradeId,ctx.user.id,input);
    }),
    customerBalances: adminProcedure.input(z.object({ userId: z.number().int().positive() })).query(({ input }) => listBalances(input.userId)),
    currencies: adminProcedure.query(() => listCurrencies()),
    upsertCurrency: adminProcedure.input(z.object({ code: z.string().min(2).max(32), name: z.string().min(2).max(120), symbol: z.string().min(1).max(16), scale: z.number().int().min(0).max(18), assetType: z.enum(["fiat","crypto","token"]), usdRate: z.string().min(1).max(64), rateProvider: z.string().min(1).max(120), externalCode: z.string().max(80).optional(), enabled: z.boolean().optional() })).mutation(({ input }) => upsertCurrency(input)),
    treasuryInstruments: adminProcedure.query(() => listAdminTreasuryBondInstruments()),
    createTreasuryInstrument: adminProcedure.input(createTreasuryInstrumentSchema).mutation(({ ctx, input }) => createAdminTreasuryBondInstrument(ctx.user!.id, input)),
    updateTreasuryInstrument: adminProcedure.input(updateTreasuryInstrumentSchema).mutation(({ ctx, input }) => {
      const { instrumentId, ...fields } = input;
      return updateAdminTreasuryBondInstrument(ctx.user!.id, instrumentId, fields);
    }),
    setTreasuryInstrumentEnabled: adminProcedure.input(z.object({ instrumentId: z.string().trim().min(2).max(80), enabled: z.boolean() })).mutation(({ ctx, input }) => setAdminTreasuryBondInstrumentEnabled(ctx.user!.id, input.instrumentId, input.enabled)),
    deleteTreasuryInstrument: adminProcedure.input(z.object({ instrumentId: z.string().trim().min(2).max(80) })).mutation(({ ctx, input }) => deleteAdminTreasuryBondInstrument(ctx.user!.id, input.instrumentId)),
    // One audited action to enable/disable many catalogue items (treasury
    // instruments, litigation dossiers/bundles, IP royalties, green energy, music,
    // carbon, agro, cooperate-department companies and lending loans/reserves).
    // Each item is toggled through its own validated, audited single-item setter.
    catalogueBulkSetEnabled: adminProcedure.input(z.object({
      desk: z.enum(Object.keys(CATALOGUE_BULK_DESKS) as [CatalogueBulkDesk, ...CatalogueBulkDesk[]]),
      ids: z.array(z.string().trim().min(1).max(80)).min(1).max(500),
      enabled: z.boolean(),
    })).mutation(({ ctx, input }) => setAdminCatalogueEnabledBulk(ctx.user!.id, input)),
    cooperateDeptCompanies: adminProcedure.query(() => listAdminCooperateDeptCompanies()),
    createCooperateDeptCompany: adminProcedure.input(createCooperateDeptCompanySchema).mutation(({ ctx, input }) => createAdminCooperateDeptCompany(ctx.user!.id, input)),
    updateCooperateDeptCompany: adminProcedure.input(updateCooperateDeptCompanySchema).mutation(({ ctx, input }) => {
      const { companyId, ...fields } = input;
      return updateAdminCooperateDeptCompany(ctx.user!.id, companyId, fields);
    }),
    setCooperateDeptCompanyEnabled: adminProcedure.input(z.object({ companyId: z.string().trim().min(2).max(80), enabled: z.boolean() })).mutation(({ ctx, input }) => setAdminCooperateDeptCompanyEnabled(ctx.user!.id, input.companyId, input.enabled)),
    deleteCooperateDeptCompany: adminProcedure.input(z.object({ companyId: z.string().trim().min(2).max(80) })).mutation(({ ctx, input }) => deleteAdminCooperateDeptCompany(ctx.user!.id, input.companyId)),
    litigationDossiers: adminProcedure.query(() => listAdminLitigationDossiers()),
    createLitigationDossier: adminProcedure.input(createLitigationDossierSchema).mutation(({ ctx, input }) => createAdminLitigationDossier(ctx.user!.id, input)),
    updateLitigationDossier: adminProcedure.input(updateLitigationDossierSchema).mutation(({ ctx, input }) => {
      const { dossierId, ...fields } = input;
      return updateAdminLitigationDossier(ctx.user!.id, dossierId, fields);
    }),
    setLitigationDossierEnabled: adminProcedure.input(z.object({ dossierId: z.string().trim().min(2).max(80), enabled: z.boolean() })).mutation(({ ctx, input }) => setAdminLitigationDossierEnabled(ctx.user!.id, input.dossierId, input.enabled)),
    setLitigationDossierStatus: adminProcedure.input(z.object({
      dossierId: z.string().trim().min(2).max(80),
      status: z.enum(["FUNDING", "ESCROW", "ACTIVE", "RESOLVED", "WITHDRAWN"]),
      reason: z.string().trim().max(500).optional(),
    })).mutation(({ ctx, input }) => setAdminLitigationDossierStatus(ctx.user!.id, input.dossierId, input.status, input.reason)),
    reachLitigationMilestone: adminProcedure.input(z.object({
      dossierId: z.string().trim().min(2).max(80),
      stage: z.enum(["FILED", "DISCOVERY", "MEDIATION", "TRIAL", "JUDGMENT", "ENFORCEMENT", "DISTRIBUTION"]),
      reason: z.string().trim().max(500).optional(),
    })).mutation(({ ctx, input }) => reachAdminLitigationMilestone(ctx.user!.id, input.dossierId, input.stage, input.reason)),
    recordLitigationOutcome: adminProcedure.input(z.object({
      dossierId: z.string().trim().min(2).max(80),
      outcome: z.enum(["SETTLE", "WIN", "LOSE"]),
      reason: z.string().trim().max(500).optional(),
    })).mutation(({ ctx, input }) => recordLitigationOutcome(ctx.user!.id, input.dossierId, input.outcome)),
    deleteLitigationDossier: adminProcedure.input(z.object({ dossierId: z.string().trim().min(2).max(80) })).mutation(({ ctx, input }) => deleteAdminLitigationDossier(ctx.user!.id, input.dossierId)),
    litigationOpenCases: adminProcedure.query(() => listLitigationOpenCases()),
    settleLitigationCase: adminProcedure.input(z.object({
      instrumentId: z.string().trim().min(2).max(80),
      outcome: z.enum(["SETTLE", "WIN", "LOSE"]),
      funderMultipleBps: z.number().int().min(0).max(100_000),
      reason: z.string().trim().max(500).optional(),
    })).mutation(({ ctx, input }) => settleLitigationCase(ctx.user!.id, input)),
    litigationBundles: adminProcedure.query(() => listAdminLitigationBundles()),
    createLitigationBundle: adminProcedure.input(createLitigationBundleSchema).mutation(({ ctx, input }) => createAdminLitigationBundle(ctx.user!.id, input)),
    updateLitigationBundle: adminProcedure.input(updateLitigationBundleSchema).mutation(({ ctx, input }) => {
      const { bundleId, ...fields } = input;
      return updateAdminLitigationBundle(ctx.user!.id, bundleId, fields);
    }),
    setLitigationBundleEnabled: adminProcedure.input(z.object({ bundleId: z.string().trim().min(2).max(80), enabled: z.boolean() })).mutation(({ ctx, input }) => setAdminLitigationBundleEnabled(ctx.user!.id, input.bundleId, input.enabled)),
    deleteLitigationBundle: adminProcedure.input(z.object({ bundleId: z.string().trim().min(2).max(80) })).mutation(({ ctx, input }) => deleteAdminLitigationBundle(ctx.user!.id, input.bundleId)),
    ipRoyaltyDossiers: adminProcedure.query(() => listAdminIpRoyaltyDossiers()),
    createIpRoyaltyDossier: adminProcedure.input(createIpRoyaltyDossierSchema).mutation(({ ctx, input }) => createAdminIpRoyaltyDossier(ctx.user!.id, input)),
    updateIpRoyaltyDossier: adminProcedure.input(updateIpRoyaltyDossierSchema).mutation(({ ctx, input }) => {
      const { dossierId, ...fields } = input;
      return updateAdminIpRoyaltyDossier(ctx.user!.id, dossierId, fields);
    }),
    setIpRoyaltyDossierEnabled: adminProcedure.input(z.object({ dossierId: z.string().trim().min(2).max(80), enabled: z.boolean() })).mutation(({ ctx, input }) => setAdminIpRoyaltyDossierEnabled(ctx.user!.id, input.dossierId, input.enabled)),
    setIpRoyaltyDossierStatus: adminProcedure.input(z.object({
      dossierId: z.string().trim().min(2).max(80),
      status: z.enum(["FUNDING", "ACTIVE", "DISTRIBUTING", "COMPLETED", "WITHDRAWN"]),
      reason: z.string().trim().max(500).optional(),
    })).mutation(({ ctx, input }) => setAdminIpRoyaltyDossierStatus(ctx.user!.id, input.dossierId, input.status, input.reason)),
    deleteIpRoyaltyDossier: adminProcedure.input(z.object({ dossierId: z.string().trim().min(2).max(80) })).mutation(({ ctx, input }) => deleteAdminIpRoyaltyDossier(ctx.user!.id, input.dossierId)),
    ipRoyaltyPortfolios: adminProcedure.query(() => listAdminIpRoyaltyPortfolios()),
    createIpRoyaltyPortfolio: adminProcedure.input(createIpRoyaltyPortfolioSchema).mutation(({ ctx, input }) => createAdminIpRoyaltyPortfolio(ctx.user!.id, input)),
    updateIpRoyaltyPortfolio: adminProcedure.input(updateIpRoyaltyPortfolioSchema).mutation(({ ctx, input }) => {
      const { portfolioId, ...fields } = input;
      return updateAdminIpRoyaltyPortfolio(ctx.user!.id, portfolioId, fields);
    }),
    setIpRoyaltyPortfolioEnabled: adminProcedure.input(z.object({ portfolioId: z.string().trim().min(2).max(80), enabled: z.boolean() })).mutation(({ ctx, input }) => setAdminIpRoyaltyPortfolioEnabled(ctx.user!.id, input.portfolioId, input.enabled)),
    deleteIpRoyaltyPortfolio: adminProcedure.input(z.object({ portfolioId: z.string().trim().min(2).max(80) })).mutation(({ ctx, input }) => deleteAdminIpRoyaltyPortfolio(ctx.user!.id, input.portfolioId)),
    ipRoyaltyOpenInstruments: adminProcedure.query(() => listIpRoyaltyOpenInstruments()),
    recordIpRoyaltyDistribution: adminProcedure.input(z.object({
      instrumentType: z.enum(["RIGHT", "PORTFOLIO"]),
      instrumentId: z.string().trim().min(2).max(80),
      amountMinor: z.number().int().positive().max(100_000_000_000),
      note: z.string().trim().max(400).optional(),
      idempotencyKey: z.string().min(8).max(160),
    })).mutation(({ ctx, input }) => recordIpRoyaltyDistribution(ctx.user!.id, input)),
    settleIpRoyaltyInstrument: adminProcedure.input(z.object({
      instrumentType: z.enum(["RIGHT", "PORTFOLIO"]),
      instrumentId: z.string().trim().min(2).max(80),
      outcome: z.enum(["BUYOUT", "RUNOFF_COMPLETE", "WRITE_OFF"]),
      funderMultipleBps: z.number().int().min(0).max(100_000),
      reason: z.string().trim().max(500).optional(),
    })).mutation(({ ctx, input }) => settleIpRoyaltyInstrument(ctx.user!.id, input)),
    musicDossiers: adminProcedure.query(() => listAdminMusicDossiers()),
    createMusicDossier: adminProcedure.input(createMusicDossierSchema).mutation(({ ctx, input }) => createAdminMusicDossier(ctx.user!.id, input)),
    updateMusicDossier: adminProcedure.input(updateMusicDossierSchema).mutation(({ ctx, input }) => {
      const { dossierId, ...fields } = input;
      return updateAdminMusicDossier(ctx.user!.id, dossierId, fields);
    }),
    setMusicDossierEnabled: adminProcedure.input(z.object({ dossierId: z.string().trim().min(2).max(80), enabled: z.boolean() })).mutation(({ ctx, input }) => setAdminMusicDossierEnabled(ctx.user!.id, input.dossierId, input.enabled)),
    setMusicDossierStatus: adminProcedure.input(z.object({
      dossierId: z.string().trim().min(2).max(80),
      status: z.enum(["FUNDING", "ESCROW", "IN_PRODUCTION", "ACTIVE", "PAYING", "COMPLETED", "WITHDRAWN"]),
      reason: z.string().trim().max(500).optional(),
    })).mutation(({ ctx, input }) => setAdminMusicDossierStatus(ctx.user!.id, input.dossierId, input.status, input.reason)),
    reachMusicMilestone: adminProcedure.input(z.object({
      dossierId: z.string().trim().min(2).max(80),
      stage: z.enum(["ANNOUNCED", "FUNDING", "IN_PRODUCTION", "RELEASED", "TOURING", "PAYING", "CLOSED"]),
      reason: z.string().trim().max(500).optional(),
    })).mutation(({ ctx, input }) => reachAdminMusicMilestone(ctx.user!.id, input.dossierId, input.stage, input.reason)),
    deleteMusicDossier: adminProcedure.input(z.object({ dossierId: z.string().trim().min(2).max(80) })).mutation(({ ctx, input }) => deleteAdminMusicDossier(ctx.user!.id, input.dossierId)),
    musicOpenInstruments: adminProcedure.query(() => listMusicOpenInstruments()),
    recordMusicDistribution: adminProcedure.input(z.object({
      instrumentId: z.string().trim().min(2).max(80),
      amountMinor: z.number().int().positive().max(100_000_000_000),
      note: z.string().trim().max(400).optional(),
      idempotencyKey: z.string().min(8).max(160),
    })).mutation(({ ctx, input }) => recordMusicDistribution(ctx.user!.id, input)),
    settleMusicInstrument: adminProcedure.input(z.object({
      instrumentId: z.string().trim().min(2).max(80),
      outcome: z.enum(["HIT", "RECOUP", "WRITE_OFF"]),
      funderMultipleBps: z.number().int().min(0).max(1_000_000),
      reason: z.string().trim().max(500).optional(),
    })).mutation(({ ctx, input }) => settleMusicInstrument(ctx.user!.id, input)),
    agroDossiers: adminProcedure.query(() => listAdminAgroDossiers()),
    createAgroDossier: adminProcedure.input(createAgroDossierSchema).mutation(({ ctx, input }) => createAdminAgroDossier(ctx.user!.id, input)),
    updateAgroDossier: adminProcedure.input(updateAgroDossierSchema).mutation(({ ctx, input }) => {
      const { dossierId, ...fields } = input;
      return updateAdminAgroDossier(ctx.user!.id, dossierId, fields);
    }),
    setAgroDossierEnabled: adminProcedure.input(z.object({ dossierId: z.string().trim().min(2).max(80), enabled: z.boolean() })).mutation(({ ctx, input }) => setAdminAgroDossierEnabled(ctx.user!.id, input.dossierId, input.enabled)),
    setAgroDossierStatus: adminProcedure.input(z.object({
      dossierId: z.string().trim().min(2).max(80),
      status: z.enum(["FUNDING", "ESCROW", "IN_PRODUCTION", "ACTIVE", "PAYING", "COMPLETED", "WITHDRAWN"]),
      reason: z.string().trim().max(500).optional(),
    })).mutation(({ ctx, input }) => setAdminAgroDossierStatus(ctx.user!.id, input.dossierId, input.status, input.reason)),
    reachAgroMilestone: adminProcedure.input(z.object({
      dossierId: z.string().trim().min(2).max(80),
      stage: z.enum(["PLANNED", "FUNDING", "IN_PRODUCTION", "HARVESTING", "OFF_TAKE", "PAYING", "CLOSED"]),
      reason: z.string().trim().max(500).optional(),
    })).mutation(({ ctx, input }) => reachAdminAgroMilestone(ctx.user!.id, input.dossierId, input.stage, input.reason)),
    deleteAgroDossier: adminProcedure.input(z.object({ dossierId: z.string().trim().min(2).max(80) })).mutation(({ ctx, input }) => deleteAdminAgroDossier(ctx.user!.id, input.dossierId)),
    agroOpenInstruments: adminProcedure.query(() => listAgroOpenInstruments()),
    recordAgroDistribution: adminProcedure.input(z.object({
      instrumentId: z.string().trim().min(2).max(80),
      amountMinor: z.number().int().positive().max(100_000_000_000),
      note: z.string().trim().max(400).optional(),
      idempotencyKey: z.string().min(8).max(160),
    })).mutation(({ ctx, input }) => recordAgroDistribution(ctx.user!.id, input)),
    settleAgroInstrument: adminProcedure.input(z.object({
      instrumentId: z.string().trim().min(2).max(80),
      outcome: z.enum(["STRONG_SEASON", "ON_PLAN", "WRITE_OFF"]),
      funderMultipleBps: z.number().int().min(0).max(1_000_000),
      reason: z.string().trim().max(500).optional(),
    })).mutation(({ ctx, input }) => settleAgroInstrument(ctx.user!.id, input)),
    // Auto-assigned desk economics: list every stored profile, patch one from the
    // admin portal, or re-roll an AUTO profile. An ADMIN row is never re-derived.
    deskEconomics: adminProcedure.input(z.object({ desk: deskKeySchema.optional() }).optional()).query(({ input }) => listDeskEconomics(input?.desk)),
    deskEconomicsBatch: adminProcedure.input(z.object({ desk: deskKeySchema, instrumentIds: z.array(z.string().trim().min(1).max(160)).max(500) })).query(async ({ input }) => [...(await getDeskEconomicsMap(input.desk, input.instrumentIds)).values()]),
    setDeskEconomics: adminProcedure.input(z.object({ desk: deskKeySchema, instrumentId: z.string().trim().min(1).max(160), ...deskEconomicsOverrideSchema })).mutation(({ ctx, input }) => {
      const { desk, instrumentId, ...patch } = input;
      return setDeskEconomicsOverride(desk, instrumentId, patch, ctx.user!.id);
    }),
    // Bulk edit many opportunities on one desk at once: the same override fields,
    // plus one USD amount applied per row and whole-month shifts for the close and
    // payout dates. Used by the admin Desk Economics console.
    bulkSetDeskEconomics: adminProcedure.input(z.object({
      desk: deskKeySchema,
      instrumentIds: z.array(z.string().trim().min(1).max(160)).min(1).max(500),
      ...deskEconomicsOverrideSchema,
      amountUsdMinor: z.number().int().min(1).max(1_000_000_000).optional(),
      extendCloseMonths: z.number().int().min(0).max(60).optional(),
      extendMaturityMonths: z.number().int().min(0).max(60).optional(),
      adjustProfitBps: z.number().int().min(-2_000).max(2_000).optional(),
      variancePct: z.number().min(0).max(50).optional(),
      seed: z.string().trim().min(1).max(40).optional(),
    })).mutation(({ ctx, input }) => {
      const { desk, instrumentIds, amountUsdMinor, extendCloseMonths, extendMaturityMonths, adjustProfitBps, variancePct, seed, ...patch } = input;
      return setDeskEconomicsBulkOverride(
        desk,
        instrumentIds,
        patch,
        { amountUsdMinor, extendCloseMonths, extendMaturityMonths, adjustProfitBps, variancePct, seed },
        ctx.user!.id,
      );
    }),
    // Re-roll the automatic profile for many opportunities at once: fresh, varied,
    // still-realistic numbers. Administrator overrides are kept unless explicitly included.
    reassignDeskEconomicsBulk: adminProcedure.input(z.object({
      desk: deskKeySchema,
      instrumentIds: z.array(z.string().trim().min(1).max(160)).min(1).max(500),
      includeAdmin: z.boolean().optional(),
      salt: z.string().trim().min(1).max(40).optional(),
    })).mutation(({ input }) => reassignDeskEconomicsBulk(input.desk, input.instrumentIds, { includeAdmin: input.includeAdmin, salt: input.salt })),
    reassignDeskEconomics: adminProcedure.input(z.object({ desk: deskKeySchema, instrumentId: z.string().trim().min(1).max(160), salt: z.string().trim().min(1).max(40).optional() })).mutation(({ ctx, input }) => reassignDeskEconomics(input.desk, input.instrumentId, input.salt || `admin-${ctx.user!.id}-${Date.now()}`)),
    // "Load live from source": pull every offer the desk currently serves into the
    // economics store (assigning and persisting the missing ones), then return the
    // desk's full stored set for the console.
    syncDeskEconomics: adminProcedure.input(z.object({ desk: deskKeySchema })).mutation(({ input }) => syncDeskEconomicsFromSource(input.desk)),
    carbonDossiers: adminProcedure.query(() => listAdminCarbonDossiers()),
    createCarbonDossier: adminProcedure.input(createCarbonDossierSchema).mutation(({ ctx, input }) => createAdminCarbonDossier(ctx.user!.id, input)),
    updateCarbonDossier: adminProcedure.input(updateCarbonDossierSchema).mutation(({ ctx, input }) => {
      const { dossierId, ...fields } = input;
      return updateAdminCarbonDossier(ctx.user!.id, dossierId, fields);
    }),
    setCarbonDossierEnabled: adminProcedure.input(z.object({ dossierId: z.string().trim().min(2).max(80), enabled: z.boolean() })).mutation(({ ctx, input }) => setAdminCarbonDossierEnabled(ctx.user!.id, input.dossierId, input.enabled)),
    setCarbonDossierStatus: adminProcedure.input(z.object({
      dossierId: z.string().trim().min(2).max(80),
      status: z.enum(["FUNDING", "ESCROW", "DEVELOPMENT", "ACTIVE", "ISSUING", "COMPLETED", "WITHDRAWN"]),
      reason: z.string().trim().max(500).optional(),
    })).mutation(({ ctx, input }) => setAdminCarbonDossierStatus(ctx.user!.id, input.dossierId, input.status, input.reason)),
    reachCarbonMilestone: adminProcedure.input(z.object({
      dossierId: z.string().trim().min(2).max(80),
      stage: z.enum(["PLANNED", "FUNDING", "DEVELOPMENT", "VALIDATION", "ISSUANCE", "RETIRING", "CLOSED"]),
      reason: z.string().trim().max(500).optional(),
    })).mutation(({ ctx, input }) => reachAdminCarbonMilestone(ctx.user!.id, input.dossierId, input.stage, input.reason)),
    deleteCarbonDossier: adminProcedure.input(z.object({ dossierId: z.string().trim().min(2).max(80) })).mutation(({ ctx, input }) => deleteAdminCarbonDossier(ctx.user!.id, input.dossierId)),
    carbonOpenInstruments: adminProcedure.query(() => listCarbonOpenInstruments()),
    recordCarbonDistribution: adminProcedure.input(z.object({
      instrumentId: z.string().trim().min(2).max(80),
      amountMinor: z.number().int().positive().max(100_000_000_000),
      note: z.string().trim().max(400).optional(),
      idempotencyKey: z.string().min(8).max(160),
    })).mutation(({ ctx, input }) => recordCarbonDistribution(ctx.user!.id, input)),
    settleCarbonInstrument: adminProcedure.input(z.object({
      instrumentId: z.string().trim().min(2).max(80),
      outcome: z.enum(["HIGH_ISSUANCE", "ON_PLAN", "WRITE_OFF"]),
      funderMultipleBps: z.number().int().min(0).max(1_000_000),
      reason: z.string().trim().max(500).optional(),
    })).mutation(({ ctx, input }) => settleCarbonInstrument(ctx.user!.id, input)),
    greenEnergyDossiers: adminProcedure.query(() => listAdminGreenEnergyDossiers()),
    createGreenEnergyDossier: adminProcedure.input(createGreenEnergyDossierSchema).mutation(({ ctx, input }) => createAdminGreenEnergyDossier(ctx.user!.id, input)),
    updateGreenEnergyDossier: adminProcedure.input(updateGreenEnergyDossierSchema).mutation(({ ctx, input }) => {
      const { dossierId, ...fields } = input;
      return updateAdminGreenEnergyDossier(ctx.user!.id, dossierId, fields);
    }),
    setGreenEnergyDossierEnabled: adminProcedure.input(z.object({ dossierId: z.string().trim().min(2).max(80), enabled: z.boolean() })).mutation(({ ctx, input }) => setAdminGreenEnergyDossierEnabled(ctx.user!.id, input.dossierId, input.enabled)),
    setGreenEnergyDossierStatus: adminProcedure.input(z.object({
      dossierId: z.string().trim().min(2).max(80),
      status: z.enum(["FUNDING", "ESCROW", "DEVELOPMENT", "ACTIVE", "OPERATING", "COMPLETED", "WITHDRAWN"]),
      reason: z.string().trim().max(500).optional(),
    })).mutation(({ ctx, input }) => setAdminGreenEnergyDossierStatus(ctx.user!.id, input.dossierId, input.status, input.reason)),
    reachGreenEnergyMilestone: adminProcedure.input(z.object({
      dossierId: z.string().trim().min(2).max(80),
      stage: z.enum(["PLANNED", "FUNDING", "DEVELOPMENT", "CONSTRUCTION", "COMMISSIONING", "OPERATING", "CLOSED"]),
      reason: z.string().trim().max(500).optional(),
    })).mutation(({ ctx, input }) => reachAdminGreenEnergyMilestone(ctx.user!.id, input.dossierId, input.stage, input.reason)),
    deleteGreenEnergyDossier: adminProcedure.input(z.object({ dossierId: z.string().trim().min(2).max(80) })).mutation(({ ctx, input }) => deleteAdminGreenEnergyDossier(ctx.user!.id, input.dossierId)),
    greenEnergyOpenInstruments: adminProcedure.query(() => listGreenEnergyOpenInstruments()),
    recordGreenEnergyDistribution: adminProcedure.input(z.object({
      instrumentId: z.string().trim().min(2).max(80),
      amountMinor: z.number().int().positive().max(100_000_000_000),
      note: z.string().trim().max(400).optional(),
      idempotencyKey: z.string().min(8).max(160),
    })).mutation(({ ctx, input }) => recordGreenEnergyDistribution(ctx.user!.id, input)),
    settleGreenEnergyInstrument: adminProcedure.input(z.object({
      instrumentId: z.string().trim().min(2).max(80),
      outcome: z.enum(["OUTPERFORM", "ON_PLAN", "WRITE_OFF"]),
      funderMultipleBps: z.number().int().min(0).max(1_000_000),
      reason: z.string().trim().max(500).optional(),
    })).mutation(({ ctx, input }) => settleGreenEnergyInstrument(ctx.user!.id, input)),
    // Lending desk administrator console. The administrator publishes each loan,
    // controls the auction window (which is the server's authoritative countdown),
    // sets the post-win disbursement conditions, records lender reserves, and then
    // disburses and settles. All money movement stays in the internal ledger.
    lendingLoans: adminProcedure.query(() => listAdminLendingLoans()),
    createLendingLoan: adminProcedure.input(createLendingLoanSchema).mutation(({ ctx, input }) => createAdminLendingLoan(ctx.user!.id, input)),
    updateLendingLoan: adminProcedure.input(updateLendingLoanSchema).mutation(({ ctx, input }) => {
      const { loanId, ...fields } = input;
      return updateAdminLendingLoan(ctx.user!.id, loanId, fields);
    }),
    setLendingLoanEnabled: adminProcedure.input(z.object({ loanId: z.string().trim().min(1).max(80), enabled: z.boolean() })).mutation(({ ctx, input }) => setAdminLendingLoanEnabled(ctx.user!.id, input.loanId, input.enabled)),
    setLendingLoanStage: adminProcedure.input(z.object({ loanId: z.string().trim().min(1).max(80), stage: lendingEnum(LENDING_STAGES), reason: z.string().trim().max(500).optional() })).mutation(({ ctx, input }) => setAdminLendingLoanStage(ctx.user!.id, input.loanId, input.stage, input.reason)),
    // Opens/closes bidding, or re-schedules it: the auction countdown and when the
    // next auction starts are entirely administrator controlled.
    setLendingLoanSchedule: adminProcedure.input(z.object({
      loanId: z.string().trim().min(1).max(80),
      auctionOpensAt: z.string().trim().max(40).nullable().optional(),
      auctionClosesAt: z.string().trim().max(40).nullable().optional(),
      stage: lendingEnum(LENDING_STAGES).nullable().optional(),
      reason: z.string().trim().max(500).optional(),
    })).mutation(({ ctx, input }) => setAdminLendingLoanSchedule(ctx.user!.id, input.loanId, input)),
    setLendingConditions: adminProcedure.input(z.object({
      loanId: z.string().trim().min(1).max(80),
      conditions: z.array(lendingDisbursementConditionSchema).min(1).max(15),
      reason: z.string().trim().max(500).optional(),
    })).mutation(({ ctx, input }) => setAdminLendingConditions(ctx.user!.id, input.loanId, input.conditions, input.reason)),
    meetLendingCondition: adminProcedure.input(z.object({
      loanId: z.string().trim().min(1).max(80),
      type: lendingEnum(LENDING_CONDITION_TYPES),
      status: lendingEnum(LENDING_CONDITION_STATUSES).optional(),
      reason: z.string().trim().max(500).optional(),
    })).mutation(({ ctx, input }) => meetAdminLendingCondition(ctx.user!.id, input.loanId, input.type, input.status, input.reason)),
    deleteLendingLoan: adminProcedure.input(z.object({ loanId: z.string().trim().min(1).max(80) })).mutation(({ ctx, input }) => deleteAdminLendingLoan(ctx.user!.id, input.loanId)),
    lenderReserves: adminProcedure.query(() => listAdminLenderReserves()),
    createLenderReserve: adminProcedure.input(createLenderReserveSchema).mutation(({ ctx, input }) => createAdminLenderReserve(ctx.user!.id, input)),
    updateLenderReserve: adminProcedure.input(updateLenderReserveSchema).mutation(({ ctx, input }) => {
      const { reserveId, ...fields } = input;
      return updateAdminLenderReserve(ctx.user!.id, reserveId, fields);
    }),
    setLenderReserveEnabled: adminProcedure.input(z.object({ reserveId: z.string().trim().min(1).max(80), enabled: z.boolean() })).mutation(({ ctx, input }) => setAdminLenderReserveEnabled(ctx.user!.id, input.reserveId, input.enabled)),
    deleteLenderReserve: adminProcedure.input(z.object({ reserveId: z.string().trim().min(1).max(80) })).mutation(({ ctx, input }) => deleteAdminLenderReserve(ctx.user!.id, input.reserveId)),
    // Publish the six example auctions and four lender reserves on demand. Idempotent:
    // an example already on the desk is skipped, so it is safe to run repeatedly.
    seedLendingExamples: adminProcedure.mutation(({ ctx }) => seedExampleLendingDesk(ctx.user!.id)),
    lendingLoansForSettlement: adminProcedure.query(() => listLendingLoansForSettlement()),
    lendingLoanBids: adminProcedure.input(z.object({ loanId: z.string().trim().min(1).max(80) })).query(({ input }) => listLendingLoanBids(input.loanId)),
    disburseLendingLoan: adminProcedure.input(z.object({
      loanId: z.string().trim().min(1).max(80),
      reason: z.string().trim().max(500).optional(),
      idempotencyKey: z.string().min(8).max(160),
    })).mutation(({ ctx, input }) => disburseLendingLoan(ctx.user!.id, input)),
    settleLendingLoan: adminProcedure.input(z.object({
      loanId: z.string().trim().min(1).max(80),
      outcome: lendingEnum(LENDING_OUTCOMES),
      reason: z.string().trim().max(500).optional(),
      idempotencyKey: z.string().min(8).max(160),
    })).mutation(({ ctx, input }) => settleLendingLoan(ctx.user!.id, input)),
    createCustomer: adminProcedure.input(z.object({ name: z.string().min(2).max(160), email: z.string().email(), password: z.string().min(10).max(200) })).mutation(({ input }) => createAdminCustomer(input)),
    updateCustomer: adminProcedure.input(z.object({ id: z.number().int().positive(), name: z.string().min(2).max(160), email: z.string().email() })).mutation(({ input }) => updateAdminCustomer(input)),
    deleteCustomer: adminProcedure.input(z.object({ userId: z.number().int().positive() })).mutation(async ({ ctx, input }) => {
      try {
        return await deleteAdminCustomer(ctx.user.id, input.userId);
      } catch (error) {
        if (error instanceof AccountClosureDecisionError) throw new TRPCError({ code: "PRECONDITION_FAILED", message: error.message });
        throw error;
      }
    }),
    // Bulk variant: every account is purged in its own transaction so one
    // refusal never rolls back the accounts that were deleted successfully.
    deleteCustomers: adminProcedure.input(z.object({ userIds: z.array(z.number().int().positive()).min(1).max(500) })).mutation(async ({ ctx, input }) => {
      try {
        return await deleteAdminCustomers(ctx.user.id, input.userIds);
      } catch (error) {
        if (error instanceof AccountClosureDecisionError) throw new TRPCError({ code: "PRECONDITION_FAILED", message: error.message });
        throw error;
      }
    }),
    updateCustomerControls: adminProcedure.input(z.object({ userId: z.number().int().positive(), accountStatus: z.enum(["active","suspended","restricted"]).optional(), withdrawalsEnabled: z.boolean().optional(), kycRequired: z.boolean().optional(), twoFactorRequired: z.boolean().optional(), emailVerified: z.boolean().optional(), riskTier: z.string().min(1).max(24).optional(), adminNote: z.string().max(2000).optional(), companyCountryRestrictions: z.array(z.string().trim().min(1).max(100)).max(100).optional() })).mutation(({ ctx, input }) => updateCustomerControls(ctx.user.id, input)),
    adjustCustomerBalance: adminProcedure.input(z.object({
      userId: z.number().int().positive(),
      currency: z.string().min(2).max(32),
      amountMinor: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
      mode: z.enum(["credit","debit"]),
      creditClassification: z.enum(["qualifying_deposit","non_qualifying_credit"]).optional(),
      debitClassification: z.enum(["ordinary_debit","qualifying_deposit_reversal"]).optional(),
      reversalLedgerId: z.number().int().positive().optional(),
      reason: z.string().trim().min(3).max(500),
      idempotencyKey: z.string().trim().regex(/^[A-Za-z0-9._:-]{8,160}$/),
    }).strict()
      .refine(input => input.mode !== "credit" || Boolean(input.creditClassification), {
        message: "Choose whether this manual credit is a qualifying deposit or a non-qualifying credit.",
        path: ["creditClassification"],
      })
      .refine(input => input.mode !== "debit" || Boolean(input.debitClassification), {
        message: "Choose whether this debit is ordinary or reverses a qualifying deposit.",
        path: ["debitClassification"],
      })
      .refine(input => input.mode !== "debit" || input.debitClassification !== "qualifying_deposit_reversal" || Boolean(input.reversalLedgerId), {
        message: "Select the original qualifying deposit ledger ID to reverse.",
        path: ["reversalLedgerId"],
      })).mutation(async ({ ctx, input }) => {
      const result=await adjustCustomerBalance(ctx.user.id, input);
      if(!result.idempotentReplay) await recordTransactionConsoleEvent(ctx.user.id,ctx.req,{
        eventType:`ADMIN_${input.mode.toUpperCase()}`,status:"COMPLETED",
        title:`Wallet ${input.mode} transaction completed`,
        message:`${input.currency} wallet adjustment was committed to the account ${input.userId}.`,
        amountMinor:input.amountMinor,asset:input.currency,
        metadata:{targetUserId:input.userId,reason:input.reason,creditClassification:input.creditClassification,debitClassification:input.debitClassification,reversalLedgerId:input.reversalLedgerId,qualifyingDepositReversalOfId:result.qualifyingDepositReversalOfId,ledgerId:result.ledgerId,entryType:result.entryType,rateUsd:result.rateUsd,amountUsd:result.amountUsd,rateUpdatedAt:result.rateUpdatedAt,qualifyingDepositRateProvider:result.qualifyingDepositRateProvider},
      });
      return result;
    }),
    settings: adminProcedure.query(async () => ({ sounds: await (async () => { const raw = await getAppSetting("sound.settings"); try { return JSON.parse(raw || "{}"); } catch { return {}; } })(), ticket: await getTicketUploadPolicy(), email: { provider: await getAppSetting("email.provider"), fromName: await getAppSetting("email.fromName"), fromAddress: await getAppSetting("email.fromAddress"), replyTo: await getAppSetting("email.replyTo", "") }, opportunity: { countdownSeconds: Number(await getAppSetting("opportunity.countdownSeconds")), signupCreditMinor: Number(await getAppSetting("signup.autoCreditMinor")), signupCreditCurrency: await getAppSetting("signup.autoCreditCurrency") }, policy: await (async()=>{ try{const stored=JSON.parse((await getAppSetting("policy.defaults"))||"{}")||{};return {...stored,withdrawals:true};}catch{return {withdrawals:true}} })(), branding: await (async()=>{ try{return JSON.parse((await getAppSetting("branding.settings"))||"{}")}catch{return {}} })(), appearance: await normalizeAppearanceSettings(await getAppSetting("appearance.settings")), trade: await getTradeSettlementPolicy() })),
    updateSettings: adminProcedure.input(z.object({ ticket: z.object({ maxAttachmentMb: z.number().int().min(1).max(100), allowedMimeTypes: z.array(z.string().min(1).max(120)).min(1).max(50) }).optional(), email: z.object({ provider: z.enum(["smtp", "sendgrid", "disabled"]), fromName: z.string().min(1).max(120), fromAddress: z.string().email(), replyTo: z.string().email().or(z.literal("")) }).optional(), opportunity: z.object({ countdownSeconds: z.number().int().min(10).max(86400), signupCreditMinor: z.number().int().min(0).max(100000000), signupCreditCurrency: z.enum(["USD","EUR","GBP","BTC","ETH"]) }).optional(), sounds: z.object({ default: z.string().min(1).max(80), opportunity: z.string().min(1).max(80), deposit: z.string().min(1).max(80), credit: z.string().min(1).max(80), debit: z.string().min(1).max(80), withdrawal: z.string().min(1).max(80), trading: z.string().min(1).max(80), mining: z.string().min(1).max(80), support: z.string().min(1).max(80), announcement: z.string().min(1).max(80), failure: z.string().min(1).max(80), enabled: z.boolean(), loopOpportunity: z.boolean(), volume: z.number().int().min(0).max(100).default(80) }).optional(), policy: z.object({ kyc: z.boolean(), withdrawals: z.boolean(), twofa: z.boolean(), facial: z.boolean() }).optional(), branding: z.record(z.string(), z.string()).optional(), appearance: z.object({ defaultTheme: z.enum(["original","midnight-premium","clean-light","emerald-finance","aurora-modern","gold-luxe"]), enabledThemes: z.array(z.enum(["original","midnight-premium","clean-light","emerald-finance","aurora-modern","gold-luxe"])).min(1).max(6), customerCanSelect: z.boolean() }).optional(), trade: z.object({ settlementDelaySeconds: z.number().int().min(0).max(604800), creditDelaySeconds: z.number().int().min(0).max(604800), marketRefreshIntervalMinutes: z.number().int().min(1).max(10080), reason: z.string().trim().min(5).max(500), expectedPolicyVersion: z.number().int().min(1) }).optional() }).refine((sections) => !sections.trade || Object.entries(sections).every(([key, value]) => key === "trade" || value === undefined), { message: "Trade timing settings must be saved on their own." })).mutation(async ({ ctx, input }) => { if (input.appearance && !input.appearance.enabledThemes.includes(input.appearance.defaultTheme)) throw new TRPCError({ code: "BAD_REQUEST", message: "The default theme must be enabled." }); if (input.ticket) { await setAppSetting("ticket.maxAttachmentMb", String(input.ticket.maxAttachmentMb), ctx.user.id); await setAppSetting("ticket.allowedMimeTypes", input.ticket.allowedMimeTypes.join(","), ctx.user.id); } if (input.email) { await setAppSetting("email.provider", input.email.provider, ctx.user.id); await setAppSetting("email.fromName", input.email.fromName, ctx.user.id); await setAppSetting("email.fromAddress", input.email.fromAddress, ctx.user.id); await setAppSetting("email.replyTo", input.email.replyTo, ctx.user.id); } if (input.sounds) { await setAppSetting("sound.settings", JSON.stringify(input.sounds), ctx.user.id); } if (input.policy) await setAppSetting("policy.defaults", JSON.stringify({ ...input.policy, withdrawals: true }), ctx.user.id); if (input.branding) await setAppSetting("branding.settings", JSON.stringify(input.branding), ctx.user.id); if (input.appearance) { await setAppSetting("appearance.settings", JSON.stringify(input.appearance), ctx.user.id); } if (input.trade) { try { await setTradeSettlementPolicy({delaySeconds:input.trade.settlementDelaySeconds,creditDelaySeconds:input.trade.creditDelaySeconds,marketRefreshIntervalMinutes:input.trade.marketRefreshIntervalMinutes}, ctx.user.id, input.trade.reason, input.trade.expectedPolicyVersion); } catch (error) { if (error instanceof TradeTimingPolicyVersionConflictError) throw new TRPCError({ code: "CONFLICT", message: error.message }); throw error; } } if (input.opportunity) { await setAppSetting("opportunity.countdownSeconds", String(input.opportunity.countdownSeconds), ctx.user.id); await setAppSetting("signup.autoCreditMinor", String(input.opportunity.signupCreditMinor), ctx.user.id); await setAppSetting("signup.autoCreditCurrency", input.opportunity.signupCreditCurrency, ctx.user.id); } return { success: true }; }),
    offers: adminProcedure.query(() => listOpenOffers()),
    opportunityGenerationTemplates: adminProcedure.query(() => listOpportunityGenerationTemplates()),
    opportunityGenerationMonitor: adminProcedure.query(() => getOpportunityGenerationMonitor()),
    opportunityGenerationControl: adminProcedure.query(() => getOpportunityGenerationControl()),
    saveOpportunityGenerationTemplate: adminProcedure.input(z.object({
      id: z.number().int().positive().safe().optional(), expectedVersion: z.number().int().positive().optional(),
      action: z.enum(["draft","approve","disable","archive"]), reason: z.string().trim().min(5).max(500),
      template: z.object({
        templateName: z.string().trim().min(1).max(120), companyReferenceId: z.string().regex(/^logo-brand-\d{4}$/),
        symbol: z.string().trim().min(1).max(40), venueFrom: z.string().trim().min(1).max(80), venueTo: z.string().trim().min(1).max(80),
        currency: z.enum(["USD","EUR","GBP","BTC","ETH"]), minimumMinor: z.number().int().positive().safe(),
        sourceReference: z.string().trim().min(1).max(160), reviewNotes: z.string().trim().min(1).max(2000),
      }).strict(),
    }).strict().refine(value=>value.id===undefined||value.expectedVersion!==undefined,{message:"Editing an existing template requires its expected version."}))
      .mutation(({ctx,input})=>saveOpportunityGenerationTemplate(ctx.user.id,input)),
    updateOpportunityGenerationControl: adminProcedure.input(z.object({
      enabled:z.boolean(), reason:z.string().trim().min(5).max(500), expectedVersion:z.number().int().min(0),
    }).strict()).mutation(async ({ctx,input})=>{
      try{return await setOpportunityGenerationControl(input,ctx.user.id);}
      catch(error){if(error instanceof OpportunityGenerationControlVersionConflictError)throw new TRPCError({code:"CONFLICT",message:error.message});throw error;}
    }),
    opportunityDeliveryScheduleStatus: adminProcedure.query(() => getOpportunityDeliveryScheduleStatus()),
    buildOpportunityDeliverySchedule: adminProcedure.input(z.object({ reason: z.string().trim().min(5).max(500) }).strict())
      .mutation(({ ctx, input }) => startOpportunityDeliveryWizard({ reason: input.reason }, ctx.user.id)),
    packagePolicies: adminProcedure.query(() => listPersistedOpportunityPackagePolicies()),
    overviewPackagePolicies: adminProcedure.query(() => listPersistedOpportunityPackagePolicies()),
    popupLifecycleSummary: adminProcedure.query(() => getOpportunityLifecycleSummary()),
    opportunityDeliveryRecords: adminProcedure.input(z.object({
      filters: opportunityDeliveryFiltersSchema,
      page: z.number().int().min(1).max(10_000),
      pageSize: z.number().int().min(1).max(100),
    }).strict()).query(({ input }) => listOpportunityDeliveryRecords({ ...input, includeHistory: true })),
    opportunityDeliveryDetails: adminProcedure.input(z.object({ customerId: z.number().int().positive().max(2_147_483_647), offerId: z.number().int().positive().max(2_147_483_647) }).strict())
      .query(({ input }) => getOpportunityDeliveryDetails(input.customerId, input.offerId)),
    opportunityDeliveryCustomerSearch: adminProcedure.input(z.object({ query: z.string().trim().min(2).max(100) }).strict())
      .query(({ input }) => searchOpportunityDeliveryCustomers(input.query)),
    opportunityDeliveryCustomer: adminProcedure.input(z.object({ customerId: z.number().int().positive().max(2_147_483_647) }).strict())
      .query(({ input }) => getOpportunityDeliveryCustomer(input.customerId)),
    opportunityDeliveryQueueDiagnostics: adminProcedure.query(() => getOpportunityDeliveryQueueDiagnostics()),
    exportOpportunityDeliveryRecords: adminProcedure.input(z.object({
      filters: opportunityDeliveryFiltersSchema,
      maxRows: z.number().int().min(1).max(10_000).default(10_000),
    }).strict()).query(({ input }) => exportOpportunityDeliveryRecords(input.filters, input.maxRows)),
    runPopupRetention: adminProcedure.mutation(() => runOpportunityRetention()),
    visitorAnalytics: adminProcedure.input(z.object({
      days: z.number().int().min(1).max(180).optional(),
      countryLimit: z.number().int().min(1).max(50).optional(),
    }).strict().optional()).query(({ input }) => getVisitorAnalyticsReport(input?.days ?? 30, input?.countryLimit ?? 12)),
    signInActivity: adminProcedure.input(z.object({
      limit: z.number().int().min(1).max(500).optional(),
    }).strict().optional()).query(({ input }) => getSignInActivityReport(input?.limit ?? 200)),
    updatePackagePolicies: adminProcedure.input(z.object({
      reason: z.string().trim().min(5).max(500),
      policies: z.array(z.object({
        packageName: z.string().trim().min(1).max(80),
        // All policy fields are patchable; omitted fields are merged from the
        // locked current row so stale browser snapshots cannot overwrite them.
        minimumTradeUnits: z.number().int().min(1).max(2147483647).optional(),
        maximumTradeUnits: z.number().int().min(1).max(2147483647).optional(),
        minHourlyTarget: z.number().int().min(0).max(100).optional(),
        normalHourlyTarget: z.number().int().min(0).max(100).optional(),
        marketInfluenceBps: z.number().int().min(0).max(10000).optional(),
        maxBurstSize: z.number().int().min(0).max(100).optional(),
        schedulingPeriod: z.enum(["rolling_24h","calendar_day"]).optional(),
        minIntervalSeconds: z.number().int().min(0).max(604800).optional(),
        maxIntervalSeconds: z.number().int().min(0).max(604800).optional(),
        completionDisplaySeconds: z.number().int().min(1).max(3600).optional(),
        postCompletionIntervalSeconds: z.number().int().min(0).max(604800).optional(),
        maxTradeAttemptsPerDay: z.number().int().min(0).max(10000).optional(),
        tradeRetryDelaySeconds: z.number().int().min(5).max(3600).optional(),
        minSettlementDelaySeconds: z.number().int().min(0).max(604800).optional(),
        maxSettlementDelaySeconds: z.number().int().min(0).max(604800).optional(),
        minimumRewardBps: z.number().int().min(0).max(10000).optional(),
        maxDailyRewardMinor: z.number().int().min(0).max(2147483647).optional(),
        maxRewardPerTradeMinor: z.number().int().min(0).max(2147483647).optional(),
        badgeLabel: z.string().trim().max(40).nullable().optional(),
        badgeStyle: z.enum(["neutral","blue","purple","gold","green"]).optional(),
        minimumPayoutRateBps: z.number().int().min(0).max(5000).nullable().optional(),
        maximumPayoutRateBps: z.number().int().min(0).max(5000).nullable().optional(),
        minimumTradeDurationSeconds: z.number().int().min(10).max(86400).nullable().optional(),
        maximumTradeDurationSeconds: z.number().int().min(10).max(86400).nullable().optional(),
        companyRotationCountryNames: z.string().trim().max(2000).optional(),
        companyRotationRepeatPolicy: z.enum(["avoid_until_exhausted","allow_repeats"]).optional(),
      }).strict()).min(1).max(1000),
    })).mutation(({ ctx, input }) => updateOpportunityPackagePolicies(ctx.user.id, input.policies, input.reason)),
    createOffer: adminProcedure.input(z.unknown()).mutation(() => { throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Manual opportunity publication is retired. Customer-specific opportunities are generated automatically from the approved company catalogue; saved company templates are optional display-term enrichment." }); }),
    bulkCreateOffers: adminProcedure.input(z.unknown()).mutation(() => { throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Manual opportunity CSV import is retired. Customer offers are generated from the approved company catalogue and saved qualifying-package policy; a company template is not required." }); }),
    closeOffer: adminProcedure.input(z.object({ offerId: z.number().int().positive().safe(), reason: z.string().trim().min(1).max(2000) })).mutation(({ ctx, input }) => closeOpportunityOffer(ctx.user.id, input)),
    tickets: adminProcedure.query(() => listAllTickets()),
    supportAssignees: adminProcedure.query(() => listSupportAssignees()),
    assignTicket: adminProcedure.input(z.object({ ticketId: z.number().int().positive(), assignedAdminId: z.number().int().positive().nullable() })).mutation(({ ctx, input }) => assignSupportTicket(ctx.user.id, input.ticketId, input.assignedAdminId)),
    starTicket: adminProcedure.input(z.object({ ticketId: z.number().int().positive(), starred: z.boolean() })).mutation(({ ctx, input }) => setTicketStarred(ctx.user.id, input.ticketId, input.starred)),
    ticketNotes: adminProcedure.input(z.object({ ticketId: z.number().int().positive() })).query(async ({ input }) => { if (!(await getSupportTicketById(input.ticketId))) throw new TRPCError({ code: "NOT_FOUND", message: "Ticket not found" }); return listTicketNotes(input.ticketId); }),
    addTicketNote: adminProcedure.input(z.object({ ticketId: z.number().int().positive(), body: z.string().trim().min(1).max(10000) })).mutation(async ({ ctx, input }) => { const ticket=await getSupportTicketById(input.ticketId); if(!ticket) throw new TRPCError({ code: "NOT_FOUND", message: "Ticket not found" }); if(ticket.subject === ACCOUNT_CLOSURE_TICKET_SUBJECT) throw new TRPCError({code:"BAD_REQUEST",message:"Use the explicit account-closure decision controls for this request."}); return addTicketNote(ctx.user.id, input.ticketId, input.body); }),
    cannedResponses: adminProcedure.query(() => listCannedResponses()),
    saveCannedResponse: adminProcedure.input(z.object({ id: z.number().int().positive().nullable().optional(), title: z.string().trim().min(1).max(120), body: z.string().trim().min(1).max(20000) })).mutation(({ ctx, input }) => saveCannedResponse(ctx.user.id, input)),
    deleteCannedResponse: adminProcedure.input(z.object({ id: z.number().int().positive() })).mutation(({ ctx, input }) => deleteCannedResponse(ctx.user.id, input.id)),
    ticketMessages: adminProcedure.input(z.object({ ticketId: z.number().int().positive() })).query(({ input }) => listTicketMessages(input.ticketId)),
    ticketAttachments: adminProcedure.input(z.object({ ticketId: z.number().int().positive() })).query(async ({ input }) => { if (!(await getSupportTicketById(input.ticketId))) throw new TRPCError({ code: "NOT_FOUND", message: "Ticket not found" }); return listTicketAttachments(input.ticketId); }),
    decideAccountClosure: adminProcedure.input(z.object({
      ticketId: z.number().int().positive(),
      decision: z.enum(["approve", "reject"]),
      reason: z.string().trim().min(10, "Enter a review reason of at least 10 characters.").max(2000),
    })).mutation(async ({ ctx, input }) => {
      try {
        const result = await applyAccountClosureDecision(ctx.user.id, input);
        if (result.decision === "reject") {
          try {
            await createNotification(result.customerId, "Account closure request reviewed", `${result.ticketNumber}: The administration team declined this closure request. Please open the ticket to read the review note.`, {
              eventKey: `account-closure-decision:${result.ticketId}:rejected`, category: "support", priority: "high",
            });
          } catch (error) {
            console.error("[AccountClosure] Rejection notice failed after decision:", error instanceof Error ? error.name : "UnknownError");
          }
        }
        return result;
      } catch (error) {
        if (error instanceof AccountClosureDecisionError) {
          throw new TRPCError({ code: "PRECONDITION_FAILED", message: error.message });
        }
        throw error;
      }
    }),
    replyTicket: adminProcedure.input(z.object({ ticketId: z.number().int().positive(), body: z.string().trim().min(1).max(20000), status: z.enum(["answered", "resolved", "closed"]) })).mutation(async ({ ctx, input }) => { const ticket=await getSupportTicketById(input.ticketId); if(!ticket) throw new TRPCError({ code: "NOT_FOUND", message: "Ticket not found" }); if(ticket.subject === ACCOUNT_CLOSURE_TICKET_SUBJECT) throw new TRPCError({code:"BAD_REQUEST",message:"Use the explicit account-closure decision controls for this request."}); await addTicketMessage(ctx.user.id,input.ticketId,input.body,input.status); return { success:true }; }),
    reopenTicket: adminProcedure.input(z.object({ ticketId: z.number().int().positive() })).mutation(async ({ ctx, input }) => { const ticket=await getSupportTicketById(input.ticketId); if(ticket?.subject === ACCOUNT_CLOSURE_TICKET_SUBJECT) throw new TRPCError({code:"BAD_REQUEST",message:"Account-closure requests cannot be reopened from generic support controls."}); return reopenSupportTicket(ctx.user.id,input.ticketId); }),
    apiAccess: router({
      overview: adminProcedure.query(() => getAdminApiOverview()),
      customerOptions: adminProcedure.input(z.object({ query: z.string().trim().max(160).optional() }).optional()).query(({ input }) => listAdminApiCustomerOptions(input ?? {})),
      keys: adminProcedure.input(z.object({
        query: z.string().trim().max(160).optional(),
        status: z.enum(["active", "revoked"]).optional(),
        userId: z.number().int().positive().optional(),
        page: z.number().int().min(1).max(10_000).optional(),
        pageSize: z.number().int().min(1).max(100).optional(),
      }).optional()).query(({ input }) => listAdminApiKeys(input ?? {})),
      createKey: adminProcedure.input(z.object({
        userId: z.number().int().positive(),
        name: z.string().trim().min(2).max(64),
        scopes: z.array(z.string().trim().min(1)).min(1),
        environment: z.enum(["live", "test"]).optional(),
        ipAllowlist: z.array(z.string().trim().min(1)).max(50).optional(),
        rateLimitPerMinute: z.number().int().min(1).max(100_000).optional(),
        reason: z.string().trim().min(5).max(500),
      })).mutation(({ ctx, input }) => runApiAccessAction(() => createAdminApiKey(ctx.user.id, input))),
      updateKey: adminProcedure.input(z.object({
        keyId: z.number().int().positive(),
        name: z.string().trim().min(2).max(64).optional(),
        scopes: z.array(z.string().trim().min(1)).min(1).optional(),
        ipAllowlist: z.array(z.string().trim().min(1)).max(50).optional(),
        rateLimitPerMinute: z.number().int().min(1).max(100_000).nullable().optional(),
        status: z.enum(["active", "revoked"]).optional(),
        reason: z.string().trim().min(5).max(500),
      })).mutation(({ ctx, input }) => runApiAccessAction(() => updateAdminApiKey(ctx.user.id, input))),
      revokeKey: adminProcedure.input(z.object({
        keyId: z.number().int().positive(),
        reason: z.string().trim().min(5).max(500),
      })).mutation(({ ctx, input }) => runApiAccessAction(() => revokeAdminApiKey(ctx.user.id, input.keyId, input.reason))),
      requests: adminProcedure.input(z.object({
        apiKeyId: z.number().int().positive().optional(),
        userId: z.number().int().positive().optional(),
        page: z.number().int().min(1).max(10_000).optional(),
        pageSize: z.number().int().min(1).max(100).optional(),
      }).optional()).query(({ input }) => listAdminApiRequests(input ?? {})),
      deliveries: adminProcedure.input(z.object({
        page: z.number().int().min(1).max(10_000).optional(),
        pageSize: z.number().int().min(1).max(100).optional(),
      }).optional()).query(({ input }) => listAdminApiWebhookDeliveries(input ?? {})),
      settings: adminProcedure.input(z.object({ userId: z.number().int().positive() })).query(({ input }) => getCustomerApiSettings(input.userId)),
      updateSettings: adminProcedure.input(z.object({
        userId: z.number().int().positive(),
        apiEnabled: z.boolean().optional(),
        defaultRateLimitPerMinute: z.number().int().min(1).max(100_000).nullable().optional(),
        allowedScopes: z.array(z.string().trim().min(1)).min(1).nullable().optional(),
        reason: z.string().trim().min(5).max(500),
      })).mutation(({ ctx, input }) => runApiAccessAction(() => updateCustomerApiSettings(ctx.user.id, input.userId, input))),
    }),

    // Customer-portal promotional banners: the admin manages the rotation policy
    // and the banner records that the customer rail rotates through.
    promotionalBanners: adminProcedure.query(() => getAdminPromotionalBannerState()),
    savePromotionalBannerSettings: adminProcedure
      .input(promotionalBannerSettingsInput)
      .mutation(({ ctx, input }) => saveAdminPromotionalBannerSettings(ctx.user.id, input)),
    savePromotionalBanner: adminProcedure
      .input(promotionalBannerInput)
      .mutation(({ ctx, input }) => saveAdminPromotionalBanner(ctx.user.id, input)),
    deletePromotionalBanner: adminProcedure
      .input(z.object({ id: z.number().int().positive() }))
      .mutation(({ input }) => removeAdminPromotionalBanner(input.id)),
  }),

  // The Bonus & Promo Code programme: administrators mint universal or
  // single-use campaigns, fixed-credit or capped-percentage rewards, bulk code
  // batches and the customer-banner policy. Customers redeem codes on the rail.
  bonuses: router({
    state: adminProcedure.query(() => getAdminBonusState()),
    saveSettings: adminProcedure
      .input(bonusSettingsInput)
      .mutation(({ ctx, input }) => saveAdminBonusSettings(ctx.user.id, input)),
    previewCode: adminProcedure
      .input(z.object({ bonusType: z.string().trim().min(1).max(40) }))
      .query(({ input }) => previewAdminBonusCode(input)),
    saveCampaign: adminProcedure
      .input(bonusCampaignInput)
      .mutation(({ ctx, input }) => saveAdminBonusCampaign(ctx.user.id, input)),
    deleteCampaign: adminProcedure
      .input(z.object({ id: z.number().int().positive() }))
      .mutation(({ input }) => removeAdminBonusCampaign(input.id)),
    generateBulk: adminProcedure
      .input(bonusBulkInput)
      .mutation(({ ctx, input }) => generateAdminBulkBonuses(ctx.user.id, input)),
  }),

  // The Publish command centre. It owns the content behind every customer-drawer
  // information menu (White Paper, Roadmap, Research, Knowledge Base,
  // Documentation, FAQs, Trading Guide, Risk Disclosure, Legal Documents and News
  // & Updates). Each menu is its own administrator page with its own sub-pages;
  // customers only ever read the individually published version of a page.
  publish: router({
    adminState: adminProcedure
      .input(z.object({ collection: z.string().trim().min(1).max(40) }).strict())
      .query(({ input }) => publishingService.listAdminContentState(input.collection as ContentCollectionKey)),
    adminPage: adminProcedure
      .input(z.object({ pageId: z.number().int().positive() }).strict())
      .query(({ input }) => publishingService.getAdminContentPage(input.pageId)),
    saveDraft: adminProcedure
      .input(saveContentPageInput)
      .mutation(({ ctx, input }) => publishingService.saveContentPageDraft(ctx.user.id, input as unknown as SaveContentPageInput)),
    publishPage: adminProcedure
      .input(z.object({ pageId: z.number().int().positive(), reviewAcknowledged: z.literal(true) }).strict())
      .mutation(({ ctx, input }) => publishingService.publishContentPage(ctx.user.id, input.pageId, input.reviewAcknowledged)),
    unpublishPage: adminProcedure
      .input(z.object({ pageId: z.number().int().positive() }).strict())
      .mutation(({ ctx, input }) => publishingService.unpublishContentPage(ctx.user.id, input.pageId)),
    deletePage: adminProcedure
      .input(z.object({ pageId: z.number().int().positive() }).strict())
      .mutation(({ ctx, input }) => publishingService.deleteContentPage(ctx.user.id, input.pageId)),
    reorderPages: adminProcedure
      .input(z.object({
        collection: z.string().trim().min(1).max(40),
        order: z.array(z.object({
          id: z.number().int().positive(),
          parentId: z.number().int().positive().nullable(),
          sortOrder: z.number().int(),
        })).max(500),
      }).strict())
      .mutation(({ ctx, input }) => publishingService.reorderContentPages(ctx.user.id, input.collection as ContentCollectionKey, input.order)),
    audit: adminProcedure
      .input(z.object({ collection: z.string().trim().max(40).optional() }).strict().optional())
      .query(({ input }) => publishingService.listContentAudit(input?.collection as ContentCollectionKey | undefined)),
    customerCollection: protectedProcedure
      .input(z.object({ collection: z.string().trim().min(1).max(40) }).strict())
      .query(({ ctx, input }) => {
        if (ctx.user.role !== "user") throw new TRPCError({ code: "FORBIDDEN", message: "Customer information pages require a customer account." });
        return publishingService.getCustomerContentCollection(input.collection as ContentCollectionKey);
      }),
    customerPage: protectedProcedure
      .input(z.object({ collection: z.string().trim().min(1).max(40), slug: z.string().trim().min(1).max(96) }).strict())
      .query(({ ctx, input }) => {
        if (ctx.user.role !== "user") throw new TRPCError({ code: "FORBIDDEN", message: "Customer information pages require a customer account." });
        return publishingService.getCustomerContentPage(input.collection as ContentCollectionKey, input.slug);
      }),
  }),

  // TODO: add feature routers here, e.g.
  // todo: router({
  //   list: protectedProcedure.query(({ ctx }) =>
  //     db.getUserTodos(ctx.user.id)
  //   ),
  // }),
});

export type AppRouter = typeof appRouter;
