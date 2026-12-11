# Automatic Trade Lifecycle (Debit → Trade → Credit)

## Product behaviour

Once a popup opportunity arrives and the customer has **sufficient combined spendable balance across all wallets**:

1. **No customer action is required** — no click, no confirm button.
2. The server automatically **debits / locks** the required capital from available balance into the trade.
3. The live UI shows **Capital locked into trade from available balance** with principal amount, expected profit, and a progress bar.
4. When the trade reaches settlement, the server automatically **credits principal + the configured return fixed at allocation** back to the same wallet currency. No market price or external API is consulted, so there is no loss outcome.
5. The UI and notifications show **Principal and profit credited to wallet** with the breakdown.

If balance is insufficient, the popup states that clearly and no capital is moved.

## Mathematics module

`server/modules/automatic-trade-lifecycle-math.ts`

- `calculateAutomaticTradeDebit` — capital to lock + expected profit/credit totals
- `calculateAutomaticTradeCredit` — principal + profit (prefers realized net when available)
- `calculateAutomaticTradeCycle` — full cycle helper
- `automaticTradeStageLabel` — human labels for lifecycle stages

Stages: `evaluating_balance` → `capital_locking` → `capital_locked` → `trade_live` → `settlement_processing` → `principal_and_profit_credited` → `completed`

## Deterministic, no-loss settlement and catch-up

For automatic pop-up trades the settlement step (`processAutomaticMarketSettlements` in `server/db.ts`) settles **only from the snapshot stored at allocation** (`expectedRewardMinor`, with `configuredProfitRateBps` as a fallback). It does not read a market snapshot or call an external API, so:

- the outcome can never be a loss for these trades;
- a network outage cannot change the result;
- the credit is identical whether settlement runs on time or late — the due time still comes from the admin timing settings (`settlementReviewAt` / `creditAt`).

`calculateAutomaticTradeCredit` reports the real wallet credit: a supplied realized value is reported as-is, so the lifecycle `totalCreditedMinor` always equals the amount actually credited (the old clamp to zero was removed in item 19).

Overdue, uncredited trades are recovered exactly once by:

- **startup catch-up** — `catchUpDueAutomaticSettlements` runs the reconciliation → settlement → credit chain once at boot (`server/_core/index.ts`);
- **periodic sweep** — the same chain runs on the 30-second trade cycle.

Exactly-once is guaranteed by the existing per-trade row lock (`SELECT … FOR UPDATE`), the unique `trade_settlement_reference_claims` insert (duplicate key ⇒ skipped) and the `walletUpdatedAt IS NULL` conditional terminal transition, so a repeated run, a restart or duplicate workers cannot double-credit.

## Integration points

- **`createTrade` (server/db.ts)**  
  On every successful automatic allocation, computes debit side and returns  
  `debitTransitionText`, `expectedProfitMinor`, `expectedCreditMinor`, `lifecycleStage`.

- **Settlement credit posting (server/db.ts)**  
  Computes credit side and returns  
  `creditTransitionText`, `totalCreditedMinor`, `lifecycleStage`.

- **Notifications**  
  Allocation notices: capital locked language.  
  Settlement notices: principal and profit credited language.

- **Client `CustomerTradeProgress`**  
  Live: LOCKED / LIVE with capital locked text, principal, expected profit, progress, “fully automatic · no action required”.  
  Complete: CREDITED with full P&L breakdown.

- **Client opportunity popup**  
  Qualifying: shows “Fully automatic. Capital is locked… no action required.”  
  Execute button replaced with disabled “Capital locking automatically”.  
  Insufficient: clear shortfall message, no capital moved.

## Existing platform guarantees preserved

- Multi-wallet + FX funding plan (`planCrossWalletFunding`)
- Integer minor-unit ledger
- Idempotent allocation and settlement
- Delivery quotas, package policies and quiet hours
- Auditable lifecycle events and settlement evidence path

## Simplified allocation and amount sampling (revision)

The conflicting per-tier allocation caps (tier active-investment, concurrent active trades,
daily successful trades, daily reward ceiling) and the per-tier previous-settlement
prerequisite no longer block a pop-up. Delivery debits and settlement credits for every
pop-up the customer receives, for as long as the customer's combined spendable balance
covers the required capital; only the daily opportunity entitlement still limits
generation. The capital for each pop-up is a fresh CSPRNG sample inside the
admin-configured capital range, then rounded up to a tidy step (e.g. nearest 10/50/100) so
pop-ups read as clean amounts such as 1,200 or 2,500 rather than a repeated constant. See
`server/modules/package-trade-allocation.ts` (`chooseSecureTradeAmount` /
`chooseRoundingStep`).

## Durable pop-up and the strict offered → debited → credited order (revision 3)

Owner-approved revision 3 (see §0A of `docs/TRADING_SYSTEM_SPECIFICATION.md`):

- **The pop-up always shows and remains showing for as long as the trade is on.** The
  customer alert is rebuilt on every server response from the durable `trade_positions`
  row (tagged `popupStage: "debited"` or `"credited"`), so it survives a normal refresh, a
  hard refresh, sign-out/sign-in, scrolling and a brand-new tab/session, and it only leaves
  the screen when the trade completes and its short credit-display window has closed.
- **Minimise/maximise are presentation-only.** Minimising keeps the notice on screen as a
  compact dock that keeps showing the current stage and countdown; maximising restores the
  full card. Neither changes the countdown, hold, debit or settlement.
- **Strict order is shown on the pop-up itself, before it closes at the end of the trade.**
  An opportunity is shown as *offered* **even before any amount is debited**, then shows an
  explicit **Amount debited** sign once the amount has left the wallet, then an explicit
  **Amount credited** sign once principal plus the configured return has been posted.
- **No new opportunity is generated until the previous one has been paid and credited
  back.** While a trade is still on (confirmed, not yet settled/credited) the generation
  gate reports `PREVIOUS_TRADE_AWAITING_SETTLEMENT`. This is a *generation* gate only: it
  does not re-introduce the removed per-tier allocation caps or the removed
  block-until-settled delivery pause, and it does not delay the current pop-up, settlement
  review, credit posting or reconciliation.

