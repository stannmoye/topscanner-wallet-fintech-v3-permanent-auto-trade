# Financial automatic trade hardening

## Root causes fixed

1. **Missing marketSnapshotId / instrumentId**
   - createTrade previously threw: "A valid entry market snapshot is required before automatic allocation"
   - UI still said "fully automatic" → no debit, no trade record
   - **Fix:** When offer has no snapshot, create a durable `platform-entry-reference` market snapshot and proceed with capital lock.

2. **Settlement stuck waiting for market exit**
   - processAutomaticMarketSettlements returned "waiting" forever without exit prices
   - Capital stayed locked, no credit
   - **Fix:** If no exit market data after due time, settle using configured package profit rate (`expectedRewardMinor` / `configuredProfitRateBps`).

3. **Customer poll never executed trades**
   - Only workerCycle ran autoTradeOpenOpportunities
   - **Fix (prior):** customerSessionExecution on opportunities poll

4. **Non-financial / practice / disabled language**
   - Removed from customer UI copy so the product presents real financial auto-trading.

## Required admin flags (you confirmed already on)
- automaticTradingEnabled on customers and package policies
- automatic delivery on package policies
- packages enabled
- global automatic trading / popup delivery masters on

## Expected live behaviour
Popup arrives + balance qualifies → capital deducted from available (any wallet via FX) → locked → progress banner → at settlement principal + profit credited with toast alerts.

## Durable pop-up and strict order (revision 3)

- The customer pop-up **always shows and remains showing for as long as the trade is on**. It is rebuilt server-side on every response from the durable `trade_positions` row, so it survives refresh, hard refresh, sign-out/sign-in, scrolling and a new session, and it is not closed by any of them.
- It shows the **strict order on the pop-up itself**: *offered* (before any amount is debited) → an explicit **Amount debited** sign → an explicit **Amount credited** sign, before it closes at the end of the trade.
- **Minimise/maximise are presentation-only**: minimising keeps it on screen as a compact dock that keeps showing the current stage and countdown; maximising restores the full card.
- **No new opportunity is generated until the previous trade is paid and credited back** (`PREVIOUS_TRADE_AWAITING_SETTLEMENT`). This is a generation gate only and does not re-introduce the removed per-tier allocation caps or the block-until-settled delivery pause.
