import { useMemo, useState } from "react";
import { Gift, Sparkles, Ticket } from "lucide-react";
import { trpc } from "@/lib/trpc";
import {
  BONUS_TYPE_CATALOGUE,
  type BonusCampaignType,
  type BonusOffer,
} from "@shared/bonuses";

const CRYPTO_CURRENCIES = new Set(["BTC", "ETH", "USDT", "USDC", "SOL"]);

function formatMinor(amountMinor: number, currency: string): string {
  const scale = CRYPTO_CURRENCIES.has(currency.toUpperCase()) ? 8 : 2;
  const value = Number(amountMinor || 0) / Math.pow(10, scale);
  return `${value.toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: scale,
  })} ${currency.toUpperCase()}`;
}

function rewardLabel(offer: BonusOffer): string {
  if (offer.valueType === "percentage") {
    return `${formatMinor(offer.creditMinor, offer.currency)} bonus`;
  }
  return `${formatMinor(offer.creditMinor, offer.currency)} credit`;
}

function typeLabel(type: BonusCampaignType): string {
  return BONUS_TYPE_CATALOGUE[type]?.label ?? "Bonus";
}

function expiryLabel(expiresAt: string | null): string | null {
  if (!expiresAt) return null;
  const remaining = new Date(expiresAt).getTime() - Date.now();
  if (!Number.isFinite(remaining)) return null;
  if (remaining <= 0) return "Expired";
  const days = Math.floor(remaining / 86_400_000);
  if (days >= 1) return `Expires in ${days} ${days === 1 ? "day" : "days"}`;
  const hours = Math.max(1, Math.floor(remaining / 3_600_000));
  return `Expires in ${hours} ${hours === 1 ? "hour" : "hours"}`;
}

/**
 * The Bonus & Promo Code panel on the customer rail. It lists the live bonus
 * offers the administrator has published — universal, single-use, credit or
 * percentage, some gated behind a minimum funded balance — and lets the
 * customer claim a code by tapping it or by entering it manually. Codes are
 * revealed only when the administrator allows it. The panel is intentionally
 * silent when the programme is switched off or nothing is claimable.
 */
export function CustomerBonuses() {
  const query = trpc.customer.bonuses.useQuery(undefined, {
    staleTime: 45_000,
    refetchOnWindowFocus: false,
  });
  const redeem = trpc.customer.redeemBonus.useMutation();
  const [manualCode, setManualCode] = useState("");
  const [message, setMessage] = useState("");
  const [messageKind, setMessageKind] = useState<"success" | "error">("success");
  const [busyCode, setBusyCode] = useState("");

  const feed = query.data;
  const offers = useMemo(() => feed?.offers ?? [], [feed]);
  const redeemableOffers = offers.filter((offer) => offer.redeemable);

  // A customer can always type a code from an email or a screenshot, so the
  // panel still renders the manual-entry row when no offers are published.
  if (!feed?.enabled) return null;

  const submit = async (code: string) => {
    const normalized = code.trim().toUpperCase();
    if (!normalized) return;
    setMessage("");
    setBusyCode(normalized);
    try {
      const idempotencyKey = typeof crypto !== "undefined" && "randomUUID" in crypto
        ? crypto.randomUUID()
        : `bonus-${Date.now()}-${Math.random().toString(36).slice(2)}`;
      const result = await redeem.mutateAsync({ code: normalized, idempotencyKey });
      await query.refetch();
      setManualCode("");
      setMessageKind("success");
      setMessage(`Bonus claimed: ${formatMinor(result.creditedMinor, result.currency)} added${result.creditBucket === "available" ? " to your balance" : " as promotional credit"}.`);
    } catch (cause) {
      setMessageKind("error");
      setMessage(cause instanceof Error ? cause.message : "That promo code could not be redeemed.");
    } finally {
      setBusyCode("");
    }
  };

  const hasContent = offers.length > 0;

  return (
    <div className="customer-rail-bonus-stack" aria-label="Bonus rewards">
      <div className="customer-rail-bonus-head">
        <span className="customer-rail-bonus-head-icon"><Gift size={14} /></span>
        <div>
          <strong>{feed.headline}</strong>
          {feed.subheading ? <small>{feed.subheading}</small> : null}
        </div>
      </div>

      {hasContent ? (
        <div className="customer-rail-bonus-list">
          {offers.map((offer) => {
            const expiry = expiryLabel(offer.expiresAt);
            const remaining = offer.remainingRedemptions;
            const canClaim = offer.redeemable && !redeem.isPending;
            return (
              <article
                key={offer.id}
                className={`customer-rail-bonus${offer.redeemable ? "" : " is-blocked"}`}
              >
                <div className="customer-rail-bonus-top">
                  <span className="customer-rail-bonus-type">{typeLabel(offer.bonusType)}</span>
                  {remaining !== null ? (
                    <span className={`customer-rail-bonus-remaining${remaining === 0 ? " is-empty" : ""}`}>
                      {remaining === 0 ? "Fully claimed" : `${remaining} left`}
                    </span>
                  ) : (
                    <span className="customer-rail-bonus-remaining is-open">Open</span>
                  )}
                </div>
                <strong className="customer-rail-bonus-value">{rewardLabel(offer)}</strong>
                <span className="customer-rail-bonus-name">{offer.name}</span>
                {offer.description ? <small className="customer-rail-bonus-desc">{offer.description}</small> : null}
                {feed.revealCodes && offer.redeemable ? (
                  <code className="customer-rail-bonus-code">{offer.code}</code>
                ) : null}
                {offer.bannerText ? <em className="customer-rail-bonus-note">{offer.bannerText}</em> : null}
                <div className="customer-rail-bonus-foot">
                  {expiry ? <span className="customer-rail-bonus-expiry">{expiry}</span> : <span />}
                  <button
                    type="button"
                    className="customer-rail-bonus-claim"
                    disabled={!canClaim}
                    onClick={() => void submit(offer.code)}
                  >
                    <Sparkles size={12} />
                    {busyCode === offer.code.trim().toUpperCase()
                      ? "Claiming…"
                      : offer.redeemable
                        ? "Claim bonus"
                        : offer.blockedReason ?? "Unavailable"}
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      ) : null}

      <div className="customer-rail-bonus-manual">
        <Ticket size={12} />
        <input
          type="text"
          value={manualCode}
          placeholder="Enter a promo code"
          aria-label="Enter a promo code"
          maxLength={40}
          onChange={(event) => setManualCode(event.target.value.toUpperCase())}
          onKeyDown={(event) => {
            if (event.key === "Enter") void submit(manualCode);
          }}
        />
        <button
          type="button"
          disabled={!manualCode.trim() || redeem.isPending}
          onClick={() => void submit(manualCode)}
        >
          {redeem.isPending && busyCode === manualCode.trim().toUpperCase() ? "…" : "Redeem"}
        </button>
      </div>

      {redeemableOffers.length === 0 && offers.length > 0 ? (
        <p className="customer-rail-bonus-hint">No bonus is claimable right now. Check back soon.</p>
      ) : null}

      {message ? (
        <p
          className={`customer-rail-bonus-message${messageKind === "error" ? " is-error" : " is-success"}`}
          role={messageKind === "error" ? "alert" : "status"}
        >
          {message}
        </p>
      ) : null}
    </div>
  );
}

export default CustomerBonuses;
