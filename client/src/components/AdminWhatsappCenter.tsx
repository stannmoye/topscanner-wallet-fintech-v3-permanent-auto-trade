import { useEffect, useMemo, useState } from "react";
import { AlertCircle, Check, MessageCircle, Phone, RefreshCw, Save, Send, ShieldCheck } from "lucide-react";
import { trpc } from "@/lib/trpc";
import type { ReusableTemplate } from "@shared/communication";

type ConfigDraft = {
  enabled: boolean;
  phoneNumberId: string;
  businessAccountId: string;
  apiVersion: string;
  accessToken: string;
  clearAccessToken: boolean;
  defaultCountryCode: string;
  senderDisplayName: string;
};
type ContactDraft = { enabled: boolean; phoneNumber: string; displayName: string };
type Audience = "one" | "all";

const EMPTY_CONFIG: ConfigDraft = { enabled: false, phoneNumberId: "", businessAccountId: "", apiVersion: "v21.0", accessToken: "", clearAccessToken: false, defaultCountryCode: "", senderDisplayName: "Arbitrade Support" };

/** WhatsApp Business Cloud messages are plain text, so a composed HTML template is flattened to readable text. */
function toPlainText(html: string): string {
  if (!html) return "";
  const spaced = html
    .replace(/<\s*(br|\/p|\/div|\/li|\/h[1-6])\s*\/?>/gi, "\n")
    .replace(/<li[^>]*>/gi, "• ");
  const container = document.createElement("div");
  container.innerHTML = spaced;
  return (container.textContent || "").replace(/\n{3,}/g, "\n\n").trim();
}

export function AdminWhatsappCenter() {
  const configQuery = trpc.adminOperations.whatsappConfig.useQuery(undefined, { staleTime: 15000, refetchOnWindowFocus: false });
  const recipientsQuery = trpc.adminOperations.whatsappRecipients.useQuery();
  const settingsQuery = trpc.adminOperations.communicationSettings.useQuery(undefined, { staleTime: 30000, refetchOnWindowFocus: false });

  const [draft, setDraft] = useState<ConfigDraft>(EMPTY_CONFIG);
  const [seededConfig, setSeededConfig] = useState(false);
  const [contact, setContact] = useState<ContactDraft>({ enabled: false, phoneNumber: "", displayName: "Arbitrade Support" });
  const [seededContact, setSeededContact] = useState(false);
  const [testNumber, setTestNumber] = useState("");

  const [audience, setAudience] = useState<Audience>("one");
  const [userId, setUserId] = useState<number | "">("");
  const [templateId, setTemplateId] = useState("");
  const [body, setBody] = useState("");
  const [status, setStatus] = useState("");
  const [statusIsError, setStatusIsError] = useState(false);

  useEffect(() => {
    if (!seededConfig && configQuery.data) {
      const data = configQuery.data;
      setDraft({ enabled: data.enabled, phoneNumberId: data.phoneNumberId, businessAccountId: data.businessAccountId, apiVersion: data.apiVersion, accessToken: "", clearAccessToken: false, defaultCountryCode: data.defaultCountryCode, senderDisplayName: data.senderDisplayName });
      setSeededConfig(true);
    }
  }, [configQuery.data, seededConfig]);
  useEffect(() => {
    if (!seededContact && settingsQuery.data) {
      setContact(settingsQuery.data.whatsapp);
      setSeededContact(true);
    }
  }, [settingsQuery.data, seededContact]);

  const saveConfig = trpc.adminOperations.saveWhatsAppConfig.useMutation({
    onSuccess: (saved) => { setDraft(current => ({ ...current, accessToken: "", clearAccessToken: false })); setStatusIsError(false); setStatus(saved.ready ? "WhatsApp Business API saved and ready to send." : "WhatsApp Business API saved. Complete the details and enable sending when ready."); void configQuery.refetch(); },
    onError: (error) => { setStatusIsError(true); setStatus(error.message); },
  });
  const saveContact = trpc.adminOperations.updateCommunicationSettings.useMutation({
    onSuccess: () => { setStatusIsError(false); setStatus("Customer WhatsApp contact link saved."); void settingsQuery.refetch(); },
    onError: (error) => { setStatusIsError(true); setStatus(error.message); },
  });
  const test = trpc.adminOperations.testWhatsApp.useMutation({
    onSuccess: () => { setStatusIsError(false); setStatus("Test message sent. Confirm it arrived on the WhatsApp number."); },
    onError: (error) => { setStatusIsError(true); setStatus(error.message); },
  });
  const send = trpc.adminOperations.sendWhatsAppMessage.useMutation({
    onSuccess: (result) => { setStatusIsError(result.failed > 0); setStatus(`WhatsApp message sent to ${result.sent} of ${result.total} recipient${result.total === 1 ? "" : "s"}${result.failed ? ` · ${result.failed} failed` : ""}.`); setBody(""); setTemplateId(""); },
    onError: (error) => { setStatusIsError(true); setStatus(error.message); },
  });

  const patchDraft = (update: Partial<ConfigDraft>) => setDraft(current => ({ ...current, ...update }));
  const templates: ReusableTemplate[] = useMemo(() => (settingsQuery.data?.templateLibrary || []).filter(template => template.channel === "whatsapp" || template.channel === "both"), [settingsQuery.data]);
  const recipients = useMemo(() => (recipientsQuery.data || []).filter(recipient => recipient.whatsapp), [recipientsQuery.data]);
  const selectedRecipient = recipients.find(recipient => recipient.userId === userId);
  const configured = Boolean(configQuery.data?.ready);

  const applyTemplate = (id: string) => {
    setTemplateId(id);
    const template = templates.find(item => item.id === id);
    if (template) setBody(toPlainText(template.body));
  };

  const saveContactLink = () => {
    if (!settingsQuery.data) { setStatusIsError(true); setStatus("Saved settings are still loading. Try again in a moment."); return; }
    saveContact.mutate({ ...settingsQuery.data, whatsapp: { enabled: contact.enabled, phoneNumber: contact.phoneNumber, displayName: contact.displayName } });
  };

  const submitSend = () => {
    if (!configured) { setStatusIsError(true); setStatus("Configure and enable the WhatsApp Business API before sending."); return; }
    if (body.trim().length < 1) { setStatusIsError(true); setStatus("Write a WhatsApp message before sending."); return; }
    if (audience === "one" && userId === "") { setStatusIsError(true); setStatus("Choose the customer to message."); return; }
    send.mutate({ audience: audience === "all" ? "all" : "selected", userIds: audience === "one" ? [Number(userId)] : undefined, body: body.trim() });
  };

  return <div className="arb-page portal-page">
    <div className="portal-page-top"><div><div className="eyebrow">WhatsApp Business Cloud</div><h1>WhatsApp</h1><p>Configure the WhatsApp Business Cloud API and send WhatsApp messages to one customer or every customer on file — just like email — using the templates saved under Messaging &amp; Templates.</p></div>
      <span className={configured ? "admin-live-chip" : "status-pill warning"}>{configured ? "Ready to send" : "Not configured"}</span>
    </div>

    {status && <div className={statusIsError ? "communication-alert" : "test-notice"} role={statusIsError ? "alert" : "status"}>{statusIsError ? <AlertCircle size={15} /> : <Check size={15} />}<span>{status}</span></div>}

    <section className="settings-card" aria-labelledby="whatsapp-api-heading">
      <div className="customer-panel-head"><div><div className="eyebrow">Sending credentials</div><h2 id="whatsapp-api-heading">WhatsApp Business API configuration</h2></div><span className={configured ? "admin-live-chip" : "status-pill warning"}>{configured ? "Enabled" : "Disabled"}</span></div>
      <p className="settings-copy">Connect the WhatsApp Business Cloud API used to send messages. The access token is encrypted at rest and never returned to the browser; the phone-number ID and business-account ID are the routing identifiers from your Meta WhatsApp Business account.</p>
      <div className="communication-form-grid">
        <label className="communication-field">Phone number ID
          <input value={draft.phoneNumberId} maxLength={32} onChange={event => patchDraft({ phoneNumberId: event.target.value })} placeholder="e.g. 123456789012345" autoComplete="off" />
          <small>Meta → WhatsApp → API Setup → “Phone number ID”.</small>
        </label>
        <label className="communication-field">Business account ID <span className="communication-optional">Optional</span>
          <input value={draft.businessAccountId} maxLength={32} onChange={event => patchDraft({ businessAccountId: event.target.value })} placeholder="e.g. 987654321098765" autoComplete="off" />
        </label>
        <label className="communication-field">Graph API version
          <input value={draft.apiVersion} maxLength={12} onChange={event => patchDraft({ apiVersion: event.target.value })} placeholder="v21.0" autoComplete="off" />
        </label>
        <label className="communication-field">Default country calling code <span className="communication-optional">Optional</span>
          <input value={draft.defaultCountryCode} maxLength={8} onChange={event => patchDraft({ defaultCountryCode: event.target.value })} placeholder="e.g. 234" autoComplete="off" />
          <small>Used for customer numbers stored without a country code.</small>
        </label>
        <label className="communication-field communication-field-wide">Permanent access token
          <input type="password" value={draft.accessToken} maxLength={4000} onChange={event => patchDraft({ accessToken: event.target.value })} placeholder={configQuery.data?.hasAccessToken ? "Saved token — type to replace" : "Paste the Cloud API access token"} autoComplete="off" />
          <small>{configQuery.data?.hasAccessToken ? "A token is already stored. Leave this blank to keep it, or type a new value to replace it." : "Stored encrypted and never shown again."}</small>
        </label>
        <label className="communication-field">Sender display name
          <input value={draft.senderDisplayName} maxLength={120} onChange={event => patchDraft({ senderDisplayName: event.target.value })} placeholder="Arbitrade Support" />
        </label>
      </div>
      {configQuery.data?.hasAccessToken && <label className="communication-enable-row"><input type="checkbox" checked={draft.clearAccessToken} onChange={event => patchDraft({ clearAccessToken: event.target.checked })} /><span><strong>Remove the stored access token</strong><small>Clears the encrypted token when you save. Sending stays disabled until a new token is entered.</small></span></label>}
      <label className="communication-enable-row"><input type="checkbox" checked={draft.enabled} onChange={event => patchDraft({ enabled: event.target.checked })} /><span><strong>Enable WhatsApp sending</strong><small>Requires a valid phone-number ID, API version and saved access token.</small></span></label>
      <div className="communication-save-bar">
        <div><ShieldCheck size={16} /><span>The access token is encrypted with the platform key and never returned to the browser.</span></div>
        <button type="button" className="primary-button" onClick={() => saveConfig.mutate({ enabled: draft.enabled, phoneNumberId: draft.phoneNumberId, businessAccountId: draft.businessAccountId, apiVersion: draft.apiVersion, accessToken: draft.accessToken || undefined, clearAccessToken: draft.clearAccessToken, defaultCountryCode: draft.defaultCountryCode, senderDisplayName: draft.senderDisplayName })} disabled={saveConfig.isPending}><Save size={15} /> {saveConfig.isPending ? "Saving…" : "Save WhatsApp configuration"}</button>
      </div>
    </section>

    <section className="settings-card" aria-labelledby="whatsapp-contact-heading">
      <div className="customer-panel-head"><div><div className="eyebrow">Customer contact channel</div><h2 id="whatsapp-contact-heading">Customer WhatsApp contact link</h2></div><span className={contact.enabled && contact.phoneNumber ? "admin-live-chip" : "status-pill warning"}>{contact.enabled && contact.phoneNumber ? "Contact enabled" : "Not available to customers"}</span></div>
      <p className="settings-copy">Customers can start a WhatsApp conversation from Support Centre. The link opens a pre-filled draft; it never sends a message automatically and is separate from the sending API above.</p>
      <div className="communication-form-grid">
        <label className="communication-field">Support display name
          <input value={contact.displayName} maxLength={120} onChange={event => setContact(current => ({ ...current, displayName: event.target.value }))} />
        </label>
        <label className="communication-field">International WhatsApp number
          <input type="tel" value={contact.phoneNumber} maxLength={24} onChange={event => setContact(current => ({ ...current, phoneNumber: event.target.value }))} placeholder="+234 801 234 5678" autoComplete="off" />
          <small>Include the country calling code.</small>
        </label>
      </div>
      <label className="communication-enable-row"><input type="checkbox" checked={contact.enabled} onChange={event => setContact(current => ({ ...current, enabled: event.target.checked }))} /><span><strong>Show WhatsApp contact to authenticated customers</strong><small>Turning this on requires a valid number.</small></span></label>
      <div className="communication-save-bar">
        <div><Phone size={16} /><span>This contact link is shown in the customer Support Centre.</span></div>
        <button type="button" className="primary-button" onClick={saveContactLink} disabled={saveContact.isPending || !settingsQuery.data}><Save size={15} /> {saveContact.isPending ? "Saving…" : "Save contact link"}</button>
      </div>
    </section>

    <section className="settings-card" aria-labelledby="whatsapp-send-heading">
      <div className="customer-panel-head"><div><div className="eyebrow">Send a message</div><h2 id="whatsapp-send-heading">Compose &amp; send WhatsApp</h2></div>{!configured && <button type="button" className="secondary-button" onClick={() => void configQuery.refetch()} disabled={configQuery.isFetching}><RefreshCw size={14} /> Recheck</button>}</div>
      <p className="settings-copy">WhatsApp messages are plain text. Load a saved template to start, or write your own. Recipients are the customers who have a usable WhatsApp number on file.</p>

      <label>Saved template
        <select value={templateId} onChange={(event) => applyTemplate(event.target.value)}>
          <option value="">Start from scratch</option>
          {templates.map(template => <option key={template.id} value={template.id}>{template.name}</option>)}
        </select>
        <small>{templates.length ? "Templates are composed and saved under Messaging & Templates → Message Templates." : "No WhatsApp templates saved yet. Create them under Messaging & Templates → Message Templates."}</small>
      </label>

      <div className="email-audience" role="radiogroup" aria-label="Choose who receives this WhatsApp message">
        <button type="button" role="radio" aria-checked={audience === "one"} className={audience === "one" ? "active" : ""} onClick={() => setAudience("one")}>One customer</button>
        <button type="button" role="radio" aria-checked={audience === "all"} className={audience === "all" ? "active" : ""} onClick={() => setAudience("all")}>All customers with a WhatsApp number</button>
      </div>

      {audience === "one" && <label>Customer
        <select value={userId} onChange={event => setUserId(event.target.value ? Number(event.target.value) : "")}>
          <option value="">Choose customer</option>
          {recipients.map(recipient => <option key={recipient.userId} value={recipient.userId}>{recipient.name || recipient.email} — {recipient.telephone || recipient.whatsapp}</option>)}
        </select>
        <small>{recipients.length ? `${recipients.length} customer${recipients.length === 1 ? "" : "s"} with a usable WhatsApp number. Numbers without a country code use the default calling code above.` : "No customer has a valid WhatsApp number on file yet. Add telephone numbers to customer records."}</small>
      </label>}
      {audience === "all" && <p className="settings-copy">Every customer with a usable WhatsApp number receives this message. {recipients.length} recipient{recipients.length === 1 ? "" : "s"} currently qualify.</p>}

      <label>Message
        <textarea rows={7} maxLength={4096} value={body} onChange={event => setBody(event.target.value)} placeholder="Write the WhatsApp message…" />
        <small>{body.length.toLocaleString()} / 4,096 characters. Plain text only — formatting is removed.</small>
      </label>

      <button className="primary-button wide" onClick={submitSend} disabled={send.isPending || !configured}>{send.isPending ? "Sending…" : <><Send size={14} /> Send WhatsApp</>}</button>
    </section>

    <section className="settings-card" aria-labelledby="whatsapp-test-heading">
      <div className="eyebrow">Connection check</div><h2 id="whatsapp-test-heading"><MessageCircle size={18} /> Send a test</h2>
      <p className="settings-copy">Send one test message to confirm the credentials, sender and numbering work before messaging customers.</p>
      <div className="form-two">
        <label>Test number<input value={testNumber} maxLength={32} onChange={event => setTestNumber(event.target.value)} placeholder="+234 801 234 5678" /></label>
      </div>
      <button type="button" className="secondary-button" onClick={() => test.mutate({ to: testNumber })} disabled={test.isPending || !configured || testNumber.trim().length < 5}>{test.isPending ? "Sending…" : "Send test WhatsApp"}</button>
    </section>
  </div>;
}
