import { useMemo } from "react";
import { BellRing, Lock, Mail, ShieldCheck, Zap } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { notify, Reveal } from "@/components/MotionFeedback";
import { CUSTOMER_EMAIL_EVENTS, type CustomerEmailEventDefinition } from "@shared/customer-email-events";
import "./customer-notification-preferences.css";

/**
 * Customer notification preferences centre (roadmap item 7).
 *
 * Every toggle is derived from the canonical event catalogue in
 * `shared/customer-email-events.ts` — never hand-listed here — so a new event
 * cannot ship without appearing in the customer's delivery controls. Events
 * that share a preference channel are delivered together (the server stores one
 * boolean per channel in `customerEmailPreferences`), and transactional /
 * security events are rendered LOCKED ON because the server always sends them.
 *
 * The panel reuses the existing `customer.emailPreferences` /
 * `customer.updateEmailPreferences` procedures and the `customerEmailPreferences`
 * table; it adds no new endpoint.
 */

type ChannelKey = "transactionAlerts" | "systemAlerts" | "dailyTradingReports";

// Grouping order. Any channel with no catalogue events is simply not rendered.
const CHANNEL_ORDER: ChannelKey[] = ["transactionAlerts", "systemAlerts", "dailyTradingReports"];

const CHANNEL_COPY: Record<ChannelKey, { label: string; description: string }> = {
  transactionAlerts: {
    label: "Balance & transaction alerts",
    description: "Deposits, withdrawals, wallet adjustments, package activity and trading lifecycle updates.",
  },
  systemAlerts: {
    label: "Account & security notifications",
    description: "New sign-in alerts, identity decisions, linked-wallet confirmations and account updates.",
  },
  dailyTradingReports: {
    label: "Daily trading summaries",
    description: "Your scheduled digest of daily trading activity.",
  },
};

const LOCKED_COPY = {
  label: "Transactional & security (always on)",
  description: "Codes, sign-in protection and money-movement notices. These are required to keep your account secure and cannot be switched off.",
};

/** Transactional or "none"-preference events ignore opt-out and always send. */
function isLockedOn(event: CustomerEmailEventDefinition): boolean {
  return event.transactional || event.preference === "none";
}

export function CustomerNotificationPreferences() {
  const prefs = trpc.customer.emailPreferences.useQuery();
  const update = trpc.customer.updateEmailPreferences.useMutation({
    onSuccess: () => {
      notify.success("Notification preferences saved.");
      void prefs.refetch();
    },
    onError: (error) => notify.error(error.message || "Could not save notification preferences."),
  });

  const toggle = (channel: ChannelKey, value: boolean) => {
    const input: { transactionAlerts?: boolean; systemAlerts?: boolean; dailyTradingReports?: boolean } = {};
    input[channel] = value;
    update.mutate(input);
  };

  const groups = useMemo(
    () =>
      [...CHANNEL_ORDER, "none" as const]
        .map((key) => ({
          key,
          events: CUSTOMER_EMAIL_EVENTS.filter((event) =>
            (event.preference === "none" ? "none" : event.preference) === key,
          ),
        }))
        .filter((group) => group.events.length > 0),
    [],
  );

  const activeCount = CUSTOMER_EMAIL_EVENTS.filter(
    (event) => isLockedOn(event) || (prefs.data?.[event.preference as ChannelKey] ?? true),
  ).length;

  return (
    <div className="notification-preferences arb-page portal-page">
      <div className="portal-page-top">
        <div>
          <div className="eyebrow">Delivery controls</div>
          <h1>Notification preferences</h1>
          <p>
            Choose which emails WiseBond sends you. Security and transactional messages stay on so you never
            miss something that affects your account or your money.
          </p>
        </div>
        <span className="admin-live-chip"><span className="pulse" /> {activeCount} of {CUSTOMER_EMAIL_EVENTS.length} emails on</span>
      </div>

      {prefs.isError && (
        <div className="auth-error" role="alert">
          Notification preferences could not be loaded. <button type="button" onClick={() => void prefs.refetch()}>Retry</button>
        </div>
      )}

      <Reveal className="notification-preference-groups">
        {groups.map(({ key, events }) => {
          const locked = key === "none";
          const copy = locked ? LOCKED_COPY : CHANNEL_COPY[key];
          return (
            <section className="notification-preference-group" key={key}>
              <header className="notification-preference-group-head">
                <span className={`notification-preference-icon ${locked ? "locked" : "channel"}`}>
                  {locked ? <Lock size={16} /> : <Mail size={16} />}
                </span>
                <div className="notification-preference-group-copy">
                  <h2>{copy.label}</h2>
                  <p>{copy.description}</p>
                </div>
                {locked ? (
                  <span className="notification-lock-chip"><Lock size={12} /> Locked on</span>
                ) : (
                  <label className="notification-switch">
                    <input
                      type="checkbox"
                      role="switch"
                      aria-label={`${copy.label} emails`}
                      checked={prefs.data?.[key] ?? true}
                      disabled={update.isPending}
                      onChange={(event) => toggle(key, event.target.checked)}
                    />
                    <span className="notification-switch-track"><span className="notification-switch-thumb" /></span>
                  </label>
                )}
              </header>
              <ul className="notification-event-list">
                {events.map((event) => {
                  const eventLocked = isLockedOn(event);
                  const checked = eventLocked ? true : (prefs.data?.[event.preference as ChannelKey] ?? true);
                  return (
                    <li className="notification-event-row" key={event.key}>
                      <div className="notification-event-copy">
                        <b>
                          {event.label}
                          {eventLocked && <span className="notification-event-lock"><Lock size={11} /> Always on</span>}
                        </b>
                        <span>{event.description}</span>
                      </div>
                      <label className="notification-switch">
                        <input
                          type="checkbox"
                          role="switch"
                          aria-label={`${event.label} email`}
                          checked={checked}
                          disabled={eventLocked || update.isPending}
                          onChange={(inputEvent) => toggle(event.preference as ChannelKey, inputEvent.target.checked)}
                        />
                        <span className="notification-switch-track"><span className="notification-switch-thumb" /></span>
                      </label>
                    </li>
                  );
                })}
              </ul>
            </section>
          );
        })}
      </Reveal>

      <p className="notification-preference-footnote">
        <ShieldCheck size={14} />
        <span>
          <BellRing size={12} /> Security, sign-in and money-movement notices are required to keep your account safe
          and are always delivered. <Zap size={12} /> Preference changes take effect immediately and are recorded on
          your account.
        </span>
      </p>
    </div>
  );
}
