import { Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
// `lazy` is the retrying React.lazy wrapper: a failed desk chunk import is
// retried, and a genuinely missing chunk (post-deploy hash mismatch) reloads
// once. The alias keeps every `lazy(() => import(...))` declaration below — and
// the contract tests that pin them — unchanged.
import { lazyWithRetry as lazy } from "@/lib/lazy-with-retry";
import { trpc } from "@/lib/trpc";
import { collectDeviceDescriptor } from "@/lib/device-identity";
import { findNewNotificationSoundEvents, mergeSeenNotificationIds, selectMostImportantNotificationSoundEvent } from "./notification-sound-deduplication";
import { notificationSoundKeyForCategory } from "./notification-sound-policy";
import { notificationAudioVolume, normalizeNotificationVolume } from "./notification-sound-volume";
import { resolveSoundPlayback } from "./notification-sound-playback";
import { notificationPollingInterval } from "./notification-polling-policy";
import { CUSTOMER_BALANCE_RIBBON_POLL_INTERVAL_MS, CUSTOMER_BALANCE_POLL_INTERVAL_MS, CUSTOMER_CONSOLE_POLL_INTERVAL_MS, CUSTOMER_CONSOLE_PULSE_INTERVAL_MS, CUSTOMER_OPPORTUNITY_POLL_INTERVAL_MS, isPollingDocumentVisible, visibilityAwareRefetchInterval } from "./visibility-aware-polling";
import { createNotificationAudioController } from "./notification-audio-controller";
// Stage G (#12-#16): presence & notifications — desktop/OS alerts, a persistent
// trade presence indicator, cross-tab presence sync, arrival/settlement alert
// sounds and a bounded multi-card stack. Every module is pure and tested.
import { planDesktopNotification, mergeDesktopNotificationKeys, normalizeDesktopNotificationStage } from "./customer-desktop-notifications";
import { deriveTradePresence } from "./customer-trade-presence";
import { CUSTOMER_PRESENCE_CHANNEL, PRESENCE_PEER_TIMEOUT_MS, createPresenceMessage, serializePresenceMessage, parsePresenceMessage, mergePresencePeers, prunePresencePeers, presenceLeaderIsSelf, type PresencePeer, type PresenceMessage } from "./customer-presence-bus";
import { resolveAlertSoundPlayback } from "./customer-alert-sound-policy";
import { collectActivePopupCards } from "./customer-popup-stack";
// Stage H (#H3): per-figure "source of truth" — each financial figure on the
// pop-up declares where it came from (recorded server value vs configured
// policy vs FX snapshot vs in-app derived). Pure and tested.
import { buildFigureProvenance } from "./customer-figure-provenance";
import PortalRenderBoundary from "@/components/PortalRenderBoundary";
import { OpportunityCloseAction } from "@/components/OpportunityCloseAction";
import { TradeIdCopyButton } from "@/components/TradeIdCopyButton";
import type { TradingDeliveryPolicyRow } from "@/components/TradingDeliveryPolicyEditor";
import { tradingPolicyRowValid, tradingPolicyRowErrorMap, validateTradingPolicyRow } from "@/trading-policy-validation";
import { formatFeeBpsAsPercent, parseFeePercentToBps, resolvePackageFeePolicy, type FeeRoundingMode } from "./trading-settings-client-contracts";
import { getPageCount, paginateItems } from "./trading-catalogue-pagination";
import { countEnabledTradingPackages } from "./trading-package-status";
import { buildChangedPolicyPatches, selectSavablePolicyPatches, TRADING_TIER_POLICY_PATCH_KEYS } from "./trading-policy-patches";
import { isFreshCustomerPopupCandidate, isServerActiveCustomerPopupSlotOwner } from "./customer-popup-eligibility";
import { createServerClockAnchor, remainingOpportunityMilliseconds, serverNowMilliseconds } from "./customer-opportunity-countdown";
import { CustomerOpportunityHistoryPanel, hasPersistedCustomerOpportunityDismissal } from "./customer-opportunity-history";
import { runPopupDeliveryAcknowledgement } from "./popup-delivery-acknowledgement";
import { waitForPopupVisibility } from "./popup-visibility-confirmation";
import { readStoredTimezone } from "@/lib/locale-preferences";
import { isKnownTimezone } from "@/lib/timezones";
import { resolveWalletStatusAmounts, walletStatusesNeedAlternation } from "./customer-wallet-status";
import { applyWalletDebit, applyWalletDelta, parseWalletMovements, pruneWalletMovements, serializeWalletMovements, WALLET_MOVEMENT_STORAGE_KEY, type WalletMovements } from "./customer-wallet-movement";
import { addressProviderName, fetchAddressSuggestions, type AddressSuggestion } from "./lib/address-autocomplete";
import { CustomerSlideMenu } from "@/components/CustomerSlideMenu";
import { CustomerTradingEligibility } from "@/components/CustomerTradingEligibility";
import { CustomerExchangeScanner } from "@/components/CustomerExchangeScanner";
import { CustomerExternalWallets } from "@/components/CustomerExternalWallets";
import { CustomerAuthScreen } from "@/components/CustomerAuthScreen";
import { LanguageGlobeMenu } from "@/components/LanguageGlobeMenu";
import { CommandPalette } from "@/components/CommandPalette";
const CustomerPowerTools = lazy(() => import("@/components/CustomerPowerTools").then((module) => ({ default: module.CustomerPowerTools })));
const CustomerPortfolioIntelligence = lazy(() => import("@/components/CustomerPortfolioIntelligence").then((module) => ({ default: module.CustomerPortfolioIntelligence })));
const CustomerPortfolioDashboard = lazy(() => import("@/components/CustomerPortfolioDashboard").then((module) => ({ default: module.CustomerPortfolioDashboard })));
const CustomerTransactionTimeline = lazy(() => import("@/components/CustomerTransactionTimeline").then((module) => ({ default: module.CustomerTransactionTimeline })));
const CustomerPriceCharts = lazy(() => import("@/components/CustomerPriceCharts").then((module) => ({ default: module.CustomerPriceCharts })));
import { requestWalletWithdrawal } from "./withdrawal-navigation";
import { requestWalletDeposit } from "./deposit-navigation";
import { currentDepositCurrency, isCryptoDepositCurrency, subscribeDepositCurrency } from "./deposit-navigation";
import { requestPowerTool } from "./power-tool-navigation";
import { usePortalRouteState } from "@/lib/portal-route";
import { primeCustomerDeskSession } from "@/lib/customer-desk-primer";
import { clearTenderDeskHead } from "@/lib/tender-desk-session";
import { clearTenderCatalogueWindow } from "@/lib/tender-catalogue-store";
import { createUiOverrideEngine } from "@/lib/ui-override-engine";
import { createThemeColorEngine } from "@/lib/theme-color-engine";
const AdminSlideMenu = lazy(() => import("@/components/AdminSlideMenu").then((module) => ({ default: module.AdminSlideMenu })));
const TradeSettingsAdminGuide = lazy(() => import("@/components/TradeSettingsAdminGuide").then((module) => ({ default: module.TradeSettingsAdminGuide })));
const AdminPackageFeeEditor = lazy(() => import("@/components/AdminPackageFeeEditor"));
const AdminCompanyCatalogue = lazy(() => import("@/components/AdminCompanyCatalogue"));
const AdminOpportunityTemplates = lazy(() => import("@/components/AdminOpportunityTemplates"));
const TradingDeliveryPolicyEditor = lazy(() => import("@/components/TradingDeliveryPolicyEditor"));
const AdminDeliveryRetryPolicy = lazy(() => import("@/components/AdminDeliveryRetryPolicy"));
const AdminAppearance = lazy(() => import("@/components/AdminAppearance").then((module) => ({ default: module.AdminAppearance })));
const AdminPromotionalBanners = lazy(() => import("@/components/AdminPromotionalBanners").then((module) => ({ default: module.AdminPromotionalBanners })));
const CustomerPromoBanners = lazy(() => import("@/components/CustomerPromoBanners").then((module) => ({ default: module.CustomerPromoBanners })));
const AdminBonuses = lazy(() => import("@/components/AdminBonuses").then((module) => ({ default: module.AdminBonuses })));
const CustomerBonuses = lazy(() => import("@/components/CustomerBonuses").then((module) => ({ default: module.CustomerBonuses })));
const AdminPrivacyManagement = lazy(() => import("@/components/AdminPrivacyManagement").then((module) => ({ default: module.AdminPrivacyManagement })));
const AdminCommunicationSettings = lazy(() => import("@/components/AdminCommunicationSettings").then((module) => ({ default: module.AdminCommunicationSettings })));
const AdminOAuthSettings = lazy(() => import("@/components/AdminOAuthSettings").then((module) => ({ default: module.AdminOAuthSettings })));
const AdminCustomerTerms = lazy(() => import("@/components/AdminCustomerTerms").then((module) => ({ default: module.AdminCustomerTerms })));
const AdminCustomerEmailTemplates = lazy(() => import("@/components/AdminCustomerEmailTemplates").then((module) => ({ default: module.AdminCustomerEmailTemplates })));
const CustomerAccountClosurePanel = lazy(() => import("@/components/CustomerAccountClosurePanel").then((module) => ({ default: module.CustomerAccountClosurePanel })));
const CustomerPrivacyCenter = lazy(() => import("@/components/CustomerPrivacyCenter").then((module) => ({ default: module.CustomerPrivacyCenter })));
const AdminTicketDeskView = lazy(() => import("@/components/AdminTicketDeskView").then((module) => ({ default: module.AdminTicketDeskView })));
const ThemeSelector = lazy(() => import("@/components/ThemeSelector").then((module) => ({ default: module.ThemeSelector })));
const WiseBondButton = lazy(() => import("@/components/WiseBondButton").then((module) => ({ default: module.WiseBondButton })));
const AdminPublish = lazy(() => import("@/components/AdminPublish").then((module) => ({ default: module.AdminPublish })));
const CustomerContentPage = lazy(() => import("@/components/CustomerContentPage").then((module) => ({ default: module.CustomerContentPage })));

const CustomerMining = lazy(() => import("@/components/CustomerMining").then((module) => ({ default: module.CustomerMining })));
const CustomerTreasuryBond = lazy(() => import("@/components/CustomerTreasuryBond").then((module) => ({ default: module.CustomerTreasuryBond })));
const AdminTreasuryInstruments = lazy(() => import("@/components/AdminTreasuryInstruments").then((module) => ({ default: module.AdminTreasuryInstruments })));
const AdminStakeEarn = lazy(() => import("@/components/AdminStakeEarn").then((module) => ({ default: module.AdminStakeEarn })));
const CustomerCooperateDept = lazy(() => import("@/components/CustomerCooperateDept").then((module) => ({ default: module.CustomerCooperateDept })));
const AdminCooperateDept = lazy(() => import("@/components/AdminCooperateDept").then((module) => ({ default: module.AdminCooperateDept })));
const AdminDeskEconomics = lazy(() => import("@/components/AdminDeskEconomics").then((module) => ({ default: module.AdminDeskEconomics })));
const CustomerLitigationFunds = lazy(() => import("@/components/CustomerLitigationFunds").then((module) => ({ default: module.CustomerLitigationFunds })));
const AdminLitigationFunds = lazy(() => import("@/components/AdminLitigationFunds").then((module) => ({ default: module.AdminLitigationFunds })));
const CustomerIPRoyalties = lazy(() => import("@/components/CustomerIPRoyalties").then((module) => ({ default: module.CustomerIPRoyalties })));
const AdminIPRoyalties = lazy(() => import("@/components/AdminIPRoyalties").then((module) => ({ default: module.AdminIPRoyalties })));
const CustomerMusicRoyalties = lazy(() => import("@/components/CustomerMusicRoyalties").then((module) => ({ default: module.CustomerMusicRoyalties })));
const AdminMusicRoyalties = lazy(() => import("@/components/AdminMusicRoyalties").then((module) => ({ default: module.AdminMusicRoyalties })));
const CustomerAgroInvestment = lazy(() => import("@/components/CustomerAgroInvestment").then((module) => ({ default: module.CustomerAgroInvestment })));
const AdminAgroInvestment = lazy(() => import("@/components/AdminAgroInvestment").then((module) => ({ default: module.AdminAgroInvestment })));
const CustomerCarbonCredit = lazy(() => import("@/components/CustomerCarbonCredit").then((module) => ({ default: module.CustomerCarbonCredit })));
const AdminCarbonCredit = lazy(() => import("@/components/AdminCarbonCredit").then((module) => ({ default: module.AdminCarbonCredit })));
const CustomerGreenEnergy = lazy(() => import("@/components/CustomerGreenEnergy").then((module) => ({ default: module.CustomerGreenEnergy })));
const AdminGreenEnergy = lazy(() => import("@/components/AdminGreenEnergy").then((module) => ({ default: module.AdminGreenEnergy })));
const CustomerLending = lazy(() => import("@/components/CustomerLending").then((module) => ({ default: module.CustomerLending })));
const AdminLending = lazy(() => import("@/components/AdminLending").then((module) => ({ default: module.AdminLending })));
const CustomerTenderBid = lazy(() => import("@/components/CustomerTenderBid").then((module) => ({ default: module.CustomerTenderBid })));
const CustomerPayoutRequests = lazy(() => import("@/components/PayoutRequests").then((module) => ({ default: module.CustomerPayoutRequests })));
const CustomerBankDeposits = lazy(() => import("@/components/BankDeposits").then((module) => ({ default: module.CustomerBankDeposits })));
const CustomerCryptoDeposits = lazy(() => import("@/components/CryptoDeposits").then((module) => ({ default: module.CustomerCryptoDeposits })));
const AdminMining = lazy(() => import("@/components/AdminMining").then((module) => ({ default: module.AdminMining })));
const AdminEmailCenter = lazy(() => import("@/components/AdminEmailCenter").then((module) => ({ default: module.AdminEmailCenter })));
const AdminSmtpEmailCenter = lazy(() => import("@/components/AdminSmtpEmailCenter").then((module) => ({ default: module.AdminSmtpEmailCenter })));
const AdminWhatsappCenter = lazy(() => import("@/components/AdminWhatsappCenter").then((module) => ({ default: module.AdminWhatsappCenter })));
const AdminCustomers = lazy(() => import("@/components/AdminCustomers").then((module) => ({ default: module.AdminCustomers })));
const AdminAdministrators = lazy(() => import("@/components/AdminAdministrators").then((module) => ({ default: module.AdminAdministrators })));
const AdminKycControlCenter = lazy(() => import("@/components/AdminKycControlCenter").then((module) => ({ default: module.AdminKycControlCenter })));
const CustomerKycCenter = lazy(() => import("@/components/KycCenter").then((module) => ({ default: module.CustomerKycCenter })));
const CustomerNotificationPreferences = lazy(() => import("@/components/CustomerNotificationPreferences").then((module) => ({ default: module.CustomerNotificationPreferences })));
const EmailRecoveryPanel = lazy(() => import("@/components/EmailRecoveryPanel").then((module) => ({ default: module.EmailRecoveryPanel })));
const EmailSecurityControls = lazy(() => import("@/components/EmailSecurityControls").then((module) => ({ default: module.EmailSecurityControls })));
const CustomerAuthenticatorSettings = lazy(() => import("@/components/CustomerAuthenticatorSettings").then((module) => ({ default: module.CustomerAuthenticatorSettings })));
const AdminOpportunityDelivery = lazy(() => import("@/components/AdminOperationsPages").then((module) => ({ default: module.AdminOpportunityDelivery })));
const AdminTradeOpportunityReset = lazy(() => import("@/components/AdminOperationsPages").then((module) => ({ default: module.AdminTradeOpportunityReset })));
const AdminSettings = lazy(() => import("@/components/AdminOperationsPages").then((module) => ({ default: module.AdminSettings })));
const AdminTradeSettingsOverview = lazy(() => import("@/components/AdminOperationsPages").then((module) => ({ default: module.AdminTradeSettingsOverview })));
const AdminWorkerHealth = lazy(() => import("@/components/AdminOperationsPages").then((module) => ({ default: module.AdminWorkerHealth })));
const AdminTradeAuditHistory = lazy(() => import("@/components/AdminTradeAuditHistory"));
const AdminTradingHistory = lazy(() => import("@/components/AdminTradingHistory"));
const AdminReportsExports = lazy(() => import("@/components/AdminOperationsPages").then((module) => ({ default: module.AdminReportsExports })));
const AdminRiskWatchlist = lazy(() => import("@/components/AdminOperationsPages").then((module) => ({ default: module.AdminRiskWatchlist })));
const AdminTransactionReview = lazy(() => import("@/components/AdminOperationsPages").then((module) => ({ default: module.AdminTransactionReview })));
const AdminManualPayouts = lazy(() => import("@/components/AdminOperationsPages").then((module) => ({ default: module.AdminManualPayouts })));
const AdminVerificationOversight = lazy(() => import("@/components/AdminOperationsPages").then((module) => ({ default: module.AdminVerificationOversight })));
const AdminClearTradeButton = lazy(() => import("@/components/AdminOperationsPages").then((module) => ({ default: module.AdminClearTradeButton })));
const CustomerTrustedDevicesPanel = lazy(() => import("@/components/CustomerTrustedDevicesPanel").then((module) => ({ default: module.CustomerTrustedDevicesPanel })));
const CustomerApiAccessPanel = lazy(() => import("@/components/CustomerApiAccessPanel").then((module) => ({ default: module.CustomerApiAccessPanel })));
const CustomerWithdrawalPinPanel = lazy(() => import("@/components/CustomerWithdrawalPinPanel").then((module) => ({ default: module.CustomerWithdrawalPinPanel })));
const CustomerSignInActivity = lazy(() => import("@/components/CustomerSignInActivity").then((module) => ({ default: module.CustomerSignInActivity })));
const AdminDeviceOversight = lazy(() => import("@/components/AdminDeviceOversight").then((module) => ({ default: module.AdminDeviceOversight })));
const AdminVisitorAnalytics = lazy(() => import("@/components/AdminOperationsPages").then((module) => ({ default: module.AdminVisitorAnalytics })));
const AdminGlobalMap = lazy(() => import("@/components/AdminGlobalMap").then((module) => ({ default: module.AdminGlobalMap })));
const AdminCustomerApiAccess = lazy(() => import("@/components/AdminCustomerApiAccess"));
const AdminWithdrawalPins = lazy(() => import("@/components/AdminWithdrawalPins"));
const AdminBankDeposits = lazy(() => import("@/components/AdminBankDeposits"));
const AdminCryptoDeposits = lazy(() => import("@/components/AdminCryptoDeposits"));
const AdminOperationsCommandCenter = lazy(() => import("@/components/AdminOperationsCommandCenter").then((module) => ({ default: module.AdminOperationsCommandCenter })));
const AdminRiskConsole = lazy(() => import("@/components/AdminRiskConsole").then((module) => ({ default: module.AdminRiskConsole })));
const AdminAnalyticsCharts = lazy(() => import("@/components/AdminAnalyticsCharts").then((module) => ({ default: module.AdminAnalyticsCharts })));
const AdminPermissionsMatrix = lazy(() => import("@/components/AdminPermissionsMatrix").then((module) => ({ default: module.AdminPermissionsMatrix })));
const AdminSavedViews = lazy(() => import("@/components/AdminSavedViews").then((module) => ({ default: module.AdminSavedViews })));
const AdminExternalWallets = lazy(() => import("@/components/AdminExternalWallets"));
const AdminSignInActivity = lazy(() => import("@/components/AdminSignInActivity"));
const CustomerLanguageTimezonePanel = lazy(() => import("@/components/CustomerLanguageTimezonePanel"));
const AdminTenderBids = lazy(() => import("@/components/AdminTenderBid").then((module) => ({ default: module.AdminTenderBids })));
const AdminTenderCorrections = lazy(() => import("@/components/AdminTenderBid").then((module) => ({ default: module.AdminTenderCorrections })));
const AdminTenderSources = lazy(() => import("@/components/AdminTenderBid").then((module) => ({ default: module.AdminTenderSources })));
const AdminTenderAutoWizard = lazy(() => import("@/components/AdminTenderBid").then((module) => ({ default: module.AdminTenderAutoWizard })));
const AdminTenderDeadlines = lazy(() => import("@/components/AdminTenderBid").then((module) => ({ default: module.AdminTenderDeadlines })));
const AdminCrashDiagnostics = lazy(() => import("@/components/AdminDiagnosticsHealth").then((module) => ({ default: module.AdminCrashDiagnostics })));
const AdminResourceHealth = lazy(() => import("@/components/AdminDiagnosticsHealth").then((module) => ({ default: module.AdminResourceHealth })));
const AdminApiHealth = lazy(() => import("@/components/AdminDiagnosticsHealth").then((module) => ({ default: module.AdminApiHealth })));
const AdminApiKeys = lazy(() => import("@/components/AdminApiKeys").then((module) => ({ default: module.AdminApiKeys })));
const AdminEditCustomerUI = lazy(() => import("@/components/AdminEditContent").then((module) => ({ default: module.AdminEditCustomerUI })));
const AdminEditCustomerData = lazy(() => import("@/components/AdminEditContent").then((module) => ({ default: module.AdminEditCustomerData })));
const AdminThemeColors = lazy(() => import("@/components/AdminThemeColors").then((module) => ({ default: module.AdminThemeColors })));




import "./mining-portal.css";
import { allAdminNavigationItems, adminPrimaryNavigationGroups, adminOverviewNavigationGroups, adminHeaderNavigationGroups, filterAdminNavigationGroups, permittedAdminNavigationTargets } from "./admin-navigation";
import { useAdminPermissions } from "./admin-permission-session";
import { buildWhatsAppContactUrl, renderMessageTemplate, type CommunicationTemplateKey } from "@shared/communication";




import "./admin-operations.css";
import "./trading-experience.css";
import "./components/customer-exchange-scanner.css";
import "./components/CustomerApiAccessPanel.css";
import "./communication-settings.css";
import "./customer-auth.css";
import "./support-ticket-advanced.css";
import { nativeMinorToUsd } from "../../shared/money";
import {
  Activity, BookMarked, BookOpen, Clock, Library, Map as MapIcon, Newspaper, Scale, ShieldAlert, Terminal as TerminalIcon, ArrowDownToLine, ArrowUpRight, ArrowRightLeft, Bell, ChevronRight, ChevronUp, ChevronDown, CircleDollarSign, Coins, Calculator,
  CircleHelp, Database, Gauge, Globe2, Gift, HandCoins, Headphones, Layers3,
  Landmark, Lock, Menu, Pause, Plus, RefreshCw, Search, Settings2, ShieldCheck,
  Sparkles, TrendingUp, ToggleLeft, ToggleRight, Unlock, Users, WalletCards,
  X, Zap, Check, KeyRound, FileText, PlugZap, BarChart3, Bot, Building2, SlidersHorizontal, Mail, UserRound, Smartphone, Eye, EyeOff, CheckCircle2, LogIn, Play, Server, Code2, UserRoundX, Copy, Download, RotateCcw,
  Calendar, Filter, Printer, FileSpreadsheet, PieChart, ArrowUpDown, TrendingDown, BadgeCheck, Hash, Percent, ScrollText, Sigma, ArrowDownUp, FileSearch,
  Wand2, Lightbulb, ListChecks, AlertTriangle, Fingerprint, Timer, Star, Smile
} from "lucide-react";

function CustomerBotBadge({compact=false}:{compact?:boolean}) { return <span className={`customer-bot-badge${compact?" compact":""}`} role="img" aria-label="BOT"><Bot size={10} aria-hidden="true"/><span aria-hidden="true">BOT</span></span>; }
type Branding = { platformName: string; tagline: string; browserTitle: string; logoUrl: string; faviconUrl: string; shareImageUrl: string; accentColor: string };
const defaultBranding: Branding = { platformName: "Arbitrade", tagline: "market intelligence", browserTitle: "Arbitrade Crypto Opportunity Platform", logoUrl: "/arbitrade-mark.svg", faviconUrl: "/arbitrade-mark.svg", shareImageUrl: "/arbitrade-mark.svg", accentColor: "#7CE7C2" };
const SOUND_PRESETS = [
 {id:"sound-01",name:"Soft Chime",src:"/sounds/notification-soft-chime.wav"},
 {id:"sound-02",name:"Bright Bell",src:"/sounds/notification-bright-bell.wav"},
 {id:"sound-03",name:"Double Ping",src:"/sounds/notification-double-ping.wav"},
 {id:"sound-04",name:"Warm Tone",src:"/sounds/notification-warm-tone.wav"},
 {id:"sound-05",name:"Urgent Pulse",src:"/sounds/notification-urgent-pulse.wav"},
] as const;
type SoundKey="default"|"opportunity"|"deposit"|"credit"|"debit"|"withdrawal"|"trading"|"mining"|"support"|"announcement"|"failure";
type SoundSettings={default:string;opportunity:string;deposit:string;credit:string;debit:string;withdrawal:string;trading:string;mining:string;support:string;announcement:string;failure:string;enabled:boolean;loopOpportunity:boolean;volume:number};
const defaultSoundSettings:SoundSettings={default:"sound-01",opportunity:"sound-01",deposit:"sound-02",credit:"sound-02",debit:"sound-03",withdrawal:"sound-05",trading:"sound-02",mining:"sound-04",support:"sound-03",announcement:"sound-01",failure:"sound-05",enabled:false,loopOpportunity:false,volume:80};
let notificationAudioUnlocked=false;let notificationAudioUnlockInFlight:Promise<void>|null=null;
function unlockNotificationAudio(){
  if(notificationAudioUnlocked||notificationAudioUnlockInFlight)return notificationAudioUnlockInFlight;
  if(typeof window==="undefined"||typeof Audio==="undefined")return null;
  const audio=new Audio(SOUND_PRESETS[0].src);
  audio.preload="auto";audio.muted=true;audio.volume=0;
  notificationAudioUnlockInFlight=audio.play().then(()=>{audio.pause();audio.currentTime=0;notificationAudioUnlocked=true;}).catch(()=>{dispatchNotificationAudioBlocked({kind:"autoplay"})}).finally(()=>{notificationAudioUnlockInFlight=null;});
  return notificationAudioUnlockInFlight;
}
function soundEffectsEnabled(){try{return typeof window!=="undefined"&&window.localStorage.getItem("wisebond-sound-effects")==="on"}catch{return false}}
// Item 35: the browser blocks autoplay until the first user gesture. Unlock on the
// first tap or key press so a cue that arrives before any click can still play.
let notificationAudioGestureUnlockInstalled=false;
function installNotificationAudioUnlockOnFirstGesture(){
  if(notificationAudioGestureUnlockInstalled)return;
  if(typeof window==="undefined")return;
  notificationAudioGestureUnlockInstalled=true;
  const unlock=()=>{
    void unlockNotificationAudio();
    window.removeEventListener("pointerdown",unlock);
    window.removeEventListener("keydown",unlock);
    window.removeEventListener("touchstart",unlock);
  };
  window.addEventListener("pointerdown",unlock,{passive:true});
  window.addEventListener("keydown",unlock);
  window.addEventListener("touchstart",unlock,{passive:true});
}
function dispatchNotificationAudioBlocked(detail:{kind?:string;presetId?:string}){
  try{if(typeof window!=="undefined")window.dispatchEvent(new CustomEvent("arbitrade:notification-audio-blocked",{detail:{...detail,occurredAt:Date.now()}}))}catch{}
}
const notificationAudioController=createNotificationAudioController({
  createAudio:(src)=>new Audio(src),
  onBlocked:(context)=>dispatchNotificationAudioBlocked(context||{}),
  setInterval:(callback,delayMs)=>window.setInterval(callback,delayMs),
  clearInterval:(timer)=>window.clearInterval(timer),
});
// Item 35: the latest sound policy loaded from the server. Every cue resolves its
// OWN settings object (enabled flag, volume, loop) instead of the module default.
let activeSoundSettings:SoundSettings={...defaultSoundSettings};
function applyActiveSoundSettings(source:Partial<SoundSettings>|null|undefined){
  if(!source)return;
  const next={...activeSoundSettings,...source} as SoundSettings;
  for(const key of Object.keys(defaultSoundSettings) as Array<keyof SoundSettings>){
    const value=(next as Record<string,unknown>)[key];
    if(typeof value==="string"&&!SOUND_PRESETS.some(preset=>preset.id===value))(next as Record<string,unknown>)[key]=defaultSoundSettings[key];
  }
  activeSoundSettings=next;
}
function playConfiguredSound(settings:SoundSettings,kind:SoundKey="default",options:{loop?:boolean;force?:boolean}={}){
  const plan=resolveSoundPlayback(settings,kind,SOUND_PRESETS,{userOptIn:soundEffectsEnabled(),force:options.force,loop:options.loop});
  if(!plan)return;
  try{
    notificationAudioController.play(plan.src,notificationAudioVolume(plan.volume,kind==="debit"||kind==="failure"?.9:1),plan.loop,{kind,presetId:plan.presetId});
  }catch{
    dispatchNotificationAudioBlocked({kind,presetId:plan.presetId});
  }
}
function stopConfiguredSound(){notificationAudioController.stop()}
function playNotificationChime(){playConfiguredSound(activeSoundSettings,"default")}
function playTransactionSound(kind:"debit"|"credit"|"failure"){playConfiguredSound(activeSoundSettings,kind)}
// Stage G (#12-#16) presence & notification preferences. These are presentation
// preferences only: they never move funds or change a trade.
const DESKTOP_ALERTS_STORAGE_KEY="wisebond-desktop-alerts";
const ALERT_MUTE_STORAGE_KEY="wisebond-alert-muted";
const DESKTOP_NOTIFICATION_SEEN_KEY="arbitrade:desktop-notifications-seen:v1";
function desktopAlertsEnabled(){try{return typeof window!=="undefined"&&window.localStorage.getItem(DESKTOP_ALERTS_STORAGE_KEY)==="on"}catch{return false}}
function alertsMuted(){try{return typeof window!=="undefined"&&window.localStorage.getItem(ALERT_MUTE_STORAGE_KEY)==="on"}catch{return false}}
function prefersReducedMotion(){try{return typeof window!=="undefined"&&typeof window.matchMedia==="function"&&window.matchMedia("(prefers-reduced-motion: reduce)").matches}catch{return false}}
function desktopNotificationEnvironment(){return {supported:typeof Notification!=="undefined",permission:typeof Notification!=="undefined"?Notification.permission:null}}
function readDeliveredDesktopNotifications(){try{const raw=window.localStorage.getItem(DESKTOP_NOTIFICATION_SEEN_KEY);const parsed=raw?JSON.parse(raw):[];return mergeDesktopNotificationKeys([],Array.isArray(parsed)?parsed:[])}catch{return [] as string[]}}
function rememberDeliveredDesktopNotification(key:string){try{window.localStorage.setItem(DESKTOP_NOTIFICATION_SEEN_KEY,JSON.stringify(mergeDesktopNotificationKeys(readDeliveredDesktopNotifications(),[key])))}catch{}}
function requestDesktopAlertPermission(){try{if(typeof Notification!=="undefined"&&Notification.permission==="default")void Notification.requestPermission()}catch{}}
function presentDesktopNotification(plan:{title:string;body:string;tag:string;dedupeKey:string}){try{if(typeof Notification==="undefined")return;new Notification(plan.title,{body:plan.body,tag:plan.tag});rememberDeliveredDesktopNotification(plan.dedupeKey)}catch{}}
// Cross-tab presence: one deterministic leader tab owns OS notifications so two
// open tabs never double-alert. The presence-telemetry runtime lives in
// CustomerWorkspace; the leader decision is read here at delivery time.
const presenceTabId=(()=>{try{const c=(globalThis as any).crypto;if(c?.randomUUID)return String(c.randomUUID()).replace(/-/g,"").slice(0,12)}catch{}return Math.random().toString(36).slice(2,14)})();
const presencePeersRef:{current:PresencePeer[]}={current:[]};
function presenceLeaderIsCurrentTab(){return presenceLeaderIsSelf(presencePeersRef.current,presenceTabId)}
// A short, self-contained "market open" financial cue layered on top of the
// administrator-configured opportunity sound: a rising coin cascade over a low
// market "lock" undertone. Synthesised with the Web Audio API so no extra asset
// is fetched, and gated by the same customer opt-in as every other cue.
let financialCueContext:AudioContext|null=null;
function playFinancialCue(){
  try{
    if(!soundEffectsEnabled()||!activeSoundSettings.enabled)return;
    if(typeof window==="undefined")return;
    const Ctor:typeof AudioContext|undefined=(window as any).AudioContext||(window as any).webkitAudioContext;
    if(!Ctor)return;
    if(!financialCueContext)financialCueContext=new Ctor();
    const context=financialCueContext;
    if(context.state==="suspended")void context.resume();
    const now=context.currentTime;
    const master=context.createGain();
    master.gain.setValueAtTime(0.0001,now);
    master.gain.exponentialRampToValueAtTime(0.2,now+0.04);
    master.gain.exponentialRampToValueAtTime(0.0001,now+1.15);
    master.connect(context.destination);
    [523.25,659.25,783.99,1046.5].forEach((frequency,index)=>{
      const start=now+index*0.1;
      const oscillator=context.createOscillator();
      const gain=context.createGain();
      oscillator.type="triangle";
      oscillator.frequency.setValueAtTime(frequency,start);
      gain.gain.setValueAtTime(0.0001,start);
      gain.gain.exponentialRampToValueAtTime(0.5,start+0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001,start+0.34);
      oscillator.connect(gain);gain.connect(master);
      oscillator.start(start);oscillator.stop(start+0.4);
    });
    const bass=context.createOscillator();
    const bassGain=context.createGain();
    bass.type="sine";
    bass.frequency.setValueAtTime(118,now);
    bassGain.gain.setValueAtTime(0.0001,now);
    bassGain.gain.exponentialRampToValueAtTime(0.32,now+0.03);
    bassGain.gain.exponentialRampToValueAtTime(0.0001,now+0.55);
    bass.connect(bassGain);bassGain.connect(master);
    bass.start(now);bass.stop(now+0.6);
  }catch{}
}
function getBranding(): Branding { try { const saved=localStorage.getItem("arbitrade_branding"); return saved ? {...defaultBranding,...JSON.parse(saved)} : defaultBranding; } catch { return defaultBranding; } }
function applyBranding(branding: Branding) { if (typeof document === "undefined") return; document.title=branding.browserTitle || branding.platformName; let link=document.querySelector<HTMLLinkElement>('link[rel="icon"]'); if (!link) { link=document.createElement("link"); link.rel="icon"; document.head.appendChild(link); } link.href=branding.faviconUrl || branding.logoUrl; document.documentElement.style.setProperty("--brand-accent",branding.accentColor || defaultBranding.accentColor); }

const seededCustomers: Array<{name:string;email:string;package:string;group:string;status:string;accountState:string;opportunities:string;limit:string;kyc:boolean;withdrawals:boolean;twofa:boolean;facial:boolean}> = [];
type PolicyState = { [key: string]: boolean; kyc: boolean; withdrawals: boolean; twofa: boolean; facial: boolean };
const countryCodes = "AF AL DZ AS AD AO AI AQ AG AR AM AW AU AT AZ BS BH BD BB BY BE BZ BJ BM BT BO BQ BA BW BV BR IO BN BG BF BI CV KH CM CA KY CF TD CL CN CX CC CO KM CG CD CK CR CI HR CU CW CY CZ DK DJ DM DO EC EG SV GQ ER EE SZ ET FK FO FJ FI FR GF PF TF GA GM GE DE GH GI GR GL GD GP GU GT GG GN GW GY HT HM VA HN HK HU IS IN ID IR IQ IE IM IL IT JM JP JE JO KZ KE KI KP KR KW KG LA LV LB LS LR LY LI LT LU MO MG MW MY MV ML MT MH MQ MR MU YT MX FM MD MC MN ME MS MA MZ MM NA NR NP NL NC NZ NI NE NG NU NF MK MP NO OM PK PW PS PA PG PY PE PH PN PL PT PR QA RE RO RU RW BL SH KN LC MF PM VC WS SM ST SA SN RS SC SL SG SX SK SI SB SO ZA GS SS ES LK SD SR SJ SE CH SY TW TJ TZ TH TL TG TK TO TT TN TR TM TC TV UG UA AE GB US UM UY UZ VU VE VN VG VI WF EH YE ZM ZW".split(" ")
const countryNames = countryCodes.map(code => ({ code, name: new Intl.DisplayNames(["en"], { type: "region" }).of(code) || code }));
/** Turn an ISO 3166-1 alpha-2 code into its flag emoji (regional indicator pair). */
function countryFlagEmoji(code:string){ const normalized=String(code||"").trim().toUpperCase(); return /^[A-Z]{2}$/.test(normalized) ? String.fromCodePoint(...[...normalized].map(char=>127397+char.charCodeAt(0))) : "🏳️"; }
const customerCountryOptions = [...countryNames].sort((left,right)=>left.name.localeCompare(right.name));
const customerCountryName = (value:string)=>customerCountryOptions.find(option=>option.name===value)?.name || value;
type SignupRule = "automatic" | "manual" | "blocked";
const packages = [
  { name: "Starter", frequency: 10, cap: "$500", delivery: "In-app" },
  { name: "Growth", frequency: 30, cap: "$5,000", delivery: "In-app + browser" },
  { name: "Pro", frequency: 50, cap: "$25,000", delivery: "In-app + browser + sound" },
  { name: "Institutional", frequency: 100, cap: "Custom", delivery: "Configurable" },
];
function PortalGateway() { return <main className="portal-gateway arb-page"><div className="gateway-card"><div className="brand-lockup gateway-brand"><img src="/arbitrade-mark.svg" alt="Arbitrade"/><div><strong>arbitrade</strong><span>secure customer and operations portal</span></div></div><div className="gateway-kicker"><span className="pulse"/> SECURE PRODUCTION CONFIGURATION</div><h1>Choose a secure workspace</h1><p>Separate customer and operations workspaces. Customers can register or sign in with an Arbitrade email and password.</p><div className="gateway-portals"><button className="portal-choice customer-choice" onClick={()=>{window.location.href="/customer"}}><div className="portal-choice-icon"><WalletCards size={22}/></div><div><strong>Customer portal</strong><span>Register or sign in</span><small>Wallets · live opportunities · notifications · allocations</small></div><ChevronRight size={18}/></button><button className="portal-choice admin-choice" onClick={()=>{window.location.href="/ops-console-7f3a"}}><div className="portal-choice-icon"><ShieldCheck size={22}/></div><div><strong>Admin portal</strong><span>Administrator access</span><small>Policies · packages · customer controls · API health</small></div><ChevronRight size={18}/></button></div><div className="gateway-foot"><ShieldCheck size={14}/> Provider connections are disabled until configured, verified and approved by an administrator.</div></div></main>; }
// Rich currency identity marks: fiat wallets use their national/union flag, crypto wallets use
// their brand disc, so each wallet reads as a real financial instrument instead of a letter tile.
const currencyMarkFallback=(code:string)=>(<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle cx="12" cy="12" r="12" fill="#143a5c"/><text x="12" y="16.2" textAnchor="middle" fontSize="9" fontWeight="800" fill="#d7ecff" fontFamily="Inter, system-ui, sans-serif">{code.slice(0,3)}</text></svg>);
const currencyMarks:Record<string,ReactNode>={
  USD:(<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><rect width="24" height="24" fill="#f8f9fb"/><g fill="#b22234">{[0,2,4,6,8,10,12].map(i=><rect key={i} y={(i*24/13).toFixed(3)} width="24" height={(24/13).toFixed(3)}/>)}</g><rect width="9.8" height={(7*24/13).toFixed(3)} fill="#3c3b6e"/><g fill="#ffffff">{[0,1,2,3,4].map(col=>[0,1,2,3].map(ro=><circle key={`${col}-${ro}`} cx={(1.05+col*1.92).toFixed(2)} cy={(1.75+ro*3.05).toFixed(2)} r="0.6"/>))}</g></svg>),
  // Euro: the gold Euro mark ringed by the twelve gold stars of the European flag.
  EUR:(<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><rect width="24" height="24" fill="#003399"/><g fill="#ffcc00">{Array.from({length:12},(_,i)=>{const a=(-90+i*30)*Math.PI/180;const x=(12+9.1*Math.cos(a)).toFixed(2);const y=(12+9.1*Math.sin(a)).toFixed(2);return <path key={i} transform={`translate(${x} ${y}) scale(0.95)`} d="M0,-1 L0.2245,-0.309 L0.951,-0.309 L0.3633,0.118 L0.5878,0.809 L0,0.382 L-0.5878,0.809 L-0.3633,0.118 L-0.951,-0.309 L-0.2245,-0.309 Z"/>;})}</g><g fill="none" stroke="#ffcc00" strokeWidth="1.8" strokeLinecap="round"><path d="M15.9 8.8A5.05 5.05 0 1 0 15.9 15.2"/><path d="M7.3 10.6h7.1"/><path d="M7.3 13.4h7.1"/></g></svg>),
  // Sterling: Union Jack with the saltire under the St George cross, so the navy field
  // stays dominant and the red reads as an accent rather than a red slab.
  GBP:(<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><rect width="24" height="24" fill="#012169"/><path d="M0 0 24 24 M24 0 0 24" stroke="#ffffff" strokeWidth="4.6"/><path d="M0 0 24 24 M24 0 0 24" stroke="#c8102e" strokeWidth="1.5"/><path d="M12 0V24 M0 12H24" stroke="#ffffff" strokeWidth="7.4"/><path d="M12 0V24 M0 12H24" stroke="#c8102e" strokeWidth="3.4"/></svg>),
  BTC:(<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle cx="12" cy="12" r="12" fill="#f7931a"/><text x="12" y="16.7" textAnchor="middle" fontSize="12.5" fontWeight="800" fill="#ffffff" fontFamily="Inter, system-ui, sans-serif">₿</text></svg>),
  ETH:(<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle cx="12" cy="12" r="12" fill="#627eea"/><path d="M12 3.3 18.4 12.3 12 16 5.6 12.3Z" fill="#ffffff" opacity=".93"/><path d="M12 17.4 5.6 13.6 12 20.8 18.4 13.6Z" fill="#ffffff" opacity=".65"/></svg>),
  USDT:(<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle cx="12" cy="12" r="12" fill="#26a17b"/><g fill="#ffffff"><rect x="6.4" y="6.3" width="11.2" height="1.9" rx=".6"/><rect x="10.9" y="6.3" width="2.2" height="11.4" rx=".6"/><rect x="7.9" y="10.2" width="8.2" height="1.8" rx=".6"/></g></svg>),
};
function CurrencyMark({code}:{code:string}){const key=String(code||"").toUpperCase();return <>{currencyMarks[key]||currencyMarkFallback(key)}</>;}
function CustomerBalanceRibbon({push}:{push:(message:string)=>void}) {
  const q=trpc.customer.balances.useQuery(undefined,{refetchInterval:(query)=>visibilityAwareRefetchInterval(CUSTOMER_BALANCE_RIBBON_POLL_INTERVAL_MS,query.state.fetchFailureCount),refetchOnWindowFocus:true});
  // Live FX evidence, used only to value every wallet in USD for the panel's
  // Total Balance figure (the server exposes no pre-aggregated total).
  const fx=trpc.customer.fxRates.useQuery(undefined,{refetchInterval:60_000,staleTime:45_000});
  const [balanceHidden,setBalanceHidden]=useState(false);
  const [walletDeltas,setWalletDeltas]=useState<Record<string,number>>({});
  const [popupTradeCapital,setPopupTradeCapital]=useState<{currency:string;amountMinor:number}|null>(null);
  const [flipWithdrawal,setFlipWithdrawal]=useState(false);
  // Debits persist across a refresh (localStorage) until the matching credit
  // arrives; a credit then clears itself after a short window.
  const [movements,setMovements]=useState<WalletMovements>(()=>{
    if(typeof window==="undefined")return {};
    try{return parseWalletMovements(window.localStorage.getItem(WALLET_MOVEMENT_STORAGE_KEY));}catch{return {};}
  });
  const previousAvailable=useRef<Record<string,number>|null>(null);
  const previousLocked=useRef<Record<string,number>|null>(null);
  const rows=q.data?.balances||[];
  const currencies=q.data?.currencies||[];
  useEffect(()=>{
    const onPopupState=(event:Event)=>{
      const detail=(event as CustomEvent<{visible?:boolean;trade?:{currency?:unknown;amountMinor?:unknown}|null}>).detail;
      const currency=String(detail?.trade?.currency||"").trim().toUpperCase();
      const amountMinor=Number(detail?.trade?.amountMinor);
      const active=detail?.visible&&currency&&Number.isSafeInteger(amountMinor)&&amountMinor>0;
      setPopupTradeCapital(active?{currency,amountMinor}:null);
      // A trade that is now in flight debits the wallet: record it immediately so
      // it stays visible even after a refresh, until the settlement credit lands.
      if(active)setMovements((prev)=>applyWalletDebit(prev,currency,amountMinor,Date.now()));
    };
    window.addEventListener("arbitrade:customer-popup-state",onPopupState);
    return()=>window.removeEventListener("arbitrade:customer-popup-state",onPopupState);
  },[]);
  // Keep the persisted map in sync so a refresh restores an in-flight debit.
  useEffect(()=>{
    if(typeof window==="undefined")return;
    try{window.localStorage.setItem(WALLET_MOVEMENT_STORAGE_KEY,serializeWalletMovements(movements));}catch{}
  },[movements]);
  // Retire credits once their window has elapsed; debits never expire.
  useEffect(()=>{
    const id=window.setInterval(()=>{if(!isPollingDocumentVisible())return;setMovements((prev)=>pruneWalletMovements(prev,Date.now()))},1000);
    return()=>window.clearInterval(id);
  },[]);
  useEffect(()=>{
    if(!rows.length) return;
    const nextAvailable=Object.fromEntries(rows.map((row:any)=>[row.currency,Number(row.availableMinor||0)]));
    const nextLocked=Object.fromEntries(rows.map((row:any)=>[row.currency,Number(row.lockedMinor||0)]));
    const now=Date.now();
    // A ledger trade lock (or the live popup trade) is a debit. Record it so it
    // survives a refresh and stays until the settlement credit replaces it.
    setMovements((prev)=>{
      let next=prev;
      for(const row of rows){
        const {tradeLockedMinor}=resolveWalletStatusAmounts(row,popupTradeCapital);
        const existing=next[row.currency];
        if(tradeLockedMinor>0&&existing?.kind!=="credit")next=applyWalletDebit(next,row.currency,tradeLockedMinor,now);
      }
      return next;
    });
    if(previousAvailable.current){
      const changes:Record<string,number>={};
      for(const [code,value] of Object.entries(nextAvailable)){
        const delta=Number(value)-(previousAvailable.current[code]||0);
        if(delta) changes[code]=delta;
      }
      if(Object.keys(changes).length){
        setWalletDeltas(changes);
        setMovements((prev)=>{let next=prev;for(const [code,delta] of Object.entries(changes))next=applyWalletDelta(next,code,delta,now);return next;});
        for(const [code,delta] of Object.entries(changes)){
          const c=currencies.find((x:any)=>x.code===code);
          const scale=c?.scale??2;
          const abs=(Math.abs(delta)/Math.pow(10,scale)).toLocaleString(undefined,{minimumFractionDigits:Math.min(scale,2),maximumFractionDigits:scale});
          const symbol=c?.symbol||code;
          const lockedRose=Number(nextLocked[code]||0)>Number(previousLocked.current?.[code]||0);
          if(delta<0) push(`−${symbol}${abs} deducted from ${code} available balance${lockedRose?" · capital locked into trade":""}`);
          else push(`+${symbol}${abs} credited to ${code} available balance`);
        }
        const timer=window.setTimeout(()=>setWalletDeltas({}),5200);
        previousAvailable.current=nextAvailable;
        previousLocked.current=nextLocked;
        return ()=>window.clearTimeout(timer);
      }
    }
    previousAvailable.current=nextAvailable;
    previousLocked.current=nextLocked;
  },[rows, currencies, push, popupTradeCapital]);
  useEffect(()=>{
    const hasDualStatus=rows.some((row:any)=>walletStatusesNeedAlternation(resolveWalletStatusAmounts(row,popupTradeCapital)));
    if(!hasDualStatus){setFlipWithdrawal(false);return;}
    const id=window.setInterval(()=>{if(!isPollingDocumentVisible())return;setFlipWithdrawal((value)=>!value)},3200);
    return ()=>window.clearInterval(id);
  },[rows,popupTradeCapital]);
  const meta=(code:string)=>currencies.find((x:any)=>x.code===code);
  const format=(minor:number,code:string)=>{const c=meta(code);const scale=c?.scale??2;return `${c?.symbol||code}${(minor/Math.pow(10,scale)).toLocaleString(undefined,{minimumFractionDigits:Math.min(scale,2),maximumFractionDigits:scale})}`};
  // The panel's Total Balance: every wallet valued in USD with the live FX
  // quote, so the header figure reconciles with the tiles beneath it.
  const rateMap=new Map<string,number>(((fx.data?.rates||[]) as Array<{code:string;usdPerUnit:string}>).map((rate)=>[String(rate.code).toUpperCase(),Number(rate.usdPerUnit)]));
  const totalUsd=rows.reduce((sum:number,row:any)=>{
    const scale=meta(row.currency)?.scale??2;
    const units=Number(row.availableMinor||0)/Math.pow(10,scale);
    const usd=rateMap.get(String(row.currency).toUpperCase());
    return sum+(usd!==undefined&&Number.isFinite(usd)&&usd>0?units*usd:(row.currency==="USD"?units:0));
  },0);
  const balanceBadge=(row:any)=>{
    const {pendingWithdrawalMinor,tradeLockedMinor}=resolveWalletStatusAmounts(row,popupTradeCapital);
    const stored=movements[row.currency];
    if(!stored&&tradeLockedMinor<=0&&pendingWithdrawalMinor<=0)return null;
    // The tile's movement line: a leading up/down arrow, the amount and a
    // LOCKED/CREDITED label, sitting directly UNDER the tile's balance. Locked
    // is red with a downward arrow; credit is green with an upward arrow. A
    // lock persists across refreshes until the matching credit lands.
    const movement=(kind:"debit"|"credit"|"processing",amountMinor:number,label:string,detail:string)=>
      <span className={`wallet-movement is-${kind}`}>
        <span className="wallet-movement-head">
          {kind==="debit"?<ChevronDown className="wallet-movement-arrow" aria-hidden="true"/>:kind==="credit"?<ChevronUp className="wallet-movement-arrow" aria-hidden="true"/>:<Clock className="wallet-movement-arrow" aria-hidden="true"/>}
          <span className="wallet-movement-amount">{kind==="debit"?"−":kind==="credit"?"+":""}{format(amountMinor,row.currency)}</span>
          <em className="wallet-movement-label">{label}</em>
        </span>
        <small className="wallet-movement-detail">{detail}</small>
      </span>;
    const debitAmount=stored?.kind==="debit"?stored.amountMinor:tradeLockedMinor;
    if(walletStatusesNeedAlternation({pendingWithdrawalMinor,tradeLockedMinor})){
      return flipWithdrawal
        ?<span key="pending">{movement("processing",pendingWithdrawalMinor,"PROCESSING","Withdrawal in progress")}</span>
        :<span key="locked">{movement("debit",debitAmount,"LOCKED","Amount reserved for an active trade")}</span>;
    }
    if(stored){
      return stored.kind==="credit"
        ?movement("credit",stored.amountMinor,"CREDITED","Amount added to the account")
        :movement("debit",stored.amountMinor,"LOCKED","Amount reserved for an active trade");
    }
    if(pendingWithdrawalMinor>0){
      return movement("processing",pendingWithdrawalMinor,"PROCESSING","Withdrawal in progress");
    }
    return movement("debit",tradeLockedMinor,"LOCKED","Amount reserved for an active trade");
  };
  return (
    <section className="customer-balance-ribbon">
      <header className="customer-wallet-head">
        <span className="customer-wallet-head-icon" aria-hidden="true"><WalletCards size={18}/></span>
        <span className="customer-wallet-head-copy">
          <strong>My Wallets</strong>
          <small>Manage all your wallets in one place</small>
        </span>
        <span className="customer-wallet-total">
          <span className="customer-wallet-total-label">
            Total Balance
            <button type="button" className="customer-wallet-total-eye" aria-label={balanceHidden?"Show total balance":"Hide total balance"} aria-pressed={balanceHidden} onClick={()=>setBalanceHidden((value)=>!value)}>{balanceHidden?<EyeOff size={13}/>:<Eye size={13}/>}</button>
          </span>
          <span className="customer-wallet-total-figure">
            <b>{balanceHidden?"••••••":`$${totalUsd.toLocaleString(undefined,{minimumFractionDigits:2,maximumFractionDigits:2})}`}</b>
            <BarChart3 size={16} aria-hidden="true"/>
          </span>
        </span>
      </header>
      <div className="customer-balance-cards">
        {q.isLoading
          ?[1,2,3,4,5,6].map(x=><div className="customer-balance-card loading" key={x}>Loading wallet…</div>)
          :rows.map((row:any)=>{
            return (
              <div className={`customer-balance-card${walletDeltas[row.currency]?(walletDeltas[row.currency]<0?' wallet-delta-flash-debit':' wallet-delta-flash-credit'):''}`} key={row.currency} data-currency={row.currency}>
                <div className="customer-wallet-tile-head">
                  <span className="customer-balance-icon"><CurrencyMark code={row.currency}/></span>
                  <span className="customer-balance-code">{row.currency}</span>
                </div>
                <b className="customer-balance-value">{balanceHidden?"••••":format(row.availableMinor,row.currency)}</b>
                {balanceBadge(row)}
                <div className="customer-wallet-tile-actions">
                  <button type="button" className="customer-wallet-deposit" aria-label={`Deposit ${row.currency}`} onClick={()=>requestWalletDeposit(row.currency)}><ArrowDownToLine size={12}/><span>Deposit</span></button>
                  <button type="button" className="customer-wallet-swap" aria-label={`Swap ${row.currency}`} onClick={()=>requestPowerTool("currency")}><ArrowRightLeft size={12}/><span>Swap</span></button>
                  <button type="button" className="customer-wallet-withdraw" aria-label={`Withdraw ${row.currency}`} onClick={()=>requestWalletWithdrawal(row.currency)}><ArrowUpRight size={12}/><span>Withdraw</span></button>
                </div>
              </div>
            );
          })}
      </div>
      <p className="customer-balance-note"><ShieldCheck size={13}/> Balances reflect live trading activity from connected exchanges. Deposit and withdrawal requests require configured providers and approval.</p>
    </section>
  );
}

function UXConnectionStatus(){ const [online,setOnline]=useState(typeof navigator === "undefined" ? true : navigator.onLine); const [restored,setRestored]=useState(false); useEffect(()=>{const on=()=>{setOnline(true);setRestored(true);window.setTimeout(()=>setRestored(false),2400)};const off=()=>setOnline(false);window.addEventListener("online",on);window.addEventListener("offline",off);return()=>{window.removeEventListener("online",on);window.removeEventListener("offline",off)}},[]); return <div className={`ux-connection-status ${online?"online":"offline"}`} role="status" aria-live="polite"><span className="ux-status-led"/>{online?(restored?"Connection restored":"Secure session"):("Connection interrupted · reconnecting")}</div>; }
function PortalHeader({mode,user,onOpenCustomerMenu,customerMenuOpen,onCustomerConsoleMode,customerConsoleActive,scannerFeed,scannerConnectionStatus,dailySummary,onNavigate,children}:{mode:"customer"|"admin";user?:{name:string|null;email:string|null};onOpenCustomerMenu?:()=>void;customerMenuOpen?:boolean;onCustomerConsoleMode?:()=>void;customerConsoleActive?:boolean;scannerFeed?:any;scannerConnectionStatus?:"connected"|"updating"|"offline";dailySummary?:CustomerDailySummary;onNavigate?:(target:string,nextFocus?:string)=>void;children?:any}) { const adminPermissionSummary=useAdminPermissions(); const branding=getBranding(); applyBranding(branding); const headerNotifications=trpc.customer.notifications.useQuery(undefined,{enabled:mode==="customer",refetchInterval:query=>notificationPollingInterval(query.state.fetchFailureCount),refetchIntervalInBackground:false,refetchOnReconnect:true,refetchOnWindowFocus:true}); const headerUnreadCount=trpc.customer.notificationUnreadCount.useQuery(undefined,{enabled:mode==="customer",refetchInterval:query=>notificationPollingInterval(query.state.fetchFailureCount),refetchIntervalInBackground:false,refetchOnReconnect:true,refetchOnWindowFocus:true}); const headerNotificationEvents=trpc.customer.notificationEventCursor.useQuery(undefined,{enabled:mode==="customer",refetchInterval:query=>notificationPollingInterval(query.state.fetchFailureCount),refetchIntervalInBackground:false,refetchOnReconnect:true,refetchOnWindowFocus:true}); const headerNotificationVisibility=trpc.customer.notificationCategoryVisibility.useQuery(undefined,{enabled:mode==="customer",refetchInterval:(query)=>visibilityAwareRefetchInterval(5000,query.state.fetchFailureCount),refetchIntervalInBackground:false}); const headerSoundSettingsQuery=trpc.customer.soundSettings.useQuery(undefined,{refetchInterval:(query)=>visibilityAwareRefetchInterval(15000,query.state.fetchFailureCount)}); const headerSoundSettings={...defaultSoundSettings,...(headerSoundSettingsQuery.data||{})} as SoundSettings; applyActiveSoundSettings(headerSoundSettingsQuery.data as Partial<SoundSettings>|null|undefined); const visibleHeaderNotifications=(headerNotifications.data||[]).filter((notification:any)=>(headerNotificationVisibility.data as Record<string,boolean>|undefined)?.[String(notification.category||"account")]!==false); const unreadNotificationCount=headerUnreadCount.data??visibleHeaderNotifications.filter((notification:any)=>!notification.readAt).length; const notificationCategoryLabel=(category:string)=>({support:"Ticket",announcement:"Announcement",platform_update:"Update",promotion:"Promotion",deposit:"Deposit",withdrawal:"Withdrawal",ledger_credit:"Balance credit",ledger_debit:"Balance debit",mining:"Mining",mining_reward:"Mining reward",trading:"Trading",trading_reward:"Trading reward",security:"Security",transaction:"Transaction",account:"Account"} as Record<string,string>)[category]||"Notification"; const [notificationsOpen,setNotificationsOpen]=useState(false);const markHeaderNotificationRead=trpc.customer.markNotificationsRead.useMutation({onSuccess:async()=>{await Promise.all([headerNotifications.refetch(),headerUnreadCount.refetch()]);}});const [headerReaderNotification,setHeaderReaderNotification]=useState<any|null>(null);const deleteHeaderNotification=trpc.customer.deleteNotification.useMutation({onSuccess:async(_result,variables)=>{setHeaderReaderNotification((current:any|null)=>current&&current.id===variables.id?null:current);await Promise.all([headerNotifications.refetch(),headerUnreadCount.refetch()]);}});const previousHeaderNotificationIds=useRef<number[]|null>(null);useEffect(()=>{if(mode!=="customer"||!headerNotificationEvents.data||!headerNotificationVisibility.data)return;const rows=headerNotificationEvents.data as any[];const soundSeenStorageKey="arbitrade:notification-sound-seen:v1";let persistedIds:number[]=[];try{const raw=window.localStorage.getItem(soundSeenStorageKey);const parsed=raw?JSON.parse(raw):[];if(Array.isArray(parsed))persistedIds=mergeSeenNotificationIds([],parsed as number[]);}catch{}const fresh=findNewNotificationSoundEvents(rows,previousHeaderNotificationIds.current,persistedIds,headerNotificationVisibility.data as Record<string,boolean>|undefined);if(fresh.length){const selectedSoundEvent=selectMostImportantNotificationSoundEvent(fresh);const category=String(selectedSoundEvent?.category||"account");const soundKey=notificationSoundKeyForCategory(category);playConfiguredSound(headerSoundSettings,soundKey);}previousHeaderNotificationIds.current=rows.map(item=>item.id);try{window.localStorage.setItem(soundSeenStorageKey,JSON.stringify(mergeSeenNotificationIds(persistedIds,rows.map(item=>item.id))));}catch{}},[mode,headerNotificationEvents.data,headerNotificationVisibility.data,headerSoundSettingsQuery.data]); const [logoutFailed,setLogoutFailed]=useState(false);const logout=trpc.auth.logout.useMutation({onSuccess:()=>{setLogoutFailed(false);window.location.replace(mode==="customer"?"/customer":"/")},onError:()=>{setLogoutFailed(true)}}); return <header className="portal-header"><div className="brand-lockup"><img src={branding.logoUrl} alt={branding.platformName}/><div><strong>{branding.platformName}</strong><span>{mode === "customer" ? "customer workspace" : "operations control"}</span></div></div>{mode==="admin"&&onNavigate&&<nav className="admin-header-nav" aria-label="Admin quick navigation">{filterAdminNavigationGroups(adminHeaderNavigationGroups,adminPermissionSummary).map((group)=>{const item=group.items[0]; const Icon=item.icon; return <button key={group.id} type="button" className="admin-header-nav-button" title={group.detail} onClick={()=>onNavigate(item.target,item.focus)}><Icon size={15}/><span>{group.label}</span></button>})}</nav>}{children}{mode==="customer"&&<button type="button" className={`customer-console-launch${customerConsoleActive?" is-active":""}`} onClick={onCustomerConsoleMode} aria-label={customerConsoleActive?"Customer console mode active":"Open customer console mode"} aria-pressed={!!customerConsoleActive} title="Open console mode"><span className="customer-console-launch-icon" aria-hidden="true"><TerminalIcon size={16} strokeWidth={2.1}/></span><span className="customer-console-launch-copy"><strong>CONSOLE</strong><small><i aria-hidden="true"/>{customerConsoleActive?"ACTIVE SESSION":"MODE READY"}</small></span><span className="customer-console-launch-arrow" aria-hidden="true">↗</span></button>}{mode==="customer"&&<CustomerDailyOfferRecord summary={dailySummary} variant="header" serverTime={scannerFeed?.serverTime}/>}<div className="portal-header-context">{mode==="customer"&&<><span className="portal-context-rule"/><span>TRADE　·　EARN　·　GROW</span></>}<UXConnectionStatus/></div>{mode==="customer"&&scannerConnectionStatus&&<div className="customer-header-scanner"><CustomerExchangeScanner feed={scannerFeed} connectionStatus={scannerConnectionStatus} compact /></div>}<div className="portal-session">{mode==="customer"?<><LanguageGlobeMenu variant="portal"/><div className="customer-notification-menu"><button type="button" className="customer-header-bell" aria-label={`Notifications${unreadNotificationCount?`, ${unreadNotificationCount} unread`: ""}`} aria-expanded={notificationsOpen} aria-haspopup="dialog" onClick={()=>setNotificationsOpen((open)=>!open)}><Bell size={19}/>{unreadNotificationCount>0&&<i aria-label={`${unreadNotificationCount} unread notifications`}>{unreadNotificationCount>99?"99+":unreadNotificationCount}</i>}</button>{notificationsOpen&&<section className="customer-notification-popover" role="dialog" aria-label="Recent notifications"><div className="customer-notification-popover-head"><div><strong>Notifications</strong><small>{unreadNotificationCount? `${unreadNotificationCount} unread` : "You're all caught up"}</small></div><button type="button" disabled={!unreadNotificationCount||markHeaderNotificationRead.isPending} onClick={()=>markHeaderNotificationRead.mutate({})}>Mark all read</button></div>{headerNotifications.isLoading?<p className="customer-notification-empty">Loading notifications…</p>:headerNotifications.isError?<p className="customer-notification-empty" role="alert">Notifications are temporarily unavailable. Please try again shortly.</p>:visibleHeaderNotifications.slice(0,5).map((notification:any)=><article className={`customer-notification-preview${notification.readAt?"":" unread"}`} key={notification.id}><span className="customer-notification-status" aria-hidden="true"/><div className="customer-notification-preview-copy"><span className={`customer-notification-category-badge category-${String(notification.category||"account").replace(/[^a-z_]/g,"")}`}>{notificationCategoryLabel(String(notification.category||"account"))}</span><button type="button" className="customer-notification-title-link inbox-open-title" aria-label={`Read ${notification.title}`} onClick={()=>{setHeaderReaderNotification({...notification,readAt:notification.readAt||new Date().toISOString()});if(!notification.readAt)markHeaderNotificationRead.mutate({id:notification.id});}}><strong>{notification.title}</strong></button><p>{notification.body}</p><small>{notification.createdAt?new Date(notification.createdAt).toLocaleString():"Recently"}</small></div><div className="inbox-item-actions">{!notification.readAt&&<button type="button" aria-label={`Mark ${notification.title} as read`} disabled={markHeaderNotificationRead.isPending} onClick={()=>markHeaderNotificationRead.mutate({id:notification.id})}>Read</button>}<button type="button" className="inbox-delete" aria-label={`Delete ${notification.title}`} disabled={deleteHeaderNotification.isPending} onClick={()=>deleteHeaderNotification.mutate({id:notification.id})}>Delete</button></div></article>)}{!headerNotifications.isLoading&&!headerNotifications.isError&&!(visibleHeaderNotifications||[]).length&&<p className="customer-notification-empty">New account updates will appear here.</p>}<button type="button" className="customer-notification-view-all" onClick={()=>{setNotificationsOpen(false);window.dispatchEvent(new CustomEvent("arbitrade:customer-navigate",{detail:"notifications"}))}}>View notification centre <ChevronRight size={15}/></button></section>}</div><button type="button" className="customer-header-profile" aria-label="Open customer account settings" onClick={()=>window.dispatchEvent(new CustomEvent("arbitrade:customer-navigate",{detail:"account"}))}><span className="customer-header-avatar"><UserRound size={20}/></span><span className="customer-header-name">{user?.name||user?.email||"Customer"}<small><i/> Verified Customer</small></span></button></>:null}<button onClick={()=>{window.location.href="/"}}>Switch portal</button><button className="secondary-button" disabled={logout.isPending} onClick={()=>{setLogoutFailed(false);logout.mutate()}} aria-live="polite">{logout.isPending?"Logging out…":logoutFailed?"Logout failed — retry":"Log out"}</button></div>{headerReaderNotification&&<NotificationReader notification={headerReaderNotification} onClose={()=>setHeaderReaderNotification(null)} onDelete={(item:any)=>deleteHeaderNotification.mutate({id:item.id})} deleting={deleteHeaderNotification.isPending}/>}</header>; }
function CustomerAuth({onAuthenticated}:{onAuthenticated:()=>void}) { return <CustomerAuthScreen onAuthenticated={onAuthenticated}/>; }
function PhoneIcon(){return <span className="phone-glyph">☎</span>}
function CustomerSupportCenter({push}:{push:(message:string)=>void}) {
  const uploadPolicy=trpc.customer.uploadPolicy.useQuery();
  const communicationOptions=trpc.customer.communicationOptions.useQuery(undefined,{retry:2,staleTime:60000});
  const [selectedContactTemplate,setSelectedContactTemplate]=useState<CommunicationTemplateKey>("generalSupport");
  const contactTemplates=communicationOptions.data?.templates||[];
  const activeContactTemplate=contactTemplates.find(template=>template.key===selectedContactTemplate)||contactTemplates[0];
  const contactMessage=activeContactTemplate?renderMessageTemplate(activeContactTemplate.body,{customerName:communicationOptions.data?.customerName||"",customerEmail:communicationOptions.data?.customerEmail||"",platformName:communicationOptions.data?.platformName||"Arbitrade",date:new Date().toLocaleDateString(),reference:""}):"";
  const whatsappContactUrl=communicationOptions.data?.whatsapp.enabled&&activeContactTemplate?buildWhatsAppContactUrl(communicationOptions.data.whatsapp.phoneNumber,contactMessage):null;
  const tickets=trpc.customer.tickets.useQuery(undefined,{refetchInterval:(query)=>visibilityAwareRefetchInterval(CUSTOMER_BALANCE_POLL_INTERVAL_MS,query.state.fetchFailureCount)});
  const [selected,setSelected]=useState<number|null>(null);
  const [subject,setSubject]=useState(""); const [body,setBody]=useState(""); const [priority,setPriority]=useState<"low"|"normal"|"high"|"urgent">("normal"); const [category,setCategory]=useState("account"); const [reply,setReply]=useState(""); const [attachment,setAttachment]=useState<File|null>(null); const [ticketSubmitBusy,setTicketSubmitBusy]=useState(false); const [attachmentError,setAttachmentError]=useState(""); const [showNew,setShowNew]=useState(false); const [filter,setFilter]=useState<"all"|"open"|"answered"|"resolved"|"closed">("all"); const [search,setSearch]=useState("");
  const [ratingScore,setRatingScore]=useState(0); const [ratingComment,setRatingComment]=useState(""); const [ratingMessage,setRatingMessage]=useState("");
  const selectedTicket=tickets.data?.find(t=>t.id===selected) ?? null;
  const messages=trpc.customer.ticketMessages.useQuery({ticketId:selected||0},{enabled:Boolean(selected),refetchInterval:(query)=>visibilityAwareRefetchInterval(3000,query.state.fetchFailureCount)});
  const attachments=trpc.customer.ticketAttachments.useQuery({ticketId:selected||0},{enabled:Boolean(selected),refetchInterval:(query)=>visibilityAwareRefetchInterval(CUSTOMER_BALANCE_POLL_INTERVAL_MS,query.state.fetchFailureCount)});
  const addAttachment=trpc.customer.addAttachment.useMutation(); const create=trpc.customer.createTicket.useMutation({onSuccess:async(created)=>{try{let attachmentSaved=!attachment;if(attachment){try{const metaResponse=await fetch("/api/support/attachments/prepare-upload",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({ticketId:created.ticketId,fileName:attachment.name,mimeType:attachment.type||"application/octet-stream",sizeBytes:attachment.size})});if(!metaResponse.ok)throw new Error("Secure upload could not be prepared");const meta=await metaResponse.json();if(!meta.uploadUrl||!meta.storageKey)throw new Error("Secure upload details were incomplete");const uploadResponse=await fetch(meta.uploadUrl,{method:"PUT",headers:{"Content-Type":attachment.type||"application/octet-stream"},body:attachment});if(!uploadResponse.ok)throw new Error("File upload failed");await addAttachment.mutateAsync({ticketId:created.ticketId,fileName:attachment.name,mimeType:attachment.type||"application/octet-stream",sizeBytes:attachment.size,storageKey:meta.storageKey});attachmentSaved=true;}catch{attachmentSaved=false;push(`Ticket #${created.ticketNumber} was created, but its attachment could not be saved. Contact support and reference this ticket. Do not submit the form again.`);}}setSubject("");setBody("");setAttachment(null);setShowNew(false);setSelected(created.ticketId);try{await tickets.refetch();}catch{push(`Ticket #${created.ticketNumber} was created, but the inbox did not refresh. Refresh the inbox before taking further action.`);}if(attachmentSaved)push(`Ticket ${created.ticketNumber} opened`);}finally{setTicketSubmitBusy(false);}},onError:()=>{setTicketSubmitBusy(false);push("Ticket creation could not be confirmed. Refresh your inbox before retrying to avoid creating a duplicate.");}});
  const send=trpc.customer.replyTicket.useMutation({onSuccess:async()=>{setReply("");await Promise.all([messages.refetch(),tickets.refetch()]);push("Reply sent to support");},onError:()=>push("Your reply could not be confirmed. Refresh this ticket before retrying to avoid sending a duplicate.")}); const reopen=trpc.customer.reopenTicket.useMutation({onSuccess:async()=>{await Promise.all([tickets.refetch(),messages.refetch()]);push("Ticket reopened and support has been notified");},onError:()=>push("This ticket could not be reopened. Refresh the inbox and try again.")});
  const rate=trpc.customer.rateTicket.useMutation({onSuccess:async()=>{setRatingMessage("");await tickets.refetch();push("Thank you — your feedback was recorded");},onError:e=>setRatingMessage(e.message)});
  const visible=(tickets.data||[]).filter(t=>(filter==="all"||t.status===filter)&&(!search.trim()||String(t.ticketNumber).toLowerCase().includes(search.trim().toLowerCase())||t.subject.toLowerCase().includes(search.trim().toLowerCase()))); const waitingOnCustomer=(tickets.data||[]).filter(t=>t.status==="answered").length; const waitingOnSupport=(tickets.data||[]).filter(t=>t.status==="open").length; const statusLabel=(status:string)=>status==="answered"?"Awaiting your reply":status==="open"?"Waiting for support":status==="resolved"?"Resolved":status==="closed"?"Closed":"Received"; 
  const chooseAttachment=(file:File|null)=>{setAttachmentError("");if(!file){setAttachment(null);return;}const maxMb=Math.min(uploadPolicy.data?.maxAttachmentMb??25,25);const allowed=uploadPolicy.data?.allowedMimeTypes??["image/*","application/pdf","text/plain",".doc",".docx",".xls",".xlsx"];const permitted=allowed.some(rule=>rule.startsWith(".")?file.name.toLowerCase().endsWith(rule.toLowerCase()):rule.endsWith("/*")?file.type.startsWith(rule.slice(0,-1)):file.type===rule);if(file.size>maxMb*1_000_000){setAttachment(null);setAttachmentError(`This file is too large. Choose a file within ${maxMb} MB.`);return;}if(!permitted){setAttachment(null);setAttachmentError("This file type is not supported. Choose an allowed image, PDF, text, or document file.");return;}setAttachment(file);}; const submit=()=>{if(ticketSubmitBusy||create.isPending||subject.trim().length<3||body.trim().length<1||attachmentError)return;setTicketSubmitBusy(true);create.mutate({subject:subject.trim(),body:body.trim(),category:category as "account"|"wallet"|"opportunity"|"security"|"technical",priority});};
  return <div className="arb-page portal-page support-page"><div className="portal-page-top"><div><div className="eyebrow">Customer care · two-way support</div><h1>Support centre</h1><p>Open a case, follow every response, attach evidence, and reply securely from the same ticket thread.</p></div><button className="portal-action" onClick={()=>setShowNew(true)}><Plus size={15}/> New ticket</button></div><div className="support-inbox-summary"><div className="support-summary-card"><span className="support-summary-icon"><Mail size={16}/></span><strong>{tickets.data?.length||0}</strong><span>Total tickets</span></div><div className="support-summary-card"><span className="support-summary-icon"><Clock size={16}/></span><strong>{waitingOnSupport}</strong><span>Waiting for support</span></div><div className="support-summary-card"><span className="support-summary-icon"><CircleHelp size={16}/></span><strong>{waitingOnCustomer}</strong><span>Your reply needed</span></div><div className="support-summary-card"><span className="support-summary-icon"><CheckCircle2 size={16}/></span><strong>{tickets.data?.filter(t=>t.status==="resolved"||t.status==="closed").length||0}</strong><span>Resolved / closed</span></div></div>{communicationOptions.isError&&<div className="support-whatsapp-offline" role="status">Direct contact settings are temporarily unavailable. You can still open a secure support ticket below.</div>}{communicationOptions.data&&!communicationOptions.data.whatsapp.enabled&&<div className="support-whatsapp-offline" role="status">Direct WhatsApp contact has not been configured by the administration team. Your secure ticket inbox remains available.</div>}{whatsappContactUrl&&activeContactTemplate&&communicationOptions.data?.whatsapp.enabled&&<section className="support-whatsapp-card" aria-label="WhatsApp support contact"><div className="support-whatsapp-copy"><div className="eyebrow">Direct customer support</div><h2>Chat with {communicationOptions.data.whatsapp.displayName}</h2><p>Choose a topic to prepare a message using the administrator-configured wording. WhatsApp opens with a draft for you to review; nothing is sent automatically.</p><p>{contactMessage}</p></div><div className="support-whatsapp-controls"><label>What do you need help with?<select value={activeContactTemplate.key} onChange={event=>setSelectedContactTemplate(event.target.value as CommunicationTemplateKey)} aria-label="WhatsApp message topic">{contactTemplates.map(template=><option key={template.key} value={template.key}>{template.label}</option>)}</select></label><a href={whatsappContactUrl} target="_blank" rel="noopener noreferrer">Open WhatsApp <ArrowUpRight size={14}/></a></div></section>}<div className="support-toolbar"><label className="support-search"><Search size={16}/><input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Search by ticket number or subject" aria-label="Search support tickets"/></label><select value={filter} onChange={e=>setFilter(e.target.value as typeof filter)} aria-label="Filter tickets by status"><option value="all">All statuses</option><option value="open">Waiting for support</option><option value="answered">Your reply needed</option><option value="resolved">Resolved</option><option value="closed">Closed</option></select><button className="secondary-button" onClick={()=>{void Promise.all([tickets.refetch(),selected?messages.refetch():Promise.resolve()]);}}><RefreshCw size={14}/> Refresh inbox</button></div><div className="support-layout"><section className="support-ticket-list" aria-label="Your support tickets">{tickets.isLoading?<div className="empty-state"><RefreshCw size={20}/><strong>Loading your inbox…</strong><span>Your support requests are being refreshed.</span></div>:tickets.isError?<div className="empty-state" role="alert"><CircleHelp size={22}/><strong>Inbox temporarily unavailable</strong><span>We couldn’t load your tickets. Your requests have not been deleted.</span><button className="secondary-button" onClick={()=>void tickets.refetch()}><RefreshCw size={14}/> Try again</button></div>:<>{visible.map(t=><button key={t.id} className={selected===t.id?"selected":""} onClick={()=>setSelected(t.id)}><span><b>#{t.ticketNumber}</b><strong>{t.subject}</strong><small>{t.priority} priority · Updated {new Date(t.updatedAt).toLocaleString()}</small><small className="support-next-action">{statusLabel(t.status)}</small></span><em className={`ticket-${t.status}`}>{statusLabel(t.status)}</em></button>)}{!visible.length&&<div className="empty-state"><CircleHelp size={22}/><strong>{search.trim()?"No matching tickets":"No tickets in this view."}</strong><span>{search.trim()?"Try another ticket number or subject.":"Open a ticket and support will respond here."}</span></div>}</>}</section><section className="support-thread">{selectedTicket?<><div className="support-thread-head"><div><div className="eyebrow">#{selectedTicket.ticketNumber} · {selectedTicket.priority} priority · {String(selectedTicket.category||"account").replace(/_/g," ")}</div><h2>{selectedTicket.subject}</h2><span><Clock size={13}/> Received {new Date(selectedTicket.createdAt).toLocaleString()} · Last activity {new Date(selectedTicket.updatedAt).toLocaleString()}</span><span className="thread-badge sla"><Timer size={12}/> {selectedTicket.firstResponseAt?`First reply ${new Date(selectedTicket.firstResponseAt).toLocaleString()}`:"Awaiting our first reply"}</span><div className="support-next-step"><span className="support-next-step-icon">{selectedTicket.status==="answered"?<CircleHelp size={16}/>:selectedTicket.status==="open"?<Clock size={16}/>:<CheckCircle2 size={16}/>}</span><div><strong>{selectedTicket.status==="answered"?"Your reply is needed":selectedTicket.status==="open"?"Support is reviewing your request. We’ll show the reply here.":"Ticket status: "+statusLabel(selectedTicket.status)}</strong><small>{selectedTicket.status==="answered"?"Support has replied. Read the latest message and send any requested details.":selectedTicket.status==="open"?"Your request is with the support team. We’ll show replies in this inbox.":"You can review the conversation history here."}</small></div></div></div><em className={`ticket-${selectedTicket.status}`}>{selectedTicket.status}</em></div><div className="support-attachments" aria-label="Ticket attachments">{attachments.data?.length? <><strong>Attachments</strong>{attachments.data.map(file=><a key={file.id} href={file.url} target="_blank" rel="noopener noreferrer">{file.fileName} <span>· {Math.max(1,Math.ceil(file.sizeBytes/1024))} KB</span></a>)}</>:null}{attachments.isError&&<p role="alert">Could not load ticket attachments.</p>}</div><div className="support-messages">{messages.data?.map((m,index)=><article key={m.id} className={m.authorRole==="admin"?"admin-message":"customer-message"}><div><strong>{m.authorRole==="admin"?"Arbitrade Support":"You"}{index===0&&<span className="support-message-kind"> · Original request</span>}</strong><time>{new Date(m.createdAt).toLocaleString()}</time></div><p>{m.body}</p></article>)}{messages.isLoading&&<div className="empty-records"><RefreshCw size={15}/> Loading conversation…</div>}{messages.isError&&<div className="support-inline-error" role="alert">We couldn’t load this conversation. Check your connection and refresh the inbox.</div>}{!messages.isLoading&&!messages.isError&&!messages.data?.length&&<div className="empty-records">No messages are available for this ticket yet.</div>}</div>{selectedTicket.status!=="closed"&&selectedTicket.status!=="resolved"&&<div className="support-reply-box"><div className="support-composer-tip"><ShieldCheck size={15}/><span>Reply securely in this ticket. Never include passwords, one-time codes, recovery phrases or private keys.</span></div><textarea rows={4} value={reply} onChange={e=>setReply(e.target.value)} placeholder="Write a reply to the support team…" maxLength={20000} aria-label="Reply to support"/><div><span>{reply.length}/20,000</span><button className="primary-button" disabled={!reply.trim()||send.isPending||messages.isLoading||messages.isError} onClick={()=>send.mutate({ticketId:selectedTicket.id,body:reply.trim()})}>{send.isPending?"Sending…":messages.isLoading?"Loading conversation…":messages.isError?"Refresh conversation to reply":"Send reply"} <ArrowUpRight size={14}/></button></div></div>} {(selectedTicket.status==="closed"||selectedTicket.status==="resolved")&&<div className="support-closed-note"><ShieldCheck size={15}/> This ticket is {selectedTicket.status}. Reopen it to continue the same conversation. <button className="secondary-button" disabled={reopen.isPending} onClick={()=>reopen.mutate({ticketId:selectedTicket.id})}>{reopen.isPending?"Reopening…":"Reopen ticket"}</button></div>}{(selectedTicket.status==="closed"||selectedTicket.status==="resolved")&&<div className="support-rating-card">{typeof selectedTicket.satisfactionRating==="number"?<div className="support-rating-thanks"><Smile size={18}/><div><strong>Thanks for your feedback</strong><small>You rated this ticket {selectedTicket.satisfactionRating}/5</small>{selectedTicket.satisfactionComment&&<p>{selectedTicket.satisfactionComment}</p>}</div></div>:<div className="support-rating-form"><div><strong>How did we do?</strong><small>Rate the support for this case — it helps us improve.</small></div><div className="support-rating-stars" role="radiogroup" aria-label="Rate this support ticket">{[1,2,3,4,5].map(score=><button key={score} type="button" className={score<=ratingScore?"on":""} aria-label={`${score} out of 5`} aria-pressed={ratingScore===score} onClick={()=>setRatingScore(score)}><Star size={18}/></button>)}</div><textarea rows={2} value={ratingComment} onChange={e=>setRatingComment(e.target.value)} maxLength={2000} placeholder="Optional: add a short comment…"/><div className="support-rating-actions"><span>{ratingComment.length}/2,000</span><button className="primary-button" disabled={!ratingScore||rate.isPending} onClick={()=>rate.mutate({ticketId:selectedTicket.id,rating:ratingScore,comment:ratingComment.trim()||undefined})}>{rate.isPending?"Submitting…":"Submit feedback"} <Star size={14}/></button></div></div>}{ratingMessage&&<p className="support-inline-error" role="alert">{ratingMessage}</p>}</div>}</>:<div className="support-empty-thread"><CircleHelp size={28}/><h2>Select a ticket</h2><p>Choose a case from the queue to read the full conversation and reply to support.</p><button className="secondary-button" onClick={()=>setShowNew(true)}>Open a new ticket</button></div>}</section></div>{showNew&&<div className="modal-backdrop"><div className="action-modal ticket-modal"><button className="modal-close" onClick={()=>setShowNew(false)}><X size={16}/></button><div className="eyebrow">New support case</div><h2>Tell us how we can help</h2><p>Include what happened, approximately when it happened, and what outcome you need. Never share passwords, one-time codes, recovery phrases or private keys.</p><label>Subject<input value={subject} onChange={e=>setSubject(e.target.value)} placeholder="e.g. Question about my account" maxLength={200}/></label><div className="form-two"><label>Category<select value={category} onChange={e=>setCategory(e.target.value)}><option value="account">Account</option><option value="wallet">Wallets & payments</option><option value="opportunity">Trade & opportunities</option><option value="security">Security</option><option value="technical">Technical issue</option></select></label><label>Priority<select value={priority} onChange={e=>setPriority(e.target.value as typeof priority)}><option value="low">Low</option><option value="normal">Normal</option><option value="high">High</option><option value="urgent">Urgent</option></select></label></div><label>Message<textarea value={body} onChange={e=>setBody(e.target.value)} placeholder="Explain the issue or question…" rows={7} maxLength={20000}/><small>{body.length}/20,000 characters</small></label><div className="attachment-dropzone" role="group" aria-label="Ticket attachment"><PaperclipIcon/> Attach evidence · up to {Math.min(uploadPolicy.data?.maxAttachmentMb??25,25)} MB<input type="file" accept="image/*,.pdf,.txt,.doc,.docx,.xls,.xlsx" onClick={e=>e.stopPropagation()} onChange={e=>chooseAttachment(e.currentTarget.files?.[0]||null)}/>{attachment&&<strong>{attachment.name} · {(attachment.size/1024/1024).toFixed(2)} MB</strong>}{attachmentError&&<small className="support-attachment-error" role="alert">{attachmentError}</small>}</div><button type="button" className="primary-button wide" disabled={ticketSubmitBusy||create.isPending||subject.trim().length<3||!body.trim()||Boolean(attachmentError)} onClick={e=>{e.preventDefault();submit();}}>{ticketSubmitBusy||create.isPending?"Opening ticket and saving attachment…":"Open support ticket"} <ArrowUpRight size={14}/></button></div></div>}</div>;
}

function CustomerIntelligence({push}:{push:(message:string)=>void}) {
  const balances=trpc.customer.balances.useQuery(undefined,{refetchInterval:(query)=>visibilityAwareRefetchInterval(10000,query.state.fetchFailureCount)});
  const trades=trpc.customer.trades.useQuery(undefined,{refetchInterval:(query)=>visibilityAwareRefetchInterval(10000,query.state.fetchFailureCount)});
  const opportunities=trpc.customer.opportunities.useQuery(undefined,{refetchInterval:(query)=>visibilityAwareRefetchInterval(CUSTOMER_BALANCE_POLL_INTERVAL_MS,query.state.fetchFailureCount)});
  const stake=trpc.customer.stakeEarn.dashboard.useQuery(undefined,{refetchInterval:(query)=>visibilityAwareRefetchInterval(15000,query.state.fetchFailureCount)});
  const summary=balances.data?.summary;
  const available=Number(summary?.availableUsd||0);
  const total=Number(summary?.totalUsd||0);
  const deployed=Math.max(0,total-available);
  const utilization=total?Math.max(0,Math.min(100,Math.round(deployed/total*100))):0;
  const activePositions=(stake.data?.positions||[]).filter((p:any)=>["ACTIVE","REWARD_ACCRUING","PROCESSING"].includes(p.status)).length;
  const pipeline=(trades.data||[]).reduce((n:number,t:any)=>n+Number(t.expectedRewardMinor||0),0)
    +(stake.data?.positions||[]).reduce((n:number,p:any)=>n+Number(p.rewardMinor||0),0);
  const health=utilization<35?"Balanced":utilization<70?"Productive":"Concentrated";
  return <div className="arb-page portal-page intelligence-page">
    <div className="portal-page-top"><div><div className="eyebrow">Decision intelligence · live trading view</div><h1>Portfolio Intelligence</h1><p>View wallet, opportunity, trade and Stake &amp; Earn records in one workspace.</p></div><span className="admin-live-chip"><span className="pulse"/> {health} profile</span></div>
    <div className="customer-metric-grid intelligence-metrics">
      <div><span>Total reference value</span><strong>{"$"}{total.toLocaleString(undefined,{minimumFractionDigits:2,maximumFractionDigits:2})}</strong><b>All enabled wallets</b></div>
      <div><span>Available capital</span><strong>{"$"}{available.toLocaleString(undefined,{minimumFractionDigits:2,maximumFractionDigits:2})}</strong><b>{100-utilization}% liquid</b></div>
      <div><span>Reward pipeline</span><strong>{(pipeline/100).toLocaleString(undefined,{minimumFractionDigits:2,maximumFractionDigits:2})}</strong><b>Recorded targets only</b></div>
      <div><span>Active positions</span><strong>{activePositions}</strong><b>{opportunities.data?.offers?.length||0} open signals</b></div>
    </div>
    <div className="intelligence-grid">
      <div className="customer-panel intelligence-panel"><div className="customer-panel-head"><div><div className="eyebrow">Capital map</div><h2>Allocation health</h2></div><Gauge size={18}/></div>
        <div className="health-meter"><div><strong>{health}</strong><span>{utilization}% of reference value allocated</span></div><b>{utilization}%</b></div>
        <div className="health-track"><i style={{width:utilization+"%"}}/></div>
        <div className="intelligence-breakdown">{(balances.data?.balances||[]).slice(0,6).map((b:any)=>{const pct=total?Math.max(0,Math.min(100,Math.round((Number(b.availableMinor||0)/100)/total*100))):0;return <div key={b.currency}><span>{b.currency}</span><div><i style={{width:pct+"%"}}/></div><b>{pct}%</b></div>})}</div>
        <div className="test-notice"><ShieldCheck size={14}/><span>Allocation health is descriptive and is not a guarantee of return.</span></div>
      </div>
      <div className="customer-panel intelligence-panel"><div className="customer-panel-head"><div><div className="eyebrow">Signal board</div><h2>Open opportunities</h2></div><button className="text-button" onClick={()=>push("Opportunity feed refreshed")}>Refresh <RefreshCw size={14}/></button></div>
        {(opportunities.data?.offers||[]).slice(0,5).map((o:any)=><div className="intelligence-signal" key={o.id}><div><strong>{o.symbol}</strong><span>{o.name||o.venueFrom+" → "+o.venueTo} · {o.sector||"Market signal"}</span></div><b>+{(Number(o.expectedRewardBps||0)/100).toFixed(2)}%</b><em>{o.marketObservedAt?new Date(o.marketObservedAt).toLocaleTimeString():"Current"}</em></div>)}
        {!opportunities.data?.offers?.length&&<div className="empty-state">Waiting for an eligible published opportunity.</div>}
      </div>
    </div>
    <div className="customer-panel intelligence-panel"><div className="customer-panel-head"><div><div className="eyebrow">Server-managed eligibility</div><h2>Automatic trading status</h2></div><ShieldCheck size={18}/></div>
      <p>Trading eligibility is determined automatically from qualifying manual administrator wallet credits and administrator-managed tier settings. No tier selection or activation is required.</p>
      <p>New allocations are considered only when eligibility, opportunity, account controls and available-balance checks pass. Open positions and settlement results remain based on persisted trade and account records.</p>
    </div>
  </div>;
}
function CustomerAdvanced({push}:{push:(message:string)=>void}) { const uploadPolicy=trpc.customer.uploadPolicy.useQuery(); const [showRisk,setShowRisk]=useState(false); const [showTicket,setShowTicket]=useState(false); const [ticketSubmitBusy,setTicketSubmitBusy]=useState(false); const [riskTitle,setRiskTitle]=useState("Portfolio risk review"); const [riskFor,setRiskFor]=useState("Current customer portfolio"); const [subject,setSubject]=useState(""); const [body,setBody]=useState(""); const [priority,setPriority]=useState<"low"|"normal"|"high"|"urgent">("normal"); const [attachment,setAttachment]=useState<File|null>(null); const [deviceLabel]=useState(()=>`${navigator.platform || "Browser"} · ${navigator.userAgent.includes("Mobile")?"Mobile":"Desktop"}`); const sessionMutation=trpc.customer.session.useMutation(); const sessions=trpc.customer.sessions.useQuery(); const riskMutation=trpc.customer.requestRiskReport.useMutation(); const risks=trpc.customer.riskReports.useQuery(); const ticketMutation=trpc.customer.createTicket.useMutation(); const attachmentMutation=trpc.customer.addAttachment.useMutation(); const tickets=trpc.customer.tickets.useQuery(); const revoke=trpc.customer.revokeSession.useMutation(); const openRisk=()=>setShowRisk(true); const submitRisk=async()=>{await riskMutation.mutateAsync({title:riskTitle,requestedFor:riskFor});setShowRisk(false);risks.refetch();push("Risk report request submitted to compliance");}; const submitTicket=async()=>{if(!subject.trim()||!body.trim()||ticketSubmitBusy)return; setTicketSubmitBusy(true); let created:{ticketId:number;ticketNumber:string}|null=null; try { created=await ticketMutation.mutateAsync({subject,body,priority}); if(attachment){ try { const metaResponse=await fetch("/api/support/attachments/prepare-upload",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({fileName:attachment.name,mimeType:attachment.type||"application/octet-stream",sizeBytes:attachment.size})}); const meta=await metaResponse.json().catch(()=>({})); if(!metaResponse.ok||!meta.uploadUrl||!meta.storageKey) throw new Error("Unable to prepare attachment upload"); const uploadResponse=await fetch(meta.uploadUrl,{method:"PUT",headers:{"Content-Type":attachment.type||"application/octet-stream"},body:attachment}); if(!uploadResponse.ok) throw new Error("Attachment upload did not complete"); await attachmentMutation.mutateAsync({ticketId:created.ticketId,fileName:attachment.name,mimeType:attachment.type||"application/octet-stream",sizeBytes:attachment.size,storageKey:meta.storageKey}); } catch { window.alert(`Ticket ${created.ticketNumber} was created, but its attachment could not be uploaded or linked. Please contact support and reference this ticket. Do not submit the form again, because the ticket itself was already created.`); } } setAttachment(null);setSubject("");setBody("");setShowTicket(false);await tickets.refetch();playNotificationChime();push(`Support ticket ${created.ticketNumber} submitted to admin`); } catch { if(created) window.alert(`Ticket ${created.ticketNumber} was created, but the form could not finish refreshing. Check your ticket list before retrying.`); else window.alert("The ticket submission could not be confirmed. Refresh your ticket list before retrying to avoid creating a duplicate."); } finally { setTicketSubmitBusy(false); } }; return <div className="arb-page portal-page advanced-page"><div className="portal-page-top"><div><div className="eyebrow">Authenticated customer workspace</div><h1>Power tools</h1><p>These actions create server records linked to your authenticated account. No placeholder UK identity or client-only ticket state is used.</p></div><span className="admin-live-chip"><span className="pulse"/> Account-linked</span></div><div className="advanced-feature-grid"><div className="advanced-feature-card featured"><div className="advanced-card-icon violet"><BarChart3 size={17}/></div><div className="advanced-card-kicker">01 · Compliance request</div><h2>Request a risk report</h2><p>Submit a request for an account-linked report. Admin can review, update status and respond from the operations queue.</p><div className="advanced-metric"><strong>{risks.data?.length ?? 0} requests</strong><span>Stored in your account</span></div><button className="secondary-button wide" onClick={openRisk}>Open risk-report form <ArrowUpRight size={14}/></button></div><div className="advanced-feature-card"><div className="advanced-card-icon amber"><CircleHelp size={17}/></div><div className="advanced-card-kicker">02 · Customer care</div><h2>Support & case centre</h2><p>Open a real ticket, select priority and receive admin replies in the linked ticket thread.</p><div className="advanced-metric"><strong>{tickets.data?.length ?? 0} tickets</strong><span>Live account queue</span></div><button className="secondary-button wide" onClick={()=>setShowTicket(true)}>Open support ticket <ChevronRight size={14}/></button></div><div className="advanced-feature-card"><div className="advanced-card-icon coral"><ShieldCheck size={17}/></div><div className="advanced-card-kicker">03 · Real session security</div><h2>Sessions & devices</h2><p>Your device is registered from the authenticated request. Location uses request metadata; it is never hard-coded.</p><button className="secondary-button wide" onClick={()=>sessionMutation.mutate({deviceLabel})}>Register current session <RefreshCw size={14}/></button><div className="session-list">{sessions.data?.map(x=><div key={x.id} className={!x.isCurrent?"revoked":""}><span className="session-dot"/><strong>{x.deviceLabel}</strong><em>{x.ipAddress || "IP unavailable"} · {x.isCurrent?"Active":"Revoked"}</em>{x.isCurrent&&<button className="text-button" onClick={()=>revoke.mutate({id:x.id})}>Revoke</button>}</div>)}</div></div><div className="advanced-feature-card"><div className="advanced-card-icon mint"><Bell size={17}/></div><div className="advanced-card-kicker">04 · Notifications</div><h2>Ticket and report updates</h2><p>Updates are stored against your account and surfaced through the notification centre after admin actions.</p><div className="mini-stat-grid"><span><b>{tickets.data?.filter(t=>t.status==="answered").length ?? 0}</b>Answered</span><span><b>{tickets.data?.filter(t=>t.status==="resolved").length ?? 0}</b>Resolved</span><span><b>{risks.data?.filter(r=>r.status==="ready").length ?? 0}</b>Ready reports</span></div><button className="text-button" onClick={()=>push("Notification centre refreshed")}>Refresh updates <RefreshCw size={14}/></button></div><div className="advanced-feature-card"><div className="advanced-card-icon blue"><FileText size={17}/></div><div className="advanced-card-kicker">05 · Account records</div><h2>My requests</h2><p>Review the actual server records created by this account, including ticket numbers and report status.</p><div className="record-list">{tickets.data?.slice(0,3).map(t=><div key={t.id}><strong>#{t.ticketNumber}</strong><span>{t.subject} · {t.status}</span></div>)}{!tickets.data?.length&&<span className="empty-records">No support tickets yet.</span>}</div></div></div>{showRisk&&<div className="modal-backdrop"><div className="action-modal"><button className="modal-close" onClick={()=>setShowRisk(false)}><X size={16}/></button><div className="eyebrow">Compliance request</div><h2>Request portfolio risk report</h2><p>This request will be stored and sent to the admin compliance queue.</p><label>Report title<input value={riskTitle} onChange={e=>setRiskTitle(e.target.value)}/></label><label>Requested scope<input value={riskFor} onChange={e=>setRiskFor(e.target.value)}/></label><button className="primary-button wide" disabled={riskMutation.isPending} onClick={submitRisk}>{riskMutation.isPending?"Submitting…":"Submit request"} <Check size={14}/></button></div></div>}{showTicket&&<div className="modal-backdrop"><div className="action-modal ticket-modal"><button className="modal-close" onClick={()=>setShowTicket(false)}><X size={16}/></button><div className="eyebrow">Customer support</div><h2>Open a support ticket</h2><p>Your ticket will appear instantly in the admin support queue.</p><label>Subject<input value={subject} onChange={e=>setSubject(e.target.value)} placeholder="Describe the issue"/></label><label>Priority<select value={priority} onChange={e=>setPriority(e.target.value as typeof priority)}><option value="low">Low</option><option value="normal">Normal</option><option value="high">High</option><option value="urgent">Urgent</option></select></label><label>Message<textarea value={body} onChange={e=>setBody(e.target.value)} placeholder="Explain what you need help with" rows={6}/></label><div className="attachment-dropzone" role="group" aria-label="Ticket attachment"><PaperclipIcon/> Attach an allowed file (maximum {uploadPolicy.data?.maxAttachmentMb ?? 25} MB)<input type="file" accept="image/*,.pdf,.txt,.csv,.doc,.docx" onClick={e=>e.stopPropagation()} onChange={e=>setAttachment(e.currentTarget.files?.[0] || null)}/>{attachment&&<strong>{attachment.name}</strong>}</div><button type="button" className="primary-button wide" disabled={ticketSubmitBusy||ticketMutation.isPending||!subject.trim()||!body.trim()} onClick={e=>{e.preventDefault();submitTicket();}}>{ticketSubmitBusy||ticketMutation.isPending?"Submitting ticket…":"Submit ticket"} <SendIcon/></button></div></div>}<div className="test-notice"><ShieldCheck size={15}/><span>Real account/session/ticket persistence is now enabled. Live email delivery, browser push sound and live market data require their own production configuration. Support attachments use application-owned storage under `UPLOADS_DIR`, configured as a private persistent directory on the VPS or cPanel host.</span></div></div>; }
function PaperclipIcon(){return <span aria-hidden="true">Attach</span>} function SendIcon(){return <ArrowUpRight size={14}/>}
function AdminNotificationCenter(){
 const q=trpc.adminOperations.notifications.useQuery(undefined,{refetchInterval:(query)=>visibilityAwareRefetchInterval(5000,query.state.fetchFailureCount)});
 const history=trpc.adminOperations.announcementHistory.useQuery(undefined,{refetchInterval:(query)=>visibilityAwareRefetchInterval(10000,query.state.fetchFailureCount)});
 const customers=trpc.adminOperations.customers.useQuery();
 const visibility=trpc.adminOperations.notificationCategoryVisibility.useQuery();
 const [title,setTitle]=useState("");const [body,setBody]=useState("");const [href,setHref]=useState("");
 const [category,setCategory]=useState<"announcement"|"promotion"|"platform_update">("announcement");
 const [priority,setPriority]=useState<"low"|"normal"|"high"|"urgent">("normal");
 const [targetUser,setTargetUser]=useState("all");const [scheduledAt,setScheduledAt]=useState("");const [expiresAt,setExpiresAt]=useState("");const [message,setMessage]=useState("");const [pendingEventKey,setPendingEventKey]=useState<string|null>(null);
 const publish=trpc.adminOperations.publishAnnouncement.useMutation({onSuccess:async(result)=>{const total=result.totalRecipientCount??result.recipientCount;if(result.status==="scheduled"){setMessage(`Scheduled for ${scheduledAt?new Date(scheduledAt).toLocaleString():"the configured time"}; ${total} customer account(s) are queued.`);}else if(result.status==="expired"){setMessage("This campaign has expired and was not delivered.");}else if(result.failedCount>0){setMessage(`Delivered to ${result.recipientCount} of ${total} customer account${total===1?"":"s"}; ${result.failedCount} failed. Submit again without changing this draft to retry safely.`);}else{setMessage(`Published to ${result.recipientCount} customer account${result.recipientCount===1?"":"s"}.`);setTitle("");setBody("");setHref("");setTargetUser("all");setPendingEventKey(null);}if(result.status==="scheduled"||(result.status==="published"&&result.failedCount===0)){setTitle("");setBody("");setHref("");setTargetUser("all");setScheduledAt("");setExpiresAt("");setPendingEventKey(null);}await Promise.all([q.refetch(),history.refetch()])},onError:e=>setMessage(e.message)});
 const retryCampaign=trpc.adminOperations.retryAnnouncement.useMutation({onSuccess:async(result)=>{setMessage(result.failedCount?`${result.failedCount} delivery attempt(s) remain failed.`:`Campaign delivery retry finished with ${result.recipientCount} delivered.`);await history.refetch()},onError:e=>setMessage(e.message)});
 const withdrawCampaign=trpc.adminOperations.withdrawAnnouncement.useMutation({onSuccess:async(result)=>{setMessage(result.changed?"Campaign withdrawn. Its notices are hidden from customer inboxes and unread counts; delivered records remain in the audit history.":`Campaign is already ${result.status}.`);await history.refetch()},onError:e=>setMessage(e.message)});
 const mark=trpc.adminOperations.markNotificationsRead.useMutation({onSuccess:()=>q.refetch(),onError:e=>setMessage(e.message)});
 const saveVisibility=trpc.adminOperations.updateNotificationCategoryVisibility.useMutation({onSuccess:()=>visibility.refetch(),onError:e=>setMessage(e.message)});
 const submit=(event:React.FormEvent)=>{event.preventDefault();setMessage("");const eventKey=pendingEventKey||(typeof crypto!=="undefined"&&"randomUUID" in crypto?crypto.randomUUID():`broadcast-${Date.now()}-${Math.random().toString(36).slice(2)}`);setPendingEventKey(eventKey);publish.mutate({title,body,eventKey,category,priority,href:href.trim()||undefined,targetUserId:targetUser==="all"?undefined:Number(targetUser),scheduledAt:scheduledAt?new Date(scheduledAt).toISOString():undefined,expiresAt:expiresAt?new Date(expiresAt).toISOString():undefined})};
 const unread=(q.data||[]).filter((item:any)=>!item.readAt).length;
 const categoryLabels:Record<string,string>={account:"Account",transaction:"Transaction",deposit:"Deposit",withdrawal:"Withdrawal",ledger_credit:"Balance credit",ledger_debit:"Balance debit",trading:"Trading",trading_reward:"Trading reward",mining:"Mining",mining_reward:"Mining reward",support:"Ticket",announcement:"Announcement",promotion:"Promotion",platform_update:"Update",security:"Security"};
 const categories=Object.keys(categoryLabels) as Array<keyof typeof categoryLabels>;
 return <div className="arb-page portal-page admin-notification-center">
  <div className="portal-page-top"><div><div className="eyebrow">Communications · audience publishing</div><h1>Announcements & notifications</h1><p>Publish to one customer or everyone. Delivery is recorded per customer; publishing never creates a financial ledger event.</p></div><span className="admin-live-chip"><span className="pulse"/> Admin controlled</span></div>
  <form className="settings-card admin-announcement-form" onSubmit={submit}><div className="eyebrow">Central customer communication form</div><h2>Compose message</h2>
   <label>Notification category<select value={category} onChange={e=>{setPendingEventKey(null);setCategory(e.target.value as typeof category)}}><option value="announcement">Announcement</option><option value="platform_update">Update / upgrade</option><option value="promotion">Promotion</option></select></label>
   <label>Recipient<select value={targetUser} onChange={e=>{setPendingEventKey(null);setTargetUser(e.target.value)}}><option value="all">All customers</option>{(customers.data||[]).filter((customer:any)=>customer.role!=="admin").map((customer:any)=><option value={String(customer.id)} key={customer.id}>{customer.name||customer.email} · {customer.email}</option>)}</select></label>
   <label>Subject<input value={title} onChange={e=>{setPendingEventKey(null);setTitle(e.target.value)}} minLength={3} maxLength={200} required placeholder="A clear, customer-facing subject"/></label>
   <label>Message<textarea value={body} onChange={e=>{setPendingEventKey(null);setBody(e.target.value)}} maxLength={10000} required rows={5} placeholder="Explain what the selected customer(s) need to know…"/></label>
   <div className="form-two"><label>Priority<select value={priority} onChange={e=>{setPendingEventKey(null);setPriority(e.target.value as typeof priority)}}><option value="low">Low</option><option value="normal">Normal</option><option value="high">High</option><option value="urgent">Urgent</option></select></label><label>Optional internal link<input value={href} onChange={e=>{setPendingEventKey(null);setHref(e.target.value)}} maxLength={512} placeholder="/customer"/></label></div>
    <div className="form-two"><label>Schedule publish (your local time, optional)<input type="datetime-local" value={scheduledAt} onChange={e=>{setPendingEventKey(null);setScheduledAt(e.target.value)}} /></label><label>Expire after (your local time, optional)<input type="datetime-local" value={expiresAt} min={scheduledAt||undefined} onChange={e=>{setPendingEventKey(null);setExpiresAt(e.target.value)}} /></label></div>
   <div className="announcement-form-footer"><small>{targetUser==="all"?"This message will be delivered to every active customer.":"This message will be delivered only to the selected customer."} The subject appears with the selected category badge. This sends a notice only and never changes a wallet or ledger.</small><button className="portal-action" type="submit" disabled={publish.isPending||customers.isLoading}>{publish.isPending?"Publishing…":targetUser==="all"?"Publish to all customers":"Send to selected customer"}</button></div>{message&&<p role="status" className="form-feedback">{message}</p>}
  </form>
  <section className="settings-card">
   <div className="portal-page-top"><div><div className="eyebrow">Campaign delivery ledger</div><h2>Announcement delivery report</h2><p>Counts are based on persisted per-recipient delivery records. Scheduled messages publish automatically; expired and withdrawn campaigns are hidden from customer inboxes and unread counts.</p></div><button className="secondary-button" onClick={()=>void history.refetch()} disabled={history.isFetching}>Refresh report</button></div>
   {(history.data||[]).map((campaign:any)=>{const delivery=campaign.delivery||{};return <article className="admin-notification-row" key={campaign.id}><div><span className="notification-category-badge">{categoryLabels[campaign.category]||campaign.category}</span><strong>{campaign.title}</strong><p>{campaign.body}</p><small>Created {new Date(campaign.createdAt).toLocaleString()} · {campaign.status} · {campaign.priority} priority {campaign.scheduledAt&&`· Scheduled ${new Date(campaign.scheduledAt).toLocaleString()}`} {campaign.expiresAt&&`· Expires ${new Date(campaign.expiresAt).toLocaleString()}`}</small><small>{delivery.delivered||0} delivered · {delivery.read||0} read · {delivery.failed||0} failed · {delivery.pending||0} pending · {delivery.expired||0} expired · {delivery.withdrawn||0} withdrawn of {delivery.total||0} recipients</small></div>{(delivery.failed>0||delivery.pending>0)&&campaign.status==="published"&&<button type="button" className="secondary-button" disabled={retryCampaign.isPending||withdrawCampaign.isPending} onClick={()=>retryCampaign.mutate({campaignId:campaign.id})}>{retryCampaign.isPending?"Retrying…":"Retry failed deliveries"}</button>}{["draft","scheduled","published","failed"].includes(campaign.status)&&<button type="button" className="secondary-button" disabled={withdrawCampaign.isPending||retryCampaign.isPending} onClick={()=>{if(window.confirm("Withdraw this campaign? Customer inboxes and unread counts will hide its notices; delivered and read audit records will be retained."))withdrawCampaign.mutate({campaignId:campaign.id})}}>{withdrawCampaign.isPending?"Withdrawing…":"Withdraw campaign"}</button>}</article>})}
   {history.isLoading&&<p>Loading persisted campaign history…</p>}{history.isError&&<p role="alert">Campaign delivery history could not be loaded. Refresh to retry.</p>}{!history.isLoading&&!history.isError&&!(history.data||[]).length&&<div className="empty-state"><Bell size={20}/><strong>No announcement campaigns yet.</strong><span>Published communications will appear here with recipient-level delivery counts.</span></div>}
  </section>
  <section className="settings-card notification-category-controls"><div className="eyebrow">Customer notification policy</div><h2>Notification bell categories</h2><p>Disable a category to hide it from the customer notification bell. The underlying transaction, reward, ticket or account process remains unchanged. Existing records are retained and can reappear if the category is enabled again.</p><div className="notification-category-grid">{categories.map(key=>{const enabled=(visibility.data as Record<string,boolean>|undefined)?.[String(key)]!==false;return <label className="notification-category-toggle" key={key}><span><strong>{categoryLabels[key]}</strong><small>{enabled?"Visible in customer bell":"Hidden from customer bell"}</small></span><input type="checkbox" checked={enabled} disabled={!visibility.data||saveVisibility.isPending} onChange={e=>saveVisibility.mutate({...visibility.data,[key]:e.target.checked} as any)}/></label>})}</div>{visibility.isLoading&&<p>Loading saved notification policy…</p>}{saveVisibility.isPending&&<p role="status">Saving notification policy…</p>}</section>
  <section className="settings-card"><div className="portal-page-top"><div><div className="eyebrow">Operations inbox</div><h2>Recent notification activity</h2><p>{unread} unread administrative notifications · refreshes automatically</p></div><button className="portal-action" onClick={()=>mark.mutate({})} disabled={!unread||mark.isPending}>Mark all read</button></div>
   {(q.data||[]).slice(0,60).map((item:any)=><article className={`admin-notification-row ${item.readAt?"read":"unread"}`} key={item.id}><div><span className="notification-category-badge">{categoryLabels[item.category]||"Notification"}</span><strong>{item.title}</strong><p>{item.body}</p><small>{new Date(item.createdAt).toLocaleString()} · {item.priority||"normal"} priority</small></div>{!item.readAt&&<button className="secondary-button" onClick={()=>mark.mutate({id:item.id})}>Mark read</button>}</article>)}
   {q.isLoading&&<p>Loading notification activity…</p>}{q.isError&&<p role="alert">Could not load notification activity. Retry by refreshing the page.</p>}{!q.isLoading&&!(q.data||[]).length&&<div className="empty-state"><Bell size={20}/><strong>No operational notifications yet.</strong><span>New ticket activity and account events will appear here.</span></div>}
  </section>
 </div>;
}


function AdminAdvanced(){ const adminTickets=trpc.adminOperations.tickets.useQuery(undefined,{refetchInterval:(query)=>visibilityAwareRefetchInterval(5000,query.state.fetchFailureCount)}); const [alerts,setAlerts]=useState(true); const [schedules,setSchedules]=useState(true); const [risk,setRisk]=useState(true); const [queue,setQueue]=useState(true); const [sessions,setSessions]=useState(true); return <div className="arb-page portal-page advanced-page"><div className="portal-page-top"><div><div className="eyebrow">Advanced governance</div><h1>Control extensions</h1><p>Five admin modules govern the corresponding customer power tools with auditable, reversible policy controls.</p></div><span className="admin-live-chip"><span className="pulse"/> Linked to customer portal</span></div><div className="admin-advanced-grid"><div className="admin-advanced-card"><div className="advanced-card-icon mint"><Bell size={17}/></div><div><div className="advanced-card-kicker">01 · Customer alerts</div><h2>Alert governance</h2><p>Set whether watchlists, spread thresholds and browser notification delivery are available.</p></div><div className="admin-control-line"><span>Watchlists & smart alerts</span><button className={`toggle-switch ${alerts?"on":""}`} onClick={()=>setAlerts(!alerts)}>{alerts?<ToggleRight size={28}/>:<ToggleLeft size={28}/>}</button></div><div className="control-summary"><span>Default threshold</span><strong>0.50% net spread</strong></div><button className="text-button" onClick={()=>alert("Alert policy editor opened. Provider configuration is required before activation.")}>Configure thresholds <Settings2 size={14}/></button></div><div className="admin-advanced-card"><div className="advanced-card-icon blue"><RefreshCw size={17}/></div><div><div className="advanced-card-kicker">02 · Scheduled activity</div><h2>Allocation policy</h2><p>Govern recurring allocation eligibility by package, country rule, balance and daily limits.</p></div><div className="admin-control-line"><span>Customer recurring rules</span><button className={`toggle-switch ${schedules?"on":""}`} onClick={()=>setSchedules(!schedules)}>{schedules?<ToggleRight size={28}/>:<ToggleLeft size={28}/>}</button></div><div className="control-summary"><span>Maximum per schedule</span><strong>$2,500 · Pro tier</strong></div><button className="text-button" onClick={()=>alert("Allocation policy editor opened. Provider configuration is required before activation.")}>Manage schedules <Settings2 size={14}/></button></div><div className="admin-advanced-card"><div className="advanced-card-icon violet"><BarChart3 size={17}/></div><div><div className="advanced-card-kicker">03 · Risk controls</div><h2>Risk rules engine</h2><p>Apply concentration, drawdown and volatility rules before an opportunity can be reserved.</p></div><div className="admin-control-line"><span>Pre-trade risk checks</span><button className={`toggle-switch ${risk?"on":""}`} onClick={()=>setRisk(!risk)}>{risk?<ToggleRight size={28}/>:<ToggleLeft size={28}/>}</button></div><div className="control-summary"><span>Current policy</span><strong>Moderate · 42/100 ceiling</strong></div><button className="text-button" onClick={()=>alert("Risk rule builder opened. Provider configuration is required before activation.")}>Open rule builder <SlidersHorizontal size={14}/></button></div><div className="admin-advanced-card"><div className="advanced-card-icon amber"><CircleHelp size={17}/></div><div><div className="advanced-card-kicker">04 · Service operations</div><h2>Support queue</h2><p>Route customer cases by priority, assign an operator and monitor response-time targets.</p></div><div className="admin-control-line"><span>Customer case centre</span><button className={`toggle-switch ${queue?"on":""}`} onClick={()=>setQueue(!queue)}>{queue?<ToggleRight size={28}/>:<ToggleLeft size={28}/>}</button></div><div className="control-summary"><span>Open cases</span><strong>{adminTickets.data?.length ?? 0} · {adminTickets.data?.filter(t=>t.priority==="urgent"||t.priority==="high").length ?? 0} priority</strong></div><button className="text-button" onClick={()=>adminTickets.refetch()}>Open queue <Users size={14}/></button></div><div className="admin-advanced-card"><div className="advanced-card-icon coral"><ShieldCheck size={17}/></div><div><div className="advanced-card-kicker">05 · Security operations</div><h2>Session monitor</h2><p>Review customer sessions, revoke devices and require step-up authentication for sensitive actions.</p></div><div className="admin-control-line"><span>Customer session controls</span><button className={`toggle-switch ${sessions?"on":""}`} onClick={()=>setSessions(!sessions)}>{sessions?<ToggleRight size={28}/>:<ToggleLeft size={28}/>}</button></div><div className="control-summary"><span>Active sessions</span><strong>184 · 2 flagged</strong></div><button className="text-button" onClick={()=>alert("Session monitor opened. Provider configuration is required before activation.")}>Review sessions <KeyRound size={14}/></button></div></div><div className="test-notice"><ShieldCheck size={15}/><span>Production design: each policy change should require role checks, reason codes, immutable audit events and dual approval for high-impact actions.</span></div></div>; }

function SessionGate({title,subtitle}:{title:string;subtitle:string}) { return <div className="auth-shell arb-page"><div className="auth-card"><div className="auth-kicker"><span className="pulse"/> Loading customer session</div><h1>{title}</h1><p className="auth-subtitle">{subtitle}</p></div></div>; }
function CustomerPortal() { const auth=trpc.auth.me.useQuery(undefined,{retry:2,retryDelay:(attempt)=>Math.min(1500*2**attempt,5000),refetchOnWindowFocus:false,refetchInterval:(query)=>(query.state.status==="error"?4000:false)}); if(auth.isLoading)return <SessionGate title="Opening your workspace" subtitle="Checking your secure Arbitrade customer session."/>; if(auth.isError&&!auth.data)return <SessionGate title="Reconnecting to your session" subtitle="We couldn't reach the server. You are still signed in — retrying automatically."/>; if(!auth.data)return <CustomerAuth onAuthenticated={()=>auth.refetch()}/>; return <CustomerWorkspace user={auth.data}/>; }
function CustomerYieldStrategies({push}:{push:(message:string)=>void}) {
  const dashboard=trpc.customer.stakeEarn.dashboard.useQuery(undefined,{refetchInterval:(query)=>visibilityAwareRefetchInterval(CUSTOMER_BALANCE_POLL_INTERVAL_MS,query.state.fetchFailureCount)});
  const [category,setCategory]=useState("ALL"); const [risk,setRisk]=useState("ALL"); const [selected,setSelected]=useState<any|null>(null); const [selectedPosition,setSelectedPosition]=useState<any|null>(null); const [amount,setAmount]=useState(0); const [compare,setCompare]=useState<number[]>([]); const [message,setMessage]=useState(""); const [showProjection,setShowProjection]=useState(false);
  const [compoundChoice,setCompoundChoice]=useState(false); const [maturityChoice,setMaturityChoice]=useState<"SETTLE"|"ROLLOVER">("SETTLE"); const [referralCode,setReferralCode]=useState("");
  const [topUpAmount,setTopUpAmount]=useState(0); const [goalLabel,setGoalLabel]=useState(""); const [goalTarget,setGoalTarget]=useState(0); const [goalProductId,setGoalProductId]=useState(0);
  const allocate=trpc.customer.stakeEarn.allocate.useMutation({onSuccess:()=>{dashboard.refetch();setSelected(null);setAmount(0);setReferralCode("");push("Stake allocation confirmed through your trading account")},onError:e=>setMessage(e.message)});
  const cancel=trpc.customer.stakeEarn.cancel.useMutation({onSuccess:(data:any)=>{dashboard.refetch();setSelectedPosition(null);push(Number(data?.penaltyMinor||0)>0?`Position cancelled · ${Number(data.penaltyMinor)} minor units withheld as an early-exit penalty`:"Position cancelled and principal released to your trading account")},onError:e=>setMessage(e.message)});
  const topUp=trpc.customer.stakeEarn.topUp.useMutation({onSuccess:(data:any)=>{dashboard.refetch();setSelectedPosition(null);setTopUpAmount(0);push(`Position topped up · ${Number(data?.addedMinor||0)} minor units added and the whole position re-rated`)},onError:e=>setMessage(e.message)});
  const saveMaturity=trpc.customer.stakeEarn.setMaturityAction.useMutation({onSuccess:()=>{dashboard.refetch();push("Maturity action updated — your choice applies automatically at maturity")},onError:e=>setMessage(e.message)});
  const addGoal=trpc.customer.stakeEarn.createGoal.useMutation({onSuccess:()=>{dashboard.refetch();setGoalLabel("");setGoalTarget(0);push("Savings goal created")},onError:e=>setMessage(e.message)});
  const removeGoal=trpc.customer.stakeEarn.deleteGoal.useMutation({onSuccess:()=>{dashboard.refetch();push("Savings goal archived")},onError:e=>setMessage(e.message)});
  const joinWait=trpc.customer.stakeEarn.joinWaitlist.useMutation({onSuccess:()=>{dashboard.refetch();push("You joined the waitlist — you will be notified when this product reopens")},onError:e=>setMessage(e.message)});
  const leaveWait=trpc.customer.stakeEarn.leaveWaitlist.useMutation({onSuccess:()=>{dashboard.refetch();push("You left the waitlist")},onError:e=>setMessage(e.message)});
  const products=(dashboard.data?.products||[]).filter((p:any)=>(category==="ALL"||p.category===category)&&(risk==="ALL"||p.riskLevel===risk));
  const usd=dashboard.data?.balances?.find((b:any)=>b.currency==="USD"); const available=Number(usd?.availableMinor||0); const selectedScale=selected?.asset==="BTC"||selected?.asset==="ETH"?8:2; const display=(minor:number,asset="USD")=>{const scale=asset==="BTC"||asset==="ETH"?8:2;return `${asset==="USD"?"$":asset+" "}${(Number(minor||0)/10**scale).toLocaleString(undefined,{minimumFractionDigits:2,maximumFractionDigits:Math.min(8,scale)})}`};
  const settings=((dashboard.data as any)?.settings||{}) as any;
  const deskEnabled=(dashboard.data as any)?.deskEnabled!==false;
  const announcement=String(settings.announcement||"").trim();
  const earlyExitPenaltyBps=Number(settings.earlyExitPenaltyBps||0);
  const gracePeriodDays=Number(settings.gracePeriodDays||0);
  const deskMin=Number(settings.minAllocationMinor||0);
  const effectiveMinFor=(p:any)=>Math.max(Number(p?.minMinor||0),deskMin);
  const goals=(dashboard.data?.goals||[]) as any[]; const achievements=(dashboard.data?.achievements||[]) as any[]; const waitlist=(dashboard.data?.waitlist||[]) as any[]; const comingSoon=(dashboard.data?.comingSoon||[]) as any[]; const referrals=(dashboard.data?.referrals||{}) as any;
  const goalsEnabled=settings.goalsEnabled!==false; const achievementsEnabled=settings.achievementsEnabled!==false; const topUpEnabled=settings.topUpEnabled!==false; const referralEnabled=Boolean(referrals.programEnabled); const referralCommissionBps=Number(referrals.commissionBps||0);
  const openAllocate=(p:any)=>{if(!deskEnabled){setMessage("Stake & Earn is temporarily paused by the administrator");return}const min=effectiveMinFor(p);setSelected(p);setAmount(min);setCompoundChoice(Boolean(settings.defaultCompounding)&&Boolean(p.supportsCompounding));setMaturityChoice(String(settings.maturityDefaultAction||"SETTLE")==="ROLLOVER"?"ROLLOVER":"SETTLE");setReferralCode("");setMessage("")};
  const submit=()=>{if(!selected)return; if(!deskEnabled){setMessage("Stake & Earn is temporarily paused by the administrator");return} const min=effectiveMinFor(selected); if(amount<min||amount>selected.maxMinor){setMessage("Amount is outside this product's configured limits");return} if(amount>available){setMessage("Insufficient available wallet balance");return} allocate.mutate({productId:selected.id,amountMinor:Math.round(amount),idempotencyKey:`${crypto.randomUUID()}`,compounding:compoundChoice&&Boolean(selected.supportsCompounding),maturityAction:maturityChoice,referralCode:referralEnabled&&referralCode.trim()?referralCode.trim():undefined})};
  const notOnWaitlist=(productId:number)=>!waitlist.some((w:any)=>Number(w.productId)===productId);
  const availableFor=(asset:string)=>Number((dashboard.data?.balances||[]).find((b:any)=>b.currency===asset)?.availableMinor||0);
  const toggleCompare=(id:number)=>setCompare(x=>x.includes(id)?x.filter(v=>v!==id):x.length<3?[...x,id]:x);
  const compareRows=(dashboard.data?.products||[]).filter((p:any)=>compare.includes(p.id));
  const projection=trpc.customer.stakeEarn.project.useQuery({amountMinor:Math.max(1,Math.round(amount||selected?.minMinor||10000)),annualRateBps:Number(selected?.annualRateBps||620),durationDays:Number(selected?.durationDays||30),compounding:Boolean(selected?.supportsCompounding)},{enabled:showProjection});
  const distribution=(dashboard.data?.positions||[]).filter((p:any)=>!["COMPLETED","CANCELLED"].includes(p.status)).reduce((m:any,p:any)=>{m[p.category]=(m[p.category]||0)+Number(p.principalMinor);return m},{});
  return <div className="arb-page portal-page yield-page">
    <div className="portal-page-top"><div><div className="eyebrow">Exchange-settled wealth workspace</div><h1>Stake & Earn</h1><p>Allocate from your existing wallet, follow live trading activity, and review reward targets without changing your balance.</p></div><span className="admin-live-chip"><span className="pulse"/> Live markets · server authoritative</span></div>
    <div className="opportunity-safety-banner"><ShieldCheck size={16}/><span>Rewards are generated directly from each trading earnings. Every allocation, reward, release or cancellation is recorded transparently as issued. Returns reflect actual trading , Investment , bidding performance.</span></div>
    {announcement&&<div className="opportunity-safety-banner"><Bell size={16}/><span>{announcement}</span></div>}
    {!deskEnabled&&<div className="auth-error"><CircleHelp size={16}/>Stake & Earn is temporarily paused by the administrator. New allocations are disabled; existing positions continue to accrue and settle normally.</div>}
    <div className="customer-metric-grid"><div><span>Available to allocate</span><strong>{display(available)}</strong><b>Existing wallet balance</b></div><div><span>Currently allocated</span><strong>{display(dashboard.data?.summary.allocatedMinor||0)}</strong><b>{dashboard.data?.summary.activePositions||0} active positions</b></div><div><span>Rewards earned</span><strong>{display(dashboard.data?.summary.rewardsMinor||0)}</strong><b>Posted trading rewards</b></div><div><span>Completed positions</span><strong>{dashboard.data?.summary.completedPositions||0}</strong><b>Settled through exchanges</b></div></div>
    <div className="settings-tabs"><button className={category==="ALL"?"active":""} onClick={()=>setCategory("ALL")}>All</button>{[["CORE_STAKING","Core Staking"],["LIQUIDITY","Liquidity"],["LENDING","Lending"],["RESTAKING","Restaking"],["YIELD","Yield"],["RWA","RWA"]].map(([id,label])=><button key={id} className={category===id?"active":""} onClick={()=>setCategory(id)}>{label}</button>)}<select value={risk} onChange={e=>setRisk(e.target.value)}><option value="ALL">All risk levels</option><option value="LOW">Low risk</option><option value="MODERATE">Moderate</option><option value="ELEVATED">Elevated</option><option value="HIGH">High</option></select></div>
    <div className="yield-strategy-grid">{dashboard.isLoading?[1,2,3].map(i=><div className="yield-strategy-card" key={i}><div className="empty-state">Loading configured product…</div></div>):products.map((x:any)=><article className={`yield-strategy-card ${x.category.toLowerCase()}${x.featured?" featured":""}`} key={x.id}><div className="yield-card-icon"><Sparkles size={19}/></div><div className="yield-card-tag">{x.featured?"★ FEATURED · ":""}{x.category.replace("_"," ")} · {x.soldOut?"SOLD OUT":x.status}{x.supportsCompounding?" · COMPOUNDING":""}</div><h2>{x.name}</h2><p>Configured {x.asset} strategy with server-side limits, reward schedule, risk label, and maturity controls.</p><div className="yield-card-metrics"><div><span>Target rate</span><strong>{((x.effectiveRateBps??x.annualRateBps)/100).toFixed(2)}% APY</strong>{Number(x.effectiveRateBps||x.annualRateBps)!==Number(x.annualRateBps)&&<b>base {(x.annualRateBps/100).toFixed(2)}% + boost</b>}</div><div><span>Duration</span><b>{x.durationDays} days</b></div><div><span>Minimum / maximum</span><b>{display(effectiveMinFor(x),x.asset)} – {display(x.maxMinor,x.asset)}</b></div><div><span>Rewards / lock</span><b>{x.rewardFrequency} · {x.lockDays}d</b></div><div><span>Risk</span><b>{x.riskLevel}</b></div>{Number(x.capacityMinor||0)>0&&<div><span>Capacity remaining</span><b>{x.soldOut?"Fully subscribed":display(Number(x.remainingMinor||0),x.asset)}</b></div>}</div><div className="yield-card-actions"><button className="primary-button" disabled={!deskEnabled||x.soldOut} onClick={()=>openAllocate(x)}>{x.soldOut?"Sold out":"Review allocation"} <ArrowUpRight size={14}/></button><button className={`secondary-button ${compare.includes(x.id)?"selected":""}`} onClick={()=>toggleCompare(x.id)}>{compare.includes(x.id)?"Compared":"Compare"}</button>{x.soldOut&&(notOnWaitlist(x.id)?<button className="secondary-button" disabled={joinWait.isPending} onClick={()=>joinWait.mutate({productId:x.id})}>Join waitlist</button>:<button className="secondary-button" disabled={leaveWait.isPending} onClick={()=>leaveWait.mutate({productId:x.id})}>On waitlist · leave</button>)}</div></article>)}</div>
    <div className="customer-columns"><div className="customer-panel"><div className="customer-panel-head"><div><div className="eyebrow">Actual wallet positions</div><h2>Active positions</h2></div><span>{dashboard.data?.positions?.length||0} total</span></div>{(dashboard.data?.positions||[]).map((p:any)=><button className="customer-opportunity" key={p.id} onClick={()=>setSelectedPosition(p)}><div className="customer-coin"><Lock size={14}/></div><div><strong>{p.positionCode} · {p.productName}</strong><span>{display(p.principalMinor,p.asset)} allocated · matures {new Date(p.maturityAt).toLocaleDateString()}</span></div><b>{display(p.rewardMinor,p.asset)} reward</b><em>{p.status}</em><ChevronRight size={15}/></button>)}{!dashboard.data?.positions?.length&&<div className="empty-state"><Sparkles size={20}/><strong>No Stake & Earn positions yet.</strong><span>Choose a configured product above to allocate from your wallet.</span></div>}</div><div className="customer-panel"><div className="eyebrow">Allocation distribution</div><h2>Where your stake is allocated</h2>{Object.entries(distribution).length?Object.entries(distribution).map(([key,value])=>{const total=Number(dashboard.data?.summary.allocatedMinor||1);const pct=Math.round(Number(value)/total*100);return <div className="allocation-row" key={key}><div className="allocation-dot mint"/><div className="allocation-label"><strong>{key.replace("_"," ")}</strong><span>{display(Number(value))}</span></div><div className="allocation-bar"><i className="mint" style={{width:`${pct}%`}}/></div><b>{pct}%</b></div>}):<div className="empty-state">Distribution appears after your first allocation.</div>}<button className="secondary-button wide" onClick={()=>setShowProjection(!showProjection)}><Calculator size={14}/> {showProjection?"Hide":"Open"} what-if analysis</button></div></div>
    {goalsEnabled&&<div className="customer-columns"><div className="customer-panel"><div className="customer-panel-head"><div><div className="eyebrow">Plan your target</div><h2>Savings goals</h2></div><span>{goals.length} active</span></div>{goals.map((g:any)=>{const pct=Math.min(100,Math.round(Number(g.progressMinor)/Math.max(1,Number(g.targetMinor))*100));return <div className="allocation-row" key={g.id}><div className="allocation-dot mint"/><div className="allocation-label"><strong>{g.label}</strong><span>{display(Number(g.progressMinor),g.asset)} of {display(Number(g.targetMinor),g.asset)}{g.status==="ACHIEVED"?" · reached":""}</span></div><div className="allocation-bar"><i className="mint" style={{width:`${pct}%`}}/></div><b>{pct}%</b><button className="text-button" disabled={removeGoal.isPending} onClick={()=>removeGoal.mutate({goalId:g.id})}>Archive</button></div>})}{!goals.length&&<div className="empty-state"><Sparkles size={18}/><strong>No savings goals yet.</strong><span>Set a product target and progress updates as you allocate.</span></div>}<div className="form-two"><label>Goal name<input type="text" maxLength={120} value={goalLabel} placeholder="e.g. Emergency fund" onChange={e=>setGoalLabel(e.target.value)}/></label><label>Target (minor units)<input type="number" min="1" value={goalTarget||""} onChange={e=>setGoalTarget(Number(e.target.value)||0)}/></label></div><div className="form-two"><label>Product<select value={goalProductId||""} onChange={e=>setGoalProductId(Number(e.target.value)||0)}><option value="">Choose product</option>{(dashboard.data?.products||[]).map((p:any)=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label><div className="modal-actions"><button className="primary-button" disabled={addGoal.isPending||goalLabel.trim().length<2||!goalTarget||!goalProductId} onClick={()=>addGoal.mutate({label:goalLabel.trim(),targetMinor:Math.round(goalTarget),productId:goalProductId})}>{addGoal.isPending?"Creating…":"Create goal"} <Check size={14}/></button></div></div></div><div className="customer-panel"><div className="customer-panel-head"><div><div className="eyebrow">Milestones</div><h2>Achievements</h2></div><span>{achievements.length} unlocked</span></div>{achievementsEnabled?(achievements.length?<div className="settings-tabs">{achievements.map((a:any)=><button key={a.code} className="active" title={a.detail}>{a.label}</button>)}</div>:<div className="empty-state"><Sparkles size={18}/><strong>No badges yet.</strong><span>Open your first position to start unlocking achievements.</span></div>):<div className="empty-state">Achievements are disabled by the administrator.</div>}{referralEnabled&&<div style={{marginTop:16}}><div className="eyebrow">Referral programme</div><h2>Invite & earn{referralCommissionBps>0?` ${(referralCommissionBps/100).toFixed(2)}%`:""}</h2><div className="case-box"><div><strong>Your code</strong><span>{referrals.code||"—"}</span></div><div><strong>Referred positions</strong><span>{referrals.count||0} · {display(Number(referrals.commissionMinor||0))} earned</span></div></div><button className="secondary-button wide" onClick={()=>{const code=String(referrals.code||"");void (navigator.clipboard?navigator.clipboard.writeText(code).then(()=>push("Referral code copied")).catch(()=>push(code)):push(code))}}>Copy referral code <Check size={14}/></button><div className="modal-footnote"><ShieldCheck size={14}/> Commission is credited to your wallet automatically whenever a referred customer opens a position.</div></div>}</div></div>}
    {(waitlist.length>0||comingSoon.length>0)&&<div className="customer-panel"><div className="customer-panel-head"><div><div className="eyebrow">Reopening soon</div><h2>Waitlist & upcoming products</h2></div><span>{waitlist.length} waitlisted</span></div>{comingSoon.map((x:any)=><div className="customer-opportunity" key={x.id}><div className="customer-coin"><Clock size={14}/></div><div><strong>{x.name}</strong><span>{x.category.replace("_"," ")} · {x.durationDays} days · {(x.annualRateBps/100).toFixed(2)}% APY{x.soldOut?" · at capacity":""}</span></div>{notOnWaitlist(x.id)?<button className="secondary-button" disabled={joinWait.isPending} onClick={()=>joinWait.mutate({productId:x.id})}>Join waitlist</button>:<button className="secondary-button" disabled={leaveWait.isPending} onClick={()=>leaveWait.mutate({productId:x.id})}>Leave waitlist</button>}</div>)}{waitlist.map((w:any)=><div className="customer-opportunity" key={`wl-${w.id}`}><div className="customer-coin"><Check size={14}/></div><div><strong>{w.productName}</strong><span>{w.category.replace("_"," ")} · you are on the waitlist</span></div><button className="secondary-button" disabled={leaveWait.isPending} onClick={()=>leaveWait.mutate({productId:w.productId})}>Leave</button></div>)}<div className="test-notice"><ShieldCheck size={14}/> Joining a waitlist records your interest only — no funds are held or debited.</div></div>}
    {compareRows.length>1&&<div className="customer-panel comparison-panel"><div className="customer-panel-head"><div><div className="eyebrow">Decision support</div><h2>Compare products</h2></div><button className="text-button" onClick={()=>setCompare([])}>Clear</button></div><div className="insight-table"><div className="insight-head"><span>Metric</span>{compareRows.map((p:any)=><span key={p.id}>{p.name}</span>)}</div>{[["Rate",(p:any)=>(p.annualRateBps/100).toFixed(2)+"% APY"],["Duration",(p:any)=>p.durationDays+" days"],["Minimum",(p:any)=>display(p.minMinor,p.asset)],["Frequency",(p:any)=>p.rewardFrequency],["Risk",(p:any)=>p.riskLevel]].map(([label,fn])=><div className="insight-row" key={label as string}><strong>{label as string}</strong>{compareRows.map((p:any)=><span key={p.id}>{(fn as (p:any)=>string)(p)}</span>)}</div>)}</div><div className="test-notice"><ShieldCheck size={14}/> Indicative figures only; comparison never creates trade entries.</div></div>}
    {showProjection&&<div className="customer-panel"><div className="customer-panel-head"><div><div className="eyebrow">Analytical only</div><h2>What-if target</h2></div><span>No wallet impact</span></div><div className="form-two"><label>Amount (minor units)<input type="number" min="1" value={amount||10000} onChange={e=>setAmount(Number(e.target.value)||0)}/></label><label>Product rate<select value={selected?.id||""} onChange={e=>setSelected((dashboard.data?.products||[]).find((p:any)=>p.id===Number(e.target.value))||null)}><option value="">Choose product</option>{(dashboard.data?.products||[]).map((p:any)=><option key={p.id} value={p.id}>{p.name} · {(p.annualRateBps/100).toFixed(2)}%</option>)}</select></label></div>{projection.data&&<div className="customer-metric-grid"><div><span>Target reward</span><strong>{display(projection.data.projectedRewardMinor)}</strong></div><div><span>Target ending value</span><strong>{display(projection.data.projectedEndingMinor)}</strong></div><div><span>Indicative fees</span><strong>{display(projection.data.estimatedFeesMinor)}</strong></div></div>}<div className="test-notice"><ShieldCheck size={14}/> Target results are indicative figures and do not alter the wallet, position, or trading records.</div></div>}
    {selected&&<div className="modal-backdrop" onMouseDown={()=>setSelected(null)}><div className="op-modal" onMouseDown={e=>e.stopPropagation()}><button className="modal-close" onClick={()=>setSelected(null)}><X size={18}/></button><div className="modal-kicker"><span className="pulse"/> CONFIRM EXCHANGE-SETTLED ALLOCATION</div><h2>{selected.name}</h2><p>{selected.durationDays}-day term · {selected.rewardFrequency.toLowerCase()} reward schedule · {selected.riskLevel.toLowerCase()} risk</p><div className="amount-field"><label>Allocation amount in minor units</label><div><span>{selected.asset}</span><input type="number" min={effectiveMinFor(selected)} max={selected.maxMinor} value={amount} onChange={e=>setAmount(Number(e.target.value)||0)}/></div><small>Available wallet: {display(available,selected.asset)} · minimum {display(effectiveMinFor(selected),selected.asset)} · maximum {display(selected.maxMinor,selected.asset)}</small></div><div className="case-box"><div><strong>Wallet preview</strong><span>Current available: {display(available,selected.asset)}</span></div><div><strong>After confirmation</strong><span>{display(Math.max(0,available-amount),selected.asset)} available · {display(amount,selected.asset)} locked</span></div></div>{(selected.supportsCompounding||referralEnabled)&&<div className="form-two">{selected.supportsCompounding&&<label>Auto-compound rewards<input type="checkbox" checked={compoundChoice} onChange={e=>setCompoundChoice(e.target.checked)}/></label>}{referralEnabled&&<label>Referral code (optional)<input type="text" maxLength={20} value={referralCode} placeholder="STKXXXXXX" onChange={e=>setReferralCode(e.target.value)}/></label>}</div>}<label>At maturity<select value={maturityChoice} onChange={e=>setMaturityChoice(e.target.value as "SETTLE"|"ROLLOVER")}><option value="SETTLE">Release principal to my wallet</option><option value="ROLLOVER">Auto-roll into a new term</option></select></label>{message&&<div className="auth-error"><CircleHelp size={14}/>{message}</div>}<div className="modal-footnote"><ShieldCheck size={14}/> Confirmation posts a debit to your trading account before the position is created. Duplicate requests are idempotent.</div>{earlyExitPenaltyBps>0&&<div className="modal-footnote"><CircleHelp size={14}/> Cancelling after the {gracePeriodDays}-day grace period incurs a {(earlyExitPenaltyBps/100).toFixed(2)}% early-exit penalty on your principal.</div>}<div className="modal-actions"><button className="secondary-button" onClick={()=>setSelected(null)}>Cancel</button><button className="primary-button" disabled={allocate.isPending||!deskEnabled} onClick={submit}>{allocate.isPending?"Placing allocation…":"Confirm allocation"} <Check size={14}/></button></div></div></div>}
    {selectedPosition&&<div className="modal-backdrop" onMouseDown={()=>setSelectedPosition(null)}><div className="op-modal" onMouseDown={e=>e.stopPropagation()}><button className="modal-close" onClick={()=>setSelectedPosition(null)}><X size={18}/></button><div className="modal-kicker"><span className="pulse"/> POSITION TIMELINE</div><h2>{selectedPosition.positionCode}</h2><p>{selectedPosition.productName} · {selectedPosition.status}</p><div className="customer-metric-grid"><div><span>Allocated</span><strong>{display(selectedPosition.principalMinor,selectedPosition.asset)}</strong></div><div><span>Reward posted</span><strong>{display(selectedPosition.rewardMinor,selectedPosition.asset)}</strong></div><div><span>Maturity</span><strong>{new Date(selectedPosition.maturityAt).toLocaleDateString()}</strong></div></div><div className="console-output">{(dashboard.data?.events||[]).filter((e:any)=>e.positionId===selectedPosition.id).map((e:any)=><div key={e.id}><span>✓</span>{new Date(e.createdAt).toLocaleString()} · {e.eventType} · {e.newState}</div>)}</div>{["ACTIVE","REWARD_ACCRUING"].includes(selectedPosition.status)&&<>{topUpEnabled&&<div className="form-two"><label>Top up (minor units · avail {display(availableFor(selectedPosition.asset),selectedPosition.asset)})<input type="number" min="1" value={topUpAmount||""} onChange={e=>setTopUpAmount(Number(e.target.value)||0)}/></label><div className="modal-actions"><button className="secondary-button" disabled={topUp.isPending||!topUpAmount||topUpAmount>availableFor(selectedPosition.asset)} onClick={()=>topUp.mutate({positionId:selectedPosition.id,amountMinor:Math.round(topUpAmount),idempotencyKey:crypto.randomUUID()})}>{topUp.isPending?"Topping up…":"Add to position"}</button></div></div>}<label>At maturity<select value={String(selectedPosition.maturityAction||"SETTLE")==="ROLLOVER"?"ROLLOVER":"SETTLE"} onChange={e=>saveMaturity.mutate({positionId:selectedPosition.id,maturityAction:e.target.value as "SETTLE"|"ROLLOVER"})}><option value="SETTLE">Release principal to my wallet</option><option value="ROLLOVER">Auto-roll into a new term</option></select></label>{earlyExitPenaltyBps>0&&<div className="modal-footnote"><CircleHelp size={14}/>{(Date.now()-new Date(selectedPosition.openedAt).getTime())/86400000<gracePeriodDays?`Inside the ${gracePeriodDays}-day grace period — cancelling now has no early-exit penalty.`:`Early exit now incurs a ${(earlyExitPenaltyBps/100).toFixed(2)}% penalty (~${display(Math.floor(Number(selectedPosition.principalMinor)*earlyExitPenaltyBps/10000),selectedPosition.asset)}).`}</div>}<button className="secondary-button wide" onClick={()=>cancel.mutate({positionId:selectedPosition.id,idempotencyKey:crypto.randomUUID()})} disabled={cancel.isPending}>{cancel.isPending?"Releasing…":"Request cancellation and release"}</button></>}</div></div>}
  </div>;
}
function money(minor:number,currency:string):string {
  const code=String(currency||"USD").toUpperCase();
  const scale=code==="BTC"||code==="ETH"?8:2;
  const amount=Number(minor||0)/Math.pow(10,scale);
  return code+" "+amount.toLocaleString(undefined,{minimumFractionDigits:scale,maximumFractionDigits:scale});
}

function CustomerTradeProgress(){
  const trades=trpc.customer.trades.useQuery(undefined,{refetchInterval:(query)=>visibilityAwareRefetchInterval(CUSTOMER_BALANCE_POLL_INTERVAL_MS,query.state.fetchFailureCount),refetchOnWindowFocus:true});
  const [now,setNow]=useState(()=>Date.now());
  useEffect(()=>{const timer=window.setInterval(()=>{if(!isPollingDocumentVisible())return;setNow(Date.now())},1000);return()=>window.clearInterval(timer)},[]);
  const rows:any[]=trades.data||[];
  const active=rows.filter(t=>t.status==="confirmed"||t.status==="pending").sort((a,b)=>new Date(a.settlesAt).getTime()-new Date(b.settlesAt).getTime())[0];
  const latestSettled=rows.filter(t=>t.status==="settled"&&t.settledAt).sort((a,b)=>new Date(b.settledAt).getTime()-new Date(a.settledAt).getTime())[0];
  if(trades.isLoading&&!active)return null;
  const recentlySettled=latestSettled&&now-new Date(latestSettled.settledAt).getTime()<10000;
  if(!active){
    return recentlySettled?<div className="trade-progress-banner trade-progress-complete"><div className="trade-progress-icon"><Check size={16}/></div><div className="trade-progress-copy"><strong>{latestSettled.stage||"Trade Completed"} · {latestSettled.tradeReference||`trade-${latestSettled.id}`}</strong><span>{latestSettled.symbol||"Opportunity"} · {latestSettled.opportunityReference||`opportunity-${latestSettled.offerId}`} · <strong>Principal and profit credited to wallet</strong>. {latestSettled.settlementOutcome==="legacy_unrecorded" ? "This historical settlement predates explicit gross-profit and fee accounting; its actual profit result has not been reconstructed." : `Principal returned ${money(Number(latestSettled.principalMinor||0),latestSettled.currency)} · gross result ${money(Number(latestSettled.realizedGrossProfitMinor||0),latestSettled.currency)} · fee ${money(Number(latestSettled.platformFeeMinor||0),latestSettled.currency)} · net result ${money(Number(latestSettled.netProfitMinor||0),latestSettled.currency)}.`}</span></div><span className="trade-progress-state">CREDITED</span></div>:null;
  }
  const start=new Date(active.confirmedAt||now).getTime();
  const finish=new Date(active.settlesAt).getTime();
  const total=Math.max(1,finish-start); const remaining=Math.max(0,Math.ceil((finish-now)/1000)); const progress=Math.max(0,Math.min(100,((now-start)/total)*100));
  const minutes=Math.floor(remaining/60); const seconds=remaining%60;
  const statusText=active.stage||((remaining>0)?"Trade Executing":"Settlement Processing");
  const principalLabel=money(Number(active.principalMinor||0),active.currency);
  const expectedProfitLabel=money(Number(active.expectedRewardMinor||active.rewardMinor||0),active.currency);
  const stageLabel=remaining>0?"Capital locked · trade executing":"Settlement processing · preparing wallet credit";
  return <div className="trade-progress-banner arb-page trade-progress-live"><div className="trade-progress-icon"><Clock size={16}/></div><div className="trade-progress-copy"><strong>{statusText} · {active.tradeReference||`trade-${active.id}`} · {active.currency}</strong><span>{active.symbol||"Opportunity"} · {active.opportunityReference||`opportunity-${active.offerId}`} · <strong>Capital locked into trade from available balance</strong> ({principalLabel}). Expected profit {expectedProfitLabel}. {remaining>0?`Settlement scheduled ${new Date(active.settlesAt).toLocaleTimeString()}.`:"Settlement processing now — principal and profit will be credited automatically."}</span><div className="trade-progress-track"><i style={{width:`${progress}%`}}/></div><small>{stageLabel} · {remaining>0?`${minutes}m ${seconds.toString().padStart(2,"0")} remaining`:"crediting shortly"} · {Math.round(progress)}% · automatic trade · no action required</small></div><span className="trade-progress-state">{active.status==="pending"?"LOCKED":"LIVE"}</span></div>;
}
const customerInvestmentNavigation = [
  { id:"crypto-mining", label:"Crypto Mining", kicker:"Digital infrastructure", description:"Explore structured crypto-mining opportunities with transparent capacity, operating assumptions, energy posture, and account eligibility.", icon:Coins, tone:"mint" },
  { id:"tender-bid", label:"Tender Bid", kicker:"Competitive allocations", description:"Browse live government and private-sector tenders with contract value, bidding windows, expected payout dates and full source attribution.", icon:Sparkles, tone:"violet" },
  { id:"treasury-bond", label:"Treasury Bond", kicker:"Capital preservation", description:"Browse treasury-bond pathways designed around duration, issuer context, yield expectations, and a clearly explained maturity profile.", icon:Landmark, tone:"blue" },
  { id:"cooperate-dept", label:"Cooperate Dept", kicker:"Corporate opportunities", description:"Review corporate-department opportunities, participation requirements, governance notes, and the information needed before requesting access.", icon:Building2, tone:"amber" },
  { id:"litigation-funds", label:"Litigation Funds", kicker:"Case-linked capital", description:"Explore litigation-fund opportunities with case-stage context, outcome ranges, timeline assumptions, and risk-first disclosures.", icon:ShieldCheck, tone:"coral" },
  { id:"ip-royalties", label:"IP Royalties", kicker:"Intellectual property", description:"Review intellectual-property royalty opportunities with licensing context, payment history indicators, and target distribution timing.", icon:Layers3, tone:"violet" },
  { id:"music-royalties", label:"Music Royalties", kicker:"Creative rights", description:"Browse music-royalty opportunities with register context, royalty sources, historical signals, and a clear review-before-commitment flow.", icon:FileText, tone:"blue" },
  { id:"agro-investment", label:"Agro Investment", kicker:"Agricultural production", description:"Explore agriculture opportunities with crop, land, operating-cycle, seasonality, and delivery assumptions presented in one place.", icon:TrendingUp, tone:"mint" },
  { id:"carbon-credit", label:"Carbon Credit", kicker:"Verified environmental assets", description:"Review carbon-credit opportunities with project context, verification posture, issuance assumptions, and market-risk notes.", icon:Globe2, tone:"green" },
  { id:"green-energy", label:"Green Energy", kicker:"Energy transition", description:"Browse green-energy opportunities with project stage, generation profile, capital timeline, and sustainability information.", icon:Zap, tone:"amber" },
  { id:"lending", label:"Lending", kicker:"Live borrower auction", description:"Bid the interest you will pay and win a loan allocation when the countdown ends, or fund a loan and earn the borrower's interest.", icon:HandCoins, tone:"blue" },
];
function CustomerInvestmentCategory({item}:{item:(typeof customerInvestmentNavigation)[number]}) { const Icon=item.icon; return <div className={`arb-page portal-page customer-investment-page customer-investment-${item.tone}`}><div className="portal-page-top"><div><div className="eyebrow">{item.kicker}</div><h1>{item.label}</h1><p>{item.description}</p></div><span className="admin-live-chip"><span className="pulse"/> Account-linked workspace</span></div><div className="customer-investment-hero"><div className={`customer-investment-icon ${item.tone}`}><Icon size={25}/></div><div><span className="eyebrow">Opportunity register</span><h2>Review {item.label.toLowerCase()} opportunities</h2><p>Every opportunity will be shown with eligibility, risk, timing, expected terms, and the account action available to you before anything is requested.</p></div><button className="secondary-button" onClick={()=>window.scrollTo({top:document.body.scrollHeight,behavior:"smooth"})}>View review standards <ArrowDownToLine size={14}/></button></div><div className="customer-investment-grid"><div className="customer-investment-card"><span className="eyebrow">What you will see</span><h2>Clear information before action</h2><ul><li>Opportunity details and participation requirements</li><li>Duration, timeline, capacity, and account limits</li><li>Risk notes and provider or registry status</li><li>Review, compare, and support actions</li></ul></div><div className="customer-investment-card"><span className="eyebrow">Account protection</span><h2>Nothing is committed from this page</h2><p>Reviewing a category does not move wallet funds or affect your balance. Any future request will use a separate confirmation step with server-side eligibility and policy checks.</p><div className="test-notice"><ShieldCheck size={15}/><span>Server-authoritative controls protect every action.</span></div></div></div><div className="customer-investment-note"><CircleHelp size={16}/><span>Want help deciding where to start? Open <strong>Support centre</strong> from the main menu or Customer tools drawer.</span></div></div>; }

function CustomerWelcomePanel({delivery,availableOffers}:{delivery?:{pausedUntilSettled?:boolean;outstandingTrades?:number;maxPopupsPerDay?:number};availableOffers?:number}) { const [welcomeCollapsed,setWelcomeCollapsed]=useState(false); const details=trpc.customer.personalDetails.useQuery(); const firstName=String(details.data?.firstName||"").trim(); const lastName=String(details.data?.lastName||"").trim(); const displayName=[firstName,lastName].filter(Boolean).join(" ").trim(); const allowance=delivery?.maxPopupsPerDay||0; const offerLabel=availableOffers===undefined?"Checking eligible offers":availableOffers>0?`${availableOffers} eligible open offer${availableOffers===1?"":"s"}`:"No eligible opportunities currently available"; const statusText=delivery?.pausedUntilSettled?`${delivery.outstandingTrades||0} confirmed trade${delivery.outstandingTrades===1?"":"s"} awaiting principal and earning credit.`:availableOffers===undefined?"Checking published offers…":availableOffers>0?`${availableOffers} eligible published offer${availableOffers===1?"":"s"} available · daily pop-up allowance ${allowance}.`: `Daily pop-up allowance: ${allowance}. Alerts appear when an eligible published offer and delivery policy are available.`; return <div className={`customer-top-welcome-band arb-page${welcomeCollapsed?" is-collapsed":""}`}><button type="button" className="customer-welcome-toggle" onClick={()=>setWelcomeCollapsed(value=>!value)} aria-expanded={!welcomeCollapsed} aria-controls="customer-welcome-shell" aria-label={welcomeCollapsed?"Expand welcome panel":"Collapse welcome panel"} title={welcomeCollapsed?"Expand":"Collapse"}><span className="customer-welcome-toggle-label">{welcomeCollapsed?"Show":"Hide"}</span><ChevronDown size={16}/></button><div className="customer-welcome-shell" id="customer-welcome-shell"><section className="customer-market-hero"><div className="customer-hero-copy"><div className="eyebrow"><span className="pulse"/> WELCOME BACK</div><h1>{displayName?`Welcome back, ${displayName}.`:"Welcome back."}</h1><p>Balances and investment Returns reflect your latest account record. Earnings are subject to actual investment activity and applicable risks.</p><span className="customer-market-status"><i/> Trading offers <b>·</b> {availableOffers===undefined?"Checking":`${availableOffers} eligible`}</span></div><div className="customer-hero-opportunity"><span className="customer-hero-lightning"><Zap size={18}/></span><div><strong>{offerLabel}</strong><small>{statusText}</small></div><ChevronRight size={18}/></div></section></div></div>; }

type CustomerPreferenceItem = { id: string; label: string; icon: typeof UserRound; description: string };
type CustomerPreferenceGroup = { id: string; label: string; detail: string; items: CustomerPreferenceItem[] };
const customerPreferenceGroups: CustomerPreferenceGroup[] = [
  { id: "identity-verification", label: "Identity Verification", detail: "Verify who you are", items: [
    { id: "kyc", label: "KYC Verification", icon: Fingerprint, description: "Complete identity verification, track every stage and raise your withdrawal limits." },
  ] },
  { id: "account-preferences", label: "Account Preferences", detail: "Personalize your workspace", items: [
    { id: "personal-details", label: "Personal Details", icon: UserRound, description: "Review the name, email, and identity details attached to your account." },
    { id: "language-region", label: "Language & time", icon: Globe2, description: "Choose your language, region, and number formats plus the timezone and date/time display used across your workspace." },
    { id: "statements", label: "Statements", icon: FileText, description: "Access account statements, activity records, and downloadable reports." },
  ] },
  { id: "security-access", label: "Security & Access", detail: "Protect every sign-in", items: [
    { id: "signin-authentication", label: "Authentication", icon: ShieldCheck, description: "Update your password and manage two-factor authentication for stronger sign-in security." },
    { id: "devices-sessions", label: "Devices & sessions", icon: Smartphone, description: "Review every device and active session signed in to your account, rename the ones you know, and block any you do not recognise." },
    { id: "login-activity", label: "Sign-in activity", icon: Activity, description: "Review recent sign-in events, time and location context, and account access activity." },
    { id: "withdrawal-security", label: "Withdrawal PIN", icon: Lock, description: "Set or reset the 6-digit PIN required for every withdrawal from any wallet, and reveal it whenever you need to." },
  ] },
  { id: "developer-settings", label: "Developer Settings", detail: "Manage integrations", items: [
    { id: "api-access", label: "API Access", icon: Code2, description: "Review API access, integration permissions, and developer credentials." },
  ] },
  { id: "privacy-account", label: "Privacy & Account", detail: "Control your account", items: [
    { id: "privacy", label: "Privacy", icon: EyeOff, description: "Review privacy preferences and how account information is presented." },
    { id: "close-account", label: "Close Account", icon: UserRoundX, description: "Review the account-closure process and its permanent consequences." },
  ] },
];
const customerPreferenceItems = customerPreferenceGroups.flatMap(group => group.items);
const customerGenderOptions = ["Male", "Female", "Other", "Prefer not to say"] as const;
/* Address is intentionally the last field: it is the only full-width field, so
   keeping it last lets the two-column grid stay perfectly filled with no gaps. */
const customerPersonalFields: Array<{ key: "firstName" | "lastName" | "gender" | "country" | "state" | "telephone" | "address"; label: string; placeholder: string; maxLength: number }> = [
  { key: "firstName", label: "First name", placeholder: "Enter your first name", maxLength: 80 },
  { key: "lastName", label: "Last name", placeholder: "Enter your last name", maxLength: 80 },
  { key: "gender", label: "Gender", placeholder: "Select gender", maxLength: 32 },
  { key: "country", label: "Country", placeholder: "Search or enter your country", maxLength: 80 },
  { key: "state", label: "State / Region", placeholder: "Enter your state or region", maxLength: 120 },
  { key: "telephone", label: "Telephone", placeholder: "Enter your telephone number", maxLength: 40 },
  { key: "address", label: "Address", placeholder: "Start typing your address", maxLength: 255 },
];
const customerPersonalDefaults = { firstName: "", lastName: "", gender: "", country: "", state: "", address: "", telephone: "" };
/** Searchable country picker: shows every country and territory with its flag while still
 *  accepting any text the customer types, so a missing entry never blocks a save. */
function CustomerCountrySelect({id,value,onChange,placeholder}:{id:string;value:string;onChange:(next:string)=>void;placeholder:string}) {
  const [open,setOpen]=useState(false);
  const [query,setQuery]=useState("");
  const wrapRef=useRef<HTMLDivElement|null>(null);
  useEffect(() => { if(!open) return; const closeOnPointer=(event:MouseEvent)=>{ if(wrapRef.current && !wrapRef.current.contains(event.target as Node)) setOpen(false); }; document.addEventListener("mousedown",closeOnPointer); return () => document.removeEventListener("mousedown",closeOnPointer); }, [open]);
  const term=query.trim().toLowerCase();
  const matches=(term?customerCountryOptions.filter(option=>option.name.toLowerCase().includes(term)||option.code.toLowerCase()===term):customerCountryOptions).slice(0,60);
  const selected=customerCountryOptions.find(option=>option.name===value);
  const choose=(name:string)=>{ onChange(name); setQuery(name); setOpen(false); };
  return <div className="customer-personal-input-wrap customer-typeahead" ref={wrapRef}>
    <Globe2 size={15} aria-hidden="true"/>
    <input id={id} type="text" role="combobox" aria-expanded={open} aria-controls={`${id}-listbox`} aria-autocomplete="list" autoComplete="country-name" value={value} placeholder={placeholder}
      onChange={(event)=>{ onChange(event.target.value); setQuery(event.target.value); setOpen(true); }}
      onFocus={()=>{ setQuery(value); setOpen(true); }}
      onKeyDown={(event)=>{ if(event.key==="Escape") setOpen(false); else if(event.key==="Enter" && open && matches[0]){ event.preventDefault(); choose(matches[0].name); } }} />
    {selected && <span className="customer-typeahead-flag" aria-hidden="true">{countryFlagEmoji(selected.code)}</span>}
    {open && <ul className="customer-typeahead-list" id={`${id}-listbox`} role="listbox" aria-label="Countries and territories">
      {matches.map(option=><li key={option.code} role="option" aria-selected={option.name===value}>
        <button type="button" onMouseDown={(event)=>event.preventDefault()} onClick={()=>choose(option.name)}><span className="customer-typeahead-flag" aria-hidden="true">{countryFlagEmoji(option.code)}</span><span className="customer-typeahead-label">{option.name}</span><small>{option.code}</small></button>
      </li>)}
      {!matches.length && <li className="customer-typeahead-empty">No matching country or territory. You can keep your own text{value?` — “${value}”`:""}.</li>}
    </ul>}
  </div>;
}
/** Address field with optional auto-detected suggestions. Suggestions are only a
 *  convenience: the customer can always type an address Google does not know. */
function CustomerAddressField({id,value,onChange,placeholder,maxLength}:{id:string;value:string;onChange:(next:string)=>void;placeholder:string;maxLength:number}) {
  const [suggestions,setSuggestions]=useState<AddressSuggestion[]>([]);
  const [open,setOpen]=useState(false);
  const [loading,setLoading]=useState(false);
  const [provider,setProvider]=useState("");
  const [notice,setNotice]=useState("");
  const wrapRef=useRef<HTMLDivElement|null>(null);
  const abortRef=useRef<AbortController|null>(null);
  const debounceRef=useRef<number|null>(null);
  useEffect(() => { if(!open) return; const closeOnPointer=(event:MouseEvent)=>{ if(wrapRef.current && !wrapRef.current.contains(event.target as Node)) setOpen(false); }; document.addEventListener("mousedown",closeOnPointer); return () => document.removeEventListener("mousedown",closeOnPointer); }, [open]);
  useEffect(() => () => { abortRef.current?.abort(); if(debounceRef.current) window.clearTimeout(debounceRef.current); }, []);
  const lookup=(next:string)=>{
    if(debounceRef.current) window.clearTimeout(debounceRef.current);
    abortRef.current?.abort();
    const term=next.trim();
    if(term.length<3){ setSuggestions([]); setLoading(false); setNotice(""); return; }
    const controller=new AbortController();
    abortRef.current=controller;
    setLoading(true); setProvider(addressProviderName()); setNotice("");
    void fetchAddressSuggestions(term,controller.signal).then((rows)=>{ if(controller.signal.aborted) return; setSuggestions(rows); setOpen(true); if(!rows.length) setNotice("No address suggestions found for that text. Your own address is kept."); }).catch(()=>{ if(!controller.signal.aborted){ setSuggestions([]); setNotice("Address suggestions are unavailable right now. You can still type your address."); } }).finally(()=>{ if(!controller.signal.aborted) setLoading(false); });
  };
  const handleChange=(next:string)=>{ onChange(next); if(debounceRef.current) window.clearTimeout(debounceRef.current); debounceRef.current=window.setTimeout(()=>lookup(next),360); };
  const apply=(suggestion:AddressSuggestion)=>{ onChange([suggestion.label,suggestion.secondary].filter(Boolean).join(", ")); setSuggestions([]); setOpen(false); setNotice(""); };
  return <div className="customer-personal-input-wrap customer-address-field" ref={wrapRef}>
    <div className="customer-address-input">
      <MapIcon size={15} aria-hidden="true"/>
      <textarea id={id} value={value} placeholder={placeholder} maxLength={maxLength} rows={3} autoComplete="street-address" aria-describedby={`${id}-hint`} aria-expanded={open} aria-controls={`${id}-suggestions`}
        onChange={(event)=>handleChange(event.target.value)} onFocus={()=>{ if(suggestions.length) setOpen(true); }} onKeyDown={(event)=>{ if(event.key==="Escape") setOpen(false); }} />
      {open && (loading||suggestions.length>0) && <ul className="customer-typeahead-list customer-address-list" id={`${id}-suggestions`} role="listbox" aria-label="Address suggestions">
        {loading && !suggestions.length && <li className="customer-typeahead-empty">Searching for matching addresses…</li>}
        {suggestions.map((suggestion,index)=><li key={`${suggestion.label}-${index}`} role="option" aria-selected={false}><button type="button" onMouseDown={(event)=>event.preventDefault()} onClick={()=>apply(suggestion)}><span className="customer-typeahead-label">{suggestion.label}</span>{suggestion.secondary && <small>{suggestion.secondary}</small>}</button></li>)}
        {suggestions.length>0 && <li className="customer-address-attribution">Suggestions by {provider||addressProviderName()} · your own address is always accepted.</li>}
      </ul>}
    </div>
    <div className="customer-address-foot">
      <span className="customer-address-hint" id={`${id}-hint`}>{notice||`Auto-detect is optional — type to see suggested addresses${provider?` from ${provider}`:""}, or enter your own.`}</span>
      <button type="button" className="customer-address-lookup" onClick={()=>lookup(value)} disabled={loading||value.trim().length<3} title="Find address suggestions as you type">{loading?<RefreshCw size={13} className="customer-personal-spin"/>:<Search size={13}/>}<span>{loading?"Searching…":"Suggest"}</span></button>
    </div>
  </div>;
}
function CustomerPersonalDetailsContent({push}:{push:(message:string)=>void}) {
  const details = trpc.customer.personalDetails.useQuery();
  const [editing,setEditing] = useState(false);
  const [feedback,setFeedback] = useState("");
  const [form,setForm] = useState(customerPersonalDefaults);
  const seedFrom = (data:any) => setForm({ firstName:data?.firstName||"", lastName:data?.lastName||"", gender:data?.gender||"", country:data?.country||"", state:data?.state||"", address:data?.address||"", telephone:data?.telephone||"" });
  /* Re-seed from the server record whenever it changes and the customer is not editing,
     so a background refetch can never show stale values (the previous one-shot seed flag
     meant saved changes only appeared after a hard refresh). */
  useEffect(() => { if(!editing && details.data) seedFrom(details.data); }, [details.data, editing]);
  const save = trpc.customer.updatePersonalDetails.useMutation({
    onSuccess: () => { push("Personal details saved"); setEditing(false); setFeedback("Your personal details were saved."); void details.refetch(); },
    onError: (error) => setFeedback(error.message),
  });
  const update = (key:keyof typeof customerPersonalDefaults) => (event:any) => setForm(prev => ({ ...prev, [key]: event.target.value }));
  const startEdit = () => { setFeedback(""); setEditing(true); };
  const cancel = () => { seedFrom(details.data); setEditing(false); setFeedback(""); };
  const restoreSaved = () => { seedFrom(details.data); setFeedback("Unsaved edits restored to your saved details."); };
  const submit = (event:any) => {
    event.preventDefault();
    setFeedback("");
    save.mutate({
      firstName: form.firstName, lastName: form.lastName, country: form.country, state: form.state, address: form.address, telephone: form.telephone,
      gender: form.gender ? (form.gender as (typeof customerGenderOptions)[number]) : undefined,
    });
  };
  const changedCount = customerPersonalFields.filter(field => form[field.key].trim() !== String(details.data?.[field.key] || "").trim()).length;
  const completedCount = customerPersonalFields.filter(field => form[field.key].trim()).length;
  const completion = Math.round((completedCount / customerPersonalFields.length) * 100);
  const missingFields = customerPersonalFields.filter(field => !form[field.key].trim());
  const displayName = [form.firstName, form.lastName].filter(Boolean).join(" ").trim() || "Your profile";
  const initials = `${form.firstName.trim().charAt(0)}${form.lastName.trim().charAt(0)}`.toUpperCase() || "WB";
  const refresh = () => { setFeedback(""); void details.refetch(); };
  const copySummary = async () => {
    const summary = customerPersonalFields.map(field => `${field.label}: ${form[field.key] || "Not provided"}`).join("\n");
    try {
      await navigator.clipboard.writeText(summary);
      setFeedback("Profile summary copied to your clipboard.");
    } catch {
      setFeedback("Clipboard access is unavailable in this browser. You can still download your profile.");
    }
  };
  const downloadProfile = () => {
    const profile = Object.fromEntries(customerPersonalFields.map(field => [field.key, form[field.key]]));
    const blob = new Blob([JSON.stringify({ profile, exportedAt: new Date().toISOString() }, null, 2)], { type: "application/json;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "arbitrade-personal-details.json";
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    setFeedback("Your profile download is ready.");
  };
  return <form className="customer-personal-panel" onSubmit={submit}>
    <div className="customer-personal-hero">
      <div className="customer-personal-hero-mark"><UserRound size={20}/><span>SECURE PROFILE</span></div>
      <div className="customer-personal-hero-copy"><span className="eyebrow">Account identity</span><h2>Make your profile work for you.</h2><p>Keep your account information accurate and in your control. Your updates are saved securely to your customer profile.</p></div>
      <div className="customer-personal-hero-glow" aria-hidden="true"/>
    </div>
    <section className="settings-card customer-personal-card" aria-labelledby="customer-personal-heading">
      <div className="customer-personal-overview">
        <div className="customer-personal-identity">
          <div className="customer-personal-avatar" aria-hidden="true">{initials}</div>
          <div className="customer-personal-identity-copy"><span className="eyebrow">Customer profile</span><h2 id="customer-personal-heading">{displayName}</h2><p>{editing?`${changedCount} unsaved ${changedCount===1?"change":"changes"}`:"Private to your authenticated account"}</p></div>
        </div>
        <div className="customer-personal-completion">
          <div className="customer-personal-completion-head"><span>PROFILE COMPLETION</span><strong>{completion}%</strong></div>
          <div className="customer-personal-progress" role="progressbar" aria-label="Profile completion" aria-valuemin={0} aria-valuemax={100} aria-valuenow={completion}><span style={{width:`${completion}%`}}/></div>
          <small>{completedCount} of {customerPersonalFields.length} details added</small>
        </div>
      </div>
      <div className="customer-personal-card-head"><div><span className="eyebrow">Your information</span><h3>Personal details</h3></div><span className={`customer-personal-state${editing?" is-editing":""}`} role="status"><span className="pulse"/>{editing?"Editing profile":"Profile saved"}</span></div>
      <div className="customer-personal-toolbar" aria-label="Profile actions">
        {editing ? <>
          <button type="button" className="secondary-button" onClick={restoreSaved} disabled={save.isPending}><RotateCcw size={14}/> Restore saved</button>
          <div className="customer-personal-toolbar-primary"><button type="button" className="secondary-button" onClick={cancel} disabled={save.isPending}>Cancel <X size={14}/></button><button type="submit" className="primary-button" disabled={save.isPending||changedCount===0}>{save.isPending?"Saving…":"Save changes"} <Check size={14}/></button></div>
        </> : <>
          <button type="button" className="secondary-button" onClick={refresh} disabled={details.isFetching}><RefreshCw size={14} className={details.isFetching?"customer-personal-spin":""}/>{details.isFetching?"Refreshing…":"Refresh"}</button>
          <button type="button" className="secondary-button" onClick={()=>void copySummary()} disabled={details.isLoading||details.isError}><Copy size={14}/>Copy summary</button>
          <button type="button" className="secondary-button" onClick={downloadProfile} disabled={details.isLoading||details.isError}><Download size={14}/>Download</button>
          <button type="button" className="primary-button" onClick={startEdit} disabled={details.isLoading||details.isError}><UserRound size={14}/>Edit details</button>
        </>}
      </div>
      {details.isLoading?<div className="test-notice" role="status">Loading your personal details…</div>:details.isError?<div className="customer-personal-feedback error" role="alert">We could not load your personal details right now. Please refresh and try again.</div>:<>
        {!editing && missingFields.length>0 && <div className="customer-personal-missing" role="note"><Lightbulb size={14}/><span><strong>{missingFields.length} detail{missingFields.length===1?"":"s"} still to add.</strong> Add {missingFields.map(field=>field.label).join(", ")} to complete your profile.</span></div>}
        <div className="customer-personal-grid">
          {customerPersonalFields.map(field => {
            const value = form[field.key];
            const FieldIcon = field.key === "country" ? Globe2 : field.key === "telephone" ? Smartphone : field.key === "address" || field.key === "state" ? MapIcon : UserRound;
            const autoComplete = field.key === "firstName" ? "given-name" : field.key === "lastName" ? "family-name" : field.key === "telephone" ? "tel" : field.key === "country" ? "country-name" : field.key === "state" ? "address-level1" : field.key === "address" ? "street-address" : "off";
            const countryOption = field.key === "country" ? customerCountryOptions.find(option => option.name === value) : undefined;
            const displayValue = field.key === "country" && value ? `${countryFlagEmoji(countryOption?.code||"")}  ${value}` : value;
            return <div className={`customer-personal-field${field.key==="address"?" is-wide":""}`} key={field.key}>
              <div className="customer-personal-field-head"><label htmlFor={`personal-${field.key}`}>{field.label}</label><span className={`customer-personal-field-status${value?" is-complete":""}`}>{value?<CheckCircle2 size={11}/>:<Plus size={11}/>} {value?"On file":"Add detail"}</span></div>
              {editing
                ? field.key === "gender"
                  ? <div className="customer-personal-input-wrap"><FieldIcon size={15} aria-hidden="true"/><select id={`personal-${field.key}`} value={value} onChange={update(field.key)}><option value="">{field.placeholder}</option>{customerGenderOptions.map(option => <option key={option} value={option}>{option}</option>)}</select></div>
                  : field.key === "country"
                    ? <CustomerCountrySelect id={`personal-${field.key}`} value={value} placeholder={field.placeholder} onChange={(next)=>setForm(prev=>({...prev,country:next}))}/>
                    : field.key === "address"
                      ? <CustomerAddressField id={`personal-${field.key}`} value={value} placeholder={field.placeholder} maxLength={field.maxLength} onChange={(next)=>setForm(prev=>({...prev,address:next}))}/>
                      : <div className="customer-personal-input-wrap"><FieldIcon size={15} aria-hidden="true"/><input id={`personal-${field.key}`} type={field.key === "telephone" ? "tel" : "text"} value={value} placeholder={field.placeholder} maxLength={field.maxLength} autoComplete={autoComplete} onChange={update(field.key)} /></div>
                : <div className={`customer-personal-value${value?"":" is-empty"}`}><FieldIcon size={15} aria-hidden="true"/><span>{displayValue || "Not provided"}</span></div>}
            </div>;
          })}
        </div>
      </>}
      {feedback && <div className={`customer-personal-feedback${save.isError?" error":""}`} role={save.isError?"alert":"status"}>{feedback}</div>}
      <div className="customer-personal-privacy"><ShieldCheck size={15}/><span>Your personal details are visible only to you and authorized account services. Never include passwords or payment credentials in these fields.</span><Sparkles size={14} aria-hidden="true"/></div>
    </section>
  </form>;
}
/** Portal hero imagery is shipped as self-contained inline SVG data URIs so the
 *  mastheads never depend on an external image-generation service that can fail
 *  in production and leave broken <img> elements. */
const portalHeroArt = (body: string) =>
  `data:image/svg+xml;utf8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 360" preserveAspectRatio="xMidYMid slice">${body}</svg>`)}`;
const STATEMENT_HERO_IMAGE = portalHeroArt(`
  <defs>
    <linearGradient id="stbg" x1="0" y1="0" x2="0.35" y2="1"><stop offset="0" stop-color="#0c2a3d"/><stop offset="0.6" stop-color="#0a2233"/><stop offset="1" stop-color="#07192a"/></linearGradient>
    <linearGradient id="stteal" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#2f8f8a"/><stop offset="1" stop-color="#146b6b"/></linearGradient>
    <linearGradient id="stgold" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f0cd7e"/><stop offset="1" stop-color="#d9a63d"/></linearGradient>
  </defs>
  <rect width="640" height="360" fill="url(#stbg)"/>
  <rect x="380" width="260" height="360" fill="url(#stteal)" fill-opacity="0.18"/>
  <g stroke="#8fd6d0" stroke-opacity="0.07" stroke-width="1">${[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13].map((i) => `<line x1="0" y1="${i * 26}" x2="640" y2="${i * 26}"/>`).join("")}</g>
  <rect x="70" y="58" width="250" height="244" rx="14" fill="#0b2536" stroke="#2f8f8a" stroke-opacity="0.45"/>
  <rect x="94" y="82" width="120" height="14" rx="4" fill="#8fd6d0" fill-opacity="0.55"/>
  <g stroke="#8fd6d0" stroke-opacity="0.26" stroke-width="6" stroke-linecap="round">
    <line x1="94" y1="124" x2="296" y2="124"/><line x1="94" y1="148" x2="262" y2="148"/><line x1="94" y1="172" x2="296" y2="172"/><line x1="94" y1="196" x2="230" y2="196"/>
  </g>
  <rect x="96" y="238" width="26" height="44" rx="4" fill="url(#stgold)"/>
  <rect x="134" y="220" width="26" height="62" rx="4" fill="url(#stteal)"/>
  <rect x="172" y="252" width="26" height="30" rx="4" fill="#8fd6d0" fill-opacity="0.5"/>
  <rect x="210" y="210" width="26" height="72" rx="4" fill="url(#stgold)"/>
  <rect x="248" y="234" width="26" height="48" rx="4" fill="url(#stteal)"/>
  <circle cx="474" cy="122" r="66" fill="none" stroke="url(#stteal)" stroke-width="12" stroke-opacity="0.5"/>
  <path d="M474 56 a66 66 0 0 1 57 33" fill="none" stroke="url(#stgold)" stroke-width="12" stroke-linecap="round"/>
  <g stroke="url(#stgold)" stroke-opacity="0.85" stroke-width="3" stroke-linecap="round">
    <line x1="380" y1="228" x2="600" y2="228"/><line x1="380" y1="256" x2="560" y2="256"/><line x1="380" y1="284" x2="600" y2="284"/>
  </g>`);
type CustomerStatementEntry = { id:number; entryType:string; currency:string; amountMinor:number; createdAt:string|Date };
type CustomerStatementPeriod = "7d" | "30d" | "90d" | "year" | "all";
const customerStatementPeriods: Array<{id:CustomerStatementPeriod;label:string}> = [
  { id:"7d", label:"Last 7 days" },
  { id:"30d", label:"Last 30 days" },
  { id:"90d", label:"Last 90 days" },
  { id:"year", label:"Year to date" },
  { id:"all", label:"All time" },
];
function statementCsvCell(value:unknown){ const text=String(value??""); return /[",\n]/.test(text) ? `"${text.replace(/"/g,'""')}"` : text; }
function statementFileStamp(){ return new Date().toISOString().slice(0,10); }
function CustomerStatementsCentre({push}:{push:(message:string)=>void}) {
  const ledger=trpc.customer.walletLedger.useQuery(undefined,{refetchInterval:(query)=>visibilityAwareRefetchInterval(CUSTOMER_BALANCE_POLL_INTERVAL_MS,query.state.fetchFailureCount),refetchOnWindowFocus:true});
  const balances=trpc.customer.balances.useQuery(undefined,{refetchInterval:(query)=>visibilityAwareRefetchInterval(CUSTOMER_BALANCE_POLL_INTERVAL_MS,query.state.fetchFailureCount)});
  const details=trpc.customer.personalDetails.useQuery();
  const [search,setSearch]=useState("");
  const [period,setPeriod]=useState<CustomerStatementPeriod>("30d");
  const [direction,setDirection]=useState<"all"|"credit"|"debit">("all");
  const [currency,setCurrency]=useState("all");
  const [minAmount,setMinAmount]=useState("");
  const [sort,setSort]=useState<"date"|"amount">("date");
  const [sortDir,setSortDir]=useState<"asc"|"desc">("desc");
  const [visibleCount,setVisibleCount]=useState(15);
  const [feedback,setFeedback]=useState("");
  const entries=(ledger.data||[]) as CustomerStatementEntry[];
  const currencies=(balances.data?.currencies||[]) as any[];
  const balanceRows=(balances.data?.balances||[]) as any[];
  const meta=(code:string)=>currencies.find((item:any)=>item.code===code);
  const scaleOf=(code:string)=>{ const value=Number(meta(code)?.scale); return Number.isFinite(value)?value:(code==="BTC"||code==="ETH"?8:2); };
  const symbolOf=(code:string)=>meta(code)?.symbol||code;
  const formatNative=(minor:number,code:string)=>{ const scale=Math.max(0,Math.min(scaleOf(code),8)); const value=Math.abs(Number(minor||0))/Math.pow(10,scale); return `${symbolOf(code)}${value.toLocaleString(undefined,{minimumFractionDigits:Math.min(2,scale),maximumFractionDigits:scale})}`; };
  const toUsd=(minor:number,code:string)=> (Number(minor||0)/Math.pow(10,scaleOf(code)))*Number(meta(code)?.usdRate||0);
  const moneyUsd=(value:number)=>`$${Number(value||0).toLocaleString(undefined,{minimumFractionDigits:2,maximumFractionDigits:2})}`;
  const labelOf=(value:string)=>String(value||"").replace(/_/g," ").replace(/\b\w/g,letter=>letter.toUpperCase());
  const currencyCodes=Array.from(new Set(entries.map(entry=>entry.currency))).filter(Boolean).sort();
  const periodStart=(()=>{ if(period==="all")return 0; const at=new Date(); if(period==="7d")at.setDate(at.getDate()-7); else if(period==="30d")at.setDate(at.getDate()-30); else if(period==="90d")at.setDate(at.getDate()-90); else { at.setMonth(0,1); at.setDate(1); at.setHours(0,0,0,0); } return at.getTime(); })();
  const threshold=minAmount.trim()===""?0:Math.max(0,Number(minAmount)||0);
  const term=search.trim().toLowerCase();
  const filtered=entries.filter(entry=>{
    const at=new Date(entry.createdAt).getTime();
    if(Number.isFinite(at)&&at<periodStart)return false;
    const signed=Number(entry.amountMinor||0);
    if(direction==="credit"&&signed<0)return false;
    if(direction==="debit"&&signed>=0)return false;
    if(currency!=="all"&&entry.currency!==currency)return false;
    if(threshold>0&&Math.abs(toUsd(entry.amountMinor,entry.currency))<threshold)return false;
    if(term){ const hay=`${entry.entryType} ${labelOf(entry.entryType)} ${entry.currency} ${entry.id} led-${entry.id} ${formatNative(entry.amountMinor,entry.currency)} ${entry.amountMinor} ${new Date(entry.createdAt).toLocaleString()}`.toLowerCase(); if(!hay.includes(term))return false; }
    return true;
  });
  const sorted=[...filtered].sort((a,b)=>{
    if(sort==="amount"){ const delta=Math.abs(toUsd(a.amountMinor,a.currency))-Math.abs(toUsd(b.amountMinor,b.currency)); return sortDir==="asc"?delta:-delta; }
    const delta=new Date(a.createdAt).getTime()-new Date(b.createdAt).getTime(); return sortDir==="asc"?delta:-delta;
  });
  const totalCreditsUsd=filtered.reduce((sum,entry)=> entry.amountMinor>0?sum+toUsd(entry.amountMinor,entry.currency):sum,0);
  const totalDebitsUsd=filtered.reduce((sum,entry)=> entry.amountMinor<0?sum+toUsd(entry.amountMinor,entry.currency):sum,0);
  const netUsd=totalCreditsUsd+totalDebitsUsd;
  const creditCount=filtered.filter(entry=>entry.amountMinor>0).length;
  const debitCount=filtered.filter(entry=>entry.amountMinor<0).length;
  const creditShare=(totalCreditsUsd+Math.abs(totalDebitsUsd))>0?Math.round(totalCreditsUsd/(totalCreditsUsd+Math.abs(totalDebitsUsd))*100):0;
  const monthly=(()=>{ const map=new Map<string,number>(); filtered.forEach(entry=>{ const at=new Date(entry.createdAt); if(Number.isNaN(at.getTime()))return; const key=`${at.getFullYear()}-${String(at.getMonth()+1).padStart(2,"0")}`; map.set(key,(map.get(key)||0)+toUsd(entry.amountMinor,entry.currency)); }); return Array.from(map.entries()).sort((a,b)=>a[0]<b[0]?-1:1).slice(-9); })();
  const maxAbsMonthly=Math.max(1,...monthly.map(([,value])=>Math.abs(value)));
  const monthLabel=(key:string)=>{ const [year,month]=key.split("-"); const at=new Date(Number(year),Number(month)-1,1); return `${at.toLocaleString(undefined,{month:"short"})} ${String(year).slice(2)}`; };
  const availableUsd=balanceRows.reduce((sum,row)=>sum+toUsd(Number(row.availableMinor||0),row.currency),0);
  const lockedUsd=balanceRows.reduce((sum,row)=>sum+toUsd(Number(row.lockedMinor||0),row.currency),0);
  const totalHeldUsd=availableUsd+lockedUsd;
  const periodLabel=period==="all"?"All recorded activity":(customerStatementPeriods.find(item=>item.id===period)?.label||"");
  const generatedAt=new Date();
  const accountName=[details.data?.firstName,details.data?.lastName].filter(Boolean).join(" ").trim()||"WiseBond customer";
  const shown=sorted.slice(0,visibleCount);
  const statementRows=sorted.map(entry=>({ Date:new Date(entry.createdAt).toISOString(), Reference:`LED-${entry.id}`, Type:labelOf(entry.entryType), Currency:entry.currency, Amount:(Number(entry.amountMinor||0)/Math.pow(10,scaleOf(entry.currency))).toFixed(Math.min(scaleOf(entry.currency),8)), Direction:entry.amountMinor>=0?"Credit":"Debit", "USD value":toUsd(entry.amountMinor,entry.currency).toFixed(2) }));
  const triggerDownload=(filename:string,content:string,type:string)=>{ const blob=new Blob([content],{type}); const url=URL.createObjectURL(blob); const link=document.createElement("a"); link.href=url; link.download=filename; document.body.appendChild(link); link.click(); document.body.removeChild(link); window.setTimeout(()=>URL.revokeObjectURL(url),1000); };
  const resetFilters=()=>{ setSearch(""); setPeriod("30d"); setDirection("all"); setCurrency("all"); setMinAmount(""); setVisibleCount(15); setFeedback("Filters reset to the last 30 days."); };
  const refresh=()=>{ setFeedback(""); void ledger.refetch(); void balances.refetch(); };
  const toggleSort=(next:"date"|"amount")=>{ if(sort===next){ setSortDir(prev=>prev==="asc"?"desc":"asc"); } else { setSort(next); setSortDir("desc"); } };
  const downloadCsv=()=>{ if(!statementRows.length){ setFeedback("No entries match the current filters to export."); return; } const header=["Date","Reference","Type","Currency","Amount","Direction","USD value"]; const lines=[header.join(",")].concat(statementRows.map(row=>header.map(key=>statementCsvCell((row as any)[key])).join(","))); triggerDownload(`arbitrade-statement-${statementFileStamp()}.csv`, lines.join("\r\n"), "text/csv;charset=utf-8"); setFeedback(`Statement CSV with ${statementRows.length} entries downloaded.`); push("Statement CSV downloaded"); };
  const downloadJson=()=>{ if(!statementRows.length){ setFeedback("No entries match the current filters to export."); return; } const payload={ account:accountName, generatedAt:generatedAt.toISOString(), period:periodLabel, filters:{ direction, currency, minUsd:threshold||null, search:search||null }, totals:{ creditsUsd:Number(totalCreditsUsd.toFixed(2)), debitsUsd:Number(Math.abs(totalDebitsUsd).toFixed(2)), netUsd:Number(netUsd.toFixed(2)), closingAvailableUsd:Number(availableUsd.toFixed(2)) }, entries:statementRows }; triggerDownload(`arbitrade-statement-${statementFileStamp()}.json`, JSON.stringify(payload,null,2), "application/json"); setFeedback(`Statement JSON with ${statementRows.length} entries downloaded.`); push("Statement JSON downloaded"); };
  const printStatement=()=>{ setFeedback("Opening the print view — choose “Save as PDF” to keep a copy."); window.setTimeout(()=>window.print(),60); };
  const copySummary=async()=>{ const text=[accountName,`Statement · ${periodLabel}`,`Generated ${generatedAt.toLocaleString()}`,`Credits: ${moneyUsd(totalCreditsUsd)} (${creditCount})`,`Debits: ${moneyUsd(Math.abs(totalDebitsUsd))} (${debitCount})`,`Net movement: ${netUsd>=0?"+":"−"}${moneyUsd(Math.abs(netUsd))}`,`Closing available: ${moneyUsd(availableUsd)}`].join("\n"); try{ await navigator.clipboard.writeText(text); setFeedback("Statement summary copied to your clipboard."); }catch{ setFeedback("Clipboard access is unavailable in this browser. Use Download or Print instead."); } };
  return <div className="customer-statement">
    <div className="customer-statement-print-head" aria-hidden="true"><strong>Arbitrade · WiseBond account statement</strong><span>{accountName} · {periodLabel} · generated {generatedAt.toLocaleString()}</span></div>
    <section className="customer-statement-hero">
      <img className="customer-statement-hero-image" src={STATEMENT_HERO_IMAGE} alt="" aria-hidden="true" loading="lazy" />
      <div className="customer-statement-hero-copy">
        <span className="eyebrow"><ScrollText size={13}/> Accounting statements</span>
        <h2>Every movement, reconciled and ready to download.</h2>
        <p>Search, filter, and export a complete record of your account credits and debits. Statements are generated from your live trading records, so the figures always match your balances.</p>
        <div className="customer-statement-hero-chips">
          <span className="customer-statement-chip"><BadgeCheck size={13}/> Exchange-verified</span>
          <span className="customer-statement-chip"><Calendar size={13}/> {periodLabel}</span>
          <span className="customer-statement-chip"><Sigma size={13}/> {filtered.length} {filtered.length===1?"entry":"entries"}</span>
        </div>
      </div>
      <div className="customer-statement-hero-glow" aria-hidden="true"/>
    </section>
    <section className="customer-statement-kpis" aria-label="Statement totals">
      <article className="customer-statement-kpi tone-credit"><span className="customer-statement-kpi-icon"><TrendingUp size={16}/></span><small>Total credits</small><strong>{moneyUsd(totalCreditsUsd)}</strong><em>{creditCount} credit {creditCount===1?"entry":"entries"}</em></article>
      <article className="customer-statement-kpi tone-debit"><span className="customer-statement-kpi-icon"><TrendingDown size={16}/></span><small>Total debits</small><strong>{moneyUsd(Math.abs(totalDebitsUsd))}</strong><em>{debitCount} debit {debitCount===1?"entry":"entries"}</em></article>
      <article className="customer-statement-kpi tone-net"><span className="customer-statement-kpi-icon"><ArrowDownUp size={16}/></span><small>Net movement</small><strong className={netUsd>=0?"is-positive":"is-negative"}>{netUsd>=0?"+":"−"}{moneyUsd(Math.abs(netUsd))}</strong><em>{periodLabel}</em></article>
      <article className="customer-statement-kpi tone-balance"><span className="customer-statement-kpi-icon"><WalletCards size={16}/></span><small>Closing available</small><strong>{moneyUsd(availableUsd)}</strong><em>{moneyUsd(lockedUsd)} locked</em></article>
    </section>
    <section className="customer-statement-controls settings-card" aria-label="Statement search and filters">
      <div className="customer-statement-search"><Search size={15} aria-hidden="true"/><input type="search" value={search} onChange={event=>{ setSearch(event.target.value); setVisibleCount(15); }} placeholder="Search by type, currency, reference (LED-…) or amount" aria-label="Search statements"/>{search&&<button type="button" onClick={()=>setSearch("")} aria-label="Clear search"><X size={13}/></button>}</div>
      <div className="customer-statement-filters">
        <label className="customer-statement-filter"><span><Calendar size={13}/> Period</span><select value={period} onChange={event=>{ setPeriod(event.target.value as CustomerStatementPeriod); setVisibleCount(15); }}>{customerStatementPeriods.map(option=><option key={option.id} value={option.id}>{option.label}</option>)}</select></label>
        <label className="customer-statement-filter"><span><Filter size={13}/> Currency</span><select value={currency} onChange={event=>{ setCurrency(event.target.value); setVisibleCount(15); }}><option value="all">All currencies</option>{currencyCodes.map(code=><option key={code} value={code}>{code}</option>)}</select></label>
        <label className="customer-statement-filter"><span><Percent size={13}/> Min USD</span><input type="number" min="0" value={minAmount} onChange={event=>{ setMinAmount(event.target.value); setVisibleCount(15); }} placeholder="0"/></label>
        <div className="customer-statement-segment" role="group" aria-label="Entry direction">
          {([["all","All"],["credit","Credits"],["debit","Debits"]] as const).map(([value,label])=><button key={value} type="button" className={direction===value?"is-active":""} aria-pressed={direction===value} onClick={()=>{ setDirection(value); setVisibleCount(15); }}>{label}</button>)}
        </div>
        <button type="button" className="secondary-button customer-statement-reset" onClick={resetFilters}><RotateCcw size={13}/> Reset</button>
      </div>
      <div className="customer-statement-actions">
        <button type="button" className="secondary-button" onClick={refresh} disabled={ledger.isFetching}><RefreshCw size={13} className={ledger.isFetching?"customer-statement-spin":""}/>{ledger.isFetching?"Refreshing…":"Refresh"}</button>
        <button type="button" className="secondary-button" onClick={()=>void copySummary()}><Copy size={13}/> Copy summary</button>
        <button type="button" className="secondary-button" onClick={downloadJson}><Download size={13}/> JSON</button>
        <button type="button" className="secondary-button" onClick={downloadCsv}><FileSpreadsheet size={13}/> CSV</button>
        <button type="button" className="primary-button" onClick={printStatement}><Printer size={13}/> Print / PDF statement</button>
      </div>
      {feedback&&<div className="customer-statement-feedback" role="status">{feedback}</div>}
    </section>
    <div className="customer-statement-grid">
      <section className="settings-card customer-statement-recon" aria-label="Statement reconciliation">
        <div className="customer-statement-section-head"><div><span className="eyebrow">Reconciliation</span><h3>Credits, debits &amp; closing balance</h3></div><Sigma size={16}/></div>
        <div className="customer-statement-recon-rows">
          <div><span>Total credits</span><b className="is-positive">+{moneyUsd(totalCreditsUsd)}</b></div>
          <div><span>Total debits</span><b className="is-negative">−{moneyUsd(Math.abs(totalDebitsUsd))}</b></div>
          <div className="is-total"><span>Net movement</span><b className={netUsd>=0?"is-positive":"is-negative"}>{netUsd>=0?"+":"−"}{moneyUsd(Math.abs(netUsd))}</b></div>
          <div><span>Current available balance</span><b>{moneyUsd(availableUsd)}</b></div>
          <div><span>Locked / in active use</span><b>{moneyUsd(lockedUsd)}</b></div>
          <div className="is-total"><span>Total held on account</span><b>{moneyUsd(totalHeldUsd)}</b></div>
        </div>
        <div className="customer-statement-split">
          <div className="customer-statement-split-head"><span>Credit / debit mix</span><strong>{creditShare}% credit</strong></div>
          <div className="customer-statement-split-bar"><i style={{width:`${creditShare}%`}}/></div>
          <small>{creditCount} credits · {debitCount} debits in {periodLabel.toLowerCase()}</small>
        </div>
      </section>
      <section className="settings-card customer-statement-chart-card" aria-label="Monthly net movement">
        <div className="customer-statement-section-head"><div><span className="eyebrow">Trend</span><h3>Monthly net movement</h3></div><BarChart3 size={16}/></div>
        {monthly.length===0?<div className="customer-statement-empty"><PieChart size={18}/><span>No activity in this period yet.</span></div>:<div className="customer-statement-chart" role="img" aria-label="Monthly net movement chart">{monthly.map(([key,value])=><div className="customer-statement-chart-col" key={key}><div className="customer-statement-chart-track"><div className={`customer-statement-chart-bar ${value>=0?"is-credit":"is-debit"}`} style={{height:`${Math.max(6,Math.round(Math.abs(value)/maxAbsMonthly*100))}%`}}><span>{moneyUsd(value)}</span></div></div><small>{monthLabel(key)}</small></div>)}</div>}
      </section>
    </div>
    <section className="settings-card customer-statement-ledger" aria-label="Statement detail">
      <div className="customer-statement-section-head">
        <div><span className="eyebrow">Trading detail</span><h3>{filtered.length} {filtered.length===1?"entry":"entries"} · {periodLabel}</h3></div>
        <div className="customer-statement-sort" role="group" aria-label="Sort statement">
          <button type="button" className={sort==="date"?"is-active":""} aria-pressed={sort==="date"} onClick={()=>toggleSort("date")}>Date <ArrowUpDown size={12}/></button>
          <button type="button" className={sort==="amount"?"is-active":""} aria-pressed={sort==="amount"} onClick={()=>toggleSort("amount")}>Amount <ArrowUpDown size={12}/></button>
        </div>
      </div>
      {ledger.isLoading?<div className="customer-statement-empty" role="status"><WalletCards size={18}/><span>Loading your statement…</span></div>:ledger.isError?<div className="customer-statement-empty is-error" role="alert"><ShieldAlert size={18}/><span>We could not load your statement right now. <button type="button" onClick={refresh}>Retry</button></span></div>:filtered.length===0?<div className="customer-statement-empty"><FileSearch size={18}/><span>No entries match your search and filters. Try widening the period or clearing filters.</span></div>:<>
        <div className="customer-statement-table" role="table" aria-label="Statement entries">
          <div className="customer-statement-table-head" role="row"><span role="columnheader">Date</span><span role="columnheader">Type</span><span role="columnheader">Reference</span><span role="columnheader">Direction</span><span role="columnheader" className="is-right">Amount</span></div>
          {shown.map(entry=>{ const credit=entry.amountMinor>=0; return <div className="customer-statement-table-row" role="row" key={entry.id}>
            <span role="cell" className="customer-statement-date"><strong>{new Date(entry.createdAt).toLocaleDateString()}</strong><small>{new Date(entry.createdAt).toLocaleTimeString()}</small></span>
            <span role="cell" className="customer-statement-type"><i className={`customer-statement-dot ${credit?"is-credit":"is-debit"}`}/>{labelOf(entry.entryType)}</span>
            <span role="cell" className="customer-statement-ref"><Hash size={12}/>LED-{entry.id}</span>
            <span role="cell">{credit?<span className="customer-statement-pill is-credit"><TrendingUp size={12}/>Credit</span>:<span className="customer-statement-pill is-debit"><TrendingDown size={12}/>Debit</span>}</span>
            <span role="cell" className="is-right customer-statement-amount"><b className={credit?"is-positive":"is-negative"}>{credit?"+":"−"}{formatNative(entry.amountMinor,entry.currency)}</b><small>{moneyUsd(Math.abs(toUsd(entry.amountMinor,entry.currency)))}</small></span>
          </div>; })}
        </div>
        {visibleCount<sorted.length&&<button type="button" className="secondary-button customer-statement-more" onClick={()=>setVisibleCount(count=>count+15)}>Show {Math.min(15,sorted.length-visibleCount)} more <ChevronDown size={14}/></button>}
      </>}
    </section>
    <div className="customer-statement-foot"><ShieldCheck size={14}/><span>Statement figures are read directly from your live trading records and every amount reconciles to your balances. Download or print a copy for your records at any time.</span></div>
  </div>;
}
const PASSWORD_HERO_IMAGE = portalHeroArt(`
  <defs>
    <linearGradient id="pwbg" x1="0" y1="0" x2="0.35" y2="1"><stop offset="0" stop-color="#0c2a3d"/><stop offset="0.6" stop-color="#0a2233"/><stop offset="1" stop-color="#07192a"/></linearGradient>
    <linearGradient id="pwteal" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#2f8f8a"/><stop offset="1" stop-color="#146b6b"/></linearGradient>
    <linearGradient id="pwgold" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f0cd7e"/><stop offset="1" stop-color="#d9a63d"/></linearGradient>
  </defs>
  <rect width="640" height="360" fill="url(#pwbg)"/>
  <rect width="260" height="360" fill="url(#pwteal)" fill-opacity="0.18"/>
  <g stroke="#8fd6d0" stroke-opacity="0.07" stroke-width="1">${[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13].map((i) => `<line x1="0" y1="${i * 26}" x2="640" y2="${i * 26}"/>`).join("")}</g>
  <path d="M320 58 l106 41 v88 c0 63 -47 102 -106 120 -59 -18 -106 -57 -106 -120 v-88 Z" fill="#0b2536" stroke="url(#pwteal)" stroke-opacity="0.6" stroke-width="3"/>
  <path d="M320 84 l80 31 v70 c0 48 -35 79 -80 94 -45 -15 -80 -46 -80 -94 v-70 Z" fill="none" stroke="#8fd6d0" stroke-opacity="0.22" stroke-width="2"/>
  <rect x="288" y="170" width="64" height="56" rx="8" fill="url(#pwgold)"/>
  <path d="M301 170 v-15 a19 19 0 0 1 38 0 v15" fill="none" stroke="url(#pwgold)" stroke-width="10" stroke-linecap="round"/>
  <circle cx="320" cy="194" r="7" fill="#0b2536"/>
  <g stroke="url(#pwgold)" stroke-opacity="0.85" stroke-width="3" stroke-linecap="round">
    <line x1="72" y1="122" x2="180" y2="122"/><line x1="72" y1="150" x2="150" y2="150"/><line x1="72" y1="178" x2="180" y2="178"/>
  </g>
  <g fill="none" stroke="#8fd6d0" stroke-opacity="0.5" stroke-width="3">
    <circle cx="462" cy="258" r="16"/>
    <path d="M478 258 h58 M524 258 v14 M506 258 v12"/>
  </g>`);
type CustomerPasswordRule = { id:string; label:string; test:(value:string)=>boolean };
const customerPasswordRules: CustomerPasswordRule[] = [
  { id:"length", label:"At least 12 characters", test:value=>value.length>=12 },
  { id:"upper", label:"One uppercase letter (A–Z)", test:value=>/[A-Z]/.test(value) },
  { id:"lower", label:"One lowercase letter (a–z)", test:value=>/[a-z]/.test(value) },
  { id:"number", label:"One number (0–9)", test:value=>/\d/.test(value) },
  { id:"symbol", label:"One symbol (!@#$…)", test:value=>/[^A-Za-z0-9]/.test(value) },
  { id:"spaces", label:"No spaces in the password", test:value=>value.length>0&&!/\s/.test(value) },
];
const customerCommonPasswords = ["password","password1","password12","passw0rd","123456789012","qwertyuiop12","letmein12345","welcome12345","admin1234567","changeme1234","iloveyou1234","monkey123456"];
const customerPasswordLevels = ["Very weak","Weak","Fair","Good","Strong","Excellent"];
function customerPasswordStrength(value:string, email:string){
  const passed = customerPasswordRules.filter(rule=>rule.test(value)).length;
  const local = (email.split("@")[0]||"").trim().toLowerCase();
  const lower = value.toLowerCase();
  let score = passed;
  if(value.length>=16) score+=1;
  if(local.length>=3&&lower.includes(local)) score-=2;
  if(customerCommonPasswords.includes(lower)) score-=4;
  if(/^(.)\1+$/.test(value)) score-=3;
  score = Math.max(0, Math.min(5, score));
  return { passed, score, label:customerPasswordLevels[score]??"Very weak" };
}
function customerGenerateStrongPassword(length=16){
  const sets = ["ABCDEFGHJKLMNPQRSTUVWXYZ","abcdefghijkmnopqrstuvwxyz","23456789","!@#$%^&*_-+=?"];
  const all = sets.join("");
  const randomIndex = (max:number) => { const buffer = new Uint32Array(1); crypto.getRandomValues(buffer); return buffer[0]%max; };
  const chars = sets.map(set=>set[randomIndex(set.length)]);
  while(chars.length<length) chars.push(all[randomIndex(all.length)]);
  for(let i=chars.length-1;i>0;i--){ const j = randomIndex(i+1); const swap = chars[i]; chars[i] = chars[j]; chars[j] = swap; }
  return chars.slice(0,length).join("");
}
function CustomerPasswordCentre({push}:{push:(message:string)=>void}) {
  const me = trpc.auth.me.useQuery();
  const change = trpc.customer.changePassword.useMutation();
  const [current,setCurrent] = useState("");
  const [next,setNext] = useState("");
  const [confirm,setConfirm] = useState("");
  const [show,setShow] = useState({current:false,next:false,confirm:false});
  const [feedback,setFeedback] = useState<{tone:"ok"|"error";text:string}|null>(null);
  const email = me.data?.email || "";
  const strength = customerPasswordStrength(next, email);
  const matches = next.length>0 && next===confirm;
  const meetsRequirements = strength.passed===customerPasswordRules.length;
  const canSubmit = current.length>0 && meetsRequirements && matches && !change.isPending;
  const toggle = (field:"current"|"next"|"confirm") => setShow(prev=>({ ...prev, [field]: !prev[field] }));
  const toneClass = strength.score<=1?"is-weak":strength.score<=3?"is-fair":"is-strong";
  const submit = (event:any) => {
    event.preventDefault();
    setFeedback(null);
    if(!canSubmit) return;
    change.mutate({ currentPassword:current, newPassword:next }, {
      onSuccess: () => { setFeedback({ tone:"ok", text:"Your password has been updated. Other devices were signed out for your security." }); setCurrent(""); setNext(""); setConfirm(""); setShow({current:false,next:false,confirm:false}); push("Password updated"); },
      onError: (error) => setFeedback({ tone:"error", text:error.message || "We could not update your password right now." }),
    });
  };
  const suggest = () => { const value = customerGenerateStrongPassword(16); setNext(value); setConfirm(value); setShow(prev=>({ ...prev, next:true, confirm:true })); setFeedback({ tone:"ok", text:"A strong password was generated. Save it somewhere safe before updating." }); };
  const copySuggested = async () => { if(!next){ setFeedback({ tone:"error", text:"Generate a password first, then copy it." }); return; } try{ await navigator.clipboard.writeText(next); setFeedback({ tone:"ok", text:"Generated password copied to your clipboard." }); }catch{ setFeedback({ tone:"error", text:"Clipboard access is unavailable — copy the password manually." }); } };
  const clearForm = () => { setCurrent(""); setNext(""); setConfirm(""); setFeedback(null); change.reset(); };
  return <div className="customer-password">
    <section className="customer-password-hero">
      <img className="customer-password-hero-image" src={PASSWORD_HERO_IMAGE} alt="" aria-hidden="true" loading="lazy" />
      <div className="customer-password-hero-copy">
        <span className="eyebrow"><Fingerprint size={13}/> Password &amp; sign-in security</span>
        <h2>Change your password and keep your account locked down.</h2>
        <p>Update your password with a strong, unique passphrase. We verify your current password first, then sign out every other device so only you keep access.</p>
        <div className="customer-password-hero-chips">
          <span className="customer-password-chip"><ListChecks size={13}/> 12 characters minimum</span>
          <span className="customer-password-chip"><ShieldCheck size={13}/> Other devices signed out</span>
          <span className="customer-password-chip"><Timer size={13}/> Takes under a minute</span>
        </div>
      </div>
      <div className="customer-password-hero-glow" aria-hidden="true" />
    </section>
    <div className="customer-password-grid">
      <form className="settings-card customer-password-form" onSubmit={submit} aria-labelledby="customer-password-heading">
        <div className="customer-password-form-head"><div><span className="eyebrow">Update password</span><h3 id="customer-password-heading">Change your password</h3></div><span className={`customer-password-state${change.isPending?" is-busy":""}`} role="status"><span className="pulse" /> {change.isPending?"Securing…":"Protected"}</span></div>
        <label className="customer-password-field">
          <span className="customer-password-label"><Lock size={13}/> Current password</span>
          <div className="customer-password-input">
            <input type={show.current?"text":"password"} value={current} onChange={event=>setCurrent(event.target.value)} placeholder="Enter your current password" autoComplete="current-password" />
            <button type="button" onClick={()=>toggle("current")} aria-label={show.current?"Hide current password":"Show current password"}>{show.current?<EyeOff size={14}/>:<Eye size={14}/>}</button>
          </div>
        </label>
        <label className="customer-password-field">
          <span className="customer-password-label"><KeyRound size={13}/> New password</span>
          <div className="customer-password-input">
            <input type={show.next?"text":"password"} value={next} onChange={event=>setNext(event.target.value)} placeholder="Create a strong password" autoComplete="new-password" />
            <button type="button" onClick={()=>toggle("next")} aria-label={show.next?"Hide new password":"Show new password"}>{show.next?<EyeOff size={14}/>:<Eye size={14}/>}</button>
          </div>
          {next.length>0&&<div className={`customer-password-mini-meter ${toneClass}`} aria-hidden="true"><span style={{width:`${Math.round(strength.score/5*100)}%`}} /></div>}
        </label>
        <label className="customer-password-field">
          <span className="customer-password-label"><ShieldCheck size={13}/> Confirm new password</span>
          <div className="customer-password-input">
            <input type={show.confirm?"text":"password"} value={confirm} onChange={event=>setConfirm(event.target.value)} placeholder="Re-enter the new password" autoComplete="new-password" />
            <button type="button" onClick={()=>toggle("confirm")} aria-label={show.confirm?"Hide confirmation":"Show confirmation"}>{show.confirm?<EyeOff size={14}/>:<Eye size={14}/>}</button>
          </div>
          {confirm.length>0&&<small className={`customer-password-match${matches?" is-ok":" is-bad"}`}>{matches?<><Check size={11}/> Passwords match</>:<><X size={11}/> Passwords do not match</>}</small>}
        </label>
        {feedback&&<div className={`customer-password-feedback${feedback.tone==="error"?" error":""}`} role={feedback.tone==="error"?"alert":"status"}>{feedback.tone==="error"?<AlertTriangle size={14}/>:<CheckCircle2 size={14}/>}<span>{feedback.text}</span></div>}
        <div className="customer-password-actions">
          <button type="button" className="secondary-button" onClick={clearForm} disabled={change.isPending}><RotateCcw size={14}/> Clear</button>
          <button type="button" className="secondary-button" onClick={suggest} disabled={change.isPending}><Wand2 size={14}/> Suggest</button>
          <button type="submit" className="primary-button" disabled={!canSubmit}>{change.isPending?"Updating…":"Update password"} <Check size={14}/></button>
        </div>
        <p className="customer-password-hint"><ShieldAlert size={13}/> Changing your password signs out every other device signed in to your account.</p>
      </form>
      <section className="settings-card customer-password-strength" aria-label="Password strength">
        <div className="customer-password-form-head"><div><span className="eyebrow">Strength meter</span><h3>How strong is it?</h3></div><Gauge size={16}/></div>
        <div className={`customer-password-meter ${toneClass}`}>
          <div className="customer-password-meter-bars" aria-hidden="true">{[0,1,2,3,4].map(index=><span key={index} className={index<strength.score?"is-on":""} />)}</div>
          <div className="customer-password-meter-copy"><strong>{next?strength.label:"Waiting for input"}</strong><small>{strength.passed} of {customerPasswordRules.length} requirements met</small></div>
        </div>
        <ul className="customer-password-checks">
          {customerPasswordRules.map(rule=>{ const ok = rule.test(next); return <li key={rule.id} className={ok?"is-ok":""}>{ok?<Check size={13}/>:<X size={13}/>}<span>{rule.label}</span></li>; })}
        </ul>
        <div className="customer-password-generator">
          <div><span className="eyebrow">Generator</span><p>Not sure? Generate a 16-character password mixing upper and lower case, numbers and symbols.</p></div>
          <div className="customer-password-generator-actions">
            <button type="button" className="secondary-button" onClick={suggest}><Wand2 size={14}/> Generate</button>
            <button type="button" className="secondary-button" onClick={()=>void copySuggested()}><Copy size={14}/> Copy</button>
          </div>
        </div>
      </section>
    </div>
    <div className="customer-password-guides">
      <section className="settings-card customer-password-guide" aria-label="How to create a strong password">
        <div className="customer-password-guide-head"><span className="customer-password-guide-icon"><Lightbulb size={16}/></span><div><span className="eyebrow">Strong passwords</span><h3>How to create a strong password</h3></div></div>
        <ul>
          <li><CheckCircle2 size={13}/> Use at least 12–16 characters — length matters more than complexity.</li>
          <li><CheckCircle2 size={13}/> Mix upper and lower case letters, numbers and symbols.</li>
          <li><CheckCircle2 size={13}/> Build a passphrase of unrelated words, e.g. “Copper-Lantern-41-River!”.</li>
          <li><CheckCircle2 size={13}/> Never reuse a password from another site or service.</li>
          <li><AlertTriangle size={13}/> Avoid names, birthdays, “password”, “123456” and keyboard runs.</li>
        </ul>
      </section>
      <section className="settings-card customer-password-guide" aria-label="How to keep your password safe">
        <div className="customer-password-guide-head"><span className="customer-password-guide-icon"><Fingerprint size={16}/></span><div><span className="eyebrow">Staying safe</span><h3>How to keep your password safe</h3></div></div>
        <ul>
          <li><CheckCircle2 size={13}/> Use a reputable password manager to store unique passwords.</li>
          <li><CheckCircle2 size={13}/> Turn on two-factor authentication for an extra layer of protection.</li>
          <li><CheckCircle2 size={13}/> Never share your password — our team will never ask you for it.</li>
          <li><CheckCircle2 size={13}/> Only sign in from trusted devices and secure networks.</li>
          <li><ShieldAlert size={13}/> Report anything suspicious to support straight away.</li>
        </ul>
      </section>
    </div>
    <div className="customer-password-foot"><ShieldCheck size={14}/><span>Your password is stored as a salted scrypt hash — we never see or keep it in plain text. Updates verify your current password first and take effect immediately.</span></div>
  </div>;
}
function CustomerPreferencePanel({itemId,push}:{itemId:string;push:(message:string)=>void}) {
  const item = customerPreferenceItems.find(x => x.id === itemId) || customerPreferenceItems[0];
  const Icon = item.icon;
  const isClosure=item.id==="close-account";
  const isPersonal=item.id==="personal-details";
  const isStatements=item.id==="statements";
  const isSignIn=item.id==="signin-authentication";
  const isDevicesSessions=item.id==="devices-sessions";
  const isApiAccess=item.id==="api-access";
  const isWithdrawalPin=item.id==="withdrawal-security";
  const isLoginActivity=item.id==="login-activity";
  const isLanguageRegion=item.id==="language-region";
  const action = item.id === "close-account" ? "Review closure requirements" : item.id === "api-access" ? "Review API permissions" : item.id === "statements" ? "Open statements centre" : "Save preference";
  return <div className="arb-page portal-page settings-page customer-preference-page">
    <div className="portal-page-top"><div><div className="eyebrow">{customerPreferenceGroups.find(group => group.items.some(x => x.id === item.id))?.label}</div><h1>{item.label}</h1><p>{isClosure?"We are sorry to see you considering leaving Arbitrade. If something has not worked as expected, your feedback helps us improve.":isPersonal?"Keep your first name, last name, gender, country, state, address, and telephone up to date, and save changes whenever you need.":isStatements?"Search, filter, reconcile, and download a complete accounting statement of your credits, debits, and closing balances.":isSignIn?"Change your password with a strong passphrase, learn how to build one, and get practical guidance on keeping it safe.":isDevicesSessions?"Review every device that has accessed your workspace, rename the ones you know, and block any device you do not recognise. Blocking signs that device out immediately and stops it signing in until an administrator restores it.":isLoginActivity?"Review every sign-in to your account for the last seven days: the device, location and network address used, newest first. Older records are cleared automatically so no stale sign-in log or residue is kept.":isLanguageRegion?"Choose the language the entire workspace is displayed in, and the country time zone used across your account. Your language choice applies everywhere — including the sign-in and sign-up pages — and remains until you change or reset it.":item.description}</p></div><span className="admin-live-chip"><span className="pulse"/> {isClosure?"Account closure review":isPersonal?"Editable profile":isStatements?"Exchange-settled statements":isSignIn?"Protected sign-in":isDevicesSessions?"Device access control":isLoginActivity?"Seven-day sign-in log":isLanguageRegion?"Language & time":"Account preference"}</span></div>
    {isClosure?<Suspense fallback={<div className="test-notice" role="status">Loading account-closure request…</div>}><CustomerAccountClosurePanel push={push}/></Suspense>:isPersonal?<CustomerPersonalDetailsContent push={push}/>:isStatements?<CustomerStatementsCentre push={push}/>:isSignIn?<CustomerPasswordCentre push={push}/>:isDevicesSessions?<Suspense fallback={<div className="test-notice" role="status">Loading trusted devices…</div>}><CustomerTrustedDevicesPanel push={push}/></Suspense>:isWithdrawalPin?<Suspense fallback={<div className="test-notice" role="status">Loading Withdrawal PIN…</div>}><CustomerWithdrawalPinPanel push={push}/></Suspense>:isLoginActivity?<Suspense fallback={<div className="test-notice" role="status">Loading sign-in activity…</div>}><CustomerSignInActivity push={push}/></Suspense>:isLanguageRegion?<Suspense fallback={<div className="test-notice" role="status">Loading language &amp; time…</div>}><CustomerLanguageTimezonePanel push={push}/></Suspense>:isApiAccess?<Suspense fallback={<div className="test-notice" role="status">Loading API access…</div>}><CustomerApiAccessPanel/></Suspense>:<>
      <div className="preference-hero"><div className="preference-hero-icon"><Icon size={22}/></div><div><span className="eyebrow">WiseBond account controls</span><h2>{item.label}</h2><p>These controls are designed around clear ownership, secure access, and an auditable customer experience.</p></div></div>
      <div className="preference-card-grid"><div className="settings-card preference-card"><div className="settings-card-icon"><Icon size={18}/></div><h2>{item.label}</h2><p>{item.description}</p><button className="primary-button" onClick={()=>push(item.label + " settings opened")}>{action} <ArrowUpRight size={14}/></button></div><div className="settings-card preference-card preference-card-secondary"><div className="settings-card-icon"><ShieldCheck size={18}/></div><h2>Protected workspace</h2><p>Changes remain subject to account status, administrator policy, and server-side security checks. No setting on this page moves funds by itself.</p><span className="preference-status"><CheckCircle2 size={14}/> Ready for secure configuration</span></div></div>
    </>}
    <div className="test-notice"><ShieldCheck size={14}/><span>Account preferences are presented in the authenticated customer workspace. Provider-dependent actions remain disabled until the required integration is configured and approved.</span></div>
  </div>;
}
const customerResourceNavigation: Array<{id:string;label:string;group:string;description:string;icon:any;planned?:boolean}> = [
  {id:"whitepaper",label:"Whitepaper",group:"Project & Investment",description:"A structured overview of the platform thesis, operating model, architecture, and investment review principles.",icon:BookOpen},
  {id:"tokenomics",label:"Tokenomics",group:"Project & Investment",description:"Token model information will be published here if and when a formal token offering is approved.",icon:Scale,planned:true},
  {id:"roadmap",label:"Roadmap",group:"Project & Investment",description:"A transparent view of delivery phases, milestones, and the priorities shaping the WiseBond platform.",icon:MapIcon},
  {id:"investment-research",label:"Research",group:"Project & Investment",description:"Research context, market signals, and decision-support notes designed to help customers review opportunities carefully.",icon:Library},
  {id:"knowledge-base",label:"Knowledge Base",group:"Knowledge & Support",description:"A practical starting point for understanding account workflows, balances, investment review, and support options.",icon:BookMarked},
  {id:"documentation",label:"Documentation",group:"Knowledge & Support",description:"Clear documentation for how the customer workspace, operating controls, and review flows work.",icon:FileText},
  {id:"faqs",label:"FAQs",group:"Knowledge & Support",description:"Frequently asked questions about account access, platform workflows, investment information, and support.",icon:CircleHelp},
  {id:"trading-guides",label:"Trading Guides",group:"Knowledge & Support",description:"Educational guides for reviewing market workflows, opportunity information, and risk before action.",icon:Activity},
  {id:"risk-disclosure",label:"Risk Disclosure",group:"Transparency & Updates",description:"Important risk information to review before relying on any indicative figure, opportunity, or platform workflow.",icon:ShieldAlert},
  {id:"legal-documents",label:"Legal Documents",group:"Transparency & Updates",description:"Terms, policies, notices, and formal documents governing the customer relationship.",icon:Scale},
  {id:"news-updates",label:"News & Updates",group:"Transparency & Updates",description:"Platform announcements, release notes, and material customer-facing updates.",icon:Newspaper},
];
const customerResourceIds = new Set(customerResourceNavigation.map(item=>item.id));
// Every destination the customer workspace can render. Used to validate a section
// restored from the URL so a stale or hand-edited link cannot open an empty page.
const CUSTOMER_SECTIONS = new Set<string>([
  "dashboard","intelligence","opportunities","wallet","deposit","withdraw","console","account","security","privacy",
  "kyc","activity","notifications","advanced","support","yield","tender-bid",
  ...customerInvestmentNavigation.map(item=>item.id),
  ...customerPreferenceItems.map(item=>item.id),
  ...customerResourceNavigation.map(item=>item.id),
]);
function CustomerResourcePanel({resourceId}:{resourceId:string}) { const resource=customerResourceNavigation.find(item=>item.id===resourceId)||customerResourceNavigation[0]; const Icon=resource.icon; return <div className="arb-page portal-page customer-resource-page"><div className="portal-page-top"><div><div className="eyebrow">{resource.group}</div><h1>{resource.label}</h1><p>{resource.description}</p></div><span className="admin-live-chip"><span className="pulse"/> {resource.planned?"Planned feature":"Customer resource"}</span></div><div className="customer-resource-hero"><div className="customer-resource-hero-icon"><Icon size={24}/></div><div><span className="eyebrow">WiseBond information centre</span><h2>{resource.label}</h2><p>{resource.planned?"This page is reserved for a future, formally approved feature. No token sale, token balance, token transfer, or token commitment is active from this workspace.":"This resource is part of the customer information centre and is designed to keep important context visible before a customer takes action."}</p></div></div><div className="customer-resource-panel-grid"><div className="customer-panel"><div className="eyebrow">What belongs here</div><h2>{resource.label} content</h2><p>{resource.description}</p><div className="test-notice"><ShieldCheck size={14}/><span>{resource.planned?"Planned and clearly labelled · not a live offering":"Content is presented for review and education. It does not move funds or affect your balance."}</span></div></div><div className="customer-panel"><div className="eyebrow">Customer protection</div><h2>Review before action</h2><p>Any future action will remain subject to eligibility, administrator policy, provider status, and a separate server-side confirmation step.</p><div className="preference-status"><CheckCircle2 size={14}/> Account-linked workspace</div></div></div></div>; }
type CustomerDailySummary = { offersAllowance:number; offersUsed:number; offersRemaining:number; allOffersUsed:boolean; earnedTodayUsd:number; nextOfferAvailableAt:string|null; windowPeriod?:string };
function formatCustomerUsd(value:number){ return `$${Number(value||0).toLocaleString(undefined,{minimumFractionDigits:2,maximumFractionDigits:2})}`; }
function formatNextOfferAvailability(iso:string|null|undefined,nowMs:number=Date.now()){ if(!iso) return "Available now"; const at=new Date(iso); if(Number.isNaN(at.getTime())||at.getTime()<=nowMs) return "Available now"; const options:Intl.DateTimeFormatOptions={weekday:"short",month:"short",day:"numeric",hour:"2-digit",minute:"2-digit"}; const tz=readStoredTimezone(); return at.toLocaleString(undefined,isKnownTimezone(tz)?{...options,timeZone:tz}:options); }
/**
 * Live countdown to the server-issued next-offer time. Anchored to the feed's
 * server clock (never the browser wall clock) and re-rendered every second, so
 * the value is correct at the exact moment the offers are due to unlock.
 */
function formatNextOfferCountdown(iso:string|null|undefined,nowMs:number){
  if(!iso) return "Available now";
  const at=new Date(iso).getTime();
  if(!Number.isFinite(at)) return "Available now";
  const remaining=at-nowMs;
  if(remaining<=0) return "Available now";
  const total=Math.floor(remaining/1000);
  const days=Math.floor(total/86400),hours=Math.floor((total%86400)/3600),minutes=Math.floor((total%3600)/60),seconds=total%60;
  const pad=(value:number)=>String(value).padStart(2,"0");
  if(days>0) return `${days}d ${pad(hours)}h ${pad(minutes)}m`;
  if(hours>0) return `${pad(hours)}h ${pad(minutes)}m ${pad(seconds)}s`;
  return `${pad(minutes)}m ${pad(seconds)}s`;
}
/** Server-anchored "now" that ticks every second, independent of the device clock. */
function useAnchoredNow(serverTime?:string){
  const anchorRef=useRef<ReturnType<typeof createServerClockAnchor>>(null);
  const read=()=>serverNowMilliseconds(anchorRef.current,typeof performance!=="undefined"?performance.now():Date.now())??Date.now();
  const [now,setNow]=useState<number>(()=>read());
  useEffect(()=>{ const anchor=createServerClockAnchor(serverTime,typeof performance!=="undefined"?performance.now():Date.now()); if(anchor) anchorRef.current=anchor; setNow(read()); },[serverTime]);
  // Ticks once a second, but only while the tab is visible: a hidden tab has no
  // viewer, so re-rendering this countdown every second is pure wasted work.
  useEffect(()=>{ const id=window.setInterval(()=>{if(!isPollingDocumentVisible())return;setNow(read())},1000); return ()=>window.clearInterval(id); },[]);
  return now;
}

function CustomerDailyOfferRecord({summary,variant="band",serverTime}:{summary?:CustomerDailySummary;variant?:"band"|"header";serverTime?:string}) {
  const allowance=summary?.offersAllowance||0;
  const used=summary?.offersUsed||0;
  const nextOfferNowMs=useAnchoredNow(serverTime);
  const remaining=summary?summary.offersRemaining:undefined;
  const earnedToday=summary?.earnedTodayUsd||0;
  const percent=allowance>0?Math.min(100,Math.max(0,Math.round((used/allowance)*100))):0;
  if(variant==="header") return <div className="customer-daily-offer-record--header" role="status" aria-live="polite" aria-label="Today's trade record">
    <span className="customer-daily-offer-record__aurora" aria-hidden="true" />
    <div className="customer-daily-offer-record__grid">
      <div className="customer-daily-offer-record__tile tone-teal"><span className="customer-daily-offer-record__icon" aria-hidden="true"><Coins size={13}/></span><span className="customer-daily-offer-record__label">Available</span><strong>{summary?remaining:"—"}</strong></div>
      <div className="customer-daily-offer-record__tile tone-blue"><span className="customer-daily-offer-record__icon" aria-hidden="true"><Activity size={13}/></span><span className="customer-daily-offer-record__label">Used</span><strong>{summary?used:"—"}</strong></div>
      <div className="customer-daily-offer-record__tile tone-gold"><span className="customer-daily-offer-record__icon" aria-hidden="true"><CircleDollarSign size={13}/></span><span className="customer-daily-offer-record__label">Profit</span><strong className="customer-daily-offer-record__money">{summary?formatCustomerUsd(earnedToday):"—"}</strong></div>
      <div className="customer-daily-offer-record__tile tone-violet"><span className="customer-daily-offer-record__icon" aria-hidden="true"><Clock size={13}/></span><span className="customer-daily-offer-record__label">Next</span><strong>{summary?formatNextOfferCountdown(summary.nextOfferAvailableAt,nextOfferNowMs):"—"}</strong></div>
    </div>
  </div>;
  return <div className="customer-daily-offer-record arb-page" role="status" aria-live="polite">
    <span className="customer-daily-offer-record__aurora" aria-hidden="true" />
    <div className="customer-daily-offer-record__head">
      <span className="eyebrow"><Activity size={13}/> Today&apos;s trade record</span>
      <small className="customer-daily-offer-record__live"><i aria-hidden="true"/> {summary?"Live from your account":"Syncing your daily record…"}</small>
    </div>
    <div className="customer-daily-offer-record__grid">
      <div className="customer-daily-offer-record__tile tone-teal"><span className="customer-daily-offer-record__icon" aria-hidden="true"><Coins size={15}/></span><span className="customer-daily-offer-record__label">Offers Remain</span><strong>{summary?remaining:"—"}</strong><small>of {summary?allowance:"—"} daily offers</small></div>
      <div className="customer-daily-offer-record__tile tone-blue"><span className="customer-daily-offer-record__icon" aria-hidden="true"><Activity size={15}/></span><span className="customer-daily-offer-record__label">Offers Used</span><strong>{summary?used:"—"}</strong><small>consumed this window</small></div>
      <div className="customer-daily-offer-record__tile tone-gold"><span className="customer-daily-offer-record__icon" aria-hidden="true"><CircleDollarSign size={15}/></span><span className="customer-daily-offer-record__label">Today Profit</span><strong className="customer-daily-offer-record__money">{summary?formatCustomerUsd(earnedToday):"—"}</strong><small>credited to your wallet</small></div>
      <div className="customer-daily-offer-record__tile tone-violet"><span className="customer-daily-offer-record__icon" aria-hidden="true"><Clock size={15}/></span><span className="customer-daily-offer-record__label">Next Offers</span><strong>{summary?formatNextOfferCountdown(summary.nextOfferAvailableAt,nextOfferNowMs):"—"}</strong><small>{summary?.allOffersUsed?"All daily offers used":"More offers may still arrive"}</small></div>
    </div>
    <div className="customer-daily-offer-record__meter" aria-hidden="true"><i style={{width:`${percent}%`}}/></div>
  </div>;
}

function CustomerDailyLimitAlert({summary,onOpen,onUpgrade,userName}:{summary?:CustomerDailySummary;onOpen:()=>void;onUpgrade:()=>void;userName?:string|null}) {
  const balances=trpc.customer.balances.useQuery(undefined,{refetchInterval:false});
  const [visible,setVisible]=useState(false);
  // A live trading pop-up (.center-opportunity-toast) is a centred, time-critical
  // overlay. This daily-limit notice is also a centred modal, so if both render
  // at once the notice's full-screen scrim sits above the pop-up and swallows
  // every click (Trade Details, provenance, Minimize, Close). The notice yields
  // to the pop-up: it never opens over a visible trade pop-up and closes at once
  // if one appears. Because the session marker is written only when the notice
  // actually shows, it is deferred — not lost — and still appears once the trade
  // pop-up is gone.
  const [popupVisible,setPopupVisible]=useState(()=>typeof document!=="undefined"&&!!document.querySelector(".center-opportunity-toast"));
  useEffect(()=>{
    const onPopupState=(event:Event)=>{const detail=(event as CustomEvent<{visible?:boolean}>).detail||{};setPopupVisible(Boolean(detail.visible));};
    window.addEventListener("arbitrade:customer-popup-state",onPopupState);
    return()=>window.removeEventListener("arbitrade:customer-popup-state",onPopupState);
  },[]);
  useEffect(()=>{ if(popupVisible) setVisible(false); },[popupVisible]);
  const evaluated=useRef(false);
  useEffect(()=>{
    if(!summary) return;
    if(!summary.allOffersUsed) return;
    if(popupVisible) return;
    if(evaluated.current) return;
    evaluated.current=true;
    const marker=String(summary.nextOfferAvailableAt||"1");
    let alreadyShown="";
    try{ alreadyShown=window.sessionStorage.getItem("wisebond-daily-offers-used-notice")||""; }catch{}
    if(alreadyShown===marker) return;
    try{ window.sessionStorage.setItem("wisebond-daily-offers-used-notice",marker); }catch{}
    setVisible(true);
  },[summary,popupVisible]);
  if(!visible) return null;
  const earnedTotalUsd=Number(balances.data?.summary.earnedUsd||0);
  const firstName=(userName||"").trim().split(/\s+/)[0]||"there";
  return <div className="customer-daily-limit-alert" role="dialog" aria-modal="true" aria-labelledby="customer-daily-limit-title">
    <button type="button" className="customer-daily-limit-alert__scrim" aria-label="Close daily offers notice" onClick={()=>setVisible(false)}/>
    <div className="customer-daily-limit-alert__card">
      <button type="button" className="customer-daily-limit-alert__close" aria-label="Close daily offers notice" onClick={()=>setVisible(false)}><X size={16}/></button>
      <span className="customer-daily-limit-alert__spark"><Zap size={20}/></span>
      <div className="eyebrow">Daily offers complete</div>
      <h2 id="customer-daily-limit-title">You&apos;ve used all your offers for today, {firstName}</h2>
      <p>Every offer in today&apos;s trading window is complete. Here is where your account stands — and why upgrading keeps you earning.</p>
      <div className="customer-daily-limit-alert__stats">
        <div><span>Offers used today</span><strong>{summary?.offersUsed||0}</strong><small>of {summary?.offersAllowance||0} available today</small></div>
        <div><span>Profit earned today</span><strong>{formatCustomerUsd(summary?.earnedTodayUsd||0)}</strong><small>credited to your wallet today</small></div>
        <div><span>Total profit earned</span><strong>{formatCustomerUsd(earnedTotalUsd)}</strong><small>lifetime rewards from live trading</small></div>
        <div><span>Next offers available</span><strong>{formatNextOfferAvailability(summary?.nextOfferAvailableAt)}</strong><small>new offers unlock automatically</small></div>
      </div>
      <div className="customer-daily-limit-alert__why">
        <strong>Why upgrade to a higher tier?</strong>
        <p>A higher tier raises your daily offer allowance and your earning capacity on every trade, so your account works more offers and compounds faster each day. Upgrade to unlock more offers and earn more.</p>
      </div>
      <div className="customer-daily-limit-alert__actions">
        <button type="button" className="portal-action" onClick={()=>{setVisible(false);onUpgrade();}}><Sparkles size={15}/> Upgrade to earn more</button>
        <button type="button" className="secondary-button" onClick={()=>{setVisible(false);onOpen();}}>View my opportunities</button>
      </div>
    </div>
  </div>;
}

// Each wallet's Deposit button opens this section for that one currency only.
// Fiat currencies (USD/EUR/GBP) render the bank-transfer page; BTC/ETH/USDT
// render the crypto address page. The two are never combined, so no deposit
// page ever shows another currency's content.
function CustomerDepositPage(){
  const [currency,setCurrency]=useState(()=>currentDepositCurrency("USD"));
  useEffect(()=>subscribeDepositCurrency(setCurrency),[]);
  const crypto=isCryptoDepositCurrency(currency);
  return <div className="arb-page portal-page"><Suspense fallback={<div className="empty-records" role="status">Loading deposit page…</div>}>{crypto?<CustomerCryptoDeposits key={currency} initialChain={currency}/>:<CustomerBankDeposits key={currency} initialCurrency={currency}/>}</Suspense></div>;
}

function CustomerWorkspace({user}:{user:{name:string|null;email:string|null}}) { const railLogout=trpc.auth.logout.useMutation({onSuccess:()=>{window.location.replace("/customer")},onError:()=>{window.alert("Secure logout could not be confirmed. Your session may still be active. Please retry logout.")}}); const soundSettingsQuery=trpc.customer.soundSettings.useQuery(undefined,{refetchInterval:(query)=>visibilityAwareRefetchInterval(15000,query.state.fetchFailureCount)}); const adminSounds={...defaultSoundSettings,...(soundSettingsQuery.data||{})} as SoundSettings; useEffect(()=>{applyActiveSoundSettings(soundSettingsQuery.data as Partial<SoundSettings>|null|undefined);},[soundSettingsQuery.data]); useEffect(()=>{installNotificationAudioUnlockOnFirstGesture();},[]); const utils=trpc.useUtils(); useEffect(()=>{let cancelled=false;const run=()=>{if(!cancelled)void primeCustomerDeskSession(utils)};/* Defer the desk-head primer until the browser is idle (or shortly after mount on browsers without requestIdleCallback) so the sign-in-critical requests — session, wallet balance and package summary — own the first window instead of competing with a ten-desk catalogue fetch. */const ric=(window as any).requestIdleCallback as undefined|((cb:()=>void,opts?:{timeout:number})=>number);if(typeof ric==="function"){const handle=ric(run,{timeout:2500});return()=>{cancelled=true;(window as any).cancelIdleCallback?.(handle)}}const timer=window.setTimeout(run,1200);return()=>{cancelled=true;window.clearTimeout(timer)}},[utils]); const opportunityMeta=trpc.customer.opportunities.useQuery(undefined,{refetchInterval:(query)=>visibilityAwareRefetchInterval(CUSTOMER_OPPORTUNITY_POLL_INTERVAL_MS,query.state.fetchFailureCount),refetchOnWindowFocus:true}); const seenAutoTradeIds=useRef<Set<number>>(new Set()); const seenSettledIds=useRef<Set<number>>(new Set()); const {section,setSection}=usePortalRouteState("dashboard",CUSTOMER_SECTIONS); const uiOverridesQuery=trpc.customer.uiOverrides.useQuery(undefined,{refetchInterval:(query)=>visibilityAwareRefetchInterval(60000,query.state.fetchFailureCount),refetchOnWindowFocus:true}); const overrideEngine=useRef<ReturnType<typeof createUiOverrideEngine>|null>(null); useEffect(()=>{const engine=createUiOverrideEngine();overrideEngine.current=engine;return()=>{engine.destroy();overrideEngine.current=null}},[]); useEffect(()=>{overrideEngine.current?.setRules(uiOverridesQuery.data||[])},[uiOverridesQuery.data]); useEffect(()=>{overrideEngine.current?.refresh()},[section]); const themeColorsQuery=trpc.themeColors.useQuery(undefined,{refetchInterval:(query)=>visibilityAwareRefetchInterval(60000,query.state.fetchFailureCount)}); const themeColorEngine=useRef<ReturnType<typeof createThemeColorEngine>|null>(null); useEffect(()=>{const engine=createThemeColorEngine();themeColorEngine.current=engine;return()=>{engine.destroy();themeColorEngine.current=null}},[]); useEffect(()=>{themeColorEngine.current?.setRules(themeColorsQuery.data||[])},[themeColorsQuery.data]); const reportUiStrings=trpc.customer.reportUiStrings.useMutation(); const reportUiStringsRef=useRef(reportUiStrings.mutate); reportUiStringsRef.current=reportUiStrings.mutate; useEffect(()=>{const timer=window.setTimeout(()=>{const engine=overrideEngine.current;if(!engine)return;const strings=engine.collectRenderedStrings();if(strings.length)reportUiStringsRef.current({section,strings})},2200);return()=>window.clearTimeout(timer)},[section]); const [mobilePrimaryMenuOpen,setMobilePrimaryMenuOpen]=useState(false); const navigateCustomerSection=(id:string)=>{setSection(id);setMobilePrimaryMenuOpen(false)}; useEffect(()=>{const go=(event:Event)=>{const id=(event as CustomEvent<string>).detail;if(typeof id==="string")navigateCustomerSection(id)};window.addEventListener("arbitrade:customer-navigate",go);return()=>window.removeEventListener("arbitrade:customer-navigate",go)},[]); useEffect(()=>{const signOut=()=>{try{window.sessionStorage.removeItem("wisebond-daily-offers-used-notice")}catch{}clearTenderDeskHead();void clearTenderCatalogueWindow();railLogout.mutate()};window.addEventListener("arbitrade:logout",signOut);return()=>window.removeEventListener("arbitrade:logout",signOut)},[]); const [touchMenu,setTouchMenu]=useState(false); useEffect(()=>{const detect=()=>setTouchMenu(window.matchMedia("(max-width: 1100px)").matches||navigator.maxTouchPoints>0||"ontouchstart" in window||/(Android|iPhone|iPad|iPod|Mobile)/i.test(navigator.userAgent)); detect(); window.addEventListener("resize",detect); return()=>window.removeEventListener("resize",detect)},[]); const [sound,setSound]=useState(()=>typeof window!=="undefined"&&window.localStorage.getItem("wisebond-sound-effects")==="on"); const [soundBlocked,setSoundBlocked]=useState(false); useEffect(()=>{const handleBlocked=()=>{setSoundBlocked(true)};window.addEventListener("arbitrade:notification-audio-blocked",handleBlocked);return()=>window.removeEventListener("arbitrade:notification-audio-blocked",handleBlocked)},[]); useEffect(()=>{if(typeof window!=="undefined") window.localStorage.setItem("wisebond-sound-effects",sound?"on":"off")},[sound]); const [desktopAlerts,setDesktopAlerts]=useState(()=>typeof window!=="undefined"&&window.localStorage.getItem(DESKTOP_ALERTS_STORAGE_KEY)==="on"); useEffect(()=>{if(typeof window!=="undefined") window.localStorage.setItem(DESKTOP_ALERTS_STORAGE_KEY,desktopAlerts?"on":"off")},[desktopAlerts]); const [toasts,setToasts]=useState<Array<{id:number;message:string;kind:"credit"|"debit"|"info"}>>([]);
  const playMoneyTone=(kind:"credit"|"debit"|"info",volumePercent=100)=>{
    try{
      const AudioCtx=window.AudioContext||(window as any).webkitAudioContext;
      if(!AudioCtx) return;
      const ctx=new AudioCtx();
      const osc=ctx.createOscillator();
      const gain=ctx.createGain();
      osc.type="sine";
      const now=ctx.currentTime;
      const peak=Math.max(0.0001,Math.min(1,normalizeNotificationVolume(volumePercent)/100)*0.07);
      if(kind==="credit"){osc.frequency.setValueAtTime(523.25,now);osc.frequency.exponentialRampToValueAtTime(783.99,now+0.12);}
      else if(kind==="debit"){osc.frequency.setValueAtTime(392,now);osc.frequency.exponentialRampToValueAtTime(261.63,now+0.14);}
      else{osc.frequency.setValueAtTime(660,now);}
      gain.gain.setValueAtTime(0.0001,now);
      gain.gain.exponentialRampToValueAtTime(peak,now+0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001,now+0.28);
      osc.connect(gain); gain.connect(ctx.destination); osc.start(); osc.stop(now+0.3);
      window.setTimeout(()=>void ctx.close(),400);
    }catch{/* ignore audio failures */}
  };
  const push=(message:string)=>{
    const kind:("credit"|"debit"|"info")=/^[+＋]/.test(message.trim())||/\bcredited\b/i.test(message)?"credit"
      :/^[−\-–]/.test(message.trim())||/\bdeducted\b|\blocked\b|\bdebit/i.test(message)?"debit":"info";
    const id=Date.now()+Math.floor(Math.random()*1000);
    setToasts((x)=>[{id,message,kind},...x].slice(0,5));
    if(sound&&adminSounds.enabled) playMoneyTone(kind,adminSounds.volume);
    window.setTimeout(()=>setToasts((x)=>x.filter((m)=>m.id!==id)),5600);
  };
  useEffect(()=>{
    const autoTrades:any[]=opportunityMeta.data?.autoTrades||[];
    const settled:any[]=opportunityMeta.data?.settled||[];
    let shouldRefreshBalances=false;
    for(const trade of autoTrades){
      const id=Number(trade.tradeId||trade.id);
      if(!Number.isSafeInteger(id)||id<1||seenAutoTradeIds.current.has(id)) continue;
      seenAutoTradeIds.current.add(id);
      shouldRefreshBalances=true;
      const currency=String(trade.currency||"USD").toUpperCase();
      const amount=Number(trade.amountMinor||trade.principalMinor||0);
      const scale=currency==="BTC"||currency==="ETH"?8:2;
      const pretty=(amount/Math.pow(10,scale)).toLocaleString(undefined,{minimumFractionDigits:2,maximumFractionDigits:scale});
      push(`−${pretty} ${currency} deducted · capital locked into trade ${trade.symbol||id}`);
    }
    for(const settlement of settled){
      const id=Number(settlement.tradeId||settlement.id);
      if(!Number.isSafeInteger(id)||id<1||seenSettledIds.current.has(id)) continue;
      seenSettledIds.current.add(id);
      shouldRefreshBalances=true;
      const currency=String(settlement.currency||"USD").toUpperCase();
      const total=Number(settlement.totalMinor||0);
      const reward=Number(settlement.rewardMinor||0);
      const scale=currency==="BTC"||currency==="ETH"?8:2;
      const prettyTotal=(total/Math.pow(10,scale)).toLocaleString(undefined,{minimumFractionDigits:2,maximumFractionDigits:scale});
      const prettyReward=(reward/Math.pow(10,scale)).toLocaleString(undefined,{minimumFractionDigits:2,maximumFractionDigits:scale});
      push(`+${prettyTotal} ${currency} credited · principal returned + profit ${prettyReward}`);
    }
    if(shouldRefreshBalances){
      void utils.customer.balances.invalidate();
      void utils.customer.trades.invalidate();
      // Refresh the feed at the same instant a settlement is observed so the
      // daily record tiles (profit, offers remaining/used, next offer) reflect
      // the credit immediately instead of waiting for the next poll.
      void utils.customer.opportunities.invalidate();
    }
    const offers:any[]=opportunityMeta.data?.offers||[];
    for(const offer of offers){
      if(offer.balanceStatus!=="insufficient") continue;
      const key=`insuf-${offer.id||offer.offerId}-${offer.shortfallMinor||0}`;
      if(seenAutoTradeIds.current.has(key as any)) continue;
      (seenAutoTradeIds.current as Set<any>).add(key);
      const currency=String(offer.currency||"USD").toUpperCase();
      const scale=currency==="BTC"||currency==="ETH"?8:2;
      const shortfall=Number(offer.shortfallMinor||0);
      const need=(shortfall/Math.pow(10,scale)).toLocaleString(undefined,{minimumFractionDigits:2,maximumFractionDigits:scale});
      const min=(Number(offer.minimumMinor||0)/Math.pow(10,scale)).toLocaleString(undefined,{minimumFractionDigits:2,maximumFractionDigits:scale});
      push(`Deposit ${need} more ${currency} to unlock this trade (requires ${min} ${currency})`);
    }
  },[opportunityMeta.data?.autoTrades,opportunityMeta.data?.settled,opportunityMeta.data?.offers]);
  return <div className="arb-page separate-portal customer-portal"><PortalHeader mode="customer" user={user} dailySummary={opportunityMeta.data?.dailySummary} scannerFeed={opportunityMeta.data} scannerConnectionStatus={opportunityMeta.isError?"offline":opportunityMeta.isFetching&&!opportunityMeta.data?"updating":"connected"} customerConsoleActive={section==="console"} onCustomerConsoleMode={()=>navigateCustomerSection("console")} customerMenuOpen={mobilePrimaryMenuOpen} onOpenCustomerMenu={()=>setMobilePrimaryMenuOpen(open=>!open)}/><div className="customer-top-wallet-band"><CustomerBalanceRibbon push={push}/></div>{section==="dashboard"&&<CustomerWelcomePanel delivery={opportunityMeta.data?.delivery} availableOffers={opportunityMeta.data?((opportunityMeta.data.offers||[]).filter((offer:any)=>offer.popupEligible===true&&String(offer.offerStatus||"").toLowerCase()==="open").length):undefined}/>}{section==="dashboard"&&<div className="customer-daily-offer-record-band"><CustomerDailyOfferRecord summary={opportunityMeta.data?.dailySummary} serverTime={opportunityMeta.data?.serverTime}/></div>}<CustomerTradeProgress/><CustomerTradePresence opportunityData={opportunityMeta.data}/><button type="button" className={`admin-slide-trigger customer-slide-trigger customer-settings-trigger${mobilePrimaryMenuOpen?" is-open":""}`} aria-label={mobilePrimaryMenuOpen?"Close Settings":"Open Settings"} title={mobilePrimaryMenuOpen?"Close Settings":"Open Settings"} aria-expanded={mobilePrimaryMenuOpen} onClick={()=>setMobilePrimaryMenuOpen(open=>!open)}><span className="admin-slide-trigger-icon"><Menu size={18}/></span><span className="admin-slide-trigger-copy">SETTINGS</span><span className="admin-slide-trigger-led" /></button><CustomerSlideMenu section={section} onNavigate={navigateCustomerSection} /><div className={`portal-body ${mobilePrimaryMenuOpen?"customer-primary-menu-open":""}`}>{mobilePrimaryMenuOpen&&<button type="button" className="customer-primary-menu-scrim" aria-label="Close main menu" onClick={()=>setMobilePrimaryMenuOpen(false)}/>}<aside className="portal-rail customer-primary-rail" aria-label="Customer account navigation"><div className="customer-rail-section customer-preferences-nav"><div className="customer-rail-brand-note"><ShieldCheck size={15}/><div><strong>Account centre</strong><span>Preferences &amp; access</span></div></div><nav aria-label="Account preferences navigation">{customerPreferenceGroups.map(group=><section className="customer-rail-group" key={group.id}><div className="customer-rail-group-heading"><span>{group.label}</span><small>{group.detail}</small></div>{group.items.map(item=>{const Icon=item.icon;return <button key={item.id} className={section===item.id?"active":""} aria-current={section===item.id?"page":undefined} title={item.description} onClick={()=>navigateCustomerSection(item.id)}><Icon size={16}/><span>{item.label}</span></button>})}</section>)}</nav></div><Suspense fallback={null}><CustomerPromoBanners/></Suspense><Suspense fallback={null}><CustomerBonuses/></Suspense><div className="customer-rail-tools" aria-label="Workspace appearance and sound"><div className="customer-rail-tools-heading">Workspace tools</div><Suspense fallback={null}><ThemeSelector compact ariaLabel="Change customer theme"/></Suspense><button type="button" className={`customer-rail-sound-toggle${sound?" is-on":""}`} aria-pressed={sound} aria-label={sound?"Turn notification sounds off":"Turn notification sounds on"} onClick={()=>{const next=!sound;setSound(next);if(next)void unlockNotificationAudio()}}>{sound?<ToggleRight size={20}/>:<ToggleLeft size={20}/>}<span><strong>Sound</strong><small>{sound?"On":"Off"}</small></span></button><button type="button" className={`customer-rail-sound-toggle${desktopAlerts?" is-on":""}`} aria-pressed={desktopAlerts} aria-label={desktopAlerts?"Turn desktop alerts off":"Turn desktop alerts on"} title="Show an OS notification for trade events while this tab is in the background" onClick={()=>{const next=!desktopAlerts;setDesktopAlerts(next);if(next)requestDesktopAlertPermission()}}>{desktopAlerts?<ToggleRight size={20}/>:<ToggleLeft size={20}/>}<span><strong>Desktop alerts</strong><small>{desktopAlerts?"On":"Off"}</small></span></button>{soundBlocked&&<button type="button" className="customer-rail-sound-hint" aria-label="Tap to enable notification sound" onClick={()=>{setSoundBlocked(false);void unlockNotificationAudio()}}><Unlock size={14}/><span>Tap to enable sound</span></button>}</div><button className="customer-rail-logout" onClick={()=>window.dispatchEvent(new CustomEvent("arbitrade:logout"))}><Lock size={16}/><span>Logout</span></button></aside><main key={section} className="portal-main"><PortalRenderBoundary key={section} portal="customer">{section==="dashboard"&&<CustomerDashboard push={push} sound={sound} setSound={setSound} soundSettings={adminSounds} delivery={opportunityMeta.data?.delivery} opportunityData={opportunityMeta.data}/>} {section==="dashboard"&&<Suspense fallback={<div className="empty-records" role="status">Loading portfolio overview…</div>}><CustomerPortfolioDashboard push={push}/></Suspense>} {section==="dashboard"&&<Suspense fallback={<div className="empty-records" role="status">Loading transaction timeline…</div>}><CustomerTransactionTimeline push={push}/></Suspense>} {section==="dashboard"&&<Suspense fallback={<div className="empty-records" role="status">Loading live market prices…</div>}><CustomerPriceCharts push={push}/></Suspense>} {section==="intelligence"&&<Suspense fallback={<div className="empty-records" role="status">Loading portfolio intelligence…</div>}><CustomerPortfolioIntelligence push={push}/></Suspense>} {section==="opportunities"&&<CustomerOpportunities push={push} sound={sound} soundSettings={adminSounds} opportunityData={opportunityMeta.data}/>} {section==="wallet"&&<CustomerWallet push={push}/>} {section==="withdraw"&&<div className="arb-page portal-page"><Suspense fallback={<div className="empty-records" role="status">Loading withdrawal page…</div>}><CustomerPayoutRequests/></Suspense></div>} {section==="deposit"&&<CustomerDepositPage/>} {section==="console"&&<CustomerConsoleMode push={push} sound={sound} soundSettings={adminSounds}/>} {section==="account"&&<CustomerAccountSettings push={push}/>} {section==="security"&&<CustomerSecurityCenter push={push}/>} {section==="privacy"&&<Suspense fallback={<div className="empty-records" role="status">Loading Privacy Centre…</div>}><CustomerPrivacyCenter/></Suspense>} {customerPreferenceItems.some(item=>item.id===section&&item.id!=="privacy")&&<CustomerPreferencePanel itemId={section} push={push}/>} {customerResourceIds.has(section)&&(customerResourceNavigation.find(item=>item.id===section)?.planned?<CustomerResourcePanel resourceId={section}/>:<Suspense fallback={<div className="empty-records" role="status">Loading information page…</div>}><CustomerContentPage resourceId={section}/></Suspense>)} {section==="kyc"&&<CustomerKycCenter/>} {section==="activity"&&<CustomerActivity/>} {section==="notifications"&&<CustomerNotifications/>} {section==="notifications"&&<Suspense fallback={<div className="empty-records" role="status">Loading notification preferences…</div>}><CustomerNotificationPreferences/></Suspense>} {section==="advanced"&&<Suspense fallback={<div className="empty-records" role="status">Loading power tools…</div>}><CustomerPowerTools push={push}/></Suspense>} {section==="support"&&<CustomerSupportCenter push={push}/>} {section==="yield"&&<CustomerYieldStrategies push={push}/> } {section==="crypto-mining"&&<CustomerMining push={push}/>} {section==="treasury-bond"&&<Suspense fallback={<div className="empty-records" role="status">Loading treasury bond desk…</div>}><CustomerTreasuryBond push={push}/></Suspense>} {section==="cooperate-dept"&&<Suspense fallback={<div className="empty-records" role="status">Loading cooperate dept desk…</div>}><CustomerCooperateDept push={push}/></Suspense>} {section==="litigation-funds"&&<Suspense fallback={<div className="empty-records" role="status">Loading litigation funds desk…</div>}><CustomerLitigationFunds push={push}/></Suspense>} {section==="ip-royalties"&&<Suspense fallback={<div className="empty-records" role="status">Loading IP royalties desk…</div>}><CustomerIPRoyalties push={push}/></Suspense>} {section==="music-royalties"&&<Suspense fallback={<div className="empty-records" role="status">Loading music royalties desk…</div>}><CustomerMusicRoyalties push={push}/></Suspense>} {section==="agro-investment"&&<Suspense fallback={<div className="empty-records" role="status">Loading agro investment desk…</div>}><CustomerAgroInvestment push={push}/></Suspense>} {section==="carbon-credit"&&<Suspense fallback={<div className="empty-records" role="status">Loading carbon credit desk…</div>}><CustomerCarbonCredit push={push}/></Suspense>} {section==="green-energy"&&<Suspense fallback={<div className="empty-records" role="status">Loading green energy desk…</div>}><CustomerGreenEnergy push={push}/></Suspense>} {section==="lending"&&<Suspense fallback={<div className="empty-records" role="status">Loading lending desk…</div>}><CustomerLending push={push} sound={sound} soundSettings={adminSounds}/></Suspense>} {section==="tender-bid"&&<Suspense fallback={<div className="empty-records" role="status">Loading tender bid desk…</div>}><CustomerTenderBid push={push}/></Suspense>} {customerInvestmentNavigation.some((item)=>item.id===section&&item.id!=="crypto-mining"&&item.id!=="tender-bid"&&item.id!=="treasury-bond"&&item.id!=="litigation-funds"&&item.id!=="cooperate-dept"&&item.id!=="ip-royalties"&&item.id!=="music-royalties"&&item.id!=="agro-investment"&&item.id!=="carbon-credit"&&item.id!=="green-energy"&&item.id!=="lending")&&<CustomerInvestmentCategory item={customerInvestmentNavigation.find((item)=>item.id===section)!}/>}  </PortalRenderBoundary></main></div><CustomerOpportunityAlert sound={sound} soundSettings={adminSounds} delivery={opportunityMeta.data?.delivery} opportunityData={opportunityMeta.data} connectionStatus={opportunityMeta.isError?"offline":opportunityMeta.isFetching&&!opportunityMeta.data?"updating":"connected"} userEmail={user.email||""} refreshOpportunityFeed={()=>opportunityMeta.refetch()} onStatusMessage={push} onOpen={()=>setSection("opportunities")} /><CustomerDailyLimitAlert summary={opportunityMeta.data?.dailySummary} userName={user.name} onOpen={()=>setSection("opportunities")} onUpgrade={()=>setSection("support")} /><div className="customer-toast-stack" role="status" aria-live="polite" aria-atomic="false">{toasts.map((x)=><div className={`customer-toast customer-toast-${x.kind}`} key={x.id}><Zap size={14}/><span className={x.kind==="credit"?"money-credit":x.kind==="debit"?"money-debit":undefined}>{x.message}</span><button onClick={()=>setToasts((a)=>a.filter((t)=>t.id!==x.id))}><X size={13}/></button></div>)}</div></div>; }
// The pop-up always shows a Trade ID. When an offer has not yet received a
// server-issued public trade ID (nothing has been allocated), the system derives
// a stable, unique, six-character reference from the offer/event identity so the
// field is never blank. The canonical server-issued ID always takes precedence.
function shortTradeReference(seed:unknown):string{
  const numeric=Number(seed);
  if(Number.isFinite(numeric)&&numeric>=0)return Math.floor(numeric).toString(36).toUpperCase().padStart(6,"0").slice(-6);
  const text=String(seed??"");let hash=0;for(const character of text)hash=(hash*31+character.charCodeAt(0))>>>0;
  return hash.toString(36).toUpperCase().padStart(6,"0").slice(-6);
}
// Stage G (#13/#14/#16) — persistent trade presence. A live trade must stay
// visible in the workspace even when the transient pop-up is minimised, scrolled
// away or on another view. This bounded indicator is driven by the same durable
// server feed the pop-up reads, and it mirrors its state to other tabs over a
// BroadcastChannel so every open tab agrees on the active trade.
function CustomerTradePresence({opportunityData}:{opportunityData?:any}) {
  const [popupVisible,setPopupVisible]=useState(false);
  useEffect(()=>{
    const onPopupState=(event:Event)=>{const detail=(event as CustomEvent<{visible?:boolean}>).detail||{};setPopupVisible(Boolean(detail.visible));};
    window.addEventListener("arbitrade:customer-popup-state",onPopupState);
    return()=>window.removeEventListener("arbitrade:customer-popup-state",onPopupState);
  },[]);
  const stack=collectActivePopupCards(opportunityData?.offers);
  const primary=stack.cards[0];
  const presence=deriveTradePresence({visible:popupVisible||stack.total>0,hasTrade:stack.total>0,popupStage:primary?.stage,tradeId:primary?.tradeId,companyName:primary?.companyName});
  // Cross-tab presence sync: heartbeat this tab and prune stale peers so the
  // deterministic leader (smallest tab id) is used to gate OS notifications.
  useEffect(()=>{
    let channel:BroadcastChannel|null=null;
    try{if(typeof BroadcastChannel!=="undefined")channel=new BroadcastChannel(CUSTOMER_PRESENCE_CHANNEL)}catch{}
    const post=(message:PresenceMessage)=>{try{channel?.postMessage(serializePresenceMessage(message))}catch{}};
    const announce=()=>post(createPresenceMessage("hello",presenceTabId,Date.now()));
    const onMessage=(event:MessageEvent)=>{const message=parsePresenceMessage(event.data);if(!message||message.tabId===presenceTabId)return;presencePeersRef.current=prunePresencePeers(mergePresencePeers(presencePeersRef.current,message,presenceTabId),Date.now(),PRESENCE_PEER_TIMEOUT_MS);if(message.type==="hello")announce();};
    if(channel)channel.onmessage=onMessage;
    announce();
    const timer=window.setInterval(()=>{presencePeersRef.current=prunePresencePeers(presencePeersRef.current,Date.now(),PRESENCE_PEER_TIMEOUT_MS);announce();},5000);
    return()=>{window.clearInterval(timer);post(createPresenceMessage("bye",presenceTabId,Date.now()));try{channel?.close()}catch{}};
  },[]);
  // Broadcast this tab's presence state so peers can mirror it.
  useEffect(()=>{
    try{if(typeof BroadcastChannel==="undefined")return;const channel=new BroadcastChannel(CUSTOMER_PRESENCE_CHANNEL);channel.postMessage(serializePresenceMessage(createPresenceMessage("state",presenceTabId,Date.now(),{visible:presence.active,stage:presence.stage,hasTrade:stack.total>0})));channel.close()}catch{}
  },[presence.active,presence.stage,stack.total]);
  if(!presence.active)return null;
  return <aside className="customer-trade-presence" role="status" aria-live="polite" aria-label="Active trade presence">
    <span className={"customer-trade-presence__chip is-"+presence.tone}><span className="customer-trade-presence__dot" aria-hidden="true"/><strong>{presence.label}</strong><small>{presence.detail}</small></span>
    {stack.total>1&&<div className="customer-trade-presence__stack" role="list" aria-label={`${stack.total} active trades`}>{stack.cards.map((card)=><span className="customer-trade-presence__card" role="listitem" key={card.id}><strong>{card.companyName||"Trade"}</strong><small>{card.stage} · {card.tradeId||("offer "+card.id)}</small></span>)}{stack.overflow>0&&<span className="customer-trade-presence__more">{`+${stack.overflow} more active`}</span>}</div>}
  </aside>;
}
function CustomerOpportunityAlert({sound,soundSettings,onOpen,delivery,opportunityData,connectionStatus,userEmail,refreshOpportunityFeed,onStatusMessage}:{sound:boolean;soundSettings:SoundSettings;onOpen:()=>void;delivery?:any;opportunityData?:any;connectionStatus:"connected"|"updating"|"offline";userEmail:string;refreshOpportunityFeed:()=>Promise<unknown>;onStatusMessage:(message:string)=>void}) {
  const lifecycle=trpc.customer.popupLifecycle.useMutation();
  const deliveryStatus=trpc.customer.popupDeliveryStatus.useMutation();
  const [popup,setPopup]=useState<any>(null);
  const [minimized,setMinimized]=useState(false);
  // `collapsed` is the third resting state: the minimised dock can be hidden
  // completely, leaving only a small arrow. Clicking that same arrow restores
  // the minimised dock. The trade itself is untouched — sounds, the delivery
  // acknowledgement and settlement keep running exactly as when the dock shows.
  const [collapsed,setCollapsed]=useState(false);
  const [detailsExpanded,setDetailsExpanded]=useState(false);
  const [provenanceExpanded,setProvenanceExpanded]=useState(false);
  const [clockNow,setClockNow]=useState<number>(()=>Date.now());
  const serverClockAnchorRef=useRef<ReturnType<typeof createServerClockAnchor>>(null);
  const readServerNow=()=>serverNowMilliseconds(serverClockAnchorRef.current,typeof performance!=="undefined"?performance.now():Date.now())??Date.now();
  // Item 37: the delivery acknowledgement is its own job bound to the delivered
  // event (eventId + leaseToken), not to the popup's live state. Dismissing,
  // minimising or closing the popup must not cancel the receipt, so this target
  // is set when the popup is shown and is NOT cleared by stop().
  const [ackTarget,setAckTarget]=useState<{eventId:number;leaseToken:string}|null>(null);
  const ackTargetRef=useRef<{eventId:number;leaseToken:string}|null>(null);
  const popupRef=useRef<any>(null);
  const popupSurfaceRef=useRef<HTMLDivElement|null>(null);
  const seen=useRef<Set<number>>(new Set());
  const dismissed=useRef<Set<number>>(new Set());
  const expired=useRef<Set<number>>(new Set());
  const displaying=useRef<Set<number>>(new Set());
  const pending=useRef<Map<number,any>>(new Map());
  const timer=useRef<number|null>(null);
  const releaseDisplayLock=useRef<(()=>void)|null>(null);
  const policy=delivery?.popupPolicy;
  const storageKey=`arbitrade_opportunity_popup_timing:${String(userEmail||"unknown").trim().toLowerCase()}`;

  useEffect(()=>{
    const anchor=createServerClockAnchor(opportunityData?.serverTime,typeof performance!=="undefined"?performance.now():Date.now());
    if(anchor)serverClockAnchorRef.current=anchor;
    setClockNow(readServerNow());
  },[opportunityData?.serverTime]);
  useEffect(()=>{
    if(!popup)return;
    let cancelled=false;
    let timeoutId=0;
    // The countdown tick re-aims itself at the next whole second of the saved
    // expiry instead of running on a fixed 1s interval. A fixed interval drifts
    // against the deadline and makes the seconds skip or repeat (visible
    // flutter); re-aiming keeps the pop-up in lock-step with the saved settings
    // while still deriving "now" from the server-anchored monotonic clock.
    const tick=()=>{
      if(cancelled)return;
      const now=readServerNow();
      setClockNow(now);
      const remaining=remainingOpportunityMilliseconds(popup.closesAt,now,0);
      const delay=remaining===null||remaining<=0?1000:Math.min(1000,Math.max(50,(remaining%1000)+25));
      timeoutId=window.setTimeout(tick,delay);
    };
    tick();
    return()=>{cancelled=true;window.clearTimeout(timeoutId);};
  },[popup?.id]);

  const isOfferOpen=(offer:any)=>{
    const closesAt=new Date(offer.closesAt).getTime();
    return String(offer.offerStatus||"").toLowerCase()==="open"&&Number.isFinite(closesAt)&&closesAt>readServerNow();
  };
  const isFreshOffer=(offer:any)=>isFreshCustomerPopupCandidate(offer,readServerNow());
  const isOfferCurrent=(offer:any)=>!dismissed.current.has(Number(offer.id))&&!expired.current.has(Number(offer.id))&&isOfferOpen(offer)&&isFreshOffer(offer)&&
    Boolean(opportunityData?.offers?.some((current:any)=>Number(current.id)===Number(offer.id)&&
      current.popupEligible===true&&String(current.offerStatus||"").toLowerCase()==="open"));
  const canShow=()=>Boolean(delivery?.enabled&&policy);

  const stop=()=>{
    stopConfiguredSound();
    window.dispatchEvent(new CustomEvent("arbitrade:customer-popup-state",{detail:{visible:false}}));
    popupRef.current=null;
    setPopup(null);
    setMinimized(false);
    setCollapsed(false);
    if(releaseDisplayLock.current){releaseDisplayLock.current();releaseDisplayLock.current=null;}
    if(timer.current!==null)window.clearTimeout(timer.current);
    timer.current=null;
  };
  const scheduleCollapse=()=>{
    if(timer.current!==null)window.clearTimeout(timer.current);
    const scheduledOfferId=Number(popupRef.current?.id||0);
    const remainingMs=remainingOpportunityMilliseconds(popupRef.current?.closesAt,readServerNow(),0);
    if(remainingMs===null)return;
    timer.current=window.setTimeout(()=>{
      timer.current=null;
      if(!popupRef.current||Number(popupRef.current.id)!==scheduledOfferId)return;
      expired.current.add(scheduledOfferId);
      pending.current.delete(scheduledOfferId);
      displaying.current.delete(scheduledOfferId);
      seen.current.add(scheduledOfferId);
      stopConfiguredSound();
      stop();
      void refreshOpportunityFeed().catch(()=>{});
      attemptNext(opportunityData?.offers||[]);
    },remainingMs);
  };
  const dismiss=()=>{
    const eventId=Number(popupRef.current?.deliveryEventId||0);
    const offerId=Number(popupRef.current?.id||0);
    if(offerId>0){dismissed.current.add(offerId);pending.current.delete(offerId);seen.current.add(offerId);}
    if(eventId>0){
      void lifecycle.mutateAsync({eventId,action:"dismissed"})
        .then(async()=>{
          const refreshed=await refreshOpportunityFeed() as any;
          if(refreshed?.isError||!hasPersistedCustomerOpportunityDismissal(refreshed?.data,offerId)){
            throw new Error("dismissal-not-confirmed-in-refreshed-feed");
          }
          onStatusMessage("Dismissal saved and refreshed in opportunity history.");
        })
        .catch(()=>{
          onStatusMessage("The alert was closed, but the server did not confirm the dismissal in opportunity history. It may not appear there.");
        });
    }else{
      onStatusMessage("The alert was closed locally, but it had no saved delivery reference to record in opportunity history.");
    }
    stop();
  };

  const getCandidates=(available:any[])=>{
    for(const offer of available){
      if(isFreshOffer(offer)&&isOfferOpen(offer)&&!dismissed.current.has(Number(offer.id))&&!seen.current.has(Number(offer.id))){
        pending.current.set(Number(offer.id),offer);
      }else{
        pending.current.delete(Number(offer.id));
      }
    }
    const visibleIds=new Set(available.map((offer:any)=>Number(offer.id)));
    for(const [id,offer] of pending.current){
      if(!visibleIds.has(id)||!isOfferOpen(offer))pending.current.delete(id);
    }
    return Array.from(pending.current.values()).filter((offer:any)=>!seen.current.has(Number(offer.id)));
  };

  const showOffer=(offer:any)=>{
    const offerId=Number(offer.id);
    if(seen.current.has(offerId)||displaying.current.has(offerId)||!isOfferCurrent(offer)||popupRef.current)return;
    displaying.current.add(offerId);
    const display=()=>{
      if(!isOfferCurrent(offer)||!canShow()||popupRef.current){
        displaying.current.delete(offerId);
        return false;
      }
      displaying.current.delete(offerId);
      seen.current.add(offerId);
      popupRef.current=offer;
      setPopup(offer);
      const tradeAmountMinor=Number(offer.minimumMinor);
      const tradeCurrency=String(offer.currency||"").trim().toUpperCase();
      const tradeCapital=Boolean(offer.automaticTrade||offer.tradeId)&&tradeCurrency&&Number.isSafeInteger(tradeAmountMinor)&&tradeAmountMinor>0
        ?{currency:tradeCurrency,amountMinor:tradeAmountMinor}
        :null;
      window.dispatchEvent(new CustomEvent("arbitrade:customer-popup-state",{detail:{visible:true,trade:tradeCapital}}));
      setMinimized(false);
      setCollapsed(false);
      setDetailsExpanded(false);
      if(offer.deliveryEventId){
        void lifecycle.mutateAsync({eventId:offer.deliveryEventId,action:"noticed"}).catch(()=>{});
        const ackEventId=Number(offer.deliveryEventId);
        const ackLeaseToken=String(offer.deliveryLeaseToken||"");
        if(ackEventId>0&&ackLeaseToken){const target={eventId:ackEventId,leaseToken:ackLeaseToken};ackTargetRef.current=target;setAckTarget(target);}
      }
      unlockNotificationAudio();
      playConfiguredSound(soundSettings,"opportunity");
      playFinancialCue();
      scheduleCollapse();
      return true;
    };
    const locks=typeof navigator!=="undefined"?(navigator as any).locks:null;
    if(locks?.request)void locks.request(storageKey,{ifAvailable:true},async(lock:any)=>{
      if(!lock){displaying.current.delete(offerId);return;}
      let release!:()=>void;
      const hold=new Promise<void>(resolve=>{release=resolve;});
      releaseDisplayLock.current=release;
      if(!display()){
        releaseDisplayLock.current=null;
        release();
        return;
      }
      await hold;
    }).catch(()=>{
      if(releaseDisplayLock.current){releaseDisplayLock.current();releaseDisplayLock.current=null;}
      displaying.current.delete(offerId);
      if(!popupRef.current)display();
    });
    else display();
  };
  const consider=(offer:any)=>{
    const offerId=Number(offer.id);
    if(seen.current.has(offerId)||expired.current.has(offerId)||displaying.current.has(offerId)||!canShow())return;
    showOffer(offer);
  };
  const attemptNext=(available:any[])=>{
    if(!policy)return;
    const candidates=getCandidates(available);
    if(!candidates.length||popupRef.current||!canShow())return;
    candidates.sort((a:any,b:any)=>new Date(a.closesAt).getTime()-new Date(b.closesAt).getTime());
    consider(candidates[0]);
  };

  // Item 38: one stable retry interval that is NOT torn down and rebuilt on
  // every feed poll (which silently reset the timer). It reads the latest offers
  // and pause state through refs and pauses while the tab is hidden; the
  // immediate attempt still runs whenever the feed, policy or delivery changes.
  const opportunityOffersRef=useRef<any[]>([]);
  opportunityOffersRef.current=opportunityData?.offers||[];
  const attemptNextRef=useRef<(available:any[])=>void>(()=>{});
  attemptNextRef.current=attemptNext;
  useEffect(()=>{
    attemptNext(opportunityData?.offers||[]);
  },[opportunityData,policy,delivery]);
  useEffect(()=>{
    const id=window.setInterval(()=>{if(!isPollingDocumentVisible())return;attemptNextRef.current(opportunityOffersRef.current)},5000);
    return()=>window.clearInterval(id);
  },[]);
  useEffect(()=>{
    if(delivery?.pausedUntilSettled||delivery?.cooldownActive){
      pending.current.clear();
      seen.current.clear();
      displaying.current.clear();
      stop();
    }
  },[delivery?.pausedUntilSettled,delivery?.cooldownActive]);
  useEffect(()=>{
    const eventId=Number(ackTarget?.eventId||0);
    const leaseToken=String(ackTarget?.leaseToken||"");
    if(eventId<=0||!leaseToken)return;
    let cancelled=false;
    const visibilityAbort=new AbortController();
    // Item 37: this runs as its own job bound to the delivered event, so
    // dismissing, minimising or closing the popup does not cancel the receipt.
    // The render is acknowledged only after the popup surface was actually
    // confirmed visible; if it was never visible the receipt still stands and
    // render is skipped. The job stays bounded by the item-34 retry limits.
    // Ambiguous network errors retry idempotently and never become FAILED.
    const isCurrent=()=>!cancelled&&Number(ackTargetRef.current?.eventId||0)===eventId;
    void runPopupDeliveryAcknowledgement({
      received:()=>deliveryStatus.mutateAsync({eventId,status:"received",leaseToken}),
      rendered:async()=>{
        const visible=await waitForPopupVisibility(popupSurfaceRef.current,isCurrent,visibilityAbort.signal);
        if(visible&&isCurrent())await deliveryStatus.mutateAsync({eventId,status:"rendered",leaseToken});
      },
      isCurrent,
      onGiveUp:({attempts,elapsedMs})=>{
        console.warn(`[opportunity-popup] delivery acknowledgement unconfirmed after ${attempts} attempts in ${elapsedMs}ms (event ${eventId}); the notice is not marked failed and delivery is re-checked when it next opens.`);
        if(isCurrent())onStatusMessage("Could not confirm delivery — the notice was shown, but the server receipt could not be confirmed. It will not be marked failed; delivery is re-checked the next time the notice opens.");
      },
    });
    return()=>{cancelled=true;visibilityAbort.abort();};
  },[ackTarget?.eventId,ackTarget?.leaseToken,deliveryStatus.mutateAsync]);
  useEffect(()=>{
    if(!popup||!Array.isArray(opportunityData?.offers))return;
    const current=opportunityData.offers.find((offer:any)=>Number(offer.id)===Number(popup.id));
    if(!popupRef.current||Number(popupRef.current.id)!==Number(popup.id))return;
    // A poll can briefly omit an offer while the server refreshes delivery
    // state. Do not dismiss a visible alert until a later response confirms
    // that the same offer is actually no longer active.
    if(!current)return;
    if(!isServerActiveCustomerPopupSlotOwner(current)){
      expired.current.add(Number(popup.id));
      pending.current.delete(Number(popup.id));
      seen.current.add(Number(popup.id));
      stop();
      attemptNext(opportunityData.offers);
      return;
    }
    // popupStage plus the trade/id amounts let a visible alert advance through the
    // strict order offered -> debited -> credited on the same pop-up without ever
    // being closed (the closed-by-refresh pop-up was the "no longer showing" bug).
    // Only primitive fields are compared; comparing object/date fields by
    // reference would re-commit the pop-up on every poll.
    const refreshedFields=["expiryStatus","popupEligible","companyDisplayName","companyLogoUrl","deliveryStatus","popupStage","tradeId","publicTradeId","creditAmountMinor","netProfitMinor","amountMinor"];
    if(refreshedFields.some((key)=>current[key]!==popup[key]))setPopup((existing:any)=>existing?{...existing,...current}:current);
  },[popup,opportunityData]);
  // Stage G (#12/#15): deliver one OS notification per durable (trade, stage) and
  // sound the settlement cue when the return is credited. Gated by the customer's
  // desktop-alert/mute preferences, feature-detected and permission-gated, and
  // only from the elected leader tab so two open tabs never double-alert.
  const notifiedStageRef=useRef<string>("");
  useEffect(()=>{
    if(!popup)return;
    const stage=normalizeDesktopNotificationStage(popup.popupStage);
    if(!stage)return;
    const tradeKey=String(popup.publicTradeId||popup.tradeId||popup.id||"");
    const stageKey=tradeKey+":"+stage;
    if(!tradeKey||notifiedStageRef.current===stageKey)return;
    notifiedStageRef.current=stageKey;
    if(stage==="credited"&&!alertsMuted()){
      const alertPlan=resolveAlertSoundPlayback({enabled:soundSettings.enabled,volume:soundSettings.volume,arrival:soundSettings.opportunity,settlement:soundSettings.credit,muted:alertsMuted(),reducedMotion:prefersReducedMotion()},"settlement",SOUND_PRESETS,{userOptIn:soundEffectsEnabled()});
      if(alertPlan)try{notificationAudioController.play(alertPlan.src,notificationAudioVolume(alertPlan.volume),alertPlan.loop,{kind:"credit",presetId:alertPlan.presetId})}catch{}
    }
    if(!presenceLeaderIsCurrentTab())return;
    const decision=planDesktopNotification({...desktopNotificationEnvironment(),enabled:desktopAlertsEnabled(),background:typeof document!=="undefined"&&document.visibilityState==="hidden",stage,tradeId:tradeKey,companyName:String(popup.companyDisplayName||""),seenKeys:readDeliveredDesktopNotifications()});
    if(decision)presentDesktopNotification(decision);
  },[popup?.popupStage,popup?.id,popup?.publicTradeId]);
  useEffect(()=>()=> {
    stopConfiguredSound();
    if(timer.current!==null)window.clearTimeout(timer.current);
    if(releaseDisplayLock.current){releaseDisplayLock.current();releaseDisplayLock.current=null;}
  },[]);

  if(!popup)return null;
  const currencyScaleRaw=Number(popup.currencyScale);
  const currencyScale=Number.isSafeInteger(currencyScaleRaw)&&currencyScaleRaw>=0&&currencyScaleRaw<=12?currencyScaleRaw:2;
  const currencySymbol=String(popup.currencySymbol||popup.currency||"");
  const formatMinor=(raw:number)=>{
    if(!Number.isSafeInteger(raw)||raw<0)return "Unavailable";
    const divisor=10**currencyScale;
    return `${currencySymbol} ${(raw/divisor).toFixed(currencyScale)}`;
  };
  const requiredMinor=Number(popup.minimumMinor);
  const availableMinor=Number(popup.balanceAvailableMinor);
  const requiredMoney=formatMinor(requiredMinor);
  const availableMoney=formatMinor(availableMinor);
  const shortfallMinor=Number(popup.shortfallMinor);
  const shortfallMoney=formatMinor(shortfallMinor);
  const balanceStatus=String(popup.balanceStatus||"unknown").toLowerCase();
  const insufficientBalance=balanceStatus==="insufficient";
  const fallbackSymbol=String(popup.symbol||"").trim();
  const heading=String(popup.companyDisplayName||"").trim()||(fallbackSymbol.toUpperCase()!=="BRAND"?fallbackSymbol:"")||"Company opportunity";
  // Item 40: the customer feed sends only the minimal customer-facing scalars the
  // pop-up renders, never the raw administrator package/fee policy objects.
  const profitRateBps=Number(popup.configuredProfitRateBps||popup.expectedRewardBps||0);
  const feeRateBps=Number(popup.packageFeeRateBps||0);
  const packageMinimumTradeUnits=Number(popup.packageMinimumTradeUnits||0);
  const packageMaximumTradeUnits=Number(popup.packageMaximumTradeUnits||0);
  const selectedMinor=Number.isSafeInteger(requiredMinor)&&requiredMinor>0?requiredMinor:0;
  const estimatedGrossProfit=selectedMinor>0?Math.round(selectedMinor*profitRateBps/10000):0;
  const estimatedFee=estimatedGrossProfit>0?Math.round(estimatedGrossProfit*feeRateBps/10000):0;
  const estimatedNetProfit=Math.max(0,estimatedGrossProfit-estimatedFee);
  const estimatedTotal=selectedMinor+estimatedNetProfit;
  const closesAt=new Date(popup.closesAt);
  const closesAtMs=closesAt.getTime();
  const closesLabel=Number.isFinite(closesAtMs)?closesAt.toLocaleString():"Unavailable";
  const remainingMs=remainingOpportunityMilliseconds(popup.closesAt,clockNow,0);
  const remainingSeconds=remainingMs===null?null:Math.ceil(remainingMs/1000);
  const expiryConfirmed=String(popup.expiryStatus||"").toLowerCase()==="expired";
  const expiryLabel=expiryConfirmed?"Trade expired":remainingSeconds===0?"Expiry time reached · confirming status":"Trade expires in";
  const formatExpiry=(seconds:number|null)=>{if(seconds===null)return "Unavailable";const hours=Math.floor(seconds/3600),minutes=Math.floor((seconds%3600)/60),remainder=seconds%60;return hours>0?`${String(hours).padStart(2,"0")}:${String(minutes).padStart(2,"0")}:${String(remainder).padStart(2,"0")}`:`${String(minutes).padStart(2,"0")}:${String(remainder).padStart(2,"0")}`;};
  const expiryCountdown=formatExpiry(remainingSeconds);
  const connectionLabel=connectionStatus==="offline"?"Connection interrupted":connectionStatus==="updating"?"Refreshing status":"Trade Market Connected";
  const formatPercent=(bps:number)=>Number.isFinite(bps)?`${(bps/100).toFixed(2)}%`:"Unavailable";
  const packageAmountLabel=packageMinimumTradeUnits>0&&packageMaximumTradeUnits>0?`${packageMinimumTradeUnits.toLocaleString()} – ${packageMaximumTradeUnits.toLocaleString()} trade volume`:`${formatMinor(Number(popup.packageMinimumTradeMinor))} – ${formatMinor(Number(popup.packageMaximumTradeMinor))}`;
  const statusTone=insufficientBalance?"opportunity-trade-card--warning":"";
  const detailsId=`opportunity-details-${Number(popup.id)||"current"}`;
  const provenanceId=`opportunity-provenance-${Number(popup.id)||"current"}`;
  const scheduledExpiry=Number.isFinite(closesAtMs)?closesAt.toLocaleString():"Unavailable";
  const serverStatus=expiryConfirmed?"Expired":String(popup.offerStatus||"Open");
  const hasTrade=Boolean(popup.automaticTrade||popup.tradeId);
  // Strict-order lifecycle rendered on the pop-up itself:
  //   offered  -> shown before the amount is debited
  //   debited  -> the amount has left the wallet and the trade is live
  //   credited -> principal + configured return have been credited back
  // The stage is re-derived from the server feed on every poll, so it survives
  // refresh/hard-refresh/logout/login without ever closing the pop-up.
  const popupStage=String(popup.popupStage||"").trim().toLowerCase();
  const debitPosted=popupStage==="debited"||popupStage==="credited";
  const creditPosted=popupStage==="credited";
  const debitedMinor=Number.isSafeInteger(Number(popup.amountMinor))&&Number(popup.amountMinor)>0?Number(popup.amountMinor):requiredMinor;
  const creditedMinor=Number.isSafeInteger(Number(popup.creditAmountMinor))&&Number(popup.creditAmountMinor)>0?Number(popup.creditAmountMinor):estimatedTotal;
  // Design: capital-coverage meter, split-digit expiry tiles and verified-service
  // chips render real server-provided values only; they never invent market data.
  const coveragePercent=requiredMinor>0&&availableMinor>=0?Math.max(0,Math.min(100,Math.round((availableMinor/requiredMinor)*100))):0;
  const expiryUrgent=remainingSeconds!==null&&remainingSeconds>0&&remainingSeconds<=10;
  const expiryDigits=(()=>{const total=remainingSeconds;if(total===null)return [] as Array<{v:string;k:string}>;const pad=(value:number)=>String(value).padStart(2,"0");const hours=Math.floor(total/3600),minutes=Math.floor((total%3600)/60),seconds=total%60;const groups=hours>0?[pad(hours),pad(minutes),pad(seconds)]:[pad(minutes),pad(seconds)];const labels=["hours","minutes","seconds"];const offset=labels.length-groups.length;const out:Array<{v:string;k:string}>=[];groups.forEach((group,index)=>{if(index>0)out.push({v:":",k:"separator"});const label=labels[offset+index];for(const character of group)out.push({v:character,k:label});});return out;})();
  // Live-sync + real execution timeline. Every node is a persisted timestamp on
  // the durable trade row (delivered/opensAt, debitedAt, rewardAt, creditedAt);
  // nothing here is invented, and it is re-derived from the server feed on every
  // poll so it survives refresh/hard-refresh/logout/login without closing.
  const stageNowLabel=creditPosted?"Return credited to wallet":debitPosted?(hasTrade?"Capital locked · trade executing":"Capital locking"):"Evaluating combined balance";
  const asOfTimeMs=new Date(String(opportunityData?.serverTime||"")).getTime();
  const asOfLabel=Number.isFinite(asOfTimeMs)?new Date(asOfTimeMs).toISOString().slice(11,19):null;
  const dataAgeSeconds=Number.isFinite(asOfTimeMs)?Math.max(0,Math.round((clockNow-asOfTimeMs)/1000)):null;
  const formatEventTime=(value:any)=>{const ms=new Date(String(value||"")).getTime();return Number.isFinite(ms)?new Date(ms).toLocaleTimeString([],{hour12:false}):null;};
  const settlementAtMs=(()=>{const ms=new Date(String(popup.rewardAt||closesAtMs||"")).getTime();return Number.isFinite(ms)?ms:null;})();
  const secondsToSettlement=settlementAtMs!==null?Math.ceil((settlementAtMs-clockNow)/1000):null;
  const settlementImminent=debitPosted&&!creditPosted&&secondsToSettlement!==null&&secondsToSettlement>0&&secondsToSettlement<=30;
  const executionTimeline=[
    {key:"delivered",label:"Opportunity delivered",at:popup.deliveredAt||popup.opensAt,state:"done"},
    {key:"debited",label:"Amount locked",at:debitPosted?(popup.debitedAt||popup.opensAt):null,state:debitPosted?"done":hasTrade?"active":"pending"},
    {key:"settling",label:"Settlement window",at:creditPosted?popup.rewardAt:null,state:creditPosted?"done":debitPosted?"active":"pending"},
    {key:"credited",label:"Amount credited",at:creditPosted?popup.creditedAt:null,state:creditPosted?"done":"pending"},
  ];
  // Stage F money movement. The itemised receipt, the wallet-by-wallet funding
  // plan and the FX evidence chips are durable server values persisted with the
  // trade (balance_ledger rows, walletFundingPlanJson and the saved FX snapshot).
  // The accrual ring interpolates only the configured (contractual) return
  // between the persisted debit and credit instants — nothing is fabricated.
  const moneyMovement=Array.isArray(popup.moneyMovement)?popup.moneyMovement.filter((row:any)=>row&&Number.isSafeInteger(Number(row.amountMinor))):[];
  const fundingPlan=popup.fundingPlan&&typeof popup.fundingPlan==="object"?popup.fundingPlan:null;
  const sourceDebits=fundingPlan&&Array.isArray(fundingPlan.sourceDebits)?fundingPlan.sourceDebits.filter((debit:any)=>debit&&Number.isSafeInteger(Number(debit.amountMinor))&&Number(debit.amountMinor)>0):[];
  const fundingRequiredMinor=fundingPlan?Number(fundingPlan.requiredTargetMinor||0):0;
  const fundingConvertedMinor=sourceDebits.reduce((sum:number,debit:any)=>sum+Number(debit.convertedTargetMinor||0),0);
  const fundingNativeTargetMinor=Math.max(0,fundingRequiredMinor-fundingConvertedMinor);
  const fundingWallets:Array<{currency:string;contributionMinor:number;sourceMinor:number;isTarget:boolean}>=fundingPlan?[
    ...(fundingNativeTargetMinor>0?[{currency:String(fundingPlan.targetCurrency||popup.currency||"").toUpperCase(),contributionMinor:fundingNativeTargetMinor,sourceMinor:fundingNativeTargetMinor,isTarget:true}]:[]),
    ...sourceDebits.map((debit:any)=>({currency:String(debit.currency||"").toUpperCase(),contributionMinor:Number(debit.convertedTargetMinor||0),sourceMinor:Number(debit.amountMinor||0),isTarget:false})),
  ].filter((wallet)=>wallet.contributionMinor>0):[];
  const fundingTotalMinor=fundingWallets.reduce((sum,wallet)=>sum+wallet.contributionMinor,0);
  const fxEvidence=Array.isArray(popup.fxEvidence)?popup.fxEvidence.filter((fx:any)=>fx&&Number.isFinite(Number(fx.rate))&&Number(fx.rate)>0):[];
  const formatSignedMinor=(raw:number)=>{
    if(!Number.isSafeInteger(raw))return "—";
    return `${raw<0?"−":"+"} ${formatMinor(Math.abs(raw))}`;
  };
  const accrualStartMs=(()=>{const ms=new Date(String(popup.debitedAt||popup.opensAt||"")).getTime();return Number.isFinite(ms)?ms:null;})();
  const configuredReturnMinor=Number.isSafeInteger(Number(popup.netProfitMinor))&&Number(popup.netProfitMinor)>0?Number(popup.netProfitMinor):estimatedNetProfit;
  const accrualProgress=(()=>{if(accrualStartMs===null||settlementAtMs===null||settlementAtMs<=accrualStartMs)return creditPosted?1:0;return Math.max(0,Math.min(1,(clockNow-accrualStartMs)/(settlementAtMs-accrualStartMs)));})();
  const accrualPercent=Math.round(accrualProgress*100);
  const accruedReturnMinor=Math.round(configuredReturnMinor*accrualProgress);
  const showAccrual=hasTrade&&debitPosted&&configuredReturnMinor>0;
  const walletLocked=Boolean(popup.walletLock&&popup.walletLock.locked);

  // The current package name is the server-resolved database value (never a
  // client placeholder), and the trade reference is always populated so the
  // Trade ID field never renders empty.
  const packageName=String(opportunityData?.customerPackageName||popup.packageName||"No active package").trim();
  const displayedTradeId=String(popup.publicTradeId||"").trim()||shortTradeReference(popup.deliveryEventId||popup.id||popup.offerId);

  // Fully hidden: only a small arrow remains. It toggles the minimised dock back
  // (and the dock's own arrow hides it again), so the trade can never be lost
  // off-screen while it is still running.
  if(collapsed)return <button type="button" className="opportunity-popup-collapser" aria-label="Show minimized trade alert" aria-expanded="false" onClick={()=>setCollapsed(false)}><ChevronUp size={18} aria-hidden="true"/></button>;

  if(minimized)return <div className="opportunity-popup-dock" role="region" aria-label="Minimized opportunity alert" aria-live="polite">
    <div className="opportunity-popup-dock__content"><strong>{insufficientBalance?"Missed — insufficient balance":creditPosted?"Amount credited":debitPosted?"Amount locked":"Trade Offer"}</strong><span>{heading} · {packageName} · {formatPercent(profitRateBps)} profit return</span><span>{creditPosted?"Return credited to your wallet":debitPosted?"Trade executing · amount locked":expiryLabel}: {expiryCountdown}</span><div className="opportunity-popup-dock__trade-id"><span>Trade ID</span><TradeIdCopyButton tradeId={displayedTradeId} className="trade-id-copy--compact"/></div></div>
    <div className="opportunity-popup-dock__actions"><button type="button" aria-label="Maximize opportunity alert" onClick={()=>{setMinimized(false);setCollapsed(false);}}>Maximize</button><button type="button" className="opportunity-popup-dock__dismiss" onClick={dismiss}>Dismiss</button><button type="button" className="opportunity-popup-dock__collapse" aria-label="Hide minimized trade alert" aria-expanded="true" onClick={()=>setCollapsed(true)}><span>Hide</span><ChevronDown size={16} aria-hidden="true"/></button></div>
  </div>;

  const symbol=String(popup.companySymbol||popup.symbol||"ASSET").toUpperCase();
  const profitAmount=formatMinor(estimatedGrossProfit);
  const feeAmount=formatMinor(estimatedFee);
  const netProfitAmount=formatMinor(estimatedNetProfit);
  const exchangeProviderFlag=String(popup.exchangeProviderFlag||"🏳️");
  const exchangeCountry=String(popup.exchangeCountry||"Country unavailable");
  // Full-bleed flag artwork so the badge is filled edge-to-edge on every device
  // (emoji flags render inconsistently across platforms, e.g. as letter pairs on
  // Windows). Falls back to the emoji glyph if the image cannot be loaded.
  const exchangeCountryCode=(countryNames.find(option=>option.name===exchangeCountry)||{}).code||"";
  const exchangeFlagUrl=exchangeCountryCode?`https://flagcdn.com/${exchangeCountryCode.toLowerCase()}.svg`:null;
  // Stage H (#H3): every financial figure declares its authoritative source. The
  // rows carry the same formatted values already shown above; the context tells
  // the module whether each figure is still configured policy (trade not yet on)
  // or a server-recorded durable value (debited/credited), so the disclosure can
  // never present an estimate as a recorded result.
  const figureProvenance=buildFigureProvenance([
    {key:"entryCapital",label:"Entry Capital",value:requiredMoney},
    {key:"profitReturn",label:"Profit Return",value:`+${profitAmount}`},
    {key:"percentage",label:"Return Rate",value:formatPercent(profitRateBps)},
    {key:"tradingCommission",label:"Fee Rate",value:formatPercent(feeRateBps)},
    {key:"commissionDue",label:"Fee Due",value:`−${feeAmount}`},
    {key:"availableFunds",label:"Available Funds",value:availableMoney},
    {key:"totalSettlement",label:"Total Settlement",value:formatMinor(creditedMinor)},
    ...(fxEvidence.length>0?[{key:"fxRate",label:"FX rate",value:`${String(fxEvidence[0].base)}/${String(fxEvidence[0].quote)} ${Number(fxEvidence[0].rate).toFixed(6)}`}]:[]),
  ],{
    debited:debitPosted,
    credited:creditPosted,
    debitedAt:popup.debitedAt?String(popup.debitedAt):null,
    creditedAt:popup.creditedAt?String(popup.creditedAt):null,
    fxProvider:fxEvidence.length>0&&fxEvidence[0].provider?String(fxEvidence[0].provider):null,
    fxSourceDate:fxEvidence.length>0&&fxEvidence[0].sourceDate?String(fxEvidence[0].sourceDate):null,
  });
  return <div ref={popupSurfaceRef} className={`center-opportunity-toast opportunity-reference-popup ${statusTone}`} role="region" aria-label="Trade Offer alert">
    <div className="reference-popup-ticker" aria-hidden="true"><span>{symbol} · {popup.currency||"Currency unavailable"}</span><span className="up">TARGET +{formatPercent(profitRateBps)}</span><span>{packageName}</span><span>{connectionLabel}</span><span>{exchangeCountry}</span><span>{symbol} · {popup.currency||"Currency unavailable"}</span><span className="up">TARGET +{formatPercent(profitRateBps)}</span><span>{packageName}</span><span>{connectionLabel}</span><span>{exchangeCountry}</span></div>
    <div className="reference-popup-head"><div className="reference-popup-live"><span className="reference-popup-live-dot"/><span className="reference-popup-eq" aria-hidden="true"><i/><i/><i/><i/><i/></span> {creditPosted?"SETTLED":debitPosted?"TRADE LIVE":"TRADE OFFER"}<span className="reference-popup-sync" role="status" aria-live="polite">{asOfLabel?`as of ${asOfLabel} UTC`:"live"}{dataAgeSeconds!==null?` · synced ${dataAgeSeconds}s ago`:""} · {stageNowLabel}</span></div><div className="reference-popup-head-actions"><span className={"opportunity-popup-connection opportunity-popup-connection--"+connectionStatus} role="status"><span aria-hidden="true"/>{connectionLabel}</span><button type="button" className="opportunity-popup-minimize" aria-label="Minimize opportunity alert" onClick={()=>{stopConfiguredSound();setMinimized(true);setCollapsed(false);}}>Minimize</button><button type="button" className="reference-popup-close" aria-label="Close pop-up" onClick={dismiss}><X size={16}/></button></div></div>
    <div className="reference-popup-asset"><div className="reference-popup-asset-icon reference-popup-asset-icon--logo">{popup.companyLogoUrl||popup.companyDisplayName?<CompanyReferenceLogo name={String(popup.companyDisplayName||heading||symbol)} logoUrl={popup.companyLogoUrl?String(popup.companyLogoUrl):null} size={72}/>:<TrendingUp size={34}/>}</div><div className="reference-popup-asset-copy"><strong>{heading}</strong><div><span className="reference-popup-symbol">{symbol}</span><span>{popup.sector||popup.industry||"Trading Desk"}</span><span className="reference-popup-symbol">{popup.currency||"Currency unavailable"}</span></div></div></div>
    <div className="reference-popup-trust" aria-hidden="true"><span className="reference-popup-trust__chip"><ShieldCheck size={13}/>Server-verified pricing</span><span className="reference-popup-trust__chip"><Landmark size={13}/>Audit-logged ledger</span><span className="reference-popup-trust__chip"><Lock size={13}/>All-or-none allocation</span></div>
    <div className="reference-popup-metrics"><div><span>Entry Capital</span><strong>{requiredMoney}</strong></div><div><span>Profit Return</span><strong className="positive">+{profitAmount}</strong></div><div className="positive-card"><span>Return Rate</span><strong className="positive">{formatPercent(profitRateBps)}</strong></div></div>
    {balanceStatus!=="unknown"&&requiredMinor>0&&<div className="reference-popup-coverage" role="img" aria-label={`Capital coverage ${coveragePercent} percent of the required entry capital`}><div className="reference-popup-coverage__head"><span>Capital coverage</span><strong className={coveragePercent>=100?"positive":"negative"}>{coveragePercent}%</strong></div><div className="reference-popup-coverage__track"><i className={coveragePercent>=100?"is-full":"is-short"} style={{width:`${coveragePercent}%`}}/></div></div>}
    <div className="reference-popup-details"><div><span>Strategy Package</span><strong>{packageName}</strong></div><div><span>Trade Volume</span><strong>{packageAmountLabel}</strong></div><div><span>Fee Rate</span><strong>{formatPercent(feeRateBps)}</strong></div><div><span>Fee Due</span><strong className="negative">−{feeAmount}</strong></div></div>
    <div className="reference-popup-net"><div><span>Total Profit</span></div><strong>{netProfitAmount}</strong></div>
    <div className="reference-popup-trade-id"><span>Trade ID</span><TradeIdCopyButton tradeId={displayedTradeId}/></div>
    <div className="reference-popup-route"><div className="reference-popup-provider-card"><span className="reference-popup-provider-flag" aria-label={`${exchangeCountry} reference`}><span className="reference-popup-provider-flag__emoji" aria-hidden="true">{exchangeProviderFlag}</span>{exchangeFlagUrl&&<img className="reference-popup-provider-flag__img" src={exchangeFlagUrl} alt="" aria-hidden="true" loading="lazy" decoding="async" onError={(event)=>{event.currentTarget.style.display="none";}}/>}</span><Building2 size={28}/><div><span>Primary Venue</span><strong>{exchangeCountry}</strong></div></div><div><Globe2 size={26}/><div><span>Settlement Route</span><strong>Settled through connected market venues.</strong></div></div></div>
    {fundingWallets.length>0&&<div className="reference-popup-funding" role="list" aria-label="Wallet-by-wallet funding">
      <div className="reference-popup-funding__head"><span>Wallet funding plan</span><small>All-or-none · the trade wallet funds first, then the configured wallet priority</small></div>
      {fundingWallets.map((wallet,index)=>{const share=fundingTotalMinor>0?Math.max(0,Math.min(100,Math.round((wallet.contributionMinor/fundingTotalMinor)*100))):0;return <div className={"reference-popup-funding__row"+(wallet.isTarget?" is-target":"")} key={wallet.currency+"-"+index} role="listitem"><span className="reference-popup-funding__wallet">{wallet.currency}{wallet.isTarget?<small>trade wallet</small>:<small>{wallet.sourceMinor} minor funded</small>}</span><span className="reference-popup-funding__bar"><i style={{width:`${share}%`}}/></span><strong>{formatMinor(wallet.contributionMinor)}<small>{share}% of entry</small></strong></div>;})}
    </div>}
    {fxEvidence.length>0&&<div className="reference-popup-fx" role="list" aria-label="FX evidence">{fxEvidence.map((fx:any,index:number)=><span className="reference-popup-fx__chip" key={String(fx.base)+"-"+index} role="listitem"><span className="reference-popup-fx__pair">{String(fx.base)}/{String(fx.quote)}</span><strong>{Number(fx.rate).toFixed(6)}</strong>{fx.provider?<small>{String(fx.provider)}{fx.sourceDate?` · ${String(fx.sourceDate)}`:""}</small>:null}</span>)}</div>}
    <div className="reference-popup-steps reference-popup-steps--exec" role="list" aria-label="Execution timeline">{executionTimeline.map((step)=><div className={"reference-popup-step is-"+step.state} key={step.key} role="listitem"><span className="reference-popup-step__node" aria-hidden="true"/><span className="reference-popup-step__label">{step.label}{step.at&&formatEventTime(step.at)?<small>{formatEventTime(step.at)}</small>:null}</span></div>)}</div>
    <div className="opportunity-expiry-panel" role="status" aria-live="polite"><div className="opportunity-expiry-copy"><span>{expiryLabel}</span><strong className="opportunity-expiry-sr">{expiryCountdown}</strong>{expiryDigits.length>0&&<div className={"opportunity-expiry-digits"+(expiryUrgent?" is-urgent":"")} aria-hidden="true">{expiryDigits.map((digit,index)=>digit.k==="separator"?<span className="opportunity-expiry-colon" key={"separator-"+index}>:</span>:<span className="opportunity-expiry-digit" key={digit.k+"-"+index}>{digit.v}</span>)}</div>}<small>Countdown follows the market expiry time. Settlement is paid only upon successful trade completion.</small></div></div>
    <div className="reference-popup-wallet"><div><WalletCards size={22}/><span>Available Funds</span><strong>{availableMoney}</strong></div><div className={"reference-popup-wallet-lock"+(walletLocked?" is-locked":"")}><Lock size={22}/><span>Committed Capital</span><strong>{requiredMoney}</strong>{walletLocked?<small className="reference-popup-wallet-lock__badge">Locked for this trade</small>:null}</div><div><CircleDollarSign size={22}/><span>Total Settlement</span><strong>{formatMinor(estimatedTotal)}</strong></div></div>
    {!insufficientBalance&&balanceStatus!=="unknown"&&<div className="reference-popup-lifecycle" role="status" aria-live="polite">
      <div className={"reference-popup-lifecycle__step"+(debitPosted?" is-done":hasTrade?" is-active":" is-pending")}><span className="reference-popup-lifecycle__node" aria-hidden="true"/><div><span>Amount locked</span><strong>{debitPosted?`− ${formatMinor(debitedMinor)}`:"Locked when allocated"}</strong></div></div>
      <div className={"reference-popup-lifecycle__step"+(creditPosted?" is-done":" is-pending")}><span className="reference-popup-lifecycle__node" aria-hidden="true"/><div><span>Amount credited</span><strong>{creditPosted?`+ ${formatMinor(creditedMinor)}`:"Credited after settlement"}</strong></div></div>
    </div>}
    {moneyMovement.length>0&&<div className="reference-popup-receipt" role="list" aria-label="Money movement receipt">
      <div className="reference-popup-receipt__head"><span>Money movement · posted ledger entries</span><small>{moneyMovement.length} {moneyMovement.length===1?"entry":"entries"}</small></div>
      {moneyMovement.map((row:any,index:number)=><div className={"reference-popup-receipt__row"+(Number(row.amountMinor)<0?" is-debit":" is-credit")} key={String(row.entryType)+"-"+index} role="listitem"><span className="reference-popup-receipt__label">{String(row.label)}{<small>{String(row.currency)}{formatEventTime(row.at)?` · ${formatEventTime(row.at)}`:""}</small>}</span><strong>{formatSignedMinor(Number(row.amountMinor))}</strong></div>)}
    </div>}
    {showAccrual&&<div className="reference-popup-accrual" role="status" aria-live="polite"><svg className="reference-popup-accrual__ring" viewBox="0 0 44 44" aria-hidden="true"><circle className="reference-popup-accrual__track" cx="22" cy="22" r="18"/><circle className="reference-popup-accrual__value" cx="22" cy="22" r="18" strokeDasharray={`${((accrualPercent/100)*113.1).toFixed(1)} 113.1`}/></svg><div className="reference-popup-accrual__copy"><span>Configured return accruing</span><strong>{formatMinor(accruedReturnMinor)} <small>of {formatMinor(configuredReturnMinor)}</small></strong><small>{accrualPercent}% of the contractual return elapsed · credited only after recorded settlement.</small></div></div>}
    {settlementImminent&&<div className="reference-popup-settlement-alert" role="status" aria-live="polite"><span className="reference-popup-live-dot" aria-hidden="true"/><span>Settlement window opening in {formatExpiry(secondsToSettlement)} — principal and the configured return will be credited to your wallet.</span></div>}
    {balanceStatus==="unknown"?<div className="reference-popup-warning"><ShieldAlert size={15}/><span><strong>Rate unavailable, try again.</strong> A current live exchange rate could not be confirmed for this opportunity, so no funds were moved. Sufficiency is not assumed, and the opportunity is retried automatically.</span></div>:insufficientBalance?<div className="reference-popup-warning"><ShieldAlert size={15}/><span><strong>Missed — insufficient balance.</strong> Entry Capital: {requiredMoney}. Available balance: {availableMoney}. Shortfall: {shortfallMoney}.</span><button type="button" className="reference-popup-topup" onClick={()=>{window.dispatchEvent(new CustomEvent("arbitrade:customer-navigate",{detail:"deposit"}));stop();}}>Top up balance</button></div>:<div className="reference-popup-auto-status"><span className="reference-popup-auto-status__badge" aria-hidden="true"><ShieldCheck size={17}/></span><div className="reference-popup-auto-status__copy"><strong>{creditPosted?"Settlement complete. Return credited to your wallet.":debitPosted?"Trade executing. Amount locked.":hasTrade?"Trade executing.":"Balance qualifies; allocation is being checked."}</strong><div className="reference-popup-auto-status__lines"><span>Funds move only through one complete market allocation.</span></div></div></div>}
    <section className="reference-popup-provenance">
      <button type="button" className="reference-popup-provenance__toggle" aria-expanded={provenanceExpanded} aria-controls={provenanceId} onClick={()=>setProvenanceExpanded(value=>!value)}>
        <span className="reference-popup-provenance__title"><ShieldCheck size={14}/>Where these numbers come from</span><span aria-hidden="true">{provenanceExpanded?"−":"+"}</span>
      </button>
      {provenanceExpanded&&<ul id={provenanceId} className="reference-popup-provenance__list">
        {figureProvenance.map((row)=><li className={"reference-popup-provenance__row is-"+row.source} key={row.key}>
          <div className="reference-popup-provenance__main"><span className="reference-popup-provenance__figure">{row.label}</span><strong>{row.value}</strong></div>
          <div className="reference-popup-provenance__meta"><span className="reference-popup-provenance__chip">{row.sourceLabel}</span><code className="reference-popup-provenance__field">{row.field}</code>{row.recordedAt?<small className="reference-popup-provenance__time">{formatEventTime(row.recordedAt)}</small>:null}</div>
          <p className="reference-popup-provenance__note">{row.note}</p>
        </li>)}
      </ul>}
    </section>
    <section className="opportunity-popup-details">
      <button type="button" className="opportunity-popup-details__toggle" aria-expanded={detailsExpanded} aria-controls={detailsId} onClick={()=>setDetailsExpanded(value=>!value)}>
        <span>Trade Details</span><span aria-hidden="true">{detailsExpanded?"−":"+"}</span>
      </button>
      {detailsExpanded&&<dl id={detailsId} className="opportunity-popup-details__grid">
        <div><dt>Trade Reference</dt><dd>{String(popup.publicTradeId||popup.id||"Unavailable")}</dd></div>
        <div><dt>Trade Expiry</dt><dd>{scheduledExpiry}</dd></div>
        <div><dt>Market Status</dt><dd>{serverStatus}</dd></div>
        <div><dt>Trade Duration</dt><dd>{Number(popup.configuredDurationSeconds)>0?`${Number(popup.configuredDurationSeconds)} seconds`:"Unavailable"}</dd></div>
      </dl>}
    </section>
    <div className="reference-popup-actions">{!insufficientBalance&&<button className="reference-popup-execute" type="button" disabled aria-disabled="true"><Lock size={15}/>{hasTrade?"Trade executing · settlement in progress":"Allocation awaiting server checks"}</button>}<button type="button" className="text-button" onClick={()=>{if(popup.deliveryEventId)void lifecycle.mutateAsync({eventId:popup.deliveryEventId,action:"opened"}).catch(()=>{});stop();onOpen();}}>View details</button></div>
    <div className="reference-popup-disclaimer">Profit Return · Market settlement · Funds are credited only after server-confirmed settlement.</div>
  </div>;
}
function CustomerDashboard({push,sound,setSound,soundSettings,delivery,opportunityData}:{push:(x:string)=>void;sound:boolean;setSound:(x:boolean)=>void;soundSettings:SoundSettings;delivery?:{enabled?:boolean;maxPopupsPerDay:number;maxVisibleOffers:number;pausedUntilSettled?:boolean;outstandingTrades?:number};opportunityData?:any}) {
  const balances=trpc.customer.balances.useQuery(undefined,{refetchInterval:(query)=>visibilityAwareRefetchInterval(CUSTOMER_BALANCE_POLL_INTERVAL_MS,query.state.fetchFailureCount)});
  const money=(value:number)=>`$${Number(value||0).toLocaleString(undefined,{minimumFractionDigits:2,maximumFractionDigits:2})}`;
  const assetMoney=(minor:number,currency:string)=>{const scale=balances.data?.currencies.find((x:any)=>x.code===currency)?.scale??(currency==="BTC"||currency==="ETH"?8:2);return `${(Number(minor||0)/Math.pow(10,scale)).toLocaleString(undefined,{minimumFractionDigits:Math.min(scale,8),maximumFractionDigits:Math.min(scale,8)})} ${currency}`};
  const summary=balances.data?.summary; const offers=opportunityData?.offers||[]; const missed=opportunityData?.missed||[];
  // Item 18: show a conversion indicator ONLY when a real live-rate conversion
  // actually happened for a wallet balance. Minimal fields: from, to, rate, updatedAt.
  const conversions:any[]=Array.isArray((summary as any)?.conversions)?(summary as any).conversions:[];
  const fxTime=(value:any)=>{const d=new Date(String(value||""));return Number.isFinite(d.getTime())?d.toLocaleTimeString():""};
  const fxRate=(value:any)=>{const n=Number(value);return Number.isFinite(n)&&n>0?n.toFixed(4):String(value??"")};
  const nav=(id:string)=>{window.dispatchEvent(new CustomEvent("arbitrade:customer-navigate",{detail:id}));};
  return <div className="arb-page portal-page customer-home-page">

    <div className="customer-quick-actions"><button className="customer-quick-feature trade" onClick={()=>nav("opportunities")}><span className="customer-quick-action-ripple" aria-hidden="true"/><span className="customer-quick-icon"><Bot size={21}/></span><span><strong>Trade &amp; <span className="trade-word-accent">Earn</span> <CustomerBotBadge/></strong><small>Automated trading opportunities</small></span></button><button className="customer-quick-feature stake" onClick={()=>nav("yield")}><span className="customer-quick-action-ripple" aria-hidden="true"/><span className="customer-quick-icon"><Coins size={21}/></span><span><strong>Stake &amp; <span className="stake-word-accent">Earn</span> <CustomerBotBadge/></strong><small>Grow your balance</small></span></button><button className="customer-quick-tile wallet" onClick={()=>nav("wallet")}><span className="customer-quick-tile-icon"><WalletCards size={22}/></span><span>Wallet</span></button><button className="customer-quick-tile kyc" onClick={()=>nav("kyc")}><span className="customer-quick-tile-icon"><ShieldCheck size={22}/></span><span>KYC</span></button><button className="customer-quick-tile support" onClick={()=>nav("support")}><span className="customer-quick-tile-icon"><Headphones size={22}/></span><span>Support</span></button></div>

    <Suspense fallback={<div className="empty-state">Loading trading eligibility…</div>}><CustomerTradingEligibility /></Suspense>

    <section className="customer-workspace-menu"><div className="customer-workspace-heading"><div><div className="eyebrow">TREASURY OPERATIONS</div><h2><span className="pulse"/> PRIMARY WORKSPACE</h2></div><span className="customer-workspace-online"><i/> Primary Workspace</span></div><div className="customer-workspace-card"><div className="customer-menu-label">FEATURED PRODUCTS</div><div className="customer-workspace-featured"><button onClick={()=>nav("opportunities")}><span className="feature-medal calculator-medal"><Calculator size={16}/></span><strong>Trade Calculator</strong></button><button onClick={()=>nav("yield")}><span className="feature-medal mint"><TrendingUp size={16}/></span><strong>Stake &amp; Earn</strong></button></div><button className="customer-protected-note" onClick={()=>nav("security")}><ShieldCheck size={19}/><span><strong>Account protected</strong><small>Advanced fraud detection and secure management.</small></span><ChevronRight size={16}/></button></div></section>
    <section className="customer-ledger-panel"><div className="customer-ledger-heading"><div><h2>BALANCE SUMMARY</h2><p>Current account balances and investment performance are displayed below.</p></div><button className="portal-action" onClick={()=>requestWalletDeposit("USD")}><Plus size={15}/> Add funds</button></div><div className="customer-metric-grid"><div><span className="metric-icon"><WalletCards/></span><span>Total balance</span><strong>{money(summary?.totalUsd||0)}</strong><b>Available + locked, earning shown separately</b></div><div><span className="metric-icon green"><Coins/></span><span>Available balance</span><strong>{money(summary?.availableUsd||0)}</strong><b>Ready for allocation</b></div><div><span className="metric-icon"><TrendingUp/></span><span>Total earned</span><strong>{money(summary?.earnedUsd||0)}</strong><b>Posted trading rewards</b></div><div><span className="metric-icon"><ShieldCheck/></span><span>Automatic trading</span><strong>{delivery?.enabled?"Available":"Unavailable"}</strong><b>Eligibility and daily allowance are calculated automatically</b></div></div>{conversions.length>0&&<div className="customer-fx-indicator" role="status" aria-live="polite"><span>{conversions.map((c:any)=>`Converting ${c.from} to ${c.to} at live rate ${fxRate(c.rate)}, updated ${fxTime(c.updatedAt)}`).join(" · ")}</span></div>}<div className="customer-columns"><div className="customer-panel"><div className="customer-panel-head"><div><div className="eyebrow">INSTANT FEED</div><h2>Opportunity notifications</h2></div><span className="admin-live-chip"><span className="pulse"/> {offers.length} OPEN</span></div>{offers.slice(0,5).map((x:any)=><button className="customer-opportunity" key={x.id} onClick={()=>push(`${x.symbol} opportunity opened · ${(x.expectedRewardBps/100).toFixed(2)}% configured return`)}><div className="customer-coin">{x.symbol.slice(0,1)}</div><div><strong>{x.companyDisplayName||x.symbol}</strong><span>{[x.venueFrom,x.venueTo].filter((value:any)=>Boolean(value)&&value!=="Informational").join(" → ")||"Brand register opportunity"}</span>{x.badgeLabel&&<span className={"trading-package-badge trading-package-badge--"+(["neutral","blue","purple","gold","green"].includes(x.badgeStyle)?x.badgeStyle:"neutral")}>{x.badgeLabel}</span>}</div><b>Configured return {(x.expectedRewardBps/100).toFixed(2)}%</b><em>{assetMoney(x.minimumMinor,x.currency)} minimum</em><span className="customer-risk">OPEN</span><ChevronRight size={15}/></button>)}{missed.slice(0,3).map((x:any)=><div className="customer-opportunity missed-opportunity-row" key={`missed-${x.id}`}><div className="customer-coin">!</div><div><strong>Missed {x.symbol}</strong><span>{String(x.reason||"Allocation was not completed").replaceAll("_"," ")}</span></div><b>Configured return {assetMoney(x.potentialRewardMinor,x.currency)}</b><em>Not allocated · no trading credit</em></div>)}{!offers.length&&!missed.length&&<div className="empty-state"><Zap size={20}/><strong>No open opportunities yet.</strong><span>When you qualify and your package settings allow delivery, opportunities are generated automatically and appear here.</span></div>}</div><div className="customer-panel notification-panel"><div className="eyebrow">AUTOMATIC TRADING LIFECYCLE</div><h2>Automatic allocation</h2>{(()=>{const outstanding=Number((delivery as any)?.outstandingTrades||0);const waiting=outstanding>0;return <div className={"customer-next-opportunity "+(waiting?"is-waiting":"is-ready")} role="status" aria-live="polite"><span className="pulse" aria-hidden="true"/>{waiting?<span><strong>{outstanding}</strong> trade{outstanding===1?"":"s"} still on. The next opportunity is generated only after it is paid and credited back.</span>:<span>No trade is currently on. The engine generates your next opportunity automatically once your balance qualifies.</span>}</div>;})()}<div className="customer-safety"><ShieldCheck size={15}/><span>The server evaluates eligible open opportunities for eligible customers. Allocations require sufficient available balance; configured returns are not credited until an actual settlement result is recorded.</span></div></div></div></section>
  </div>;
}
function CompanyReferenceLogo({name,logoUrl,size=48}:{name:string;logoUrl:string|null;size?:number}) {
  const [failedLogoUrl,setFailedLogoUrl]=useState<string|null>(null);
  const resolved=(()=>{
    if(!logoUrl||typeof logoUrl!=="string") return null;
    const trimmed=logoUrl.trim();
    if(!trimmed) return null;
    // Catalogue paths are stored as /assets/company-logo-source/... (already URI-encoded per segment)
    if(trimmed.startsWith("/assets/")||trimmed.startsWith("http://")||trimmed.startsWith("https://")||trimmed.startsWith("data:")) return trimmed;
    if(trimmed.startsWith("assets/")) return "/"+trimmed;
    return trimmed;
  })();
  if(!resolved||failedLogoUrl===resolved)return <span className="trading-opportunity-symbol" aria-hidden="true" style={{width:size,height:size,fontSize:Math.max(12,Math.round(size*0.32))}}>{name.trim().slice(0,2).toUpperCase()||"CO"}</span>;
  // The logo must sit flush inside its rounded tile — full-bleed, no letterbox
  // padding — so the tile reads as a framed company mark rather than a small
  // sticker floating on a grey swatch.
  return <img src={resolved} alt={name||"Company logo"} width={size} height={size} className="company-reference-logo" style={{objectFit:"cover",objectPosition:"center",borderRadius:"inherit",background:"transparent",padding:0,margin:0,width:"100%",height:"100%",display:"block"}} onError={()=>setFailedLogoUrl(resolved)}/>;
}

// Customer bid catalogue paging. The Trading Opportunities area never paints a
// whole feed in one go: every list (eligible opportunities, missed events and
// recorded results) shows at most six rows per page with Previous/Next controls.
// On phones (Android) the stylesheet lays the rows out two-per-row.
const CUSTOMER_OPPORTUNITY_PAGE_SIZE=6;
function useCustomerListPager<T>(items:T[],pageSize:number=CUSTOMER_OPPORTUNITY_PAGE_SIZE){
  const [page,setPage]=useState(0);
  const pageCount=Math.max(1,Math.ceil(items.length/pageSize));
  const currentPage=Math.min(page,pageCount-1);
  const start=currentPage*pageSize;
  const visible=items.slice(start,start+pageSize);
  return {
    page:currentPage,
    pageCount,
    visible,
    start:items.length?start+1:0,
    end:start+visible.length,
    goPrev:()=>setPage(Math.max(0,currentPage-1)),
    goNext:()=>setPage(Math.min(pageCount-1,currentPage+1)),
  };
}
function CustomerListPagination({page,pageCount,onPrev,onNext,label}:{page:number;pageCount:number;onPrev:()=>void;onNext:()=>void;label:string}){
  if(pageCount<=1)return null;
  return <nav className="trading-opportunity-pagination" aria-label={label}>
    <button type="button" onClick={onPrev} disabled={page<=0}>Previous</button>
    <span aria-current="page">Page {page+1} of {pageCount}</span>
    <button type="button" onClick={onNext} disabled={page>=pageCount-1}>Next</button>
  </nav>;
}
function CustomerOpportunities({opportunityData}:{push:(x:string)=>void;sound:boolean;soundSettings:SoundSettings;opportunityData?:any}) {
  const balances=trpc.customer.balances.useQuery(undefined,{refetchInterval:(query)=>visibilityAwareRefetchInterval(CUSTOMER_BALANCE_POLL_INTERVAL_MS,query.state.fetchFailureCount)});
  const trades=trpc.customer.trades.useQuery(undefined,{refetchInterval:(query)=>visibilityAwareRefetchInterval(CUSTOMER_BALANCE_POLL_INTERVAL_MS,query.state.fetchFailureCount)});
  const utils=trpc.useUtils();
  const [balanceRefreshing,setBalanceRefreshing]=useState(false);
  const feed:any=opportunityData||{};
  const offers:any[]=feed.offers||[];
  const missed:any[]=feed.missed||[];
  const notEligible=Boolean(feed.delivery?.packageNotActive||feed.delivery?.noPackage);
  const tradeList:any[]=(trades.data||[]) as any[];
  const offersPager=useCustomerListPager(offers);
  const missedPager=useCustomerListPager(missed);
  const tradesPager=useCustomerListPager(tradeList);
  const currencyCode=(value:unknown):string|null=>typeof value==="string"&&value.trim()?value.trim().toUpperCase():null;
  const currencyScale=(currency:unknown)=>{const code=currencyCode(currency);return Number(balances.data?.currencies?.find((item:any)=>String(item.code||"").toUpperCase()===code)?.scale??(code==="BTC"||code==="ETH"?8:2));};
  const money=(minor:number,currency:unknown)=>Number(minor||0)/(10**currencyScale(currency));
  const format=(minor:number,currency:unknown)=>{const code=currencyCode(currency);if(!code)return "Currency unavailable";const scale=currencyScale(code);return money(minor,code).toLocaleString(undefined,{minimumFractionDigits:scale,maximumFractionDigits:scale})+" "+code;};
  const refreshBalance=async()=>{if(balanceRefreshing)return;setBalanceRefreshing(true);try{await Promise.all([utils.customer.balances.invalidate(),utils.customer.opportunities.invalidate()]);}finally{setBalanceRefreshing(false);}};
  return <div className="arb-page portal-page customer-opportunities-page">
    <div className="portal-page-top">
      <div><div className="eyebrow">Automatic trading lifecycle</div><h1>Trading Opportunities</h1><p>Eligible opportunities are evaluated by the server. Capital is committed only when automatic deposit-based eligibility and available-balance checks pass.</p></div>
      <span className="admin-live-chip"><span className="pulse"/>{notEligible?"Not currently eligible":"Server-managed"}</span>
    </div>
    {notEligible
      ? <div className="test-notice"><ShieldCheck size={15}/><span>Eligibility is determined automatically from qualifying manual administrator wallet credits. No tier selection or activation is required; once eligible, the server evaluates opportunities automatically.</span></div>
      : <div className="test-notice"><ShieldCheck size={15}/><span>Scheduled times and reward targets are not execution evidence. Actual profit, fees, loss, and returned capital appear only after settlement is confirmed.</span></div>}
    <CustomerOpportunityHistoryPanel offers={offers} missed={missed} trades={(trades.data || []) as any[]} />
    <section className="customer-panel">
      <div className="customer-panel-head"><div><div className="eyebrow">Current cycle</div><h2>{notEligible?"Opportunities":"Eligible opportunities"}</h2></div><span>{notEligible?"Not eligible":`${offers.length} open`}</span></div>
      {feed.delivery?.packagePolicyMissing && <div className="admin-ops-empty error">Automatic allocation is paused because no eligible tier policy is configured.</div>}
      {notEligible ? <div className="empty-state">You are not currently eligible for automatic opportunities, so no offers are listed as eligible here. Eligibility is confirmed automatically from qualifying manual administrator wallet credits.</div>
        : !offers.length ? <div className="empty-state">No eligible open opportunity is available at this time.</div>
        : <><div className="trading-opportunity-list">{offersPager.visible.map((offer:any)=>{
          const required=Number(offer.minimumMinor||0);
          const balanceStatus=String(offer.balanceStatus||"unknown").toLowerCase();
          const available=Number(offer.balanceAvailableMinor);
          const shortfall=Number(offer.shortfallMinor);
          const balanceKnown=(balanceStatus==="sufficient"||balanceStatus==="insufficient")&&Number.isSafeInteger(available)&&available>=0&&Number.isSafeInteger(shortfall)&&shortfall>=0;
          const valuationCurrency=currencyCode(offer.balanceValuationCurrency)||currencyCode(offer.currency)||"unavailable";
          const balanceLabel=balanceStatus==="insufficient"?"Insufficient combined balance":balanceStatus==="sufficient"?"Sufficient combined balance":"Balance temporarily unavailable";
          return <article className="trading-opportunity-row" key={offer.id}>
            <div className="trading-opportunity-identity">{offer.companyDisplayName?<CompanyReferenceLogo name={String(offer.companyDisplayName)} logoUrl={offer.companyLogoUrl||null}/>:<span className="trading-opportunity-symbol">{offer.symbol||"Market opportunity"}</span>}<div><strong>{offer.companyDisplayName||offer.companyName||offer.name||offer.symbol||"Market opportunity"}</strong><small>{[offer.venueFrom,offer.venueTo].filter(value=>Boolean(value)&&value!=="Informational").join(" → ")||offer.exchange||"Brand register opportunity"}</small>{offer.badgeLabel&&<span className={"trading-package-badge trading-package-badge--"+(["neutral","blue","purple","gold","green"].includes(offer.badgeStyle)?offer.badgeStyle:"neutral")}>{offer.badgeLabel}</span>}</div></div>
            <div className="trading-opportunity-values">
              <div><span>Required capital</span><strong>{format(required,offer.currency)}</strong></div>
              <div><span>Combined available · valued in {valuationCurrency}</span><strong>{balanceKnown?format(available,valuationCurrency):"Temporarily unavailable"}</strong></div>
              {balanceKnown&&balanceStatus==="insufficient"&&<div><span>Shortfall · {valuationCurrency}</span><strong>{format(shortfall,valuationCurrency)}</strong></div>}
              <div><span>Status</span><strong>{offer.automaticTrade?"Allocated automatically":balanceKnown?balanceLabel:balanceLabel+" · eligibility not confirmed"}</strong></div>
            </div>
            {offer.publicTradeId&&<div className="customer-public-trade-id"><span>Trade ID</span><TradeIdCopyButton tradeId={String(offer.publicTradeId)}/></div>}
            {!balanceKnown&&<div className="admin-ops-empty error" role="status"><span>Rate unavailable, try again. We could not calculate your combined balance because a current live FX quote is unavailable. No sufficiency is assumed.</span><button type="button" className="portal-action" disabled={balanceRefreshing} onClick={()=>void refreshBalance()}>{balanceRefreshing?"Refreshing…":"Refresh balance"}</button></div>}
            <small>Combined balance and shortfall are valued in {valuationCurrency} using server-provided wallet and FX data. They update with the opportunity feed and do not authorize or execute spending. Opportunity opened: {offer.opensAt?new Date(offer.opensAt).toLocaleString():"Recorded by server"} · Configured trade duration: {Number(offer.configuredDurationSeconds??offer.durationSeconds??0)} seconds · Configured return rate: {(Number(offer.configuredProfitRateBps??offer.expectedRewardBps??0)/100).toFixed(2)}% · not a guarantee of market performance.</small>
          </article>;
        })}</div><CustomerListPagination page={offersPager.page} pageCount={offersPager.pageCount} onPrev={offersPager.goPrev} onNext={offersPager.goNext} label="Eligible opportunities pages"/></>}
    </section>
    <section className="customer-panel">
      <div className="customer-panel-head"><div><div className="eyebrow">Unallocated events</div><h2>Missed opportunities</h2></div><span>{missed.length} recorded</span></div>
      {!missed.length?<div className="empty-state">No missed opportunities have been recorded for this account.</div>
        :<><div className="trading-opportunity-list">{missedPager.visible.map((item:any)=>(
          <article className="trading-opportunity-row missed" key={item.id}>
            <div className="trading-opportunity-identity"><span className="trading-opportunity-symbol">{item.symbol||"Opportunity"}</span><div><strong>{item.companyName||item.name||item.symbol||"Market opportunity"}</strong><small>{item.venueFrom&&item.venueTo?item.venueFrom+" → "+item.venueTo:"Opportunity "+item.offerId}</small></div></div>
            <div className="trading-opportunity-values">
              <div><span>Status</span><strong>Missed — insufficient balance</strong></div>
              <div><span>Required capital</span><strong>{format(Number(item.amountMinor||0),item.currency)}</strong></div>
              <div><span>Available at opportunity</span><strong>{format(Number(item.availableMinorAtOpportunity||0),item.currency)}</strong></div>
              <div><span>Shortfall</span><strong>{format(Number(item.shortfallMinor??Math.max(0,Number(item.amountMinor||0)-Number(item.availableMinorAtOpportunity||0))),item.currency)}</strong></div>
            </div>
            {item.publicTradeId&&<div className="customer-public-trade-id"><span>Trade ID</span><TradeIdCopyButton tradeId={String(item.publicTradeId)}/></div>}
            <small>Recorded: {item.createdAt?new Date(item.createdAt).toLocaleString():"Timestamp unavailable"} · Reason: {item.reason||"INSUFFICIENT_AVAILABLE_BALANCE"} · No trade was allocated and no capital was debited.</small>
          </article>
        ))}</div><CustomerListPagination page={missedPager.page} pageCount={missedPager.pageCount} onPrev={missedPager.goPrev} onNext={missedPager.goNext} label="Missed opportunities pages"/></>}
    </section>
    <section className="customer-panel">
      <div className="customer-panel-head"><div><div className="eyebrow">Durable trade history</div><h2>Recorded results</h2></div><span>{(trades.data||[]).length} trades</span></div>
      {trades.isLoading?<div className="empty-state">Loading recorded trade history…</div>
        :!(trades.data||[]).length?<div className="empty-state">No trade allocations have been recorded.</div>
        :<><div className="trading-opportunity-list">{tradesPager.visible.map((trade:any)=>(
          <article className="trading-opportunity-row" key={trade.id}>
            <div className="trading-opportunity-identity">{trade.companyDisplayName?<CompanyReferenceLogo name={String(trade.companyDisplayName)} logoUrl={trade.companyLogoUrl||null}/>:<span className="trading-opportunity-symbol">#{trade.id}</span>}<div><strong>{trade.companyDisplayName||trade.symbol||"Trade allocation"}</strong><small>Trade #{trade.id} · {trade.status==="settled"?"Settled":trade.stage||"Pending settlement confirmation"}</small></div></div>
            <div className="trading-opportunity-values">
              <div><span>Committed principal</span><strong>{format(Number(trade.principalMinor||0),trade.currency)}</strong></div>
              {trade.status==="settled"&&trade.settlementOutcome!=="legacy_unrecorded"&&<>
                <div><span>Realized gross result</span><strong>{format(Number(trade.realizedGrossProfitMinor||0),trade.currency)}</strong></div>
                <div><span>Platform fee</span><strong>{format(Number(trade.platformFeeMinor||0),trade.currency)}</strong></div>
                <div><span>Net result</span><strong>{format(Number(trade.netProfitMinor||0),trade.currency)}</strong></div>
              </>}
              {trade.status!=="settled"&&<div><span>Expected reward</span><strong>Indicative only: {format(Number(trade.expectedRewardMinor||0),trade.currency)}</strong></div>}
            </div>
            {trade.publicTradeId&&<div className="customer-public-trade-id"><span>Trade ID</span><TradeIdCopyButton tradeId={String(trade.publicTradeId)}/></div>}
            <small>{trade.status==="settled"&&trade.settlementOutcome==="legacy_unrecorded"?"Historical settlement: gross result and fee were not recorded; no target is shown as realized.":"Allocated "+(trade.confirmedAt?new Date(trade.confirmedAt).toLocaleString():"time unavailable")+" · Configured return rate "+(Number(trade.configuredProfitRateBps||0)/100).toFixed(2)+"% · Duration "+Number(trade.configuredDurationSeconds||0)+"s · "+(trade.status==="settled"?"Settled "+(trade.settledAt?new Date(trade.settledAt).toLocaleString():"time unavailable"):"Waiting for actual settlement confirmation")}</small>
          </article>
        ))}</div><CustomerListPagination page={tradesPager.page} pageCount={tradesPager.pageCount} onPrev={tradesPager.goPrev} onNext={tradesPager.goNext} label="Recorded results pages"/></>}
    </section>
  </div>;
}

function CustomerConsoleMode({push,sound,soundSettings}:{push:(message:string)=>void;sound:boolean;soundSettings:SoundSettings}) {
  const feed=trpc.customer.transactionConsole.useQuery(undefined,{refetchInterval:(query)=>visibilityAwareRefetchInterval(CUSTOMER_CONSOLE_POLL_INTERVAL_MS,query.state.fetchFailureCount),refetchOnWindowFocus:true});
  const pulse=trpc.customer.transactionConsolePulse.useMutation({onSuccess:(result)=>{if(result.inserted)void feed.refetch()}});
  // Item 38: stable interval via a ref, so it is not recreated on every render
  // (the mutation identity changed, resetting the timer each time), and it
  // pauses while the tab is hidden.
  const pulseRef=useRef(pulse);
  pulseRef.current=pulse;
  useEffect(()=>{const id=window.setInterval(()=>{if(!isPollingDocumentVisible())return;const current=pulseRef.current;if(!current.isPending)current.mutate()},CUSTOMER_CONSOLE_PULSE_INTERVAL_MS);return()=>window.clearInterval(id)},[]);
  const events=(feed.data||[]) as Array<{id:number;eventType:string;status:string;title:string;message:string;transactionCode?:string|null;amountMinor?:number|null;asset?:string|null;createdAt:string}>;
  const formatAmount=(minor?:number|null,asset?:string|null)=>minor==null?"":` · ${(minor/100).toFixed(2)} ${asset||""}`;
  const realEvents=events.filter(e=>!['SESSION_OPENED','SYSTEM_ACTIVITY'].includes(e.eventType));
  // The session report is derived only from confirmed, persisted events. No figure
  // is estimated or generated for display.
  const report=useMemo(()=>{
    const count=(type:string)=>realEvents.filter(e=>e.eventType===type).length;
    const sums=new Map<string,number>();
    for(const e of realEvents){if(e.amountMinor==null)continue;const asset=e.asset||"USD";sums.set(asset,(sums.get(asset)||0)+Number(e.amountMinor));}
    const totals=[...sums.entries()].sort((a,b)=>Math.abs(b[1])-Math.abs(a[1]));
    const byType=new Map<string,number>();
    for(const e of realEvents)byType.set(e.eventType,(byType.get(e.eventType)||0)+1);
    const breakdown=[...byType.entries()].sort((a,b)=>b[1]-a[1]);
    return {total:realEvents.length,credits:count("CREDIT")+count("MINING_REWARD"),debits:count("DEBIT"),investments:count("INVESTMENT"),settlements:count("TRADE_SETTLEMENT")+count("POSITION_SETTLED"),rewards:count("REWARD_POSTED")+count("MINING_REWARD"),mining:count("MINING_REWARD"),missed:count("MISSED_OPPORTUNITY"),totals,breakdown,latest:realEvents[0]?.createdAt||null};
  },[realEvents]);
  const money=(value:number,asset:string)=>`${value<0?"−":"+"}${(Math.abs(value)/100).toLocaleString(undefined,{minimumFractionDigits:2,maximumFractionDigits:2})} ${asset}`;
  const seenEventIds=useRef<Set<number>>(new Set());
  const initialized=useRef(false);
  useEffect(()=>{if(feed.isLoading)return;if(!initialized.current){events.forEach(event=>seenEventIds.current.add(event.id));initialized.current=true;return}for(const event of events){if(seenEventIds.current.has(event.id))continue;const failed=/FAIL|REJECT|ERROR/i.test(`${event.eventType} ${event.status}`);if(failed)playConfiguredSound(soundSettings,"failure");else if(event.eventType==="DEBIT")playConfiguredSound(soundSettings,"debit");else if(event.eventType==="CREDIT"||event.eventType==="MINING_REWARD"||event.eventType==="REWARD_POSTED")playConfiguredSound(soundSettings,"credit");seenEventIds.current.add(event.id)}},[events,feed.isLoading,sound]);
  const refresh=()=>{void feed.refetch();push("Transaction process refreshed from the authoritative session log")};
  return <div className="arb-page portal-page console-page">
    <div className="portal-page-top">
      <div>
        <div className="eyebrow">Live transaction monitoring</div>
        <h1>Transaction Process</h1>
        <p>Confirmed debits, credits, investments, settlements, fees and mining rewards are streamed here in real time as the processing engine executes them.</p>
      </div>
      <button className="portal-action" onClick={refresh} disabled={feed.isFetching}><RefreshCw size={14} className={feed.isFetching?"ux-spin":""}/> {feed.isFetching?"Refreshing…":"Refresh transaction log"}</button>
    </div>
    <div className="console-state-banner">
      <span className="pulse"/>
      <strong>{realEvents.length?"TRANSACTIONS GOING LIVE":"PROCESSING ENGINE READY"}</strong>
      <span>{realEvents.length?`${realEvents.length} confirmed ${realEvents.length===1?"entry":"entries"} in this session · last update ${report.latest?new Date(report.latest).toLocaleTimeString():"—"}`:"Monitoring allocation routes, investor pools and settlement controls."}</span>
    </div>
    <section className="console-report" aria-label="Session execution report">
      <div className="console-report-head">
        <div><div className="eyebrow">Session execution report</div><h2>Confirmed activity summary</h2></div>
        <span className="console-report-stamp">{report.latest?`Updated ${new Date(report.latest).toLocaleTimeString()}`:"Awaiting the first confirmed transaction"}</span>
      </div>
      <div className="console-report-grid">
        <div className="console-report-card console-report-credit"><Coins size={16}/><span>Credits posted</span><strong>{report.credits}</strong></div>
        <div className="console-report-card console-report-debit"><ArrowDownToLine size={16}/><span>Debits posted</span><strong>{report.debits}</strong></div>
        <div className="console-report-card console-report-invest"><Layers3 size={16}/><span>Investments</span><strong>{report.investments}</strong></div>
        <div className="console-report-card console-report-settle"><BadgeCheck size={16}/><span>Settlements</span><strong>{report.settlements}</strong></div>
        <div className="console-report-card console-report-reward"><Sparkles size={16}/><span>Rewards</span><strong>{report.rewards}</strong></div>
        <div className="console-report-card console-report-missed"><AlertTriangle size={16}/><span>Missed</span><strong>{report.missed}</strong></div>
      </div>
      <div className="console-report-columns">
        <div className="console-report-block">
          <strong>Net movement by asset</strong>
          {report.totals.length?<ul>{report.totals.map(([asset,value])=><li key={asset}><span>{asset}</span><b className={value<0?"is-debit":"is-credit"}>{money(value,asset)}</b></li>)}</ul>:<p className="console-report-empty">No balance movement recorded yet.</p>}
        </div>
        <div className="console-report-block">
          <strong>Breakdown by type</strong>
          {report.breakdown.length?<ul>{report.breakdown.map(([type,value])=><li key={type}><span>{type.replace(/_/g," ")}</span><b>{value}<i style={{width:`${Math.round((value/report.total)*100)}%`}}/></b></li>)}</ul>:<p className="console-report-empty">The breakdown appears as transactions confirm.</p>}
        </div>
      </div>
    </section>
    <div className="console-shell">
      <div className="console-top"><span><i/> arbitrade-transaction-console</span><b>{realEvents.length?"CONFIRMED TRANSACTION STREAM":"AWAITING TRANSACTIONS"} · 24H</b></div>
      <div className="console-output" aria-live="polite">
        {feed.isLoading&&<div className="console-loading">CONNECTING · Opening the current transaction session…</div>}
        {feed.error&&<div className="console-error">ERROR · Transaction log unavailable. Your balance has not been changed. Retry the connection.</div>}
        {!feed.isLoading&&!feed.error&&!events.length&&<div className="console-loading">READY · Awaiting the next confirmed transaction…</div>}
        {events.map(event=>{const displayStatus=event.status;const accent=displayStatus==="FAILED"?"console-failure":`console-accent-${event.id%6}`;return <div key={event.id} className={`console-event ${displayStatus.toLowerCase()} ${accent}`}><span>$</span><div><strong>{new Date(event.createdAt).toLocaleTimeString()} · {event.title}</strong><small>{event.eventType} · {displayStatus}{formatAmount(event.amountMinor,event.asset)}{event.transactionCode?` · Ref ${event.transactionCode}`:""}</small><em>{event.message}</em></div></div>})}
      </div>
    </div>
    <div className="console-cards">
      <div><Gauge size={16}/><strong>Transaction lifecycle</strong><span>Debit → validation → confirmation → credit/settlement</span></div>
      <div><Database size={16}/><strong>Session persistence</strong><span>Confirmed entries are retained for this login session and cleared on sign out</span></div>
      <div><ShieldCheck size={16}/><strong>Execution integrity</strong><span>Each entry maps to a persisted server operation — nothing is generated for display</span></div>
    </div>
  </div>;
}
function CustomerAccountSettings({push}:{push:(message:string)=>void}) { const sessionsQuery=trpc.customer.sessions.useQuery(undefined,{refetchInterval:(query)=>visibilityAwareRefetchInterval(15000,query.state.fetchFailureCount)}); const revoke=trpc.customer.revokeSession.useMutation({onSuccess:()=>{sessionsQuery.refetch();push("Device session revoked")}}); const [showRecovery,setShowRecovery]=useState(false); return <div className="arb-page portal-page settings-page"><div className="portal-page-top"><div><div className="eyebrow">Identity & access</div><h1>Account Settings</h1><p>Protect your account, sign-in and trusted devices with live server-backed controls.</p></div><span className="admin-live-chip"><span className="pulse"/> {sessionsQuery.data?.length||0} sessions tracked</span></div><div className="account-settings-grid"><CustomerAuthenticatorSettings push={push}/><div className="settings-card account-card"><div className="settings-card-icon"><KeyRound size={18}/></div><h2>Password</h2><p>Change your password regularly and never reuse it on another service.</p><button className="secondary-button" onClick={()=>setShowRecovery(!showRecovery)}>Reset password <ArrowUpRight size={14}/></button>{showRecovery&&<EmailRecoveryPanel onClose={()=>setShowRecovery(false)}/>} </div></div><div className="settings-card session-management-card"><div className="customer-panel-head"><div><div className="eyebrow">Live access registry</div><h2>Trusted devices & sessions</h2></div><Eye size={18}/></div><p className="settings-copy">Review every browser that has accessed this account. Revoking a session removes it from the trusted-device registry.</p>{sessionsQuery.isLoading?<div className="empty-state">Loading active sessions…</div>:(sessionsQuery.data||[]).map((session:any)=><div className="session-row" key={session.id}><div className="settings-card-icon"><Eye size={15}/></div><div><strong>{session.deviceLabel||"Authenticated browser"}</strong><span>{session.countryCode||"Unknown location"} · last seen {session.lastSeenAt?new Date(session.lastSeenAt).toLocaleString():"—"}</span></div><button className="secondary-button" disabled={revoke.isPending||!session.isCurrent} onClick={()=>revoke.mutate({id:session.id})}>{session.isCurrent?"Revoke":"Revoked"}</button></div>)}{!sessionsQuery.isLoading&&!sessionsQuery.data?.length&&<div className="empty-state">No device sessions recorded yet.</div>}</div><div className="settings-note"><ShieldCheck size={14}/><span>Security changes are recorded in the account activity log. Passwords and recovery secrets are never displayed here.</span></div><EmailSecurityControls/></div>; }
function CustomerSecurityCenter({push}:{push:(message:string)=>void}) { const [alerts,setAlerts]=useState(true); return <div className="arb-page portal-page settings-page"><div className="portal-page-top"><div><div className="eyebrow">Extra protection</div><h1>Security Center</h1><p>One place for sign-in alerts, spending limits and account protection.</p></div></div><div className="security-center-grid"><div className="settings-card account-card"><div className="settings-card-icon"><Bell size={18}/></div><h2>Sign-in alerts</h2><p>Get an in-app alert when a new browser or device signs in.</p><button className={`settings-toggle-row ${alerts?"enabled":""}`} onClick={()=>setAlerts(!alerts)}><span><strong>{alerts?"Alerts on":"Alerts off"}</strong><small>Recommended</small></span><b>{alerts?"ON":"OFF"}</b></button></div><div className="settings-card account-card"><div className="settings-card-icon"><Lock size={18}/></div><h2>Spending guard</h2><p>Require confirmation when a trade is above your normal amount.</p><button className="secondary-button" onClick={()=>push("Spending guard settings opened")}>Set guard <Settings2 size={14}/></button></div></div></div>; }

function CustomerWalletSettingsPanel({currencies,push}:{currencies:any[];push:(message:string)=>void}) { const prefs=trpc.customer.walletPreferences.useQuery(undefined,{refetchInterval:(query)=>visibilityAwareRefetchInterval(30000,query.state.fetchFailureCount)}); const save=trpc.customer.updateWalletPreferences.useMutation({onSuccess:()=>{prefs.refetch();push("Wallet settings saved to your account")}}); const [tradeCurrency,setTradeCurrency]=useState("USD"); const [swapCurrency,setSwapCurrency]=useState("USD"); const [autoTopUp,setAutoTopUp]=useState(false); const [whitelist,setWhitelist]=useState(true); useEffect(()=>{if(prefs.data){setTradeCurrency(prefs.data.tradingCurrency);setSwapCurrency(prefs.data.swapCurrency);setAutoTopUp(prefs.data.autoTopUpEnabled);setWhitelist(prefs.data.withdrawalWhitelistEnabled)}},[prefs.data]); const persist=()=>save.mutate({tradingCurrency:tradeCurrency,swapCurrency,autoTopUpEnabled:autoTopUp,withdrawalWhitelistEnabled:whitelist}); return <div className="wallet-settings-panel arb-page"><div className="wallet-settings-heading"><div><div className="eyebrow">Personal controls</div><h2>Wallet Settings</h2><p>These preferences are stored server-side and follow you across browsers.</p></div><button className="secondary-button" onClick={persist} disabled={save.isPending}><Check size={14}/> {save.isPending?"Saving…":"Save settings"}</button></div><div className="wallet-settings-grid"><label className="wallet-setting-card"><span className="wallet-setting-icon"><ArrowUpRight size={16}/></span><span><strong>Trading currency</strong><small>Use this currency first when opening a trade.</small></span><select value={tradeCurrency} onChange={e=>setTradeCurrency(e.target.value)}>{currencies.map(c=><option key={c.code} value={c.code}>{c.code} · {c.name}</option>)}</select></label><label className="wallet-setting-card"><span className="wallet-setting-icon"><RefreshCw size={16}/></span><span><strong>Swap currency</strong><small>Use this currency first when swapping assets.</small></span><select value={swapCurrency} onChange={e=>setSwapCurrency(e.target.value)}>{currencies.map(c=><option key={c.code} value={c.code}>{c.code} · {c.name}</option>)}</select></label><button className="wallet-setting-card wallet-setting-action" onClick={()=>push("Linked external wallets are shown below — read-only references reviewed before use")}><span className="wallet-setting-icon"><PlugZap size={16}/></span><span><strong>Link external wallet</strong><small>Add up to 3 accounts you own as read-only references. The platform can never move money from them.</small></span><ChevronRight size={15}/></button><button className={`wallet-setting-card wallet-setting-action ${autoTopUp?"enabled":""}`} onClick={()=>setAutoTopUp(!autoTopUp)}><span className="wallet-setting-icon"><RefreshCw size={16}/></span><span><strong>Auto top-up rules</strong><small>{autoTopUp?"Ready for a configured provider":"Set a low-balance trigger for future deposits."}</small></span><b>{autoTopUp?"ON":"OFF"}</b></button><button className={`wallet-setting-card wallet-setting-action ${whitelist?"enabled":""}`} onClick={()=>setWhitelist(!whitelist)}><span className="wallet-setting-icon"><ShieldCheck size={16}/></span><span><strong>Withdrawal safety</strong><small>Require an approved address and confirmation before payout.</small></span><b>{whitelist?"ON":"OFF"}</b></button></div><div className="wallet-settings-notice"><ShieldCheck size={14}/><span>Preferences affect future flows only; saving never moves funds or changes your balances.</span></div></div>; }
function CustomerWalletLedger({currencies}:{currencies:any[]}) {
  const ledger=trpc.customer.walletLedger.useQuery(undefined,{refetchInterval:(query)=>visibilityAwareRefetchInterval(CUSTOMER_BALANCE_POLL_INTERVAL_MS,query.state.fetchFailureCount),refetchOnWindowFocus:true});
  const money=(minor:number,currency:string)=>{
    const meta=currencies.find((item:any)=>item.code===currency);
    const scale=Number(meta?.scale??(currency==="BTC"||currency==="ETH"?8:2));
    const symbol=meta?.symbol||currency;
    return `${symbol}${(Math.abs(Number(minor))/Math.pow(10,scale)).toLocaleString(undefined,{minimumFractionDigits:Math.min(scale,2),maximumFractionDigits:scale})}`;
  };
  const label=(value:string)=>value.replace(/_/g," ").replace(/\b\w/g,(letter)=>letter.toUpperCase());
  return <section className="settings-card" aria-label="Wallet activity history">
    <div className="eyebrow">Persisted wallet activity</div>
    <h2>Recent wallet activity</h2>
    <p>Credits and debits recorded for your account from live trading activity.</p>
    {ledger.isLoading?<div className="empty-state"><WalletCards size={20}/><strong>Loading wallet activity…</strong></div>:null}
    {ledger.isError?<div className="auth-error" role="alert">Wallet history could not load. <button onClick={()=>ledger.refetch()}>Retry</button></div>:null}
    {!ledger.isLoading&&!ledger.isError&&ledger.data?.length===0?<div className="empty-state">No wallet activity has been recorded yet.</div>:null}
    {(ledger.data||[]).map((entry:any)=><div className="customer-table-row" key={entry.id}>
      <span><strong>{label(entry.entryType)}</strong><small>{entry.currency} · Activity #{entry.id} · {new Date(entry.createdAt).toLocaleString()}</small></span>
      <b>{entry.amountMinor>=0?"+":"−"}{money(entry.amountMinor,entry.currency)}</b>
    </div>)}
  </section>;
}
function CustomerWallet({push}:{push:(x:string)=>void}) {
  const balances=trpc.customer.balances.useQuery(undefined,{refetchInterval:(query)=>visibilityAwareRefetchInterval(CUSTOMER_BALANCE_POLL_INTERVAL_MS,query.state.fetchFailureCount)});
  const rows=balances.data?.balances||[];
  const currencies=balances.data?.currencies||[];
  const meta=(code:string)=>currencies.find((x:any)=>x.code===code);
  const usd=(minor:number,code:string)=>{
    const currency=meta(code);
    const scale=Number(currency?.scale??2);
    return (Number(minor||0)/Math.pow(10,scale))*Number(currency?.usdRate||0);
  };
  const number=(minor:number,code:string)=>{
    const scale=Math.max(0,Math.min(Number(meta(code)?.scale??2),8));
    return (Number(minor||0)/Math.pow(10,scale)).toLocaleString(undefined,{minimumFractionDigits:Math.min(2,scale),maximumFractionDigits:scale});
  };
  const money=(minor:number,code:string)=>`${meta(code)?.symbol||code} ${number(minor,code)}`;
  const usdMoney=(value:number)=>`$${Number(value||0).toLocaleString(undefined,{minimumFractionDigits:2,maximumFractionDigits:2})}`;
  const fiatRows=rows.filter((x:any)=>meta(x.currency)?.assetType==="fiat");
  const digitalRows=rows.filter((x:any)=>meta(x.currency)?.assetType!=="fiat");
  const tone=(code:string)=>({USD:"emerald",EUR:"blue",GBP:"rose",BTC:"amber",ETH:"violet",USDT:"teal",USDC:"teal"} as Record<string,string>)[code]||"cyan";
  const amount=(row:any)=>meta(row.currency)?.assetType==="fiat"?money(row.availableMinor,row.currency):`${number(row.availableMinor,row.currency)} ${row.currency}`;
  const renderGroup=(title:string,detail:string,items:any[])=>{
    if(!items.length) return null;
    const groupUsd=items.reduce((total:number,row:any)=>total+usd(row.availableMinor,row.currency),0);
    return <section className="wallet-currency-group" aria-label={title}>
      <div className="wallet-group-heading">
        <div><span>{title}</span><small>{detail}</small></div>
        <div className="wallet-group-heading-right"><strong>{usdMoney(groupUsd)}</strong><b>{String(items.length).padStart(2,"0")} {items.length===1?"asset":"assets"}</b></div>
      </div>
      <div className="wallet-currency-grid">{items.map((row:any)=>{
        const currency=meta(row.currency);
        const stablecoin=["USDT","USDC","DAI"].includes(row.currency);
        const assetType=currency?.assetType||"digital asset";
        const usdValue=usd(row.availableMinor,row.currency);
        const pendingWithdrawal=Number(row.pendingWithdrawalMinor||0);
        const locked=Math.max(0,Number(row.lockedMinor||0)-pendingWithdrawal);
        return <article className={`wallet-currency-card wallet-tone-${tone(row.currency)}`} key={row.currency}>
          <div className="wallet-card-top">
            <span className="wallet-currency-mark" aria-hidden="true">{currency?.symbol||row.currency.slice(0,1)}</span>
            <div className="wallet-currency-name"><strong>{row.currency}</strong><small>{currency?.name||row.currency}</small></div>
            <span className="wallet-asset-badge">{stablecoin?"Stablecoin":assetType==="fiat"?"Fiat":"Crypto"}</span>
          </div>
          <div className="wallet-card-value-label">Available balance</div>
          <div className="wallet-card-balance">{amount(row)}</div>
          <div className="wallet-card-equivalent"><span>Indicative USD value</span><strong>≈ {usdMoney(usdValue)}</strong></div>
          <div className="wallet-card-divider" />
          <div className="wallet-card-meta"><span>Locked (trades)</span><b>{locked>0?money(locked,row.currency):"None"}</b></div>
          {pendingWithdrawal>0&&<div className="wallet-card-meta"><span>Withdrawing</span><b>{money(pendingWithdrawal,row.currency)}</b></div>}
          {Number(row.promotionalMinor||0)>0&&<div className="wallet-card-footnote"><Sparkles size={12}/> Includes promotional credit</div>}
          {["USD","EUR","GBP"].includes(row.currency)&&<button className="wallet-card-deposit" type="button" aria-label={`Deposit ${row.currency}`} onClick={()=>requestWalletDeposit(row.currency)}><ArrowDownToLine size={14}/> Deposit</button>}
          {["USD","EUR","GBP","BTC","ETH","USDT"].includes(row.currency)&&<button className="wallet-card-withdraw" type="button" aria-label={`Withdraw ${row.currency}`} onClick={()=>requestWalletWithdrawal(row.currency)}><ArrowUpRight size={14}/> Withdraw</button>}
        </article>;
      })}</div>
    </section>;
  };
  return <div className="arb-page portal-page">
    <div className="portal-page-top"><div><div className="eyebrow">Money centre</div><h1>Wallet &amp; cash</h1><p>Live balances and exchange-settled funding states for the authenticated customer.</p></div><button className="portal-action" onClick={()=>requestWalletDeposit("USD")}><Plus size={15}/> Fund wallet</button></div>
    <CustomerWalletSettingsPanel currencies={currencies} push={push}/>
    {balances.isError&&<div className="auth-error" role="alert"><CircleHelp size={14}/> Wallet service could not load. <button onClick={()=>balances.refetch()}>Retry</button></div>}
    <section className="wallet-currency-container" aria-label="Wallet balances">
      <div className="wallet-overview-head">
        <div className="wallet-overview-title"><span className="wallet-overview-icon"><WalletCards size={19}/></span><div><div className="wallet-overview-kicker">PORTFOLIO OVERVIEW <span><i className="wallet-live-dot"/> LIVE</span></div><h2>Your wallets</h2><p>Clear balances across your enabled currencies, with USD reference values.</p></div></div>
        <div className="wallet-estimated-total"><span>Indicative total</span><strong>{usdMoney(balances.data?.summary.totalUsd||0)}</strong><small><CheckCircle2 size={13}/> USD reference valuation</small></div>
      </div>
      <div className="wallet-summary-strip">
        <div><span>Available</span><strong>{usdMoney(balances.data?.summary.availableUsd||0)}</strong><small>Ready to allocate</small></div>
        <div><span>Withdrawing</span><strong>{usdMoney(balances.data?.summary.withdrawingUsd||0)}</strong><small>Awaiting payout review</small></div>
        <div><span>Locked</span><strong>{usdMoney(Math.max(0,(balances.data?.summary.lockedUsd||0)-(balances.data?.summary.withdrawingUsd||0)))}</strong><small>Held in active trades</small></div>
        <div><span>Total earned</span><strong>{usdMoney(balances.data?.summary.earnedUsd||0)}</strong><small>Rewards from live trading</small></div>
        <div><span>Promotional</span><strong>{usdMoney(balances.data?.summary.promotionalUsd||0)}</strong><small>Promotional credit</small></div>
      </div>
      {balances.isLoading?<div className="wallet-loading-grid" role="status" aria-live="polite"><span>Loading live wallet balances…</span><div><i/><i/><i/></div></div>:rows.length===0?<div className="wallet-empty-state"><WalletCards size={22}/><strong>No enabled wallets yet</strong><span>Your available currencies will appear here.</span></div>:<div className="wallet-currency-groups">{renderGroup("FIAT","Traditional currency balances",fiatRows)}{renderGroup("DIGITAL ASSETS","Crypto & token balances",digitalRows)}</div>}
    </section>
    <CustomerWalletLedger currencies={currencies}/>
    <CustomerExternalWallets/>
    <div className="wallet-control-grid"><button onClick={()=>push("Deposit workflow opened")}><ArrowDownToLine size={18}/><strong>Deposit funds</strong><span>Secure provider flow for deposits and withdrawals</span></button><button onClick={()=>requestWalletWithdrawal("USD")}><ArrowUpRight size={18}/><strong>Withdraw funds</strong><span>Request a manual withdrawal from an eligible wallet</span></button><button onClick={()=>push("Funds lock controls opened")}><Lock size={18}/><strong>Lock funds</strong><span>Scoped locks and release conditions</span></button></div>
  </div>;
}
function CustomerActivity(){ const trades=trpc.customer.trades.useQuery(undefined,{refetchInterval:(query)=>visibilityAwareRefetchInterval(CUSTOMER_BALANCE_POLL_INTERVAL_MS,query.state.fetchFailureCount)}); const notifications=trpc.customer.notifications.useQuery(undefined,{refetchInterval:(query)=>visibilityAwareRefetchInterval(CUSTOMER_BALANCE_POLL_INTERVAL_MS,query.state.fetchFailureCount)}); return <div className="arb-page portal-page"><div className="portal-page-top"><div><div className="eyebrow">Immutable event view</div><h1>Your activity</h1><p>Customer-visible records loaded from your authenticated trading activity.</p></div></div><div className="customer-panel activity-feed">{(trades.data||[]).map(t=><div className="customer-activity-row" key={`trade-${t.id}`}><div className="activity-marker mint-marker"><Check size={13}/></div><span>Trade allocation #{t.id} · {t.currency} principal reserved · {t.status}</span><ChevronRight size={14}/></div>)}{(notifications.data||[]).map(n=><div className="customer-activity-row" key={`notification-${n.id}`}><div className="activity-marker"><Bell size={13}/></div><span>{n.title} · {n.body}</span><ChevronRight size={14}/></div>)}{!trades.data?.length&&!notifications.data?.length&&<div className="empty-state"><Activity size={20}/><strong>No activity recorded yet.</strong></div>}</div></div>; }
const NOTIFICATION_CATEGORY_LABELS:Record<string,string>={account:"Account",transaction:"Transaction",deposit:"Deposit",withdrawal:"Withdrawal",ledger_credit:"Balance credit",ledger_debit:"Balance debit",trading:"Trading",trading_reward:"Trading reward",mining:"Mining",mining_reward:"Mining reward",support:"Ticket",announcement:"Announcement",promotion:"Promotion",platform_update:"Update",security:"Security"};
function notificationCategoryLabel(category?:string|null){return NOTIFICATION_CATEGORY_LABELS[String(category||"account")]||"Notification";}
function notificationSafeHref(href:unknown):string|null{const value=String(href||"");return value.startsWith("/")&&!value.startsWith("//")?value:null;}
/**
 * Full-text notification reader. The bell preview and the notification centre
 * both open any notice here so longer messages have room to be read, then the
 * customer can mark it read or delete it individually.
 */
function NotificationReader({notification,onClose,onMarkRead,onDelete,markingRead,deleting}:{notification:any;onClose:()=>void;onMarkRead?:()=>void;onDelete:(notification:any)=>void;markingRead?:boolean;deleting?:boolean}){
  useEffect(()=>{const onKey=(event:KeyboardEvent)=>{if(event.key==="Escape")onClose();};window.addEventListener("keydown",onKey);return()=>window.removeEventListener("keydown",onKey);},[onClose]);
  if(!notification)return null;
  const read=Boolean(notification.readAt);
  const href=notificationSafeHref(notification.href);
  return <div className="notification-reader-scrim" role="presentation" onClick={onClose}><div className="notification-reader" role="dialog" aria-modal="true" aria-labelledby="notification-reader-title" onClick={event=>event.stopPropagation()}><div className="notification-reader-head"><span className={`notification-reader-dot${read?"":" unread"}`} aria-hidden="true"/><span className={`customer-notification-category-badge category-${String(notification.category||"account").replace(/[^a-z_]/g,"")}`}>{notificationCategoryLabel(notification.category)}</span><span className={`notification-reader-state${read?"":" unread"}`}>{read?"Read":"Unread"}</span><button type="button" className="notification-reader-close" aria-label="Close notification" onClick={onClose}>×</button></div><h2 id="notification-reader-title" className="notification-reader-title">{notification.title}</h2><p className="notification-reader-body">{notification.body}</p><small className="notification-reader-time">{notification.createdAt?new Date(notification.createdAt).toLocaleString():"Recently"}</small><div className="notification-reader-actions">{href&&<a className="notification-reader-open" href={href}><ChevronRight size={15}/> Open related page</a>}{!read&&onMarkRead&&<button type="button" className="primary-button" disabled={markingRead} onClick={onMarkRead}>{markingRead?"Saving…":"Mark as read"}</button>}<button type="button" className="notification-reader-delete" disabled={deleting} onClick={()=>onDelete(notification)}>{deleting?"Deleting…":"Delete"}</button></div></div></div>;
}
function CustomerNotifications(){
 const firstPage=trpc.customer.notificationHistory.useQuery({limit:50},{refetchInterval:query=>notificationPollingInterval(query.state.fetchFailureCount),refetchIntervalInBackground:false,refetchOnReconnect:true,refetchOnWindowFocus:true});
 const unreadCount=trpc.customer.notificationUnreadCount.useQuery(undefined,{refetchInterval:query=>notificationPollingInterval(query.state.fetchFailureCount),refetchIntervalInBackground:false,refetchOnReconnect:true,refetchOnWindowFocus:true});
 const [loadCursor,setLoadCursor]=useState<string|null>(null);
 const [items,setItems]=useState<any[]>([]);
 const [nextCursor,setNextCursor]=useState<string|null>(null);
 const [hasLoadedMore,setHasLoadedMore]=useState(false);
 const morePage=trpc.customer.notificationHistory.useQuery({cursor:loadCursor||undefined,limit:50},{enabled:!!loadCursor,refetchInterval:false});
 useEffect(()=>{const page=firstPage.data;if(!page||page.cursor!==null)return;setItems(current=>{const byId=new Map<number,any>();for(const item of [...current,...page.items])byId.set(item.id,item);return [...byId.values()].sort((a,b)=>new Date(b.createdAt).getTime()-new Date(a.createdAt).getTime()||b.id-a.id);});if(!hasLoadedMore)setNextCursor(page.nextCursor);},[firstPage.data,hasLoadedMore]);
 useEffect(()=>{const page=morePage.data;if(!page||!loadCursor||page.cursor!==loadCursor)return;setItems(current=>{const byId=new Map<number,any>();for(const item of [...current,...page.items])byId.set(item.id,item);return [...byId.values()].sort((a,b)=>new Date(b.createdAt).getTime()-new Date(a.createdAt).getTime()||b.id-a.id);});setNextCursor(page.nextCursor);setHasLoadedMore(true);setLoadCursor(null);},[morePage.data,loadCursor]);
 const markRead=trpc.customer.markNotificationsRead.useMutation({onSuccess:async(_result,variables)=>{setItems(current=>current.map(n=>!variables?.id||n.id===variables.id?{...n,readAt:n.readAt||new Date().toISOString()}:n));await Promise.all([firstPage.refetch(),unreadCount.refetch()]);}});
 const [readerNotification,setReaderNotification]=useState<any|null>(null);
 const deleteNotification=trpc.customer.deleteNotification.useMutation({onSuccess:async(_result,variables)=>{setItems(current=>current.filter(n=>n.id!==variables.id));setReaderNotification((current:any|null)=>current&&current.id===variables.id?null:current);await Promise.all([firstPage.refetch(),unreadCount.refetch()]);}});
 const openNotification=(n:any)=>{setReaderNotification({...n,readAt:n.readAt||new Date().toISOString()});if(!n.readAt)markRead.mutate({id:n.id});};
 const unread=unreadCount.data??items.filter((n:any)=>!n.readAt).length;
 const categoryLabels:Record<string,string>={account:"Account",transaction:"Transaction",deposit:"Deposit",withdrawal:"Withdrawal",ledger_credit:"Balance credit",ledger_debit:"Balance debit",trading:"Trading",trading_reward:"Trading reward",mining:"Mining",mining_reward:"Mining reward",support:"Ticket",announcement:"Announcement",promotion:"Promotion",platform_update:"Update",security:"Security"};
 return <div className="arb-page portal-page"><div className="portal-page-top"><div><div className="eyebrow">Inbox · {items.length} loaded · <span aria-label={`${unread} unread notifications`}>{unread} unread</span></div><h1 id="customer-notifications-heading">Notifications</h1><p id="customer-notifications-description">Announcements, tickets, account updates and verified activity, with category badges and unread status.</p></div><button className="portal-action" aria-label={unread?`Mark all ${unread} notifications as read`:"All notifications are read"} disabled={!unread||markRead.isPending} onClick={()=>markRead.mutate({})}><Check size={15}/> {unread? `Mark all ${unread} read`:"All caught up"}</button></div>
 {(firstPage.isError||morePage.isError)&&<div className="auth-error" role="alert">Notifications could not be loaded. <button type="button" onClick={()=>{void firstPage.refetch();if(loadCursor)void morePage.refetch();}}>Retry</button></div>}
 <div className="customer-panel inbox-list" role="region" aria-label="Notification history" aria-labelledby="customer-notifications-heading" aria-describedby="customer-notifications-description" aria-busy={firstPage.isLoading||morePage.isFetching}>{items.map((n:any)=><article className={`inbox-item ${n.readAt?"":"unread"}`} key={n.id}><div className="inbox-icon"><Bell size={15}/><span className={`inbox-status-dot${n.readAt?"":" unread"}`} aria-hidden="true"/></div><div className="inbox-item-copy"><span className={`customer-notification-category-badge category-${String(n.category||"account").replace(/[^a-z_]/g,"")}`}>{categoryLabels[String(n.category||"account")]||"Notification"}</span><button type="button" className="customer-notification-title-link inbox-open-title" aria-label={`Read ${n.title}`} onClick={()=>openNotification(n)}>{n.title}</button><span>{n.body}</span><small>{n.createdAt?new Date(n.createdAt).toLocaleString():""}</small></div><div className="inbox-item-actions"><button className="mini-button" aria-label={n.readAt?`${n.title} is already read`:`Mark ${n.title} as read`} disabled={!!n.readAt||markRead.isPending} onClick={()=>markRead.mutate({id:n.id})}>{n.readAt?"Read":"Mark read"}</button><button className="mini-button inbox-delete" aria-label={`Delete ${n.title}`} disabled={deleteNotification.isPending} onClick={()=>deleteNotification.mutate({id:n.id})}>Delete</button></div></article>)}{firstPage.isLoading&&!items.length&&<div className="empty-state" role="status" aria-live="polite"><Bell size={20}/><strong>Loading notifications…</strong></div>}{!firstPage.isLoading&&!firstPage.isError&&!items.length&&<div className="empty-state" role="status" aria-live="polite"><Bell size={20}/><strong>No notifications yet.</strong><span>New announcements, ticket replies and account events will appear here.</span></div>}</div>
 {nextCursor&&<div className="inbox-pagination"><button className="portal-action" type="button" disabled={!!loadCursor||morePage.isFetching} onClick={()=>setLoadCursor(nextCursor)}>{morePage.isFetching?"Loading…":"Load older notifications"}</button></div>}{readerNotification&&<NotificationReader notification={readerNotification} onClose={()=>setReaderNotification(null)} onMarkRead={()=>markRead.mutate({id:readerNotification.id})} onDelete={(item:any)=>deleteNotification.mutate({id:item.id})} markingRead={markRead.isPending} deleting={deleteNotification.isPending}/>}</div>;
}
function AdminAuth({onAuthenticated}:{onAuthenticated:()=>void}){ const [email,setEmail]=useState(""); const [password,setPassword]=useState(""); const [error,setError]=useState(""); const [busy,setBusy]=useState(false); const [showRecovery,setShowRecovery]=useState(false); const [showPassword,setShowPassword]=useState(false); const submit=async(e:React.FormEvent)=>{e.preventDefault();setBusy(true);setError("");try{const response=await fetch("/api/admin/login",{method:"POST",headers:{"Content-Type":"application/json"},credentials:"include",body:JSON.stringify({email,password})});const data=await response.json();if(!response.ok)throw new Error(data.error||"Unable to sign in");onAuthenticated()}catch(err){setError(err instanceof Error?err.message:"Unable to sign in")}finally{setBusy(false)}}; return <main className="auth-shell admin-auth-shell arb-page"><div className="auth-card admin-auth-card"><div className="auth-logo"><img src="/arbitrade-mark.svg" alt="Arbitrade" /><span>arbitrade</span></div><div className="auth-kicker"><ShieldCheck size={12}/> ADMINISTRATOR ACCESS</div><h1>Administrator sign in</h1><p className="auth-subtitle">Use an administrator account created in the production database.</p><form onSubmit={submit}><label className="auth-email-label"><span>Administrator email</span><div className="input-with-icon"><Mail size={14}/><input value={email} onChange={e=>setEmail(e.target.value)} type="email" autoComplete="username" required/></div></label><label className="auth-email-label"><span>Password</span><div className="input-with-icon"><Lock size={14}/><input value={password} onChange={e=>setPassword(e.target.value)} type={showPassword?"text":"password"} autoComplete="current-password" required/><button type="button" className="input-action" onClick={()=>setShowPassword(value=>!value)} aria-label={showPassword?"Hide password":"Show password"} aria-pressed={showPassword}>{showPassword?<EyeOff size={14}/>:<Eye size={14}/>}</button></div></label>{error&&<div className="auth-error">{error}</div>}<button className="auth-primary" type="submit" disabled={busy}><LogIn size={15}/> {busy?"Signing in…":"Sign in to admin portal"}</button></form><button type="button" className="secondary-button" onClick={()=>setShowRecovery(true)}>Forgot password?</button>{showRecovery&&<EmailRecoveryPanel defaultEmail={email} onClose={()=>setShowRecovery(false)}/>}<div className="auth-safety-note"><ShieldCheck size={14}/> Administrator credentials are stored and verified server-side. Password reset requires configured SMTP.</div></div></main> }
function AdminSoundSettings(){
 const q=trpc.adminOperations.settings.useQuery();
 const save=trpc.adminOperations.updateSettings.useMutation({onSuccess:()=>q.refetch(),onError:e=>window.alert(e.message)});
 const [form,setForm]=useState<SoundSettings>(defaultSoundSettings);const [saved,setSaved]=useState(false);const [audioPlaybackWarning,setAudioPlaybackWarning]=useState("");
 useEffect(()=>{const handleBlocked=(event:Event)=>{const detail=(event as CustomEvent<{kind?:string}>).detail;setAudioPlaybackWarning(`The browser blocked ${detail?.kind||"notification"} audio. Interact with this page, then select Preview to try again.`)};window.addEventListener("arbitrade:notification-audio-blocked",handleBlocked);return()=>window.removeEventListener("arbitrade:notification-audio-blocked",handleBlocked)},[]);
 useEffect(()=>{if(q.data?.sounds){const loaded={...defaultSoundSettings,...q.data.sounds};for(const key of Object.keys(defaultSoundSettings) as Array<keyof SoundSettings>){const value=(loaded as any)[key];if(typeof value==="string"&&!SOUND_PRESETS.some(x=>x.id===value))(loaded as any)[key]=defaultSoundSettings[key];}setForm(loaded as SoundSettings)}},[q.data]);
 const update=(key:keyof SoundSettings,value:string|boolean|number)=>setForm(x=>({...x,[key]:value}));
 const preview=(key:SoundKey)=>{setAudioPlaybackWarning("");unlockNotificationAudio();playConfiguredSound({...form,volume:normalizeNotificationVolume(form.volume)},key,{force:true,loop:key==="opportunity"&&form.loopOpportunity})};
 const submit=async()=>{stopConfiguredSound();await save.mutateAsync({sounds:form});applyActiveSoundSettings(form);setSaved(true);window.setTimeout(()=>setSaved(false),1800)};
 const mappings:[SoundKey,string,string][]=[
 ["default","Default customer notification","Fallback sound for general account notices"],
 ["opportunity","Opportunity alert","Opportunity popup alerts"],
 ["deposit","Deposit status","Confirmed deposit lifecycle events"],
 ["credit","Confirmed wallet credit","Only use for a persisted credit event"],
 ["debit","Confirmed wallet debit","Only use for a persisted debit event"],
 ["withdrawal","Withdrawal status","Withdrawal lifecycle updates"],
 ["trading","Trading lifecycle","Trade allocation and settlement events"],
 ["mining","Mining activity","Mining purchases and confirmed reward events"],
 ["support","Support replies","Ticket messages and status changes"],
 ["announcement","Announcements & updates","Admin announcements, promotions and platform updates"],
 ["failure","Failure / attention","Non-success events that need attention"],
 ];
 return <div className="arb-page portal-page settings-page sound-settings-page"><div className="portal-page-top"><div><div className="eyebrow">Customer notification controls</div><h1>Sound settings</h1><p>Choose five real bundled audio cues for customer notifications. Preview plays the selected file; saving persists the global sound policy.</p></div><span className="admin-live-chip"><span className="pulse"/> Admin controlled</span></div><div className="sound-settings-hero"><div><div className="eyebrow">Global audio policy</div><h2>One sound language for every customer</h2><p>Sounds are played from bundled WAV assets, not generated oscillator tones. Customer browser preferences and autoplay permissions still apply.</p></div><button className={`toggle-switch ${form.enabled?"on":""}`} onClick={()=>update("enabled",!form.enabled)}>{form.enabled?<ToggleRight size={30}/>:<ToggleLeft size={30}/>}<span>{form.enabled?"Enabled":"Disabled"}</span></button></div>{audioPlaybackWarning&&<div className="test-notice" role="status" aria-live="polite"><Bell size={14}/><span>{audioPlaybackWarning}</span><button type="button" className="mini-button" onClick={()=>setAudioPlaybackWarning("")}>Dismiss</button></div>}<div className="sound-settings-grid">{mappings.map(([key,title,help])=><div className="sound-setting-card" key={key}><div className="sound-setting-top"><div className="settings-card-icon"><Bell size={17}/></div><div><strong>{title}</strong><small>{help}</small></div></div><select value={form[key] as string} onChange={e=>{stopConfiguredSound();update(key,e.target.value)}}>{SOUND_PRESETS.map(x=><option key={x.id} value={x.id}>{x.name}</option>)}</select><div className="sound-setting-actions"><button className="secondary-button" type="button" onClick={()=>preview(key)}><Play size={14}/> Preview</button><span>{SOUND_PRESETS.find(x=>x.id===form[key])?.name}</span></div></div>)}</div><div className="sound-settings-footer"><label className="sound-volume-control"><span><strong>Notification volume</strong><small>{normalizeNotificationVolume(form.volume)}% · Applies to all preview and customer notification sounds</small></span><input aria-label="Notification volume" type="range" min="0" max="100" step="5" value={normalizeNotificationVolume(form.volume)} onChange={e=>update("volume",Number(e.target.value))}/></label><label className="settings-toggle-row enabled"><span><strong>Repeat opportunity sound while popup is open</strong><small>Stops immediately when the customer dismisses or reviews the opportunity.</small></span><button className="toggle-switch" type="button" onClick={()=>update("loopOpportunity",!form.loopOpportunity)}>{form.loopOpportunity?<ToggleRight size={26}/>:<ToggleLeft size={26}/>}</button></label><button className="primary-button" type="button" onClick={submit} disabled={save.isPending}>{save.isPending?"Saving…":saved?"Sound policy saved":"Save sound policy"} <Check size={14}/></button></div></div>;
}
function AdminOpportunityEngine() {
  const q = trpc.adminOperations.settings.useQuery();
  const offers = trpc.adminOperations.offers.useQuery(undefined, { refetchInterval: (query) => visibilityAwareRefetchInterval(5000, query.state.fetchFailureCount) });
  const lifecycleSummary = trpc.adminOperations.popupLifecycleSummary.useQuery(undefined, { refetchInterval: (query) => visibilityAwareRefetchInterval(15000, query.state.fetchFailureCount) });
  const runRetention = trpc.adminOperations.runPopupRetention.useMutation({ onSuccess: () => lifecycleSummary.refetch() });
  const save = trpc.adminOperations.updateSettings.useMutation({ onSuccess: () => q.refetch() });
  const [closeFeedback, setCloseFeedback] = useState<{ offerId: number; kind: "pending" | "success" | "error"; message: string } | null>(null);
  const closeOfferMutation = trpc.adminOperations.closeOffer.useMutation({
    onSuccess: async (result) => {
      await offers.refetch();
      setCloseFeedback({ offerId: result.offerId, kind: "success", message: `Opportunity #${result.offerId} is closed. A fresh persisted read-back verified its closed status and audit record.` });
    },
    onError: (error, input) => setCloseFeedback({ offerId: input.offerId, kind: "error", message: error.message }),
  });
  const [countdown, setCountdown] = useState(90);
  const [credit, setCredit] = useState(1000);
  const [creditCurrency, setCreditCurrency] = useState<"USD" | "EUR" | "GBP" | "BTC" | "ETH">("USD");
  useEffect(() => {
    if (q.data) {
      setCountdown(q.data.opportunity.countdownSeconds);
      setCredit(q.data.opportunity.signupCreditMinor);
      setCreditCurrency(q.data.opportunity.signupCreditCurrency as typeof creditCurrency);
    }
  }, [q.data]);
  const saveAll = () => save.mutate({ opportunity: { countdownSeconds: countdown, signupCreditMinor: credit, signupCreditCurrency: creditCurrency } });
  const requestOpportunityClose = (offerId: number, reason: string) => {
    setCloseFeedback({ offerId, kind: "pending", message: `Closing opportunity #${offerId} and verifying the persisted status and audit record…` });
    closeOfferMutation.mutate({ offerId, reason });
  };

  return <div className="arb-page portal-page opportunity-admin-page">
    <div className="portal-page-top">
      <div>
        <div className="eyebrow">Trade Settings · Opportunity generation</div>
        <h1>Opportunity Generation &amp; Management</h1>
        <p>Customer opportunities are generated automatically from administrator-approved templates and each customer’s active qualifying package settings. Manual publication and CSV import are disabled; historical manual records cannot create customer pop-ups. Tier entitlements, quotas, schedules and delivery switches remain governed by their saved Trade Settings.</p>
      </div>
      <span className="admin-live-chip"><span className="pulse"/> Customer-linked</span>
    </div>

    <div className="settings-card popup-accuracy-card">
      <div className="panel-heading">
        <div><div className="eyebrow">Authoritative popup report · UTC</div><h2>Delivery accuracy &amp; retention</h2></div>
        <button className="secondary-button" type="button" onClick={() => runRetention.mutate()} disabled={runRetention.isPending}>
          <Database size={14}/> {runRetention.isPending ? "Cleaning…" : "Run 24-hour cleanup"}
        </button>
      </div>
      <div className="admin-kpi-grid">
        <div><span>Delivered</span><strong>{Number(lifecycleSummary.data?.last24Hours?.delivered || 0)}</strong><b>Last 24 hours</b></div>
        <div><span>Noticed / opened</span><strong>{Number(lifecycleSummary.data?.last24Hours?.noticed || 0)} / {Number(lifecycleSummary.data?.last24Hours?.opened || 0)}</strong><b>Client acknowledgements</b></div>
        <div><span>Zero-balance</span><strong>{Number(lifecycleSummary.data?.last24Hours?.zeroBalance || 0)}</strong><b>Snapshot at delivery</b></div>
        <div><span>Settled</span><strong>{Number(lifecycleSummary.data?.last24Hours?.settled || 0)}</strong><b>Authoritative outcomes</b></div>
      </div>
      <small>Detailed popup lifecycle rows are retained for 24 hours before aggregation and deletion. These counts describe persisted workflow states; they do not prove market execution or realized results.</small>
    </div>

    <Suspense fallback={<div className="settings-card" role="status">Loading approved templates and generation monitor…</div>}>
      <AdminOpportunityTemplates />
    </Suspense>

    <div className="opportunity-admin-grid">
      <div className="settings-card">
        <div className="eyebrow">Legacy global opportunity settings</div><h2>Submission countdown &amp; signup credit defaults</h2>
        <p>These global defaults are not tier entitlements or daily delivery caps. Signup credits never count toward Trading tier eligibility.</p>
        <label>Default submission countdown (seconds)<input type="number" min="10" max="86400" value={countdown} onChange={(event) => setCountdown(Number(event.target.value))}/></label>
        <label>Signup credit in minor units<input type="number" min="0" value={credit} onChange={(event) => setCredit(Number(event.target.value))}/><small>Promotional credit is never withdrawable.</small></label>
        <label>Credit currency<select value={creditCurrency} onChange={(event) => setCreditCurrency(event.target.value as typeof creditCurrency)}><option>USD</option><option>EUR</option><option>GBP</option><option>BTC</option><option>ETH</option></select></label>
        <button className="primary-button" type="button" onClick={saveAll} disabled={save.isPending}>{save.isPending ? "Saving…" : "Save settings"} <Check size={14}/></button>
      </div>
      <div className="settings-card">
        <div className="eyebrow">Customer opportunity source</div><h2>Automated generation only</h2>
        <p>Manual opportunity creation and CSV import are retired. Customer pop-ups can be created only by the worker from an administrator-approved template and the customer’s saved qualifying-package policy. Historical unassigned offers remain outside customer delivery.</p>
      </div>
    </div>

    <div className="panel published-offers">
      <div className="panel-heading"><div><div className="eyebrow">Generated customer feed</div><h2>Open generated opportunities</h2></div><span>{offers.data?.length || 0} open</span></div>
      {closeFeedback && <div className="test-notice" role={closeFeedback.kind === "error" ? "alert" : "status"} aria-live="polite">{closeFeedback.message}</div>}
      {offers.isSuccess && offers.data.length === 0 && <div className="admin-ops-empty" role="status"><strong>No generated customer opportunities are currently open.</strong><p>No customer-specific generated opportunity is currently open. Check for an approved verified-company template, the generation switch, an active qualifying package, and saved delivery policy/quota eligibility.</p></div>}
      {offers.data?.slice(0, 100).map((offer) => <div className="trade-history-row" key={offer.id}>
        <strong>{offer.symbol}</strong><span>{offer.venueFrom} → {offer.venueTo}</span>
        <span>Minimum {Number(offer.minimumMinor).toLocaleString()} {offer.currency} minor units</span>
        <span>Configured +{offer.expectedRewardBps / 100}%</span>
        <b className="open">{Math.max(0, Math.ceil((new Date(offer.closesAt).getTime() - Date.now()) / 1000))}s</b>
        <OpportunityCloseAction offerId={offer.id} pending={closeOfferMutation.isPending && closeOfferMutation.variables?.offerId === offer.id} onClose={requestOpportunityClose}/>
      </div>)}
      {(offers.data?.length || 0) > 100 && <div className="test-notice"><Database size={14}/><span>Showing first 100 of {offers.data?.length} open generated opportunities.</span></div>}
    </div>
  </div>;
}

type AdminTradeGlobalControlKey = "tierPolicyMasterEnabled" | "informationalPopupDeliveryEnabled" | "companyRotationEnabled" | "randomizedTimingEnabled" | "burstDeliveryEnabled" | "automaticFinancialExecutionEnabled";
function AdminGlobalTradeControls() {
  const q=trpc.adminOperations.globalTradeControls.useQuery(undefined,{refetchInterval:(query)=>visibilityAwareRefetchInterval(10000,query.state.fetchFailureCount)});
  const save=trpc.adminOperations.updateGlobalTradeControl.useMutation();
  const [reason,setReason]=useState("");
  const [message,setMessage]=useState("");
  const [messageKind,setMessageKind]=useState<"success"|"error">("success");
  const controls:Array<{key:AdminTradeGlobalControlKey;label:string;description:string}>=[
    {key:"tierPolicyMasterEnabled",label:"Tier policy master",description:"Allows otherwise-valid enabled package tiers to be considered for future qualification and delivery."},
    {key:"informationalPopupDeliveryEnabled",label:"Pop-up delivery",description:"Allows new customer pop-ups from open worker-generated offers assigned to eligible customers. When automatic trading is enabled, qualifying pop-ups lock capital and execute trades."},
    {key:"companyRotationEnabled",label:"Company rotation",description:"Allows approved, enabled, non-archived catalogue identities to be shown. An empty catalogue never fabricates an identity."},
    {key:"randomizedTimingEnabled",label:"Randomized timing",description:"Uses the saved bounded timing rule; OFF uses its minimum interval."},
    {key:"burstDeliveryEnabled",label:"Burst delivery",description:"Allows only the configured bounded delivery batch; OFF limits a cycle to one item per customer."},
    {key:"automaticFinancialExecutionEnabled",label:"Automatic financial execution",description:"Master switch for the automatic wallet debit and capital lock on a qualifying pop-up. ON performs the audited internal-ledger debit after the pop-up is shown; OFF blocks every new automatic debit before any wallet is touched. Informational delivery is independent. A missing or unreadable policy fails closed (OFF)."},
  ];
  const policy=q.data as any;
  const saveControl=async(key:AdminTradeGlobalControlKey)=>{
    const auditReason=reason.trim();
    if(auditReason.length<5||auditReason.length>500){setMessageKind("error");setMessage("Enter a 5–500 character reason before changing a global Trade control.");return;}
    if(!policy?.available||!Number.isSafeInteger(Number(policy.policyVersion))){setMessageKind("error");setMessage("The canonical global policy is unavailable. Run the reviewed migration before changing controls.");return;}
    const next=!Boolean(policy[key]);setMessage("");
    try{
      await save.mutateAsync({key,enabled:next,reason:auditReason,expectedPolicyVersion:Number(policy.policyVersion)});
      const refreshed=await q.refetch();
      if(refreshed.isError||!refreshed.data?.available||Boolean((refreshed.data as any)[key])!==next||Number(refreshed.data?.policyVersion)<=Number(policy.policyVersion)){
        setMessageKind("error");setMessage("The save completed, but a fresh database read did not confirm the requested value and a newer policy version. Verify the saved state before retrying.");return;
      }
      setMessageKind("success");setMessage("Global Trade control saved and verified from a fresh database read.");setReason("");
    }catch(error){setMessageKind("error");setMessage(error instanceof Error?error.message:"Global Trade control save failed; the saved value could not be verified.");}
  };
  return <section className="admin-trading-global-controls" aria-label="Global Trade master controls">
    <div className="admin-trading-global-controls__heading"><div><div className="eyebrow">Single global owner · audited policy</div><h2>Global Trade master controls</h2><p>These controls apply across applicable tiers and are stored once in the canonical global policy. Existing opportunities, entitlement snapshots, and open trades are not rewritten.</p></div><div className="admin-trading-global-controls__summary"><span>Policy version {policy?.policyVersion??"—"}</span><span>{policy?.available?"Database-backed":"Unavailable"}</span></div></div>
    {q.isLoading&&<div role="status">Loading canonical global Trade controls…</div>}
    {q.isError&&<div className="admin-trading-global-controls__notice is-error" role="alert">Global Trade policy could not be read. Controls remain unavailable; no defaults were created. {q.error.message}</div>}
    {!q.isLoading&&!q.isError&&!policy?.available&&<div className="admin-trading-global-controls__notice is-error" role="alert">The canonical global policy is not installed or is malformed. No controls can be changed until migration 0100 is applied to the intended database and verified.</div>}
    {policy?.available&&<div className="admin-trading-global-controls__grid">{controls.map(control=><article className="admin-trading-global-controls__package" key={control.key}><div><span className="eyebrow">Global · future decisions</span><h3>{control.label}</h3><p>{control.description}</p></div><button type="button" role="switch" aria-checked={Boolean(policy[control.key])} aria-label={control.label} className={"admin-trading-global-controls__switch"+(policy[control.key]?" is-on":" is-off")} disabled={save.isPending||!policy.available||reason.trim().length<5} onClick={()=>void saveControl(control.key)}><span>{control.label}</span><strong>{policy[control.key]?"ON":"OFF"}</strong></button></article>)}
    </div>}
    {policy?.migrationDiagnostic&&<details className="admin-policy-note"><summary>Legacy migration diagnostic</summary><pre>{JSON.stringify(policy.migrationDiagnostic,null,2)}</pre></details>}
    <label className="admin-policy-reason">Administrator reason (required, 5–500 characters)<textarea maxLength={500} rows={2} value={reason} onChange={e=>setReason(e.target.value)} placeholder="Explain why this shared Trade policy is changing."/></label>
    {message&&<div className={messageKind==="error"?"admin-trading-global-controls__message is-error":"admin-trading-global-controls__message"} role={messageKind==="error"?"alert":"status"} aria-live="polite">{message}</div>}
    <p className="admin-trading-global-controls__footnote">OFF prevents future matching decisions only; it does not delete existing records. Pop-ups require a valid published opportunity, active customer entitlement, available quota, and healthy worker. Automatic financial execution is enabled for qualifying customers through the audited internal ledger; wallet debit and capital lock occur only after transactional balance, FX, policy, and idempotency checks.</p>
  </section>;
}
// Every admin destination the operations portal can render. Validates a section
// restored from the URL so a stale or hand-edited link cannot open an empty page.
const ADMIN_SECTIONS = new Set<string>([
  ...allAdminNavigationItems.map(item=>item.target),
  "overview","visitorAnalytics","globalMap","customers","emailCenter","whatsappCenter","notificationCenter","kycCenter","smtpCenter",
  "miningOverview","miningPackages","miningControls","miningCoinBranding","miningCustomers","miningBulkOperations","miningAudit",
  "credit","debit","currencies","deskEconomics","treasuryInstruments","cooperateDeptCompanies",
  "litigationFundDossiers","ipRoyaltyDossiers","musicRoyaltyDossiers","agroInvestmentDossiers",
  "carbonCreditDossiers","greenEnergyDossiers","lendingDossiers","signup","tradePackageConfiguration",
  "packages","tradeRetryPolicy","tradeSystemOverview","tradeDurationRules",
  "tradeWorkerHealth","tradeAdminGuide","policies","apis","apiAccess","branding","appearance",
  "communicationSettings","sound","opportunity","companyCatalogue","settings",
  "promotionalBanners",
  "bonuses",
  "tradeHistory","audit","suiteTickets","deliveryMonitor","tradeOpportunityReset","verificationOversight",
  "riskWatchlist","deviceOversight","manualPayouts","withdrawalPins","bankDeposits","cryptoDeposits","externalWallets","signInActivity","transactionReview",
  "reportsExports","advanced","tenderBids","tenderCorrections","tenderSources","tenderAutoWizard","tenderDeadlines",
]);
// Sections that are always reachable regardless of the per-menu permission set:
// the portal home every administrator lands on, and the internal "advanced"
// utility surface (the server still enforces its procedures per menu).
const ADMIN_UTILITY_SECTIONS = new Set<string>(["overview","advanced"]);
function AdminPortal(){ const {section,setSection,focus,setFocus}=usePortalRouteState("overview",ADMIN_SECTIONS); const adminPermissionSummary=useAdminPermissions(); const permittedSections=useMemo(()=>new Set<string>([...permittedAdminNavigationTargets(adminPermissionSummary),...ADMIN_UTILITY_SECTIONS]),[adminPermissionSummary]); useEffect(()=>{if(!adminPermissionSummary)return; if(!permittedSections.has(section)){setSection("overview");setFocus(undefined)}},[adminPermissionSummary,permittedSections,section]); const [expandedGroups,setExpandedGroups]=useState<Record<string,boolean>>({}); const [mobileNavOpen,setMobileNavOpen]=useState(false); useEffect(()=>{document.body.style.overflow=mobileNavOpen?"hidden":""; return ()=>{document.body.style.overflow=""}},[mobileNavOpen]); const navigateAdmin=(target:string,nextFocus?:string)=>{setSection(target);setFocus(nextFocus);setMobileNavOpen(false)}; useEffect(()=>{if(section==="overview") setExpandedGroups({})},[section]); const [branding,setBranding]=useState<Branding>(()=>getBranding()); const [customers,setCustomers]=useState(seededCustomers); const customerQuery=trpc.adminOperations.customers.useQuery(undefined,{refetchInterval:(query)=>visibilityAwareRefetchInterval(10000,query.state.fetchFailureCount)}); useEffect(()=>{if(customerQuery.data) setCustomers(customerQuery.data as unknown as typeof seededCustomers)},[customerQuery.data]); const [frequency,setFrequency]=useState(50); const [autoCredit,setAutoCredit]=useState(10); const [policy,setPolicy]=useState({kyc:true,withdrawals:true,twofa:true,facial:false}); const [countryRules,setCountryRules]=useState<Record<string,SignupRule>>({CM:"manual",US:"automatic",GB:"automatic",NG:"manual"}); const toggleCustomer=(index:number,key:"kyc"|"withdrawals"|"twofa"|"facial")=>setCustomers((list)=>list.map((c,i)=>i===index?{...c,[key]:!c[key]}:c)); const customerAction=(index:number,action:"deactivate"|"suspend"|"delete")=>setCustomers((list)=>action==="delete"?list.filter((_,i)=>i!==index):list.map((c,i)=>i===index?{...c,accountState:action==="deactivate"?"Deactivated":"Suspended"}:c)); return <div className={`arb-page separate-portal admin-portal${mobileNavOpen?" mobile-nav-open":""}`}><PortalHeader mode="admin" onNavigate={navigateAdmin}><CommandPalette /></PortalHeader><Suspense fallback={null}><ThemeSelector compact/></Suspense><AdminSlideMenu section={section} focus={focus} onNavigate={(nextSection, nextFocus) => { setSection(nextSection); setFocus(nextFocus); }} /><button type="button" className="admin-mobile-nav-trigger" aria-controls="admin-main-navigation" aria-expanded={mobileNavOpen} onClick={()=>setMobileNavOpen((open)=>!open)}><span className="admin-mobile-nav-trigger-icon">☰</span><span>Menu</span></button><button type="button" className="admin-mobile-nav-backdrop" aria-label="Close admin navigation" tabIndex={mobileNavOpen?0:-1} onClick={()=>setMobileNavOpen(false)} /><div className="portal-body"><aside id="admin-main-navigation" className="portal-rail admin-rail" aria-label="Admin portal navigation"><p className="eyebrow">Admin portal</p><nav className="admin-canonical-nav" aria-label="Canonical admin navigation">{filterAdminNavigationGroups(adminPrimaryNavigationGroups,adminPermissionSummary).map((group)=>{const routeActive=section!=="overview" && group.items.some((item)=>item.target===section && item.focus===focus); const isOpen=expandedGroups[group.id]??routeActive; return <section className={`admin-nav-group admin-nav-group--${group.id}${group.id.startsWith("trade-")?" trade-nav-group":""}${isOpen?" is-open":""}`} key={group.id}><button type="button" className="admin-nav-group-heading" aria-expanded={isOpen} aria-controls={`admin-nav-${group.id}`} onClick={()=>setExpandedGroups((current)=>({...current,[group.id]:!isOpen}))}><span>{group.label}</span><small>{group.detail}</small><b className="admin-nav-group-chevron" aria-hidden="true">{isOpen?"−":"+"}</b></button><div id={`admin-nav-${group.id}`} className="admin-nav-group-items"><div className="admin-nav-group-items-inner">{group.items.map((item)=>{const Icon=item.icon; const active=section===item.target && focus===item.focus; return <div className="admin-nav-item-wrap" key={item.id}><button className={active?"active":""} aria-current={active?"page":undefined} title={item.detail} onClick={()=>navigateAdmin(item.target,item.focus)}><Icon size={16}/><span>{item.label}</span><small className="admin-nav-item-detail">{item.detail}</small></button>{item.children&&<div className="admin-nav-submenu" aria-label={`${item.label} submenu`}>{item.children.map((child)=><button key={child.label} type="button" title={child.detail} onClick={()=>navigateAdmin(item.target,item.focus)}>{child.label}</button>)}</div>}</div>})}</div></div></section>})}</nav><div className="portal-rail-bottom"><div className="admin-identity"><ShieldCheck size={15}/><div><strong>Super admin</strong><span>Role-based permissions</span></div></div><button onClick={()=>window.location.href="/"}><ArrowUpRight size={16}/> Exit admin</button></div></aside><main key={section} className={`portal-main${["packages","tradeRetryPolicy","tradeSystemOverview","tradeDurationRules","tradePackageConfiguration","tradeWorkerHealth","tradeAdminGuide","opportunity","companyCatalogue","deliveryMonitor","manualPayouts","transactionReview","tradeHistory","audit"].includes(section)?" trade-admin-surface":""}`}><PortalRenderBoundary key={section} portal="admin">{section==="overview"&&<><AdminOverview customers={customers} onNavigate={navigateAdmin}/></>} {section==="visitorAnalytics"&&<Suspense fallback={<div className="empty-records" role="status">Loading visitor analytics…</div>}><AdminVisitorAnalytics/></Suspense>} {section==="globalMap"&&<Suspense fallback={<div className="empty-records" role="status">Loading global customer map…</div>}><AdminGlobalMap/></Suspense>} {section==="customers"&&<Suspense fallback={<div className="empty-records" role="status">Loading customer directory…</div>}><AdminCustomers/></Suspense>} {section==="administrators"&&<Suspense fallback={<div className="empty-records" role="status">Loading administrators…</div>}><AdminAdministrators/></Suspense>} {section==="operationsCommand"&&<Suspense fallback={<div className="empty-records" role="status">Loading operations command centre…</div>}><AdminOperationsCommandCenter/></Suspense>} {section==="analyticsCharts"&&<Suspense fallback={<div className="empty-records" role="status">Loading analytics…</div>}><AdminAnalyticsCharts/></Suspense>} {section==="permissionsMatrix"&&<Suspense fallback={<div className="empty-records" role="status">Loading access control…</div>}><AdminPermissionsMatrix/></Suspense>} {section==="savedViews"&&<Suspense fallback={<div className="empty-records" role="status">Loading saved views…</div>}><AdminSavedViews/></Suspense>} {section==="emailCenter"&&<AdminEmailCenter/>} {section==="notificationCenter"&&<AdminNotificationCenter/>} {section==="kycCenter"&&<AdminKycControlCenter/>} {section==="smtpCenter"&&<AdminSmtpEmailCenter/>} {section==="whatsappCenter"&&<Suspense fallback={<div className="empty-records" role="status">Loading WhatsApp…</div>}><AdminWhatsappCenter/></Suspense>} {["miningOverview","miningPackages","miningControls","miningCoinBranding","miningCustomers","miningBulkOperations","miningAudit"].includes(section)&&<AdminMining view={section}/>} {section==="credit"&&<AdminCustomerBalance mode="credit"/>} {section==="debit"&&<AdminCustomerBalance mode="debit"/>} {section==="currencies"&&<AdminCurrencies/>} {section==="deskEconomics"&&<Suspense fallback={<div className="empty-records" role="status">Loading desk economics…</div>}><AdminDeskEconomics/></Suspense>} {section==="treasuryInstruments"&&<Suspense fallback={<div className="empty-records" role="status">Loading treasury instruments…</div>}><AdminTreasuryInstruments/></Suspense>} {["stakeProducts","stakePositions","stakeSettings","stakeAudit","stakeReferrals","stakeWaitlist"].includes(section)&&<Suspense fallback={<div className="empty-records" role="status">Loading Stake &amp; Earn console…</div>}><AdminStakeEarn view={section==="stakeProducts"?"products":section==="stakePositions"?"positions":section==="stakeSettings"?"settings":section==="stakeReferrals"?"referrals":section==="stakeWaitlist"?"waitlist":"audit"}/></Suspense>} {section==="cooperateDeptCompanies"&&<Suspense fallback={<div className="empty-records" role="status">Loading cooperate dept companies…</div>}><AdminCooperateDept/></Suspense>} {section==="litigationFundDossiers"&&<Suspense fallback={<div className="empty-records" role="status">Loading litigation funds console…</div>}><AdminLitigationFunds/></Suspense>} {section==="ipRoyaltyDossiers"&&<Suspense fallback={<div className="empty-records" role="status">Loading IP royalties console…</div>}><AdminIPRoyalties/></Suspense>} {section==="musicRoyaltyDossiers"&&<Suspense fallback={<div className="empty-records" role="status">Loading music royalties console…</div>}><AdminMusicRoyalties/></Suspense>} {section==="agroInvestmentDossiers"&&<Suspense fallback={<div className="empty-records" role="status">Loading agro investment console…</div>}><AdminAgroInvestment/></Suspense>} {section==="carbonCreditDossiers"&&<Suspense fallback={<div className="empty-records" role="status">Loading carbon credit console…</div>}><AdminCarbonCredit/></Suspense>} {section==="greenEnergyDossiers"&&<Suspense fallback={<div className="empty-records" role="status">Loading green energy console…</div>}><AdminGreenEnergy/></Suspense>} {section==="lendingDossiers"&&<Suspense fallback={<div className="empty-records" role="status">Loading lending console…</div>}><AdminLending/></Suspense>} {section==="signup"&&<AdminSignupPolicies countryRules={countryRules} setCountryRules={setCountryRules} autoCredit={autoCredit} setAutoCredit={setAutoCredit}/>} {section==="tradePackageConfiguration"&&<AdminPackageConfiguration/>} {section==="packages"&&<AdminPackages focus={focus as "tiers"|"policy"|"quotas"|"retries"|"display"|"delivery"|"rotation"|"all"|undefined}/>} {section==="tradeRetryPolicy"&&<Suspense fallback={<div className="empty-records" role="status">Loading shared delivery retry policy…</div>}><AdminDeliveryRetryPolicy/></Suspense>} {section==="tradeSystemOverview"&&<Suspense fallback={<div className="empty-records" role="status">Loading trade overview…</div>}><AdminTradeSettingsOverview/></Suspense>} {section==="tradeDurationRules"&&<Suspense fallback={<div className="empty-records" role="status">Loading global Trade settings…</div>}><AdminSettings focus="tradeDuration"/></Suspense>}  {section==="tradeWorkerHealth"&&<Suspense fallback={<div className="empty-records" role="status">Loading worker health…</div>}><AdminWorkerHealth/></Suspense>} {section==="tradeAdminGuide"&&<TradeSettingsAdminGuide onNavigate={(target,nextFocus)=>{setSection(target);setFocus(nextFocus)}}/>} {section==="policies"&&<AdminPolicies/>} {section==="apis"&&<AdminApis/>} {section==="apiAccess"&&<Suspense fallback={<div className="empty-records" role="status">Loading Customer API access…</div>}><AdminCustomerApiAccess/></Suspense>} {section==="branding"&&<AdminBranding/>} {section==="appearance"&&<AdminAppearance/>} {section==="promotionalBanners"&&<Suspense fallback={<div className="empty-records" role="status">Loading Banners &amp; Promotions…</div>}><AdminPromotionalBanners/></Suspense>} {section==="publishWhitepaper"&&<Suspense fallback={<div className="empty-records" role="status">Loading White Paper publisher…</div>}><AdminPublish collection="whitepaper"/></Suspense>} {section==="publishRoadmap"&&<Suspense fallback={<div className="empty-records" role="status">Loading Roadmap publisher…</div>}><AdminPublish collection="roadmap"/></Suspense>} {section==="publishResearch"&&<Suspense fallback={<div className="empty-records" role="status">Loading Research publisher…</div>}><AdminPublish collection="research"/></Suspense>} {section==="publishKnowledgeBase"&&<Suspense fallback={<div className="empty-records" role="status">Loading Knowledge Base publisher…</div>}><AdminPublish collection="knowledge-base"/></Suspense>} {section==="publishDocumentation"&&<Suspense fallback={<div className="empty-records" role="status">Loading Documentation publisher…</div>}><AdminPublish collection="documentation"/></Suspense>} {section==="publishFaqs"&&<Suspense fallback={<div className="empty-records" role="status">Loading FAQs publisher…</div>}><AdminPublish collection="faqs"/></Suspense>} {section==="publishTradingGuides"&&<Suspense fallback={<div className="empty-records" role="status">Loading Trading Guide publisher…</div>}><AdminPublish collection="trading-guides"/></Suspense>} {section==="publishRiskDisclosure"&&<Suspense fallback={<div className="empty-records" role="status">Loading Risk Disclosure publisher…</div>}><AdminPublish collection="risk-disclosure"/></Suspense>} {section==="publishLegalDocuments"&&<Suspense fallback={<div className="empty-records" role="status">Loading Legal Documents publisher…</div>}><AdminPublish collection="legal-documents"/></Suspense>} {section==="publishNewsUpdates"&&<Suspense fallback={<div className="empty-records" role="status">Loading News &amp; Updates publisher…</div>}><AdminPublish collection="news-updates"/></Suspense>} {section==="bonuses"&&<Suspense fallback={<div className="empty-records" role="status">Loading Bonus &amp; Promo Codes…</div>}><AdminBonuses focus={focus}/></Suspense>} {section==="communicationSettings"&&<Suspense fallback={<div className="empty-records" role="status">Loading Communication Settings…</div>}><AdminCommunicationSettings/></Suspense>} {section==="customerTerms"&&<Suspense fallback={<div className="empty-records" role="status">Loading Terms &amp; Conditions editor…</div>}><AdminCustomerTerms/></Suspense>} {section==="oauthProviders"&&<Suspense fallback={<div className="empty-records" role="status">Loading Google &amp; Microsoft sign-in settings…</div>}><AdminOAuthSettings/></Suspense>} {section==="defaultEmailTemplates"&&<Suspense fallback={<div className="empty-records" role="status">Loading Default Email Templates…</div>}><AdminCustomerEmailTemplates/></Suspense>} {section==="publishPrivacyNotice"&&<Suspense fallback={<div className="empty-records" role="status">Loading Privacy Notice…</div>}><AdminPrivacyManagement view="notice"/></Suspense>} {section==="publishPrivacyRequests"&&<Suspense fallback={<div className="empty-records" role="status">Loading Privacy Requests…</div>}><AdminPrivacyManagement view="requests"/></Suspense>} {section==="sound"&&<AdminSoundSettings/>} {section==="opportunity"&&<AdminOpportunityEngine/>} {section==="companyCatalogue"&&<Suspense fallback={<div className="empty-records" role="status">Loading company catalogue…</div>}><AdminCompanyCatalogue/></Suspense>} {section==="settings"&&<Suspense fallback={<div className="empty-records" role="status">Loading application settings…</div>}><AdminSettings/></Suspense>} {section==="tradeHistory"&&<Suspense fallback={<div className="empty-records" role="status">Loading Trading History…</div>}><AdminTradingHistory/></Suspense>} {section==="audit"&&<Suspense fallback={<div className="empty-records" role="status">Loading Trade Settings audit history…</div>}><AdminTradeAuditHistory/></Suspense>} {section==="suiteTickets"&&<Suspense fallback={<div className="empty-records" role="status">Loading support desk…</div>}><AdminTicketDeskView playNotificationChime={playNotificationChime}/></Suspense>} {section==="deliveryMonitor"&&<AdminOpportunityDelivery/>} {section==="tradeOpportunityReset"&&<Suspense fallback={<div className="empty-records" role="status">Loading opportunity usage reset…</div>}><AdminTradeOpportunityReset/></Suspense>} {section==="verificationOversight"&&<AdminVerificationOversight/>} {section==="riskWatchlist"&&<AdminRiskWatchlist/>} {section==="riskConsole"&&<Suspense fallback={<div className="empty-records" role="status">Loading fraud &amp; risk console…</div>}><AdminRiskConsole/></Suspense>} {section==="deviceOversight"&&<Suspense fallback={<div className="empty-records" role="status">Loading Device oversight…</div>}><AdminDeviceOversight/></Suspense>} {section==="manualPayouts"&&<Suspense fallback={<div className="empty-records" role="status">Loading manual payouts…</div>}><AdminManualPayouts/></Suspense>} {section==="withdrawalPins"&&<Suspense fallback={<div className="empty-records" role="status">Loading withdrawal PINs…</div>}><AdminWithdrawalPins/></Suspense>} {section==="bankDeposits"&&<Suspense fallback={<div className="empty-records" role="status">Loading bank-transfer deposits…</div>}><AdminBankDeposits/></Suspense>} {section==="cryptoDeposits"&&<Suspense fallback={<div className="empty-records" role="status">Loading crypto deposits…</div>}><AdminCryptoDeposits/></Suspense>} {section==="externalWallets"&&<Suspense fallback={<div className="empty-records" role="status">Loading linked external wallets…</div>}><AdminExternalWallets/></Suspense>} {section==="signInActivity"&&<Suspense fallback={<div className="empty-records" role="status">Loading sign-in activity…</div>}><AdminSignInActivity/></Suspense>} {section==="transactionReview"&&<AdminTransactionReview focus={focus as "ledger"|"capital"|"fees"|"reconciliation"|undefined}/>} {section==="reportsExports"&&<AdminReportsExports/>} {section==="tenderBids"&&<Suspense fallback={<div className="empty-records" role="status">Loading Tender Bids…</div>}><AdminTenderBids/></Suspense>} {section==="tenderCorrections"&&<Suspense fallback={<div className="empty-records" role="status">Loading Tender Corrections…</div>}><AdminTenderCorrections/></Suspense>} {section==="tenderAutoWizard"&&<Suspense fallback={<div className="empty-records" role="status">Loading Tender Auto Wizard…</div>}><AdminTenderAutoWizard/></Suspense>} {section==="tenderDeadlines"&&<Suspense fallback={<div className="empty-records" role="status">Loading Tender Deadlines…</div>}><AdminTenderDeadlines/></Suspense>} {section==="tenderSources"&&<Suspense fallback={<div className="empty-records" role="status">Loading Tender Sources…</div>}><AdminTenderSources/></Suspense>} {section==="crashDiagnostics"&&<Suspense fallback={<div className="empty-records" role="status">Loading crash &amp; incident diagnostics…</div>}><AdminCrashDiagnostics/></Suspense>} {section==="resourceHealth"&&<Suspense fallback={<div className="empty-records" role="status">Loading resource &amp; improvement review…</div>}><AdminResourceHealth/></Suspense>} {section==="apiHealth"&&<Suspense fallback={<div className="empty-records" role="status">Loading API health…</div>}><AdminApiHealth/></Suspense>} {section==="editCustomerUI"&&<Suspense fallback={<div className="empty-records" role="status">Loading Customer UI editor…</div>}><AdminEditCustomerUI/></Suspense>} {section==="editCustomerData"&&<Suspense fallback={<div className="empty-records" role="status">Loading Customer Database editor…</div>}><AdminEditCustomerData/></Suspense>} {section==="themeColors"&&<Suspense fallback={<div className="empty-records" role="status">Loading Theme Colors editor…</div>}><AdminThemeColors/></Suspense>} {section==="advanced"&&<><AdminAdvanced/><Suspense fallback={<div className="empty-records" role="status">Loading support desk…</div>}><AdminTicketDeskView playNotificationChime={playNotificationChime}/></Suspense></>}</PortalRenderBoundary></main></div></div>; }
function AdminOverview({customers,onNavigate}:{customers:any[];onNavigate:(target:string,nextFocus?:string)=>void}){ const adminPermissionSummary=useAdminPermissions(); const packagesQ=trpc.adminOperations.tradingPackages.useQuery(undefined,{refetchInterval:(query)=>visibilityAwareRefetchInterval(10000,query.state.fetchFailureCount)}); const activePackages=countEnabledTradingPackages((packagesQ.data||[]) as any[]); return <div className="arb-page portal-page"><div className="portal-page-top"><div><div className="eyebrow">Operations control · Super admin</div><h1>Control centre</h1><p>All displayed operational values are read from the database registry and live account queries.</p></div><div className="admin-overview-hero-actions"><span className="admin-live-chip"><span className="pulse"/> Production configuration</span><Suspense fallback={null}><AdminClearTradeButton customers={customers}/></Suspense></div></div><div className="admin-kpi-grid admin-overview-kpis"><div><span>Customers</span><strong>{customers.length}</strong><b>Database-backed accounts</b></div><div><span>Enabled tiers</span><strong>{packagesQ.isLoading?"—":packagesQ.isError?"Unavailable":activePackages}</strong><b>Enabled package records, excluding expired or archived tiers</b></div>{filterAdminNavigationGroups(adminOverviewNavigationGroups,adminPermissionSummary).map((group)=>{const item=group.items[0]; const Icon=item.icon; return <button key={group.id} type="button" className="admin-overview-nav-button" title={group.detail} onClick={()=>onNavigate(item.target,item.focus)}><Icon size={16}/><span>{group.label}</span></button>})}</div><Suspense fallback={null}><AdminGlobalMap compact/></Suspense><div className="admin-control-grid"><div className="admin-control-card"><div className="eyebrow">Global security defaults</div><h2>Policy registry</h2><p>Security defaults are persisted by the admin settings workflow and applied to new account controls.</p><button className="secondary-button" onClick={()=>window.dispatchEvent(new CustomEvent("admin-navigate",{detail:"policies"}))}>Open security policies <ArrowUpRight size={14}/></button></div></div><div className="admin-table-card"><div className="customer-table-head"><span>Customer</span><span>Tier / group</span><span>Opportunity rate</span><span>Status</span></div>{customers.map((c:any)=><div className="customer-table-row" key={c.email}><div><strong>{c.name}</strong><span>{c.email}</span></div><span>{c.package||c.packageName||"—"}</span><span>{c.opportunities||"Database policy"}</span><span className="customer-status">{c.status||c.accountStatus||"active"}</span></div>)}</div></div>; }
// The admin customer directory is lazy-loaded from @/components/AdminCustomers.
function AdminCustomerBalance({mode}:{mode:"credit"|"debit"}){const me=trpc.auth.me.useQuery();const customers=trpc.adminOperations.customers.useQuery(undefined,{refetchInterval:(query)=>visibilityAwareRefetchInterval(5000,query.state.fetchFailureCount)});const currencies=trpc.adminOperations.currencies.useQuery(undefined,{refetchInterval:(query)=>visibilityAwareRefetchInterval(10000,query.state.fetchFailureCount)});const adjust=trpc.adminOperations.adjustCustomerBalance.useMutation({onSuccess:(x,variables)=>{const {idempotencyKey,...request}=variables;requestKeys.current.delete(JSON.stringify(request));if(!x.idempotentReplay)playConfiguredSound(activeSoundSettings,mode);setMessage(`${mode} completed · ledger ID ${x.ledgerId} · ${x.currency} rate ${Number(x.rateUsd||0).toLocaleString(undefined,{maximumFractionDigits:8})} · ${x.qualifyingDepositUsdMinor!==null&&x.qualifyingDepositUsdMinor!==undefined?`qualifying USD credited ${(Number(x.qualifyingDepositUsdMinor)/100).toLocaleString(undefined,{minimumFractionDigits:2,maximumFractionDigits:2})}`:`indicative USD reference ${Number(x.amountUsd||0).toLocaleString(undefined,{minimumFractionDigits:2,maximumFractionDigits:2})}`}`);customers.refetch()},onError:e=>{playConfiguredSound(activeSoundSettings,"failure");setMessage(`Wallet update failed: ${e.message}`)}});const [userId,setUserId]=useState(0);const [currency,setCurrency]=useState("");const [amount,setAmount]=useState(0);const [reason,setReason]=useState("Admin wallet adjustment");const [creditClassification,setCreditClassification]=useState<""|"qualifying_deposit"|"non_qualifying_credit">("");const [debitClassification,setDebitClassification]=useState<""|"ordinary_debit"|"qualifying_deposit_reversal">("");const [reversalLedgerId,setReversalLedgerId]=useState(0);const [message,setMessage]=useState("");const requestKeys=useRef(new Map<string,string>());useEffect(()=>{if(!currency&&currencies.data?.[0])setCurrency(currencies.data[0].code)},[currencies.data,currency]);const selected=currencies.data?.find((x:any)=>x.code===currency);const submit=()=>{const targetUserId=userId===-1?me.data?.id:userId;if(!targetUserId||!selected){setMessage("Choose an account and enabled wallet first.");return}const request={userId:targetUserId,currency,amountMinor:Math.round(amount*Math.pow(10,selected.scale)),mode,creditClassification:mode==="credit"?(targetUserId===me.data?.id?"non_qualifying_credit":creditClassification||undefined):undefined,debitClassification:mode==="debit"?debitClassification||undefined:undefined,reversalLedgerId:mode==="debit"&&debitClassification==="qualifying_deposit_reversal"?reversalLedgerId||undefined:undefined,reason:reason.trim()||"Admin wallet adjustment"};const signature=JSON.stringify(request);let idempotencyKey=requestKeys.current.get(signature);if(!idempotencyKey){idempotencyKey=crypto.randomUUID();requestKeys.current.set(signature,idempotencyKey)}unlockNotificationAudio();adjust.mutate({...request,idempotencyKey})};return <div className="arb-page portal-page"><div className="portal-page-top"><div><div className="eyebrow">Wallet operations · database ledger</div><h1>{mode==="credit"?"Credit Customer":"Debit Customer"}</h1><p>Choose a customer, wallet, and amount. Every adjustment creates a ledger entry and customer notification.</p></div></div><div className="settings-card"><label>Customer<select value={userId} onChange={e=>setUserId(Number(e.target.value))}><option value={0}>Choose an account</option><option value={-1}>My Admin Wallet · {me.data?.email||"Administrator"}</option>{(customers.data||[]).map((c:any)=><option key={c.id} value={c.id}>{c.name} · {c.email}</option>)}</select></label><div className="form-two"><label>Wallet<select value={currency} onChange={e=>setCurrency(e.target.value)}>{(currencies.data||[]).map((c:any)=><option key={c.code} value={c.code}>{c.symbol} {c.code} · {c.name}</option>)}</select></label><label>Amount<input type="number" min="0" step={(selected?.scale||2)>2?"0.00000001":"0.01"} value={amount} onChange={e=>setAmount(Number(e.target.value))}/>{selected&&<small>Indicative registry estimate only (qualifying credits use the live API rate at submission): ${(nativeMinorToUsd(Math.round(amount*Math.pow(10,selected.scale)),Number(selected.scale),Number(selected.usdRate))||0).toLocaleString(undefined,{minimumFractionDigits:2,maximumFractionDigits:2})} · 1 {selected.code} = ${Number(selected.usdRate).toLocaleString(undefined,{maximumFractionDigits:8})} USD</small>}</label></div>{mode==="debit"&&<><label>Debit classification<select value={debitClassification} onChange={e=>setDebitClassification(e.target.value as typeof debitClassification)}><option value="">Choose classification</option><option value="ordinary_debit">Ordinary debit (does not change qualifying deposits)</option><option value="qualifying_deposit_reversal">Reverse a qualifying manual deposit</option></select></label>{debitClassification==="qualifying_deposit_reversal"&&<label>Original qualifying deposit ledger ID<input type="number" min="1" step="1" value={reversalLedgerId||""} onChange={e=>setReversalLedgerId(Number(e.target.value))} placeholder="Enter the ledger ID of the original qualifying deposit"/><small>The server verifies that the ID belongs to this customer and wallet and that the amount has not already been reversed.</small></label>}</>}{mode==="credit"&&<label>Credit classification<select value={userId===-1?"non_qualifying_credit":creditClassification} onChange={e=>setCreditClassification(e.target.value as typeof creditClassification)}><option value="">Choose classification</option><option value="qualifying_deposit" disabled={userId===-1}>Qualifying admin-portal manual credit (customer tier threshold only)</option><option value="non_qualifying_credit">Non-qualifying credit (bonus, correction or other)</option></select><small>Only a positive credit manually submitted here by an authorized administrator for a customer, explicitly classified as qualifying, and committed as admin_manual_deposit_credit contributes to Trading tier eligibility. The server fetches and stores a live USD conversion rate for the selected wallet at submission; the amount shown above is only an indicative registry estimate. If the API rate is unavailable, stale or invalid, a qualifying credit is rejected instead of using a manual fallback. No customer/provider deposit, signup credit, import, generic adjustment or other credit source counts. Normal transfers are unaffected. The threshold is an eligibility rule, not a fee or an automatic trade amount.</small></label>}<label>Reason<textarea value={reason} onChange={e=>setReason(e.target.value)} placeholder="Enter the reason for this wallet adjustment"/></label>{message&&<div className={message.startsWith("Wallet update failed")?"auth-error":"test-notice"}><ShieldCheck size={14}/><span>{message}</span></div>}<button className="primary-button" disabled={!userId||amount<=0||adjust.isPending||!currency||!me.data||(mode==="credit"&&userId!==-1&&!creditClassification)||(mode==="debit"&&!debitClassification)||(mode==="debit"&&debitClassification==="qualifying_deposit_reversal"&&(!Number.isSafeInteger(reversalLedgerId)||reversalLedgerId<=0))} onClick={submit}>{adjust.isPending?"Saving wallet update…":mode==="credit"?"Credit customer wallet":"Debit customer wallet"} <Check size={14}/></button></div><div className="admin-wallet-note"><ShieldCheck size={14}/><span>Your admin wallet is private to your signed-in administrator account. You can never credit or debit another administrator from this screen.</span></div><div className="settings-card"><div className="eyebrow">Account list</div><h2>Select a customer or use your admin wallet</h2>{(customers.data||[]).map((c:any)=><button className="customer-table-row" key={c.id} onClick={()=>setUserId(c.id)}><span><strong>{c.name}</strong><small>{c.email}</small></span><b>{c.package}</b><ChevronRight size={15}/></button>)}</div></div>}
function AdminCurrencies(){const q=trpc.adminOperations.currencies.useQuery(undefined,{refetchInterval:(query)=>visibilityAwareRefetchInterval(10000,query.state.fetchFailureCount)});const save=trpc.adminOperations.upsertCurrency.useMutation({onSuccess:()=>{q.refetch();setMessage("Currency saved and available to wallet operations.")},onError:e=>setMessage(e.message)});const [message,setMessage]=useState("");const [form,setForm]=useState({code:"",name:"",symbol:"",scale:2,assetType:"fiat" as "fiat"|"crypto"|"token",usdRate:"1",rateProvider:"manual",externalCode:""});const submit=()=>save.mutate(form);return <div className="arb-page portal-page"><div className="portal-page-top"><div><div className="eyebrow">Wallet configuration</div><h1>Currency registry</h1><p>Add currencies with their display symbol, decimal precision, USD valuation rate, and provider/external code. The registry drives customer wallets and credit/debit menus.</p></div></div><div className="settings-card"><div className="form-two"><label>Currency code<input value={form.code} onChange={e=>setForm({...form,code:e.target.value.toUpperCase()})} placeholder="e.g. CAD"/></label><label>Currency name<input value={form.name} onChange={e=>setForm({...form,name:e.target.value})} placeholder="Canadian Dollar"/></label></div><div className="form-two"><label>Display symbol<input value={form.symbol} onChange={e=>setForm({...form,symbol:e.target.value})} placeholder="$"/></label><label>Decimal places<input type="number" min="0" max="18" value={form.scale} onChange={e=>setForm({...form,scale:Number(e.target.value)})}/></label></div><div className="form-two"><label>Asset type<select value={form.assetType} onChange={e=>setForm({...form,assetType:e.target.value as typeof form.assetType})}><option value="fiat">Fiat</option><option value="crypto">Crypto</option><option value="token">Token</option></select></label><label>USD rate<input value={form.usdRate} onChange={e=>setForm({...form,usdRate:e.target.value})} placeholder="1.00"/></label></div><div className="form-two"><label>Rate provider<input value={form.rateProvider} onChange={e=>setForm({...form,rateProvider:e.target.value})} placeholder="manual or provider name"/></label><label>External/API code<input value={form.externalCode} onChange={e=>setForm({...form,externalCode:e.target.value.toUpperCase()})} placeholder="API symbol"/></label></div>{message&&<div className="test-notice"><ShieldCheck size={14}/>{message}</div>}<button className="primary-button" disabled={save.isPending} onClick={submit}>Save currency <Check size={14}/></button></div><div className="settings-card"><div className="eyebrow">Enabled wallets</div>{(q.data||[]).map((c:any)=><div className="customer-table-row" key={c.code}><span><strong>{c.symbol} {c.code} · {c.name}</strong><small>{c.scale} decimals · provider: {c.rateProvider} · updated: {c.updatedAt?new Date(c.updatedAt).toLocaleString():"—"} · external code: {c.externalCode||"—"}</small></span><b>1 {c.code} = ${c.usdRate} USD</b></div>)}</div></div>}

function AdminTradingPackageCatalogue(){
  const utils=trpc.useUtils();
  const q=trpc.adminOperations.tradingPackages.useQuery(undefined,{refetchInterval:(query)=>visibilityAwareRefetchInterval(30000,query.state.fetchFailureCount)});
  const feeApi=trpc.adminOperations as any;
  const feePolicies=feeApi.packageFeePolicies.useQuery(undefined,{refetchInterval:(query: any)=>visibilityAwareRefetchInterval(30000,query.state.fetchFailureCount)});
  const [message,setMessage]=useState("");
  const [messageKind,setMessageKind]=useState<"success"|"error">("success");
  const dirtyPackageIds=useRef(new Set<number>());
  const update=trpc.adminOperations.updateTradingPackage.useMutation({
    onSuccess:async(saved:any,variables:any)=>{
      try{
        const previousTermsVersion=Number(drafts[Number(saved.id)]?.termsVersion??0);
        const refreshed=await q.refetch();
        await utils.adminOperations.packagePolicies.invalidate();
        const persisted=(refreshed.data as any[]|undefined)?.find(row=>Number(row.id)===Number(saved.id));
        const sameDate=(actual:any,expected:any)=>{
          if(expected===null||expected===undefined)return actual===null||actual===undefined;
          const actualTime=new Date(actual).getTime();
          const expectedTime=new Date(expected).getTime();
          return Number.isFinite(actualTime)&&actualTime===expectedTime;
        };
        const confirmed=Boolean(persisted&&
          String(persisted.name)===String(variables.name)&&
          Number(persisted.minimumQualifyingBalanceUsdMinor)===Number(variables.minimumQualifyingBalanceUsdMinor)&&
          Number(persisted.durationMonths)===Number(variables.durationMonths)&&
          Number(persisted.opportunitiesPerDay)===Number(variables.opportunitiesPerDay)&&
          sameDate(persisted.startsAt,variables.startsAt)&&
          sameDate(persisted.expiresAt,variables.expiresAt)&&
          Boolean(persisted.enabled)===Boolean(variables.enabled)&&
          Number(persisted.termsVersion)>previousTermsVersion&&
          Number(persisted.termsVersion)===Number(saved.termsVersion));
        if(!confirmed){
          setMessageKind("error");
          setMessage("The update request completed, but a fresh server read did not confirm the tier name, qualifying threshold, duration, daily entitlement, effective dates, enabled state and new terms version. Your draft has been kept on screen. Refresh the page or retry after checking the server.");
          return;
        }
        dirtyPackageIds.current.delete(Number(saved.id));
        setDrafts(current=>({...current,[Number(saved.id)]:{...persisted,minimumQualifyingBalanceUsdMinor:Number(persisted.minimumQualifyingBalanceUsdMinor)}}));
        setMessageKind("success");
        setMessage("Saved and verified from the database: "+saved.name+" now has "+Number(persisted.opportunitiesPerDay).toLocaleString()+" daily opportunities (terms v"+saved.termsVersion+"). The new daily entitlement and package duration now apply immediately to every customer on this tier, including existing customers; completed trades and each entitlement's expiry date are unchanged.");
      }catch(error){
        setMessageKind("error");
        setMessage("The update request completed, but server read-back failed: "+(error instanceof Error?error.message:"Unknown read-back error")+". Your draft has been kept on screen.");
      }
    },
    onError:error=>{setMessageKind("error");setMessage(error.message)},
  });
  const [drafts,setDrafts]=useState<Record<number,any>>({});
  const [packagePage,setPackagePage]=useState(0);
  const emptyTierDraft=()=>({name:"",minimumQualifyingBalanceUsdMinor:"",durationMonths:"",opportunitiesPerDay:"",startsAt:"",expiresAt:"",reason:"",initialFeePercent:"",initialFeeRoundingMode:"half_up" as FeeRoundingMode,initialFeeReason:"",enabled:true});
  const [newTier,setNewTier]=useState<any>(emptyTierDraft());
  const create=feeApi.createTradingPackage.useMutation({
    onSuccess:async(created:any)=>{
      try{
        const refreshed=await q.refetch();
        await utils.adminOperations.packagePolicies.invalidate();
        const persisted=(refreshed.data as any[]|undefined)?.find(row=>Number(row.id)===Number(created.id));
        const feeRefresh=await feePolicies.refetch();
        const savedFee=resolvePackageFeePolicy(feeRefresh.data,Number(created.id));
        const initialRateBps=parseFeePercentToBps(String(created.initialFeeRateBps===undefined?newTier.initialFeePercent:formatFeeBpsAsPercent(Number(created.initialFeeRateBps))));
        const confirmed=Boolean(persisted&&String(persisted.name)===String(created.name)&&
          Number(persisted.minimumQualifyingBalanceUsdMinor)===Number(created.minimumQualifyingBalanceUsdMinor)&&
          Number(persisted.durationMonths)===Number(created.durationMonths)&&
          Number(persisted.opportunitiesPerDay)===Number(created.opportunitiesPerDay)&&
          Number(persisted.termsVersion)===Number(created.termsVersion)&&Boolean(persisted.enabled)===Boolean(created.enabled)&&
          savedFee&&Number(savedFee.latestPolicy.feeRateBps)===initialRateBps&&savedFee.latestPolicy.roundingMode===newTier.initialFeeRoundingMode);
        if(!confirmed){
          setMessageKind("error");
          setMessage("The new tier was submitted, but a fresh server read did not confirm its saved threshold, duration, daily entitlement and terms version. Your entered tier details have been kept on screen.");
          return;
        }
        setNewTier(emptyTierDraft());
        setMessageKind("success");
        setMessage("Tier created and verified from the database: "+created.name+" is enabled for future eligibility with "+Number(persisted.opportunitiesPerDay).toLocaleString()+" daily opportunities (terms v"+created.termsVersion+").");
      }catch(error){
        setMessageKind("error");
        setMessage("The new tier was submitted, but server read-back failed: "+(error instanceof Error?error.message:"Unknown read-back error")+". Your entered tier details have been kept on screen.");
      }
    },
    onError:(error:{message:string})=>{setMessageKind("error");setMessage(error.message)},
  });
  useEffect(()=>{if(q.data)setDrafts(current=>{
    const next={...current};
    for(const p of q.data as any[]){
      const id=Number(p.id);
      if(!dirtyPackageIds.current.has(id))next[id]={...p,minimumQualifyingBalanceUsdMinor:Number(p.minimumQualifyingBalanceUsdMinor)};
    }
    return next;
  })},[q.data]);
  const patch=(id:number,key:string,value:any)=>{
    dirtyPackageIds.current.add(id);
    setMessage("");
    setDrafts(rows=>({...rows,[id]:{...rows[id],termsVersion:Number(rows[id]?.termsVersion??((q.data as any[]|undefined)?.find(row=>Number(row.id)===id)?.termsVersion??1)),[key]:value}}));
  };
  const money=(minor:number)=>"USD "+(Number(minor||0)/100).toLocaleString(undefined,{minimumFractionDigits:2,maximumFractionDigits:2});
  const toLocalDateTime=(value:any)=>{if(!value)return "";const date=new Date(value);if(!Number.isFinite(date.getTime()))return "";return new Date(date.getTime()-date.getTimezoneOffset()*60000).toISOString().slice(0,16)};
  const packageRows=(q.data as any[]|undefined)??[];
  const packagePageSize=5;
  const packagePageCount=getPageCount(packageRows.length,packagePageSize);
  const visiblePackageRows=paginateItems(packageRows,packagePage,packagePageSize);
  useEffect(()=>{if(packagePage>=packagePageCount)setPackagePage(Math.max(0,packagePageCount-1))},[packagePage,packagePageCount]);
  return <section className="admin-table-card" style={{marginBottom:24,padding:20}}>
    <div className="portal-page-top"><div><div className="eyebrow">Administrator-managed tiers</div><h1>Tiers &amp; Eligibility</h1><p>Tier thresholds use cumulative qualifying manual administrator credits. The daily opportunity entitlement is the single setting that decides how many pop-ups a customer receives each day; per-tier settings under Per-tier Settings can never reduce or raise it. Daily-entitlement and duration changes apply immediately to every customer on the tier, including existing customers; completed trades and entitlement expiry dates are unchanged. Customers cannot browse or activate these tiers.</p></div><button className="secondary-button" type="button" onClick={()=>void q.refetch()} disabled={q.isFetching}><RefreshCw size={14}/> Refresh</button></div>
    {message&&<div className={"test-notice "+(messageKind==="error"?"error":"success")} role={messageKind==="error"?"alert":"status"} aria-live="polite">{message}</div>}
    <article className="package-admin-card" style={{marginBottom:20}}>
      <div className="eyebrow">Create tier</div><h2>New administrator-managed tier</h2>
      <p>New tiers are enabled when created. Enter the qualifying USD threshold, entitlement duration, and daily opportunity entitlement explicitly. Eligibility is assigned automatically from qualifying administrator credits. Customers cannot browse or activate tiers.</p>
      <label>Tier name<input required maxLength={80} value={newTier.name} onChange={e=>setNewTier((old:any)=>({...old,name:e.target.value}))} placeholder="Enter a unique tier name"/></label>
      <label>Qualifying deposit threshold (USD)<input type="number" min="0.01" step="0.01" required value={newTier.minimumQualifyingBalanceUsdMinor===""?"":(Number(newTier.minimumQualifyingBalanceUsdMinor)/100).toFixed(2)} onChange={e=>setNewTier((old:any)=>({...old,minimumQualifyingBalanceUsdMinor:e.target.value===""?"":Math.round(Number(e.target.value)*100)}))}/></label>
      <div className="form-two"><label>Duration (calendar months)<input type="number" min="1" max="1200" required value={newTier.durationMonths} onChange={e=>setNewTier((old:any)=>({...old,durationMonths:e.target.value===""?"":Number(e.target.value)}))}/></label><label>Daily opportunity entitlement<input type="number" min="1" max="10000" required value={newTier.opportunitiesPerDay} onChange={e=>setNewTier((old:any)=>({...old,opportunitiesPerDay:e.target.value===""?"":Number(e.target.value)}))}/></label></div>
      <div className="form-two"><label>Starts at (your local time; blank = immediately)<input type="datetime-local" value={toLocalDateTime(newTier.startsAt)} onChange={e=>setNewTier((old:any)=>({...old,startsAt:e.target.value}))}/></label><label>Expires at (your local time; blank = no expiry)<input type="datetime-local" value={toLocalDateTime(newTier.expiresAt)} onChange={e=>setNewTier((old:any)=>({...old,expiresAt:e.target.value}))}/></label></div>
      <label>Initial platform fee (%)<input inputMode="decimal" type="text" required value={newTier.initialFeePercent} onChange={e=>setNewTier((old:any)=>({...old,initialFeePercent:e.target.value}))}/><small>Required initial package fee, entered in exact 0.01 percentage-point increments (0–100%).</small></label>
      <label>Initial fee rounding<select value={newTier.initialFeeRoundingMode} onChange={e=>setNewTier((old:any)=>({...old,initialFeeRoundingMode:e.target.value}))}><option value="half_up">Half up</option><option value="half_even">Half even</option><option value="down">Down</option><option value="up">Up</option></select></label>
      <label>Reason for initial package fee (required)<textarea maxLength={500} minLength={5} value={newTier.initialFeeReason} onChange={e=>setNewTier((old:any)=>({...old,initialFeeReason:e.target.value}))} placeholder="Explain the initial fee policy for this package."/></label>
      <label>Reason for creating this tier (required for audit)<textarea maxLength={500} value={newTier.reason} onChange={e=>setNewTier((old:any)=>({...old,reason:e.target.value}))} placeholder="Explain why this tier is being created."/></label>
      <button className="primary-button" type="button" disabled={create.isPending||String(newTier.reason).trim().length<5||String(newTier.initialFeeReason).trim().length<5||parseFeePercentToBps(String(newTier.initialFeePercent))===null||!String(newTier.name).trim()||!Number.isSafeInteger(Number(newTier.minimumQualifyingBalanceUsdMinor))||Number(newTier.minimumQualifyingBalanceUsdMinor)<=0||!Number.isInteger(Number(newTier.durationMonths))||Number(newTier.durationMonths)<1||Number(newTier.durationMonths)>1200||!Number.isInteger(Number(newTier.opportunitiesPerDay))||Number(newTier.opportunitiesPerDay)<1||Number(newTier.opportunitiesPerDay)>10000||(newTier.startsAt&&newTier.expiresAt&&new Date(newTier.expiresAt).getTime()<=new Date(newTier.startsAt).getTime())} onClick={()=>create.mutate({name:String(newTier.name).trim(),minimumQualifyingBalanceUsdMinor:Number(newTier.minimumQualifyingBalanceUsdMinor),durationMonths:Number(newTier.durationMonths),opportunitiesPerDay:Number(newTier.opportunitiesPerDay),maxPopupsPerDay:0,maxActiveInvestments:0,startsAt:newTier.startsAt?new Date(newTier.startsAt).toISOString():null,expiresAt:newTier.expiresAt?new Date(newTier.expiresAt).toISOString():null,reason:String(newTier.reason).trim(),initialFeeRateBps:parseFeePercentToBps(String(newTier.initialFeePercent)),initialFeeRoundingMode:newTier.initialFeeRoundingMode,initialFeeReason:String(newTier.initialFeeReason).trim(),enabled:true})}>{create.isPending?"Creating tier…":"Create tier"}</button>
    </article>
    {q.isLoading?<div className="empty-state">Loading administrator tier configuration…</div>:q.isError?<div className="admin-ops-empty error" role="alert"><strong>Trading tier configuration could not be loaded.</strong><p>{q.error.data?.code==="FORBIDDEN"?"Your current account does not have permission to read Trading tier configuration. Sign in with an authorized administrator account.":q.error.data?.code==="UNAUTHORIZED"?"Your administrator session is no longer valid. Sign in again, then retry.":q.error.data?.code==="INTERNAL_SERVER_ERROR"?"The server could not read tier configuration. The deployment administrator should check database connectivity, migration status, and server logs.":"The request failed ("+(q.error.data?.code||"unknown error")+"). No changes were submitted."}</p><button className="secondary-button" type="button" onClick={()=>void q.refetch()} disabled={q.isFetching}><RefreshCw size={14}/>{q.isFetching?"Retrying…":"Retry loading"}</button></div>:<><div className="package-grid-admin">{visiblePackageRows.map((pkg:any,index:number)=>{
      const draft=drafts[Number(pkg.id)]||pkg;
      return <article className={`package-admin-card trading-tier-card trading-tier-card--${index % 6}`} key={pkg.id}>
        <div className="package-admin-head"><div><span className="eyebrow">Tier ID {pkg.id}</span><h2>{draft.name||pkg.name}</h2><span className="trading-tier-badge">Tier {packagePage*packagePageSize+index+1}</span></div><label>Enabled <input type="checkbox" checked={Boolean(draft.enabled)} onChange={e=>patch(Number(pkg.id),"enabled",e.target.checked)}/></label></div>
        <label>Tier name<input required maxLength={80} value={draft.name} onChange={e=>patch(Number(pkg.id),"name",e.target.value)}/></label>
        <label>Qualifying deposit threshold (USD)<input type="number" min="0.01" step="0.01" required value={draft.minimumQualifyingBalanceUsdMinor===""?"":(Number(draft.minimumQualifyingBalanceUsdMinor)/100).toFixed(2)} onChange={e=>patch(Number(pkg.id),"minimumQualifyingBalanceUsdMinor",e.target.value===""?"":Math.round(Number(e.target.value)*100))}/></label>
        <div className="form-two"><label>Entitlement duration (calendar months)<input type="number" min="1" max="1200" step="1" required value={draft.durationMonths===""?"":draft.durationMonths} onChange={e=>patch(Number(pkg.id),"durationMonths",e.target.value===""?"":Number(e.target.value))}/></label><label>Daily opportunity entitlement<input type="number" min="1" max="10000" step="1" required value={draft.opportunitiesPerDay===""?"":draft.opportunitiesPerDay} onChange={e=>patch(Number(pkg.id),"opportunitiesPerDay",e.target.value===""?"":Number(e.target.value))}/></label></div>
        <div className="form-two"><label>Tier starts at (your local time; blank = immediately)<input type="datetime-local" value={toLocalDateTime(draft.startsAt)} onChange={e=>patch(Number(pkg.id),"startsAt",e.target.value||null)}/></label><label>Tier expires at (your local time; blank = no expiry)<input type="datetime-local" value={toLocalDateTime(draft.expiresAt)} onChange={e=>patch(Number(pkg.id),"expiresAt",e.target.value||null)}/></label></div>
        <div className="package-detail"><span>Current terms version</span><b>{pkg.termsVersion||1}</b></div>
        {feePolicies.isError&&<div role="alert">Package fee policies could not be loaded: {feePolicies.error.message}</div>}
        <AdminPackageFeeEditor packageId={Number(pkg.id)} policy={resolvePackageFeePolicy(feePolicies.data,Number(pkg.id))??undefined} policyQueryLoaded={feePolicies.isSuccess} refreshPolicies={feePolicies.refetch}/>
        <label>Reason for changing this tier (required for audit)<textarea maxLength={500} value={draft.reason??""} onChange={e=>patch(Number(pkg.id),"reason",e.target.value)} placeholder="Explain why these tier terms are changing."/></label>
		        <button className="primary-button wide" type="button" disabled={update.isPending||String(draft.reason??"").trim().length<5||!draft.name?.trim()||!Number.isSafeInteger(Number(draft.minimumQualifyingBalanceUsdMinor))||Number(draft.minimumQualifyingBalanceUsdMinor)<=0||!Number.isInteger(Number(draft.durationMonths))||Number(draft.durationMonths)<1||!Number.isInteger(Number(draft.opportunitiesPerDay))||Number(draft.opportunitiesPerDay)<1||(draft.startsAt&&draft.expiresAt&&new Date(draft.expiresAt).getTime()<=new Date(draft.startsAt).getTime())} aria-busy={update.isPending} onClick={()=>{setMessage("");update.mutate({id:Number(pkg.id),expectedTermsVersion:Number(draft.termsVersion??pkg.termsVersion??1),name:String(draft.name).trim(),minimumQualifyingBalanceUsdMinor:Number(draft.minimumQualifyingBalanceUsdMinor),durationMonths:Number(draft.durationMonths),opportunitiesPerDay:Number(draft.opportunitiesPerDay),maxPopupsPerDay:Number(draft.maxPopupsPerDay??pkg.maxPopupsPerDay??0),maxActiveInvestments:Number(draft.maxActiveInvestments??pkg.maxActiveInvestments??0),startsAt:draft.startsAt?new Date(draft.startsAt).toISOString():null,expiresAt:draft.expiresAt?new Date(draft.expiresAt).toISOString():null,reason:String(draft.reason??"").trim(),enabled:Boolean(draft.enabled)})}}>{update.isPending?"Saving tier…":"Save tier settings"}</button>
        <small>Tier values: {money(Number(draft.minimumQualifyingBalanceUsdMinor))} · {draft.durationMonths} month(s) · {draft.opportunitiesPerDay} opportunities/day{JSON.stringify({name:draft.name,threshold:draft.minimumQualifyingBalanceUsdMinor,duration:draft.durationMonths,quota:draft.opportunitiesPerDay})!==JSON.stringify({name:pkg.name,threshold:pkg.minimumQualifyingBalanceUsdMinor,duration:pkg.durationMonths,quota:pkg.opportunitiesPerDay})?" · Unsaved changes":""}</small>
      </article>;
    })}</div><div className="package-catalogue-pagination" aria-label="Trading tier pagination"><span>Showing {packageRows.length===0?0:packagePage*packagePageSize+1}–{Math.min((packagePage+1)*packagePageSize,packageRows.length)} of {packageRows.length} tiers</span><div><button className="secondary-button" type="button" onClick={()=>setPackagePage((current)=>Math.max(0,current-1))} disabled={packagePage===0}>Previous</button><span>Page {Math.min(packagePage+1,packagePageCount)} of {packagePageCount}</span><button className="secondary-button" type="button" onClick={()=>setPackagePage((current)=>Math.min(packagePageCount-1,current+1))} disabled={packagePage+1>=packagePageCount}>Next</button></div></div></>}
  </section>;
}
function AdminTradingPolicySettings({focus}:{focus?:"policy"|"quotas"|"delivery"|"retries"|"display"|"rotation"|"all"}={}) {
  const policies=trpc.adminOperations.packagePolicies.useQuery(undefined,{refetchInterval:(query)=>visibilityAwareRefetchInterval(10000,query.state.fetchFailureCount)});
  const draftDirty=useRef(false);
  const skippedPolicyTiers=useRef<string[]>([]);
  const updatePolicies=trpc.adminOperations.updatePackagePolicies.useMutation({
    onSuccess:async(_result,variables)=>{
      try{
        const refreshed=await policies.refetch();
        const persistedRows=(refreshed.data as any[]|undefined)??[];
        const unconfirmed=variables.policies.filter((patch:any)=>{
          const saved=persistedRows.find((row:any)=>row.packageName===patch.packageName);
          const baseline=policyBaseline.find(row=>row.packageName===patch.packageName);
          if(!saved||Number(saved.policyVersion||0)<=Number(baseline?.policyVersion||0))return true;
          return !Object.entries(patch).every(([key,expected])=>{
            if(key==="packageName")return true;
            const actual=(saved as any)[key];
            if(typeof expected==="number")return Number(actual)===expected;
            if(typeof expected==="boolean")return Boolean(actual)===expected;
            return String(actual??"")===String(expected??"");
          });
        });
        if(refreshed.isError||unconfirmed.length){
          setPolicyMessageKind("error");
          setPolicyMessage("The policy update completed, but a fresh server read did not confirm every changed field and policy version."+(refreshed.isError?"":" Unconfirmed tiers: "+unconfirmed.map((patch:any)=>patch.packageName).join(", ")+".")+" Your edits remain on screen; check the values and try again.");
          return;
        }
        const skipped=skippedPolicyTiers.current;
        skippedPolicyTiers.current=[];
        draftDirty.current=skipped.length>0;
        // Saved tiers adopt the new server value; skipped (invalid) tiers keep
        // their previous baseline so their unsaved edits stay marked as changed.
        const skippedSet=new Set(skipped);
        setPolicyBaseline(policyRows.map(row=>skippedSet.has(row.packageName)?(policyBaseline.find(baselineRow=>baselineRow.packageName===row.packageName)??row):row));
        if(skipped.length){
          setPolicyMessageKind("error");
          setPolicyMessage("Trading policy saved and confirmed by a fresh server read for the tiers you changed. Skipped because their settings are invalid: "+skipped.join(", ")+". Fix and save them separately. Existing customer and trade snapshots were preserved.");
          setPolicyReason("");
          return;
        }
        setPolicyMessageKind("success");
        setPolicyMessage("Trading policy saved and confirmed by a fresh server read. The saved policy version has advanced; existing customer and trade snapshots were preserved.");
        setPolicyReason("");
      }catch(error){
        setPolicyMessageKind("error");
        setPolicyMessage("Policy save read-back failed: "+(error instanceof Error?error.message:"Unknown verification error")+". Your edits remain on screen.");
      }
    },
    onError:error=>{setPolicyMessageKind("error");setPolicyMessage(error.message)},
  });
  const [policyRows,setPolicyRows]=useState<TradingDeliveryPolicyRow[]>([]);
  const [policyBaseline,setPolicyBaseline]=useState<TradingDeliveryPolicyRow[]>([]);
  const [policyMessage,setPolicyMessage]=useState("");
  const [policyMessageKind,setPolicyMessageKind]=useState<"success"|"error">("success");
  const [policyReason,setPolicyReason]=useState("");
  useEffect(()=>{draftDirty.current=buildChangedPolicyPatches(policyBaseline,policyRows,TRADING_TIER_POLICY_PATCH_KEYS).length>0},[policyBaseline,policyRows]);useEffect(()=>{if(policies.data&&!draftDirty.current){const rows=policies.data.map(x=>({...x,packageName:x.packageName,enabled:x.enabled===true,automaticDelivery:x.automaticDelivery===true,automaticTradingEnabled:x.automaticTradingEnabled===true,badgeLabel:x.badgeLabel??"",badgeStyle:(["neutral","blue","purple","gold","green"].includes(String(x.badgeStyle))?String(x.badgeStyle):"neutral") as TradingDeliveryPolicyRow["badgeStyle"],minimumPayoutRateBps:x.minimumPayoutRateBps??null,maximumPayoutRateBps:x.maximumPayoutRateBps??null,minimumTradeDurationSeconds:x.minimumTradeDurationSeconds??null,maximumTradeDurationSeconds:x.maximumTradeDurationSeconds??null,companyRotationEnabled:x.companyRotationEnabled===true,companyRotationCountryNames:x.companyRotationCountryNames??"",companyRotationRepeatPolicy:x.companyRotationRepeatPolicy,maxPopupsPerDay:x.maxPopupsPerDay,maxVisibleOffers:x.maxVisibleOffers,minimumTradeUnits:x.minimumTradeUnits,maximumTradeUnits:x.maximumTradeUnits,minHourlyTarget:x.minHourlyTarget,normalHourlyTarget:x.normalHourlyTarget,marketInfluenceBps:x.marketInfluenceBps,burstEnabled:x.burstEnabled,maxBurstSize:x.maxBurstSize,dailyPopupTarget:x.dailyPopupTarget,schedulingPeriod:x.schedulingPeriod,minIntervalSeconds:x.minIntervalSeconds,maxIntervalSeconds:x.maxIntervalSeconds,randomizationEnabled:x.randomizationEnabled,completionDisplaySeconds:x.completionDisplaySeconds,postCompletionIntervalSeconds:x.postCompletionIntervalSeconds,maxPendingDeliveries:x.maxPendingDeliveries,maxTradeAttemptsPerDay:x.maxTradeAttemptsPerDay,tradeRetryDelaySeconds:x.tradeRetryDelaySeconds,requirePreviousSettlement:x.requirePreviousSettlement,minSettlementDelaySeconds:x.minSettlementDelaySeconds,maxSettlementDelaySeconds:x.maxSettlementDelaySeconds,minimumRewardBps:x.minimumRewardBps,maxDailyRewardMinor:x.maxDailyRewardMinor,maxRewardPerTradeMinor:x.maxRewardPerTradeMinor}));setPolicyRows(rows);setPolicyBaseline(rows)}},[policies.data]);
  const updateRow=(index:number,key:Exclude<keyof TradingDeliveryPolicyRow,"packageName">,value:number|boolean|string|null)=>{
    draftDirty.current=true;
    setPolicyMessage("");
    setPolicyRows(rows=>rows.map((row,i)=>i===index?{...row,[key]:value}:row));
  };
  const policyRowValid=(row:TradingDeliveryPolicyRow)=>tradingPolicyRowValid(row);
  const policyRowErrors=(row:TradingDeliveryPolicyRow)=>tradingPolicyRowErrorMap(row);
  const onSave=()=>{
    if(policyReason.trim().length<5){setPolicyMessageKind("error");setPolicyMessage("Enter at least 5 characters explaining this policy change.");return;}
    if(!policyRows.length){setPolicyMessageKind("error");setPolicyMessage("No tier policies are loaded. Refresh before saving.");return;}
    const patches=buildChangedPolicyPatches(policyBaseline,policyRows,TRADING_TIER_POLICY_PATCH_KEYS);
    if(!patches.length){setPolicyMessageKind("error");setPolicyMessage("No policy changes to save.");return;}
    // Only tiers the administrator actually changed are validated, so a stale or
    // invalid value on an untouched tier can never block saving this tier. The
    // valid changed tiers save together; invalid ones are reported and skipped.
    const changedNames=new Set(patches.map(patch=>patch.packageName));
    const invalidTiers=policyRows.filter(row=>changedNames.has(row.packageName)&&!policyRowValid(row));
    const {savable,skipped}=selectSavablePolicyPatches(patches,invalidTiers.map(row=>row.packageName));
    if(!savable.length){
      setPolicyMessageKind("error");
      setPolicyMessage("Correct the invalid tier settings before saving. "+invalidTiers.map(row=>row.packageName+": "+validateTradingPolicyRow(row).map(item=>item.message).join(" ")).join(" "));
      return;
    }
    skippedPolicyTiers.current=skipped;
    setPolicyMessage("");
    updatePolicies.mutate({policies:savable,reason:policyReason.trim()});
  };
  const title=focus==="all"?"Per-tier Settings":focus==="policy"?"Per-tier Offer Rules & Capital Limits":focus==="quotas"?"Per-tier Delivery Counting Window":focus==="delivery"?"Per-tier Delivery Schedule":focus==="retries"?"Retries & Carry-Forward":focus==="display"?"Post-completion Display Delay":focus==="rotation"?"Per-tier Company Rotation Rules":"Trading policy settings";
  const description=focus==="all"?"Edit every per-tier policy section in one place: offer rules and capital limits, delivery counting window, delivery schedule, retries and settlement safeguards, company rotation rules and completion display. The daily number of pop-ups is set only by the package Daily opportunity entitlement in Tiers & Eligibility; nothing here can reduce it.":focus==="policy"?"Configure per-tier offer eligibility bounds and required capital. Delivery ON/OFF switches are managed only in Package Configuration. Tier name, threshold, duration and daily opportunity entitlement are maintained only in Tiers & Eligibility.":focus==="quotas"?"Set the per-tier delivery counting window. The daily pop-up count itself is the package Daily opportunity entitlement saved under Tiers & Eligibility; nothing here can reduce it.":focus==="delivery"?"Set per-tier minimum and maximum intervals between eligible customer pop-ups; global default timing is managed under Global Trade Timing & Settlement.":focus==="retries"?"Set per-tier bounded retry limits and settlement safeguards.":focus==="display"?"Set per-tier opportunity and completion-card display overrides; global display defaults are managed under Global Trade Timing & Settlement.":focus==="rotation"?"Set per-tier approved-company filters and repeat-avoidance rules for customer pop-ups.":"Administrator-managed Trading policy. Changes apply to future eligibility and delivery decisions; active trade snapshots are preserved.";
  return <div className="arb-page portal-page"><div className="portal-page-top"><div><div className="eyebrow">Authoritative Trading policy editor</div><h1>{title}</h1><p>{description}</p></div></div>
    {policies.isError&&<div className="auth-error" role="alert">Trading policy could not be loaded. {policies.error.message}</div>}
    <Suspense fallback={<div className="settings-card">Loading saved Trading policy controls…</div>}>
      <TradingDeliveryPolicyEditor policyRows={policyRows} policyMessage={policyMessage} policyMessageKind={policyMessageKind} policyReason={policyReason} onPolicyReasonChange={setPolicyReason} isLoading={policies.isLoading} isSaving={updatePolicies.isPending} updateRow={updateRow} policyRowValid={policyRowValid} policyRowErrors={policyRowErrors} onSave={onSave} focus={focus}/>
    </Suspense>
  </div>;
}
function AdminPackageConfiguration() {
  return <div className="arb-page portal-page">
    <div className="portal-page-top"><div><div className="eyebrow">Trade Settings · single configuration owner</div><h1>Package Configuration</h1><p>Configure global eligibility and popup-delivery masters once. Per-tier terms remain in Package Settings. Enabling a tier activates delivery and automatic financial execution for qualifying customers.</p></div></div>
    <AdminGlobalTradeControls />
    <AdminWalletFundingPriority />
    <AdminTradeAllocationControl />
  </div>;
}

function AdminPackages({focus}:{focus?:"tiers"|"policy"|"quotas"|"retries"|"display"|"delivery"|"rotation"|"all"}={}) {
  return <div className="arb-page portal-page">
    {(!focus||focus==="tiers")&&<AdminTradingPackageCatalogue/>}
    {focus!=="tiers"&&<AdminTradingPolicySettings focus={focus}/>}
  </div>;
}
function AdminSignupFeatures(){ const [features,setFeatures]=useState<Record<string,boolean>>({emailVerification:true,twofa:true,deviceAlerts:true,passwordPolicy:true,duplicateDetection:true,riskScoring:true,referrals:false,termsConsent:true,ageGate:true,welcomeEmail:true}); const items=[["emailVerification","Email verification","Require verified email before portal access"],["twofa","2FA at first login","Prompt new customers to enroll"],["deviceAlerts","New-device alerts","Notify customer and admin of new sessions"],["passwordPolicy","Strong password policy","Require 12+ characters and complexity"],["duplicateDetection","Duplicate account detection","Match email, phone and identity signals"],["riskScoring","Signup risk scoring","Route high-risk signups to review"],["referrals","Referral attribution","Track source and campaign on signup"],["termsConsent","Terms and risk consent","Capture versioned consent evidence"],["ageGate","Age eligibility gate","Require customer age confirmation"],["welcomeEmail","Welcome notification","Send onboarding status notification"]]; return <div className="admin-control-card signup-features-card arb-page"><div className="eyebrow">Additional controls</div><h2>Signup and login feature gates</h2><p>Ten admin-controlled safeguards linked to customer onboarding.</p><div className="signup-feature-grid">{items.map(([key,label,text])=><div className="signup-feature-row" key={key}><div><strong>{label}</strong><span>{text}</span></div><button className={`toggle-switch ${features[key]?'on':''}`} onClick={()=>setFeatures({...features,[key]:!features[key]})}>{features[key]?<ToggleRight size={26}/>:<ToggleLeft size={26}/>}</button></div>)}</div></div>}

function AdminSignupPolicies({countryRules,setCountryRules,autoCredit,setAutoCredit}:{countryRules:Record<string,SignupRule>;setCountryRules:(x:Record<string,SignupRule>)=>void;autoCredit:number;setAutoCredit:(x:number)=>void}){ const [query,setQuery]=useState(""); const filtered=countryNames.filter(c=>c.name.toLowerCase().includes(query.toLowerCase())||c.code.toLowerCase().includes(query.toLowerCase())); const setRule=(code:string,rule:SignupRule)=>setCountryRules({...countryRules,[code]:rule}); return <div className="arb-page portal-page"><div className="portal-page-top"><div><div className="eyebrow">Registration governance</div><h1>Signup policy</h1><p>Control who can access the customer portal, which countries need manual review and how new accounts are credited.</p></div><span className="admin-live-chip"><span className="pulse"/> Linked to customer signup</span></div><div className="signup-policy-top"><div className="admin-control-card auto-credit-card"><div className="eyebrow">New-account incentive</div><h2>Automatic signup credit</h2><p>Credit eligible new customer accounts after signup approval. This remains recorded until a live ledger is connected.</p><div className="credit-input"><span>$</span><input type="number" min="0" max="10000" value={autoCredit} onChange={e=>setAutoCredit(Number(e.target.value))}/><span>USD</span></div><div className="admin-policy-note"><Gift size={14}/> New approved accounts receive ${autoCredit.toFixed(2)} recorded starting credit.</div></div><div className="admin-control-card"><div className="eyebrow">Default access rule</div><h2>Portal access behaviour</h2><p>Country rules below override this default. Manual-review customers see a pending approval state after profile completion.</p><div className="default-rule-buttons"><button className="rule-button active">Automatic approval</button><button className="rule-button">Manual review</button><button className="rule-button">Block signup</button></div><div className="admin-policy-note"><ShieldCheck size={14}/> Customer profile completion and approval policy are linked.</div></div></div><div className="country-policy-card"><div className="country-policy-head"><div><div className="eyebrow">Global country matrix</div><h2>Every country and territory</h2><p>Toggle automatic approval, manual review or blocked signup for each jurisdiction.</p></div><div className="country-search"><Search size={14}/><input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Search country or code"/></div></div><div className="country-rule-summary"><span><i className="rule-dot automatic"/>Automatic {Object.values(countryRules).filter(x=>x==="automatic").length}</span><span><i className="rule-dot manual"/>Manual review {Object.values(countryRules).filter(x=>x==="manual").length}</span><span><i className="rule-dot blocked"/>Blocked {Object.values(countryRules).filter(x=>x==="blocked").length}</span><span>Configured {Object.keys(countryRules).length} / {countryNames.length}</span></div><div className="country-matrix">{filtered.map(c=><div className="country-row" key={c.code}><div className="country-name"><strong>{c.name}</strong><span>{c.code}</span></div><div className="country-rule-buttons">{(["automatic","manual","blocked"] as SignupRule[]).map(rule=><button key={rule} className={(countryRules[c.code]||"automatic")===rule?`selected ${rule}`:""} onClick={()=>setRule(c.code,rule)}>{rule==="automatic"?"Auto":rule==="manual"?"Review":"Block"}</button>)}</div></div>)}</div></div><AdminSignupFeatures/><div className="test-notice"><Globe2 size={15}/><span>Country policy is evaluated during signup, before funding access. In production, jurisdiction decisions must be reviewed against licensing, AML, sanctions and local consumer-protection requirements.</span></div></div>}

function AdminPolicies(){ const q=trpc.adminOperations.settings.useQuery(undefined,{refetchInterval:(query)=>visibilityAwareRefetchInterval(15000,query.state.fetchFailureCount)}); const save=trpc.adminOperations.updateSettings.useMutation({onSuccess:()=>{q.refetch();setMessage("Security defaults saved to the database.")},onError:e=>setMessage(e.message)}); const [policy,setPolicy]=useState<PolicyState>({kyc:true,withdrawals:true,twofa:true,facial:false}); const [message,setMessage]=useState(""); useEffect(()=>{if(q.data?.policy)setPolicy({...policy,...q.data.policy,withdrawals:true})},[q.data]); const items:Array<[keyof PolicyState,string,string,typeof ShieldCheck]>=[['kyc','KYC verification','Require a successful identity decision before funding or withdrawal',ShieldCheck],['withdrawals','Withdrawals','Every customer can submit a payout request at any time; withdrawals are never disabled',ArrowUpRight],['twofa','Two-factor authentication','Require an authenticator challenge for sensitive actions',KeyRound],['facial','Facial verification','Request a liveness check for selected customer groups',Users]]; return <div className="arb-page portal-page"><div className="portal-page-top"><div><div className="eyebrow">Security & compliance controls</div><h1>Policy gates</h1><p>Defaults are stored in the database and applied by the account provisioning workflow.</p></div><button className="primary-button" onClick={()=>save.mutate({policy})} disabled={save.isPending}><Check size={14}/> {save.isPending?"Saving…":"Save policy defaults"}</button></div>{message&&<div className="test-notice"><ShieldCheck size={14}/>{message}</div>}<div className="policy-grid-admin">{items.map(([key,title,text,Icon])=>{const fixed=key==='withdrawals';const on=fixed?true:policy[key];return <div className="policy-card-admin" key={key}><div className="policy-icon"><Icon size={18}/></div><div><h2>{title}</h2><p>{text}</p></div><button className={`toggle-switch ${on?'on':''}`} disabled={fixed} title={fixed?'Withdrawals are always enabled for every customer and cannot be disabled.':undefined} onClick={()=>{if(!fixed)setPolicy({...policy,[key]:!policy[key]})}}>{on?<ToggleRight size={30}/>:<ToggleLeft size={30}/>}</button><span className={on?'policy-enabled':'policy-disabled'}>{on?'Enabled':'Disabled'}</span></div>})}</div></div>; }
function AdminTradeAllocationControl(){
  const q=trpc.adminOperations.tradeAllocationControls.useQuery(undefined,{refetchInterval:(query)=>visibilityAwareRefetchInterval(10000,query.state.fetchFailureCount)});
  const save=trpc.adminOperations.updateTradeAllocationControls.useMutation();
  const [reason,setReason]=useState("");
  const [message,setMessage]=useState("");
  const [messageKind,setMessageKind]=useState<"success"|"error">("success");
  const paused=Boolean((q.data as any)?.allocationsPaused);
  const saveGate=async()=>{
    const next=!paused;
    const auditReason=reason.trim();
    if(auditReason.length<8){setMessageKind("error");setMessage("Enter at least 8 characters explaining this system-wide safety change.");return;}
    try{
      await save.mutateAsync({allocationsPaused:next,reason:auditReason});
      const refreshed=await q.refetch();
      if(refreshed.isError||Boolean(refreshed.data?.allocationsPaused)!==next){
        setMessageKind("error");
        setMessage("The safety-gate save completed, but a fresh server read did not confirm the requested state. Verify the persisted status before retrying.");
        return;
      }
      setMessageKind("success");
      setMessage("System-wide allocation gate saved and verified from a fresh server read.");
      setReason("");
    }catch(error){
      setMessageKind("error");
      setMessage(error instanceof Error?error.message:"Allocation safety save failed; the persisted state could not be verified.");
    }
  };
  return <section className="admin-control-card" style={{marginBottom:24,padding:20}} aria-label="System-wide allocation safety gate">
    <div className="eyebrow">System-wide safety control</div><h2>New trading allocations</h2>
    <p>Pausing blocks new trade reservations and allocations across customers. It does not cancel, erase, or settle existing trades; settlement and reconciliation remain available.</p>
    {q.isLoading?<div className="empty-state">Loading allocation safety status…</div>:q.isError?<div className="admin-ops-empty error" role="alert">Allocation safety status could not be loaded. The control is unavailable until its status can be verified. <button className="secondary-button" type="button" onClick={()=>void q.refetch()} disabled={q.isFetching}><RefreshCw size={14}/>{q.isFetching?"Retrying…":"Retry loading status"}</button></div>:<>
      <div className="package-detail"><span>Current status</span><b>{paused?"PAUSED":"ACTIVE"}</b></div>
      <small>Last changed: {(q.data as any)?.updatedAt?new Date((q.data as any).updatedAt).toLocaleString():"No change recorded"} · Administrator ID: {(q.data as any)?.updatedBy??"—"}</small>
      {paused&&<div className="admin-policy-note"><ShieldAlert size={14}/><span>New allocations are blocked. Existing open trades are not changed. Reason: {(q.data as any)?.reason||"No reason recorded"}</span></div>}
      <label>Administrator reason / audit note (required, at least 8 characters)<textarea maxLength={500} rows={2} value={reason} onChange={e=>setReason(e.target.value)} placeholder="Required when pausing or resuming; explain the operational or safety reason."/></label>
      {message&&<div className={messageKind==="error"?"admin-ops-empty error":"test-notice"} role={messageKind==="error"?"alert":"status"} aria-live="polite">{message}</div>}
      <button className={paused?"secondary-button":"primary-button"} type="button" disabled={save.isPending||reason.trim().length<8} onClick={()=>void saveGate()}>{save.isPending?"Saving…":paused?"Resume new allocations":"Pause new allocations"}</button>
      <small>Every pause/resume is written to the administrator audit log. Resume only after the issue is reviewed.</small>
    </>}
  </section>;
}
function AdminWalletFundingPriority(){
  const q=trpc.adminOperations.walletFundingPriority.useQuery(undefined,{refetchInterval:(query)=>visibilityAwareRefetchInterval(30000,query.state.fetchFailureCount)});
  const save=trpc.adminOperations.updateWalletFundingPriority.useMutation();
  const data=q.data as any;
  const [orderText,setOrderText]=useState("");
  const [reason,setReason]=useState("");
  const [message,setMessage]=useState("");
  const [messageKind,setMessageKind]=useState<"success"|"error">("success");
  useEffect(()=>{setOrderText(Array.isArray(data?.order)?data.order.join(", "):"")},[data?.order,data?.status]);
  const parseOrder=()=>orderText.split(",").map((value:string)=>value.trim().toUpperCase()).filter(Boolean);
  const saveOrder=async(order:string[])=>{
    const auditReason=reason.trim();
    if(auditReason.length<5||auditReason.length>500){setMessageKind("error");setMessage("Enter a 5–500 character reason before saving the funding priority.");return;}
    if(!data||data.status==="malformed"){setMessageKind("error");setMessage("The saved funding priority is malformed and cannot be replaced from this screen. Repair the stored value first.");return;}
    setMessage("");
    try{
      await save.mutateAsync({order,reason:auditReason,expectedPolicyVersion:Number(data.policyVersion||0)});
      const refreshed=await q.refetch();
      const persisted=refreshed.data as any;
      if(refreshed.isError||!persisted||JSON.stringify(persisted.order||[])!==JSON.stringify(order)){
        setMessageKind("error");setMessage("The save completed, but a fresh database read did not confirm the new order. Verify the saved priority before retrying.");return;
      }
      setMessageKind("success");setMessage("Wallet funding priority saved and verified from a fresh database read.");setReason("");
    }catch(error){setMessageKind("error");setMessage(error instanceof Error?error.message:"Wallet funding priority save failed; the saved value could not be verified.");}
  };
  const effectiveOrder=Array.isArray(data?.order)&&data.order.length?data.order:(Array.isArray(data?.defaultOrder)?data.defaultOrder:["USD"]);
  return <section className="admin-control-card" style={{marginBottom:24,padding:20}} aria-label="Wallet funding priority">
    <div className="eyebrow">System-wide funding control</div><h2>Wallet funding priority</h2>
    <p>When a customer's target wallet is short, source wallets are converted in this order. Never configured means the default: USD first, then the other currencies alphabetically. Wallet row locks stay in a fixed currency order so funding never deadlocks; a malformed saved value blocks cross-wallet funding until it is repaired.</p>
    {q.isLoading?<div className="empty-state">Loading wallet funding priority…</div>:q.isError?<div className="admin-ops-empty error" role="alert">Wallet funding priority could not be loaded. The control is unavailable until its status can be verified. <button className="secondary-button" type="button" onClick={()=>void q.refetch()} disabled={q.isFetching}><RefreshCw size={14}/>{q.isFetching?"Retrying…":"Retry loading"}</button></div>:<>
      <div className="package-detail"><span>Current order</span><b>{effectiveOrder.join(" → ")}</b></div>
      <small>{data?.status==="configured"?"Configured order":"Default order (never configured)"} · Version {data?.policyVersion??0} · Last changed: {data?.updatedAt?new Date(data.updatedAt).toLocaleString():"No change recorded"} · Administrator ID: {data?.updatedBy??"—"}</small>
      {data?.status==="configured"&&data?.reason&&<div className="admin-policy-note"><ShieldCheck size={14}/><span>Reason: {data.reason}</span></div>}
      {data?.status==="malformed"&&<div className="admin-ops-empty error" role="alert">The saved funding priority is malformed{data?.detail?`: ${data.detail}`:""}. Cross-wallet funding is blocked until it is repaired; no debit will occur.</div>}
      <label>Funding order (comma-separated currency codes; leave blank to reset to the default USD-first order)<input value={orderText} onChange={e=>setOrderText(e.target.value)} placeholder="e.g. USD, EUR, GBP, BTC" aria-label="Wallet funding priority order"/></label>
      <label>Administrator reason / audit note (required, 5–500 characters)<textarea maxLength={500} rows={2} value={reason} onChange={e=>setReason(e.target.value)} placeholder="Explain why the funding priority is changing."/></label>
      {message&&<div className={messageKind==="error"?"admin-ops-empty error":"test-notice"} role={messageKind==="error"?"alert":"status"} aria-live="polite">{message}</div>}
      <div className="form-two">
        <button className="primary-button" type="button" disabled={save.isPending||reason.trim().length<5||data?.status==="malformed"} onClick={()=>void saveOrder(parseOrder())}>{save.isPending?"Saving…":"Save funding priority"}</button>
        <button className="secondary-button" type="button" disabled={save.isPending||reason.trim().length<5||data?.status==="malformed"} onClick={()=>void saveOrder([])}>Reset to default (USD first)</button>
      </div>
      <small>Every change is written to the administrator audit log with the previous order, the new order and a new policy version. Unknown currency codes are ordered after the listed ones, alphabetically.</small>
    </>}
  </section>;
}
function AdminApis(){ return <Suspense fallback={<div className="empty-records" role="status">Loading API keys…</div>}><AdminApiKeys/></Suspense>; }
function AdminBranding(){ const q=trpc.adminOperations.settings.useQuery(undefined,{refetchInterval:(query)=>visibilityAwareRefetchInterval(15000,query.state.fetchFailureCount)}); const save=trpc.adminOperations.updateSettings.useMutation({onSuccess:()=>{q.refetch();setSaved(true);applyBranding(draft)},onError:e=>setMessage(e.message)}); const [draft,setDraft]=useState<Branding>(()=>getBranding()); const [saved,setSaved]=useState(false); const [message,setMessage]=useState(""); useEffect(()=>{if(q.data?.branding)setDraft({...draft,...q.data.branding} as Branding)},[q.data]); const update=(key:keyof Branding,value:string)=>{setSaved(false);setDraft({...draft,[key]:value});}; return <div className="arb-page portal-page"><div className="portal-page-top"><div><div className="eyebrow">Database identity registry</div><h1>Branding & identity</h1><p>Platform identity is stored centrally and applied to all portal sessions.</p></div><Suspense fallback={null}><WiseBondButton variant="primary" status={save.isPending?"loading":saved?"success":"idle"} loadingLabel="Saving branding…" successLabel="Branding saved" onClick={()=>save.mutate({branding:draft as unknown as Record<string,string>})}><Check size={15}/> Save branding</WiseBondButton></Suspense></div>{message&&<div className="auth-error">{message}</div>}<div className="branding-layout"><div className="admin-control-card branding-form"><label>Platform name<input value={draft.platformName} onChange={e=>update("platformName",e.target.value)}/></label><label>Brand tagline<input value={draft.tagline} onChange={e=>update("tagline",e.target.value)}/></label><label>Browser title<input value={draft.browserTitle} onChange={e=>update("browserTitle",e.target.value)}/></label><label>Accent color<input type="color" value={draft.accentColor} onChange={e=>update("accentColor",e.target.value)}/></label></div><div className="admin-control-card branding-assets"><h2>Visual assets</h2>{([['logoUrl','Logo'],['faviconUrl','Favicon'],['shareImageUrl','Share image']] as const).map(([key,label])=><label key={key}>{label}<input value={draft[key]} onChange={e=>update(key,e.target.value)} placeholder="https://… or /asset.svg"/></label>)}</div></div></div>; }
function AdminAudit(){ const q=trpc.adminOperations.audit.useQuery(undefined,{refetchInterval:(query)=>visibilityAwareRefetchInterval(10000,query.state.fetchFailureCount)}); const rows=q.data||[]; return <div className="arb-page portal-page"><div className="portal-page-top"><div><div className="eyebrow">Immutable operations record</div><h1>Audit log</h1><p>Only persisted audit events are shown. Empty results mean no audit event has been recorded yet.</p></div><button className="portal-action" onClick={()=>q.refetch()}><RefreshCw size={15}/> Refresh audit</button></div><div className="admin-audit-list">{q.isLoading?<div className="empty-state">Loading persisted audit events…</div>:rows.map((x:any)=><div className="admin-audit-row" key={x.id}><div className="audit-time">{new Date(x.createdAt).toLocaleString()}</div><div className="audit-event"><ShieldCheck size={14}/><strong>{x.action}</strong><span>Actor {x.actorUserId??"system"} · {x.entityType} {x.entityId}{x.reason?` · ${x.reason}`:""}</span></div><span className="audit-verified">Persisted</span></div>)}{!q.isLoading&&!rows.length&&<div className="empty-state"><FileText size={20}/><strong>No audit events recorded.</strong><span>Changes will appear here when an auditable admin operation is committed.</span></div>}</div></div>; }
function AdminRoute() {
  const auth = trpc.auth.me.useQuery(undefined, { retry: 2, retryDelay: (attempt) => Math.min(1500 * 2 ** attempt, 5000), refetchInterval: (query) => (query.state.status === "error" ? 4000 : false) });
  if (auth.isLoading) return <div className="auth-shell arb-page"><div className="auth-card"><p>Loading administrator access…</p></div></div>;
  if (auth.isError && !auth.data) return <div className="auth-shell arb-page"><div className="auth-card"><p>Reconnecting to the operations console… you are still signed in.</p></div></div>;
  if (auth.data?.role !== "admin") return <AdminAuth onAuthenticated={() => void auth.refetch()} />;
  return <AdminPortal />;
}

function App() {
  // Press feedback is handled purely in CSS (`button:active`). The previous
  // per-pointerdown ripple built a DOM node and forced a synchronous
  // getBoundingClientRect on every tap, which made clicks feel laggy on the
  // blur-heavy customer surfaces.
  const pathname = typeof window !== "undefined" ? window.location.pathname : "/";
  if (pathname === "/") return <PortalGateway />;
  if (pathname.startsWith("/ops-console-7f3a")) return <AdminRoute />;
  return <CustomerPortal />;
}

export default App;
