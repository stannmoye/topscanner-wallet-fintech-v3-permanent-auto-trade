import { useEffect, useMemo, useRef, useState } from "react";
import { AlertCircle, BellRing, Check, Lock, RefreshCw, RotateCcw, Save, ShieldCheck, Sparkles } from "lucide-react";
import { trpc } from "@/lib/trpc";
import {
  CUSTOMER_EMAIL_BODY_MAX,
  CUSTOMER_EMAIL_EVENTS,
  CUSTOMER_EMAIL_PLACEHOLDERS,
  CUSTOMER_EMAIL_SUBJECT_MAX,
  DEFAULT_CUSTOMER_EMAIL_SETTINGS,
  renderCustomerEmailTemplate,
  validateCustomerEmailSettings,
  type CustomerEmailSettings,
} from "@shared/customer-email-events";

/**
 * Sample values used only for the on-screen preview so an administrator can see
 * how the rendered email will read. Nothing here is ever sent to a customer.
 */
const PREVIEW_VALUES: Record<string, string> = {
  customerName: "Alex Morgan",
  customerEmail: "alex.morgan@example.com",
  platformName: "Arbitrade",
  date: "24 Oct 2026, 09:30 UTC",
  amount: "1,250.00",
  currency: "USD",
  reference: "ARB-204815",
  title: "Account update",
  message: "This is a preview of the message body. Real account details are inserted at send time.",
  code: "482915",
  packageName: "Gold Mining Package",
  asset: "USDT",
  status: "Approved",
  reason: "The submitted document did not match the account name.",
};

const GROUPS: { id: string; label: string; detail: string; keys: string[] }[] = [
  {
    id: "account",
    label: "Account & security",
    detail: "Registration code, password reset, KYC, new-device and security notices",
    keys: ["registration_verification", "password_reset", "login_new_device", "account_security_alert", "kyc_approved", "kyc_rejected", "external_wallet_verified", "account_update"],
  },
  {
    id: "money",
    label: "Money movement",
    detail: "Deposits, withdrawals and bonus credits",
    keys: ["deposit_received", "deposit_credited", "deposit_declined", "withdrawal_requested", "withdrawal_completed", "withdrawal_declined", "bonus_credited"],
  },
  {
    id: "products",
    label: "Products & trading",
    detail: "Mining earnings, package purchase/activation and tender bid outcomes",
    keys: ["mining_daily_earning", "package_purchased", "package_activated", "bid_submitted", "bid_won", "bid_lost"],
  },
];

export function AdminCustomerEmailTemplates() {
  const settingsQuery = trpc.adminOperations.customerEmailTemplates.useQuery(undefined, {
    retry: 2,
    staleTime: 30000,
    refetchOnWindowFocus: false,
  });
  const save = trpc.adminOperations.updateCustomerEmailTemplates.useMutation({
    onSuccess: (saved) => {
      setDraft(saved);
      setDirty(false);
      setStatus("Default email templates saved. The next matching account action will use the new copy.");
      setStatusIsError(false);
    },
    onError: (error) => {
      setStatus(error.message || "Default email templates could not be saved.");
      setStatusIsError(true);
    },
  });

  const [draft, setDraft] = useState<CustomerEmailSettings>(DEFAULT_CUSTOMER_EMAIL_SETTINGS);
  const [selectedKey, setSelectedKey] = useState<string>(CUSTOMER_EMAIL_EVENTS[0].key);
  const [dirty, setDirty] = useState(false);
  const [status, setStatus] = useState("");
  const [statusIsError, setStatusIsError] = useState(false);
  const subjectRef = useRef<HTMLInputElement>(null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const activeFieldRef = useRef<"subject" | "body">("body");

  useEffect(() => {
    if (settingsQuery.data && !dirty) setDraft(settingsQuery.data);
  }, [settingsQuery.data, dirty]);

  const definition = useMemo(() => CUSTOMER_EMAIL_EVENTS.find(event => event.key === selectedKey) || CUSTOMER_EMAIL_EVENTS[0], [selectedKey]);
  const template = draft.events[selectedKey] || DEFAULT_CUSTOMER_EMAIL_SETTINGS.events[selectedKey];

  const patchTemplate = (update: Partial<{ enabled: boolean; subject: string; body: string }>) => {
    setDraft(current => ({
      ...current,
      events: { ...current.events, [selectedKey]: { ...current.events[selectedKey], ...update } },
    }));
    setDirty(true);
    setStatus("");
    setStatusIsError(false);
  };

  const resetTemplate = () => {
    const fallback = DEFAULT_CUSTOMER_EMAIL_SETTINGS.events[selectedKey];
    patchTemplate({ subject: fallback.subject, body: fallback.body, enabled: fallback.enabled });
  };

  const insertPlaceholder = (placeholder: string) => {
    const token = `{{${placeholder}}}`;
    if (activeFieldRef.current === "subject" && subjectRef.current) {
      const el = subjectRef.current;
      const start = el.selectionStart ?? el.value.length;
      const end = el.selectionEnd ?? start;
      patchTemplate({ subject: el.value.slice(0, start) + token + el.value.slice(end) });
      requestAnimationFrame(() => {
        el.focus();
        el.setSelectionRange(start + token.length, start + token.length);
      });
    } else if (bodyRef.current) {
      const el = bodyRef.current;
      const start = el.selectionStart ?? el.value.length;
      const end = el.selectionEnd ?? start;
      patchTemplate({ body: el.value.slice(0, start) + token + el.value.slice(end) });
      requestAnimationFrame(() => {
        el.focus();
        el.setSelectionRange(start + token.length, start + token.length);
      });
    }
  };

  const validationErrors = validateCustomerEmailSettings(draft);
  const previewSubject = renderCustomerEmailTemplate(template?.subject || "", PREVIEW_VALUES).trim() || definition.defaultSubject;
  const previewBody = renderCustomerEmailTemplate(template?.body || "", PREVIEW_VALUES).trim();
  const canSave = Boolean(settingsQuery.data) && !settingsQuery.isFetching && !save.isPending && validationErrors.length === 0;
  const enabledCount = CUSTOMER_EMAIL_EVENTS.filter(event => event.transactional || draft.events[event.key]?.enabled).length;

  return (
    <div className="arb-page portal-page communication-settings-page">
      <div className="portal-page-top">
        <div>
          <div className="eyebrow">Automatic customer email</div>
          <h1>Default email templates</h1>
          <p>Compose the automatic email sent for each account event. Every template is delivered through the same signed-in SMTP transport configured in Email &amp; SMTP, so deposits, withdrawals, KYC decisions, mining earnings, packages, tender bids, password reset and the registration code all reach the customer automatically.</p>
        </div>
        <span className="admin-live-chip"><span className="pulse" /> {enabledCount} of {CUSTOMER_EMAIL_EVENTS.length} events active</span>
      </div>

      {settingsQuery.isLoading && <div className="test-notice" role="status"><RefreshCw size={15} /> Loading default email templates…</div>}
      {settingsQuery.isError && !settingsQuery.data && (
        <div className="communication-alert" role="alert">
          <AlertCircle size={17} />
          <div><strong>Default email templates could not be loaded.</strong><span>Your edits are not discarded, but saving remains disabled until the current templates load.</span></div>
          <button type="button" className="secondary-button" onClick={() => void settingsQuery.refetch()} disabled={settingsQuery.isFetching}><RefreshCw size={14} /> Retry</button>
        </div>
      )}
      {status && <div className={statusIsError ? "communication-alert" : "test-notice"} role={statusIsError ? "alert" : "status"}>{statusIsError ? <AlertCircle size={15} /> : <Check size={15} />}{status}</div>}

      <section className="settings-card communication-config-card" aria-labelledby="default-email-templates-heading">
        <div className="communication-card-heading">
          <span className="communication-card-icon"><BellRing size={19} /></span>
          <div>
            <div className="eyebrow">Event catalogue</div>
            <h2 id="default-email-templates-heading">Account event templates</h2>
            <p>Choose an event on the left to edit the subject and message that will be emailed when that action happens on a customer account. Transactional events (registration, password reset, security notices) always send.</p>
          </div>
        </div>

        <div className="communication-template-layout">
          <nav className="communication-template-nav" aria-label="Account email events">
            {GROUPS.map(group => (
              <div key={group.id} className="default-email-group">
                <p className="default-email-group-label">{group.label}</p>
                {group.keys.map(key => {
                  const event = CUSTOMER_EMAIL_EVENTS.find(item => item.key === key);
                  if (!event) return null;
                  const eventTemplate = draft.events[key];
                  const active = selectedKey === key;
                  const enabled = event.transactional || eventTemplate?.enabled;
                  return (
                    <button
                      key={key}
                      type="button"
                      className={active ? "active" : ""}
                      aria-current={active ? "true" : undefined}
                      onClick={() => setSelectedKey(key)}
                    >
                      <span><strong>{event.label}</strong><small>{event.description}</small></span>
                      <em className={enabled ? "enabled" : ""}>{event.transactional ? "Always" : enabled ? "Enabled" : "Off"}</em>
                    </button>
                  );
                })}
              </div>
            ))}
          </nav>

          <div className="communication-template-editor">
            <div className="communication-template-editor-head">
              <div><span className="eyebrow">Email template</span><h3>{definition.label}</h3></div>
              <div className="default-email-editor-actions">
                {definition.transactional && <span className="default-email-lock"><Lock size={12} /> Always sent</span>}
                {!definition.transactional && (
                  <label className="communication-template-toggle"><input type="checkbox" checked={Boolean(template?.enabled)} onChange={event => patchTemplate({ enabled: event.target.checked })} /> Send this email</label>
                )}
                <button type="button" className="secondary-button" onClick={resetTemplate}><RotateCcw size={14} /> Reset to default</button>
              </div>
            </div>

            <p className="default-email-event-desc">{definition.description}</p>

            <label className="communication-field">
              Subject line
              <input
                ref={subjectRef}
                value={template?.subject ?? ""}
                maxLength={CUSTOMER_EMAIL_SUBJECT_MAX}
                onFocus={() => { activeFieldRef.current = "subject"; }}
                onChange={event => patchTemplate({ subject: event.target.value })}
              />
              <small>{CUSTOMER_EMAIL_SUBJECT_MAX} character limit. Shown as the email subject.</small>
            </label>

            <label className="communication-field">
              Message body
              <textarea
                ref={bodyRef}
                value={template?.body ?? ""}
                rows={10}
                maxLength={CUSTOMER_EMAIL_BODY_MAX}
                spellCheck={true}
                onFocus={() => { activeFieldRef.current = "body"; }}
                onChange={event => patchTemplate({ body: event.target.value })}
              />
              <small>{(template?.body ?? "").length.toLocaleString()} / {CUSTOMER_EMAIL_BODY_MAX.toLocaleString()} characters. Use the placeholders below to insert live account values. Never ask for passwords, one-time codes, recovery phrases or private keys.</small>
            </label>

            <div className="communication-placeholder-list">
              <strong>Supported placeholders — click to insert into the field you last edited</strong>
              {CUSTOMER_EMAIL_PLACEHOLDERS.map(placeholder => (
                <button key={placeholder} type="button" className="default-email-placeholder" onClick={() => insertPlaceholder(placeholder)} title={`Insert {{${placeholder}}}`}>{`{{${placeholder}}}`}</button>
              ))}
            </div>

            <div className="communication-preview" aria-live="polite">
              <div className="communication-preview-heading"><span>Live preview</span><span>Sample customer data · not sent</span></div>
              <strong>{previewSubject}</strong>
              <p>{previewBody || "Enter a message body to preview the email text."}</p>
            </div>
          </div>
        </div>
      </section>

      <section className="settings-card communication-config-card" aria-labelledby="default-email-related-heading">
        <div className="communication-card-heading">
          <span className="communication-card-icon"><Sparkles size={19} /></span>
          <div>
            <div className="eyebrow">Extensible by design</div>
            <h2 id="default-email-related-heading">Add more automatic emails</h2>
            <p>Every account notification is mapped to one of these events, so enabling a new notification automatically emails the customer with the matching template. Events without a dedicated template fall back to “Account update (general)”, so no account action is ever silently missed.</p>
          </div>
        </div>
        <div className="communication-inline-note"><ShieldCheck size={15} /><span>Templates are stored in the existing settings registry with the administrator ID. Delivery uses the server-side SMTP configuration — no provider secrets are held here.</span></div>
      </section>

      {validationErrors.length > 0 && <div className="communication-validation-summary" role="alert"><strong>Resolve these templates before saving.</strong>{validationErrors.map(error => <span key={error}>{error}</span>)}</div>}
      <div className="communication-save-bar">
        <div><ShieldCheck size={16} /><span>Saved templates apply to the next matching account action. Emails are queued and delivered by the existing outbox worker.</span></div>
        <button type="button" className="primary-button" onClick={() => save.mutate({ events: draft.events })} disabled={!canSave}>
          <Save size={15} /> {save.isPending ? "Saving templates…" : "Save default email templates"}
        </button>
      </div>
    </div>
  );
}
