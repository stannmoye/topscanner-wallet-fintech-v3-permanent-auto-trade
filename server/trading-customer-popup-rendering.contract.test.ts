import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { isFreshCustomerPopupCandidate, isServerActiveCustomerPopupSlotOwner } from "../client/src/customer-popup-eligibility";

const app = readFileSync(new URL("../client/src/App.tsx", import.meta.url), "utf8");
const popupVisibility = readFileSync(new URL("../client/src/popup-visibility-confirmation.ts", import.meta.url), "utf8");
const database = readFileSync(new URL("./db.ts", import.meta.url), "utf8");
const eligibility = readFileSync(new URL("../client/src/customer-popup-eligibility.ts", import.meta.url), "utf8");
const stylesheet = readFileSync(new URL("../client/src/trading-experience.css", import.meta.url), "utf8");
const stage2Browser = readFileSync(new URL("../scripts/stage2-browser-acceptance.cjs", import.meta.url), "utf8");
const start = app.indexOf("function CustomerOpportunityAlert(");
const end = app.indexOf("\nfunction CustomerDashboard(", start);
const component = app.slice(start, end);
const deliveryStart = database.indexOf("export async function listCustomerOpportunities(");
const deliveryEnd = database.indexOf("export async function claimAutoTradeCycleCustomers(", deliveryStart);
const delivery = database.slice(deliveryStart, deliveryEnd);

describe("customer opportunity popup retry and visibility gates", () => {
  it("does not mark an offer as seen before all display gates pass", () => {
    expect(start).toBeGreaterThanOrEqual(0);
    expect(end).toBeGreaterThan(start);
    const displayStart = component.indexOf("const display=()=>", component.indexOf("const showOffer=(offer:any)=>"));
    const displayEnd = component.indexOf("const locks=", displayStart);
    const displayBody = component.slice(displayStart, displayEnd);
    const gate = displayBody.indexOf("if(!isOfferCurrent(offer)||!canShow()||popupRef.current)");
    const markSeen = displayBody.indexOf("seen.current.add(offerId)");
    const commitPopup = displayBody.indexOf("setPopup(offer)");
    expect(gate).toBeGreaterThanOrEqual(0);
    expect(markSeen).toBeGreaterThan(gate);
    expect(commitPopup).toBeGreaterThan(markSeen);
  });

  it("keeps an in-flight display separate from the seen set until rendering succeeds", () => {
    const display = component.indexOf("const showOffer=(offer:any)=>");
    const consider = component.indexOf("const consider=(offer:any)=>", display);
    expect(display).toBeGreaterThanOrEqual(0);
    expect(consider).toBeGreaterThan(display);
    const displayBody = component.slice(display, consider);
    expect(displayBody).toContain("displaying.current.add(offerId)");
    expect(displayBody).toContain("displaying.current.delete(offerId)");
    expect(displayBody).toContain("displaying.current.has(offerId)");
    expect(displayBody).toContain("seen.current.add(offerId)");
    expect(displayBody).toContain("navigator");
    expect(displayBody).toContain("scheduleCollapse()");
  });

  it("retries eligible offers while the saved delivery policy is enabled", () => {
    expect(component).toContain("const canShow=()=>Boolean(delivery?.enabled&&policy)");
    expect(component).toContain("attemptNext(opportunityData?.offers||[])");
    // Item 38: one stable interval driven by refs (never rebuilt on each poll)
    // that pauses while the tab is hidden.
    expect(component).toContain("const id=window.setInterval(()=>{if(!isPollingDocumentVisible())return;attemptNextRef.current(opportunityOffersRef.current)},5000)");
    expect(component).toContain("attemptNextRef.current=attemptNext");
    expect(component).not.toContain("window.setInterval(()=>attemptNext(opportunityData?.offers||[]),5000)");
    expect(component).toContain("current.popupEligible===true");
    expect(component).toContain('String(offer.offerStatus||"").toLowerCase()==="open"');
  });

  it("does not rely on placeholder or pre-alert opportunities to render a real popup", () => {
    expect(component).toContain("isOfferOpen(offer)");
    expect(component).toContain("Boolean(delivery?.enabled&&policy)");
    expect(component).toContain("isOfferCurrent(offer)");
    expect(component).toContain("popupRef.current=offer");
    expect(component).toContain("current.popupEligible===true");
  });

  it("minimizes at the shared server expiry instead of using a separate display timer", () => {
    expect(component).toContain("timer.current=window.setTimeout(()=>{");
    expect(component).toContain("remainingOpportunityMilliseconds(popupRef.current?.closesAt,readServerNow(),0)");
    expect(component).not.toContain("configuredSeconds*1000");
    expect(database).toContain("const closesAt=new Date(rewardAt.getTime()+completionDisplaySeconds*1000)");
    expect(database).toContain("const displaySeconds=terms.tradeDurationSeconds+completionDisplaySeconds");
    // The mapped trade's completion instant is anchored to the pop-up's own
    // reward instant, so the pop-up always closes at or after trade completion.
    expect(database).toContain("const offerRewardAtMs=offer.rewardAt?new Date(offer.rewardAt).getTime():Number.NaN");
    expect(database).toContain("?Math.max(offerRewardAtMs,tradeStartedAt.getTime())");
    expect(database).toContain("const configuredPopupDisplaySeconds=configuredDurationSeconds+completionDisplaySeconds");
    expect(database).not.toContain("Math.max(86_400");
    expect(component).toContain("setMinimized(true)");
    expect(component).toContain('aria-label="Minimize opportunity alert"');
    expect(component).toContain('aria-label="Maximize opportunity alert"');
    expect(component).toContain('className="opportunity-popup-dock"');
    expect(component).not.toContain("timer.current=window.setTimeout(stop");
    expect(component).toContain('aria-label="Minimized opportunity alert"');
    expect(stylesheet).toContain(".customer-portal .opportunity-popup-dock");
    expect(stylesheet).toContain(".customer-portal .center-opportunity-toast .opportunity-popup-minimize");
  });

  it("shows an explicit insufficient-balance notice without implying allocation or execution", () => {
    expect(component).toContain("Missed — insufficient balance");
    expect(component).toContain("Entry Capital");
    expect(component).toContain("Available balance");
    expect(component).toContain("Shortfall");
    expect(component).toContain("balanceAvailableMinor");
    expect(component).toContain("const shortfallMinor=Number(popup.shortfallMinor)");
    expect(component).not.toContain("Math.max(0,requiredMinor-availableMinor)");
    // The notice ends at the shortfall figure and never restates the removed
    // "no funds were moved / does not execute a trade" sentence.
    expect(component).not.toContain("No funds were moved.");
    expect(component).not.toContain("It does not execute a trade, allocate capital, or change a wallet balance.");
    expect(component).not.toContain("AUTOMATED OPPORTUNITY");
    expect(component).not.toContain("Configured return rate:");
  });

  it("uses the server's current offer status and configured currency scale", () => {
    expect(delivery).toContain("offerStatus:row.offerStatus");
    expect(delivery).toContain("currencyScale:Number(currencyRows.find");
    expect(delivery).toContain("currencySymbol:String(currencyRows.find");
    expect(delivery).toContain('popupEligible:row.offerStatus==="open"');
    expect(delivery).toContain('["DELIVERED","NOTICED","OPENED"].includes(row.eventStatus)');
    expect(delivery).toContain('["queued","in_progress","retry_wait","delivered","received","rendered","failed"].includes(String(row.deliveryStatus))');
    expect(delivery).not.toContain('["delivered","received","rendered","failed"].includes(String(row.deliveryStatus))');
    expect(delivery).toContain("a refreshed customer portal can retry rendering and status recording");
    expect(delivery).toContain("const dispatches=await claimPopupDeliveryDispatches(userId)");
    expect(delivery).toContain("deliveryLeaseToken:dispatch.leaseToken");
    expect(component).toContain("runPopupDeliveryAcknowledgement({");
    expect(component).toContain('status:"received",leaseToken');
    expect(component).toContain('status:"rendered",leaseToken');
    expect(component).not.toContain('status:"failed",errorCode:"POPUP_RENDER_FAILED"');
    // Item 34: the acknowledgement retry is bounded, so there is no unbounded
    // "retry every 5s forever" timer in the component any more.
    expect(component).not.toContain("retryTimer=window.setTimeout(()=>void acknowledge(),5000)");
    expect(component).toContain("onGiveUp:({attempts,elapsedMs})=>{");
  });

  it("only acknowledges rendering after the popup has committed and never maps RPC errors to failure", () => {
    const displayStart = component.indexOf("const showOffer=(offer:any)=>");
    const displayEnd = component.indexOf("const consider=(offer:any)=>", displayStart);
    const displayBody = component.slice(displayStart, displayEnd);
    const acknowledgementEffect = component.indexOf("useEffect(()=>{\n    const eventId=Number(ackTarget?.eventId||0)");
    expect(displayBody).toContain("setPopup(offer)");
    expect(displayBody).not.toContain("deliveryStatus.mutateAsync");
    expect(acknowledgementEffect).toBeGreaterThanOrEqual(0);
    expect(component).toContain("received:()=>deliveryStatus.mutateAsync");
    expect(component).toContain("rendered:async()=>");
    expect(component).toContain("waitForPopupVisibility(popupSurfaceRef.current,isCurrent,visibilityAbort.signal)");
    expect(component).toContain('if(visible&&isCurrent())await deliveryStatus.mutateAsync({eventId,status:"rendered",leaseToken})');
    expect(component).toContain("Ambiguous network errors retry idempotently and never become FAILED.");
    expect(component).toContain("ref={popupSurfaceRef}");
    expect(popupVisibility).toContain('document.visibilityState !== "visible"');
    expect(popupVisibility).toContain('style.display === "none"');
    expect(popupVisibility).toContain("rect.bottom > 0 && rect.right > 0");
    expect(popupVisibility).toContain("window.requestAnimationFrame(() => window.requestAnimationFrame");
    expect(component).toContain("visibilityAbort.abort()");
    expect(component).not.toContain('status:"failed"');
  });

  it("uses a claimed dispatch with a valid lease in the real-browser acknowledgement fixture", () => {
    const fixtureStart = stage2Browser.indexOf("const offer = {", stage2Browser.indexOf("async function runCustomerOpportunityPopupInteractionCheck"));
    const fixtureEnd = stage2Browser.indexOf("\n  };", fixtureStart);
    const fixture = stage2Browser.slice(fixtureStart, fixtureEnd);
    expect(fixture).toContain('deliveryStatus: "in_progress"');
    expect(fixture).toMatch(/deliveryLeaseToken: "[0-9a-f-]{36}"/);
    expect(fixture).not.toContain('deliveryStatus: "delivered"');
  });

  it("uses the server clock and persisted offer expiry for a live opportunity countdown", () => {
    expect(database).toContain("serverTime:new Date().toISOString()");
    expect(database).toContain("const responseNow=new Date();");
    expect(database).toContain("serverTime:responseNow.toISOString()");
    expect(database).toContain('expiryStatus:row.closesAt?');
    // The countdown is anchored to the server-issued time plus monotonic elapsed
    // time (performance.now()); it never derives "now" from the local clock.
    expect(component).toContain("createServerClockAnchor(opportunityData?.serverTime");
    expect(component).toContain("serverNowMilliseconds(serverClockAnchorRef.current");
    expect(component).not.toContain("serverClockOffsetMs");
    expect(component).toContain("popup.expiryStatus");
    expect(component).toContain("Trade expires in");
    expect(component).toContain("Countdown follows the market expiry time. Settlement is paid only upon successful trade completion.");
    expect(component).toContain("<dt>Trade Expiry</dt>");
    expect(component).toContain("{expiryLabel}");
    expect(component).toContain("{expiryCountdown}");
    expect(component).toContain("<dt>Trade Reference</dt>");
    expect(component).not.toContain("Trade closes in");
  });

  it("refreshes the visible popup with server-confirmed expiry and company status", () => {
    expect(component).toContain('const refreshedFields=["expiryStatus","popupEligible","companyDisplayName","companyLogoUrl","deliveryStatus","popupStage","tradeId","publicTradeId","creditAmountMinor","netProfitMinor","amountMinor"]');
    expect(component).toContain("current[key]!==popup[key]");
    expect(component).toContain("readServerNow()");
  });

  it("keeps the pop-up alive across the whole debit-credit cycle and shows the strict order", () => {
    // The pop-up is rebuilt by the server from the live trade row, so it stays
    // visible after refresh, hard refresh, logout and login while the trade is
    // on and only closes at the end of the trade.
    expect(delivery).toContain("const activeTradePopupRows=await db.select(");
    expect(delivery).toContain('popupStage:credited?"credited":"debited"');
    expect(delivery).toContain("or(isNull(tradePositions.walletUpdatedAt),gte(tradePositions.walletUpdatedAt,creditedPopupCutoff))");
    expect(delivery).toContain("enrichedOffers=[...enrichedOffers.filter((offer:any)=>!overriddenPopupOfferIds.has(Number(offer.id))),...activeTradeOffers]");
    expect(delivery).toContain('popupStage:"offered"');
    // Strict order shown on the pop-up: offered (before debit) -> debited ->
    // credited (before it closes at the end of the trade).
    expect(component).toContain('const popupStage=String(popup.popupStage||"").trim().toLowerCase()');
    expect(component).toContain('const debitPosted=popupStage==="debited"||popupStage==="credited"');
    expect(component).toContain('const creditPosted=popupStage==="credited"');
    expect(component).toContain('className="reference-popup-lifecycle" role="status" aria-live="polite"');
    expect(component).toContain("Amount locked");
    expect(component).toContain("Amount credited");
    // Minimising keeps the notice on screen (in a compact dock) and maximising
    // returns it to the full card without changing the trade timing.
    expect(component).toContain('className="opportunity-popup-dock" role="region" aria-label="Minimized opportunity alert"');
    expect(component).toContain('onClick={()=>{setMinimized(false);setCollapsed(false);}}');
  });

  it("does not generate a new opportunity until the previous one is paid and credited back", () => {
    expect(delivery).toContain("const outstandingTradeCount=await countOutstandingTrades(userId)");
    expect(delivery).toContain(':outstandingTradeCount>0?"PREVIOUS_TRADE_AWAITING_SETTLEMENT"');
  });

  it("treats a trade-backed pop-up as live even though its event already left the delivered feed", () => {
    const tradeBacked = {
      popupEligible: true,
      offerStatus: "open",
      expiryStatus: "active",
      popupStage: "debited",
      eventStatus: "TRADED",
      deliveryStatus: "rendered",
      closesAt: new Date(Date.now() + 60_000).toISOString(),
    };
    expect(isFreshCustomerPopupCandidate(tradeBacked)).toBe(true);
    expect(isServerActiveCustomerPopupSlotOwner(tradeBacked)).toBe(true);
    // A credited trade keeps the same durability for its credit display window.
    expect(isFreshCustomerPopupCandidate({ ...tradeBacked, popupStage: "credited" })).toBe(true);
    expect(isServerActiveCustomerPopupSlotOwner({ ...tradeBacked, popupStage: "credited" })).toBe(true);
    // A plain (non trade-backed) TRADED event is still terminal.
    expect(isFreshCustomerPopupCandidate({ ...tradeBacked, popupStage: undefined })).toBe(false);
    expect(isServerActiveCustomerPopupSlotOwner({ ...tradeBacked, popupStage: undefined })).toBe(false);
  });

  it("renders a live-synced, timestamped execution timeline and a settlement pre-alert from real server data", () => {
    // Live-sync header: real server time + how long ago the feed synced + the
    // current lifecycle stage.
    expect(component).toContain("const asOfLabel=Number.isFinite(asOfTimeMs)?new Date(asOfTimeMs).toISOString().slice(11,19):null");
    expect(component).toContain("synced ${dataAgeSeconds}s ago");
    expect(component).toContain('className="reference-popup-sync" role="status" aria-live="polite"');
    // Execution timeline built from persisted trade timestamps (delivered/debited/
    // settlement/credited); it is re-derived on every poll so it survives refresh.
    expect(component).toContain("const executionTimeline=[");
    expect(component).toContain('{key:"delivered",label:"Opportunity delivered"');
    expect(component).toContain('{key:"debited",label:"Amount locked"');
    expect(component).toContain('{key:"credited",label:"Amount credited"');
    expect(component).toContain('className="reference-popup-steps reference-popup-steps--exec" role="list" aria-label="Execution timeline"');
    expect(component).toContain("formatEventTime(step.at)");
    // Settlement pre-alert fires inside the final 30 seconds before credit.
    expect(component).toContain("const settlementImminent=debitPosted&&!creditPosted&&secondsToSettlement!==null&&secondsToSettlement>0&&secondsToSettlement<=30");
    expect(component).toContain('className="reference-popup-settlement-alert"');
    expect(component).toContain("Settlement window opening in");
    // The timeline stays visible on phones and honours reduced motion.
    expect(stylesheet).toContain(".customer-portal .reference-popup-steps--exec { display:flex; }");
    expect(stylesheet).toContain(".customer-portal .reference-popup-sync");
    // The dashboard surfaces the strict-order generation gate from the feed.
    expect(app).toContain("customer-next-opportunity");
    expect(app).toContain("The next opportunity is generated only after it is paid and credited back.");
    expect(delivery).toContain("outstandingTrades:outstandingTradeCount");
  });

  it("renders the money-movement receipt, wallet funding plan, FX evidence, wallet lock and configured-return accrual from real data", () => {
    // Server exposes these durable trade values on the trade-backed pop-up: an
    // itemised receipt rebuilt from balance_ledger rows linked to the trade.
    expect(database).toContain("function describeMoneyMovementEntry(entryType:string)");
    expect(database).toContain('trade_reservation:"Capital debited · reserved for trade"');
    expect(database).toContain("walletFundingPlanJson:tradePositions.walletFundingPlanJson,transactionReference:tradePositions.transactionReference,settlementReference:tradePositions.settlementReference");
    expect(delivery).toContain("const moneyMovement=(ledgerByTradeId.get(Number(row.tradeId))||[]).map(entry=>({");
    expect(delivery).toContain("from(balanceLedger).where(and(eq(balanceLedger.userId,userId),");
    expect(delivery).toContain("moneyMovement,fundingPlan,fxEvidence,");
    expect(delivery).toContain("walletLock:{currency:currencyUpper,lockedMinor:credited?0:principalMinor,locked:!credited}");
    // The client renders each movement from the persisted ledger rows.
    expect(component).toContain('className="reference-popup-receipt" role="list" aria-label="Money movement receipt"');
    expect(component).toContain("const moneyMovement=Array.isArray(popup.moneyMovement)");
    expect(component).toContain('className="reference-popup-funding" role="list" aria-label="Wallet-by-wallet funding"');
    expect(component).toContain('className="reference-popup-fx" role="list" aria-label="FX evidence"');
    expect(component).toContain('className={"reference-popup-wallet-lock"+(walletLocked?" is-locked":"")}');
    expect(component).toContain('className="reference-popup-accrual" role="status" aria-live="polite"');
    // The accrual ring interpolates only the configured (contractual) return
    // between the persisted debit and credit instants.
    expect(component).toContain("const accrualProgress=(()=>{if(accrualStartMs===null||settlementAtMs===null||settlementAtMs<=accrualStartMs)return creditPosted?1:0;");
    expect(component).toContain("% of the contractual return elapsed · credited only after recorded settlement.");
    expect(stylesheet).toContain(".customer-portal .reference-popup-receipt {");
    expect(stylesheet).toContain(".customer-portal .reference-popup-accrual__value");
    expect(stylesheet).toContain(".customer-portal .reference-popup-wallet-lock.is-locked");
  });

  it("shows live connection state while retaining the last known informational popup", () => {
    expect(app).toContain('connectionStatus={opportunityMeta.isError?"offline":opportunityMeta.isFetching&&!opportunityMeta.data?"updating":"connected"}');
    expect(app).toContain('opportunityMeta.isFetching&&!opportunityMeta.data');
    expect(component).toContain('connectionStatus:"connected"|"updating"|"offline"');
    expect(component).toContain('className={"opportunity-popup-connection opportunity-popup-connection--"+connectionStatus}');
    expect(component).toContain("Connection interrupted");
    expect(component).toContain("Refreshing status");
    expect(component).toContain("Trade Market Connected");
    expect(stylesheet).toContain(".opportunity-popup-connection--offline");
    expect(stylesheet).toContain(".opportunity-popup-connection--updating");
  });

  it("provides keyboard-operable, read-only expandable opportunity details", () => {
    expect(component).toContain('className="opportunity-popup-details__toggle"');
    expect(component).toContain("aria-expanded={detailsExpanded}");
    expect(component).toContain("setDetailsExpanded(value=>!value)");
    expect(component).toContain("Trade Reference");
    expect(component).toContain("Strategy Package");
    expect(component).toContain("Trade Expiry");
    expect(component).toContain("Market Status");
    expect(component).toContain("<dl");
    expect(stylesheet).toContain(".opportunity-popup-details__toggle:focus-visible");
    expect(stylesheet).toContain("@media (max-width: 520px)");
    // The shortfall notice ends at the shortfall figure; the removed
    // "does not execute a trade" sentence is no longer rendered anywhere.
    expect(component).not.toContain("It does not execute a trade, allocate capital, or change a wallet balance.");
  });

  it("keeps the expiry countdown informational and respects reduced-motion styling", () => {
    expect(component).toContain('className="opportunity-expiry-panel"');
    expect(component).toContain("Expiry time reached · confirming status");
    expect(stylesheet).toContain("@keyframes opportunityPopupEnter");
    expect(stylesheet).toContain("@keyframes opportunityPopupShimmer");
    expect(stylesheet).toContain("@media (prefers-reduced-motion: reduce)");
    // The duplicate circular countdown ring was removed; the single flip-clock
    // digit countdown remains the only countdown shown in the pop-up.
    expect(component).not.toContain("opportunity-expiry-ring");
    expect(stylesheet).toContain(".customer-portal .opportunity-expiry-colon");
    expect(stylesheet).not.toContain(".customer-portal .opportunity-expiry-ring__value");
  });

  it("holds the browser tab lock until the opportunity alert is dismissed or withdrawn", () => {
    expect(component).toContain("ifAvailable:true");
    expect(component).toContain("await hold");
    expect(component).toContain("releaseDisplayLock.current=release");
    expect(component).toContain("releaseDisplayLock.current()");
    expect(component).toContain("releaseDisplayLock.current=null");
  });

  it("releases a server-expired popup slot and retries the next eligible offer", () => {
    expect(component).toContain("isServerActiveCustomerPopupSlotOwner(current)");
    expect(component).toContain("attemptNext(opportunityData.offers)");
    const predicateStart = eligibility.indexOf("export function isServerActiveCustomerPopupSlotOwner(");
    const predicateEnd = eligibility.indexOf("\n}", predicateStart);
    const predicate = eligibility.slice(predicateStart, predicateEnd);
    expect(predicate).toContain('current.expiryStatus ?? ""');
    expect(predicate).not.toContain("closesAt");
  });

  it("keeps the slot until the server confirms expiry, not merely when the browser countdown reaches zero", () => {
    expect(isServerActiveCustomerPopupSlotOwner({
      offerStatus: "open",
      expiryStatus: "active",
      eventStatus: "NOTICED",
      deliveryStatus: "rendered",
      closesAt: "2000-01-01T00:00:00.000Z",
    })).toBe(true);
  });

  it("uses the server-synchronized clock for popup candidacy when the browser clock is ahead", () => {
    const serverNow = 1_800_000_000_000;
    const clientNow = serverNow + 10 * 60_000;
    const offer = {
      popupEligible: true,
      eventStatus: "DELIVERED",
      deliveryStatus: "delivered",
      offerStatus: "open",
      closesAt: new Date(serverNow + 5 * 60_000).toISOString(),
    };

    expect(isFreshCustomerPopupCandidate(offer, clientNow)).toBe(false);
    expect(isFreshCustomerPopupCandidate(offer, serverNow)).toBe(true);
    expect(component).toContain("const isFreshOffer=(offer:any)=>isFreshCustomerPopupCandidate(offer,readServerNow())");
    expect(component.match(/isFreshOffer\(offer\)/g)).toHaveLength(2);
  });

  it("releases a still-open slot after the server confirms the offer expired", () => {
    expect(isServerActiveCustomerPopupSlotOwner({
      offerStatus: "open",
      expiryStatus: "expired",
      popupEligible: false,
      eventStatus: "DELIVERED",
      deliveryStatus: "rendered",
      closesAt: "2000-01-01T00:00:00.000Z",
    })).toBe(false);
  });

  it("releases the local popup slot at saved closesAt and immediately retries the next offer", () => {
    expect(component).toContain("const expired=useRef<Set<number>>(new Set())");
    expect(component).toContain("const scheduledOfferId=Number(popupRef.current?.id||0)");
    expect(component).toContain("expired.current.add(scheduledOfferId)");
    expect(component).toContain("pending.current.delete(scheduledOfferId)");
    expect(component).toContain("seen.current.add(scheduledOfferId)");
    expect(component).toContain("stop();\n      void refreshOpportunityFeed().catch(()=>{});\n      attemptNext(opportunityData?.offers||[])");
    expect(component).toContain("!expired.current.has(Number(offer.id))");
  });

  it("keeps expiry callbacks from dismissing a replacement popup", () => {
    expect(component).toContain("if(!popupRef.current||Number(popupRef.current.id)!==scheduledOfferId)return");
    expect(component).toContain("if(!popupRef.current||Number(popupRef.current.id)!==Number(popup.id))return");
  });

  it("keeps manual minimization reversible without cancelling saved expiry", () => {
    expect(component).toContain('onClick={()=>{setMinimized(false);setCollapsed(false);}}');
    expect(component).toContain('onClick={()=>{stopConfiguredSound();setMinimized(true);setCollapsed(false);}}');
    expect(component).not.toContain('stopConfiguredSound();if(timer.current!==null)window.clearTimeout(timer.current);timer.current=null;setMinimized(true)');
  });

  it("releases missing, terminal, or expired delivery owners", () => {
    expect(isServerActiveCustomerPopupSlotOwner(undefined)).toBe(false);
    expect(isServerActiveCustomerPopupSlotOwner({
      offerStatus: "closed",
      expiryStatus: "active",
    })).toBe(false);
    expect(isServerActiveCustomerPopupSlotOwner({
      offerStatus: "open",
      expiryStatus: "active",
      eventStatus: "WITHDRAWN",
      deliveryStatus: "rendered",
    })).toBe(false);
    expect(isServerActiveCustomerPopupSlotOwner({
      offerStatus: "open",
      expiryStatus: "active",
      deliveryStatus: "expired",
    })).toBe(false);
  });

  it("does not poll trade history from the alert and labels the automatic allocation accurately", () => {
    expect(component).not.toContain("trpc.customer.trades.useQuery");
    expect(component).toContain("popup.automaticTrade||popup.tradeId");
    expect(component).toContain("Trade executing.");
    expect(component).toContain("Funds are credited only after server-confirmed settlement.");
    expect(component).not.toContain("It does not execute a trade, allocate capital, or change a wallet balance.");
  });
});
