import { useMemo, useState } from "react";
import { AlertCircle, Check, FileText, FlaskConical, Paperclip, Send } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { visibilityAwareRefetchInterval } from "../visibility-aware-polling";
import { RichTextComposer } from "./RichTextComposer";
import { AnimatedNumber } from "./MotionFeedback";
import type { ReusableTemplate } from "@shared/communication";
import {
  CUSTOMER_EMAIL_BODY_MAX,
  CUSTOMER_EMAIL_EVENTS,
  CUSTOMER_EMAIL_SUBJECT_MAX,
  renderCustomerEmailTemplate,
} from "@shared/customer-email-events";
import "./admin-campaign-composer.css";

type Attachment = { filename: string; content: string; contentType?: string };
type Audience = "one" | "all";

// Sample recipient data used only to preview how a variant renders. Never sent.
const VARIANT_PREVIEW_VALUES = {
  customerName: "Alex Morgan",
  customerEmail: "alex@example.com",
  platformName: "Arbitrade",
  date: "8 Dec 2026",
  amount: "1,250.00",
  currency: "USD",
  reference: "ACT-123456",
  title: "Account update",
  status: "approved",
};

export function AdminEmailCenter() {
  const customers = trpc.adminOperations.customers.useQuery(undefined, { refetchInterval: (query) => visibilityAwareRefetchInterval(15000, query.state.fetchFailureCount) });
  const status = trpc.adminOperations.emailStatus.useQuery(undefined, { refetchInterval: (query) => visibilityAwareRefetchInterval(15000, query.state.fetchFailureCount) });
  const settings = trpc.adminOperations.communicationSettings.useQuery(undefined, { staleTime: 30000, refetchOnWindowFocus: false });

  const [audience, setAudience] = useState<Audience>("one");
  const [userId, setUserId] = useState<number | "">("");
  const [templateId, setTemplateId] = useState("");
  const [subject, setSubject] = useState("");
  const [html, setHtml] = useState("");
  const [files, setFiles] = useState<Attachment[]>([]);
  const [message, setMessage] = useState("");
  const [messageIsError, setMessageIsError] = useState(false);

  const send = trpc.adminOperations.sendCustomerBroadcast.useMutation({
    onSuccess: (result) => {
      setMessage(`Message queued and delivered to ${result.recipientCount} customer${result.recipientCount === 1 ? "" : "s"}. Recipients are hidden from each other.`);
      setMessageIsError(false);
      setSubject(""); setHtml(""); setFiles([]); setTemplateId("");
    },
    onError: (error) => { setMessage(error.message); setMessageIsError(true); },
  });
  const test = trpc.adminOperations.sendTestEmail.useMutation({ onSuccess: () => { setMessage("Test message queued for delivery. Check the recipient inbox after the transport processes the outbox."); setMessageIsError(false); }, onError: (error) => { setMessage(error.message); setMessageIsError(true); } });
  const reports = trpc.adminOperations.runDailyReports.useMutation();

  // --- Campaign composer with A/B variants (item 15).
  const [eventKey, setEventKey] = useState("");
  const [variantA, setVariantA] = useState({ subject: "", body: "" });
  const [variantB, setVariantB] = useState({ subject: "", body: "" });
  const [splitPct, setSplitPct] = useState(50);
  const [testUserA, setTestUserA] = useState<number | "">("");
  const [testUserB, setTestUserB] = useState<number | "">("");
  const [variantCounts, setVariantCounts] = useState({ A: 0, B: 0 });
  const [campaignMessage, setCampaignMessage] = useState("");
  const [campaignIsError, setCampaignIsError] = useState(false);

  const sendVariant = trpc.adminOperations.sendCustomerBroadcast.useMutation({
    onError: (error) => { setCampaignMessage(error.message); setCampaignIsError(true); },
  });

  const loadEventIntoVariant = (key: string, target: "A" | "B") => {
    setEventKey(key);
    const definition = CUSTOMER_EMAIL_EVENTS.find((event) => event.key === key);
    if (!definition) return;
    const loaded = { subject: definition.defaultSubject, body: definition.defaultBody };
    if (target === "A") setVariantA(loaded); else setVariantB(loaded);
  };
  const copyAToB = () => setVariantB({ subject: variantA.subject, body: variantA.body });

  const variantAReady = variantA.subject.trim().length >= 3 && variantA.body.trim().length > 0;
  const variantBReady = variantB.subject.trim().length >= 3 && variantB.body.trim().length > 0;
  const canSendAb = Boolean(status.data?.smtpConfigured) && !sendVariant.isPending && variantAReady && variantBReady && testUserA !== "" && testUserB !== "" && testUserA !== testUserB;
  const submitAbTest = async () => {
    if (!canSendAb) {
      setCampaignMessage(
        testUserA !== "" && testUserA === testUserB
          ? "Choose two different recipients for the A/B test."
          : "Choose a recipient for each variant and give both variants a subject and body.",
      );
      setCampaignIsError(true);
      return;
    }
    try {
      await sendVariant.mutateAsync({ audience: "selected", userIds: [Number(testUserA)], subject: variantA.subject.trim(), htmlBody: variantA.body });
      await sendVariant.mutateAsync({ audience: "selected", userIds: [Number(testUserB)], subject: variantB.subject.trim(), htmlBody: variantB.body });
      setVariantCounts((current) => ({ A: current.A + 1, B: current.B + 1 }));
      setCampaignMessage("A/B test queued: Variant A and Variant B were each sent to their selected recipient.");
      setCampaignIsError(false);
    } catch {
      // onError already recorded the failure message.
    }
  };

  const templates: ReusableTemplate[] = useMemo(() => (settings.data?.templateLibrary || []).filter((template) => template.channel === "email" || template.channel === "both"), [settings.data]);
  const selectedCustomer = (customers.data || []).find((customer: any) => customer.id === userId);

  const applyTemplate = (id: string) => {
    setTemplateId(id);
    const template = templates.find((item) => item.id === id);
    if (!template) return;
    if (template.subject) setSubject(template.subject);
    if (template.body) setHtml(template.body);
  };

  const encode = (file: File) => new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1] || "");
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });

  const addFiles = async (list: FileList | null) => {
    if (!list) return;
    const added: Attachment[] = [];
    for (const file of Array.from(list).slice(0, 10)) {
      if (file.size > 25_000_000) continue;
      added.push({ filename: file.name, content: await encode(file), contentType: file.type || "application/octet-stream" });
    }
    setFiles((current) => [...current, ...added].slice(0, 10));
  };

  const htmlIsEmpty = !html.trim() || html === "<br>";
  const canSend = Boolean(status.data?.smtpConfigured) && !send.isPending && subject.trim().length >= 3 && !htmlIsEmpty && (audience === "all" || userId !== "");

  const submit = () => {
    if (!canSend) {
      setMessage(audience === "one" && userId === "" ? "Choose the customer to message." : "Add a subject and message content before sending.");
      setMessageIsError(true);
      return;
    }
    send.mutate({ audience: audience === "all" ? "all" : "selected", userIds: audience === "one" ? [Number(userId)] : undefined, subject: subject.trim(), htmlBody: html, attachments: files.length ? files : undefined });
  };

  return <div className="portal-page arb-page">
    <div className="portal-page-top"><div><div className="eyebrow">Outbound communication</div><h1>Email sending &amp; status</h1><p>The single composer and sender for customer email. Write rich HTML or plain text, load a saved template, attach files, then send to one customer or to every customer in the database.</p></div></div>

    <div className="settings-card">
      <div className="customer-panel-head"><div><div className="eyebrow">Transport status</div><h2>{status.data?.smtpConfigured ? "SMTP configured" : "SMTP not configured"}</h2></div><span className={status.data?.smtpConfigured ? "admin-live-chip" : "status-pill warning"}>{status.data?.smtpConfigured ? "Ready" : "Disabled"}</span></div>
      <p className="settings-copy">The mail transport is configured once under Email &amp; SMTP → Email &amp; SMTP Settings. Credentials are stored server-side, encrypted, and are never returned to the browser. No email is sent while the transport is disabled.</p>
      <p className="settings-copy">Daily digest: {status.data?.dailyDigestSchedule ? `${status.data.dailyDigestSchedule.time} · ${status.data.dailyDigestSchedule.timezone}` : "not configured (set EMAIL_DAILY_DIGEST_TIME and EMAIL_DAILY_DIGEST_TIMEZONE on the host)"}.</p>
      <button type="button" className="secondary-button" onClick={() => test.mutate({})} disabled={test.isPending || !status.data?.smtpConfigured}>{test.isPending ? "Queuing…" : "Send test to admin inbox"}</button>
      <button type="button" className="secondary-button" onClick={() => reports.mutate({ force: true })} disabled={reports.isPending}>{reports.isPending ? "Running reports…" : "Run daily reports now"}</button>
    </div>

    <div className="settings-card">
      <div className="eyebrow">Compose &amp; send</div>
      <h2>Message the customer base</h2>

      <div className="email-audience" role="radiogroup" aria-label="Choose who receives this email">
        <button type="button" role="radio" aria-checked={audience === "one"} className={audience === "one" ? "active" : ""} onClick={() => setAudience("one")}>One customer</button>
        <button type="button" role="radio" aria-checked={audience === "all"} className={audience === "all" ? "active" : ""} onClick={() => setAudience("all")}>All customers in the database</button>
      </div>

      {audience === "one" && <label>Customer
        <select value={userId} onChange={(event) => setUserId(event.target.value ? Number(event.target.value) : "")}>
          <option value="">Choose customer</option>
          {(customers.data || []).map((customer: any) => <option key={customer.id} value={customer.id}>{customer.name} — {customer.email}{customer.emailVerified ? "" : " (unverified)"}</option>)}
        </select>
      </label>}
      {audience === "one" && selectedCustomer && !selectedCustomer.emailVerified && <p className="settings-copy">This customer's inbox is not verified yet. Delivery may still succeed, but confirm the address before sending.</p>}
      {audience === "all" && <p className="settings-copy">Every customer with a usable email address receives one copy. Addresses are delivered privately (BCC) so no customer sees another.</p>}

      <label>Saved template
        <select value={templateId} onChange={(event) => applyTemplate(event.target.value)}>
          <option value="">Start from scratch</option>
          {templates.map((template) => <option key={template.id} value={template.id}>{template.name}</option>)}
        </select>
        <small>{templates.length ? "Templates are composed and saved under Messaging & Templates → Message Templates." : "No email templates saved yet. Create them under Messaging & Templates → Message Templates."}</small>
      </label>

      <label>Subject<input maxLength={200} value={subject} onChange={(event) => setSubject(event.target.value)} placeholder="Account update" /></label>

      <div className="email-composer-field">
        <span className="eyebrow">Message</span>
        <RichTextComposer value={html} onChange={setHtml} placeholder="Compose an email — headings, lists, links, images, colour and HTML source are all supported." ariaLabel="Email message body" minHeight={280} />
      </div>

      <label className="attachment-dropzone"><Paperclip size={15} /> Add attachments<input type="file" multiple hidden onChange={(event) => void addFiles(event.target.files)} /></label>
      {files.length > 0 && <div className="attachment-list">{files.map((file, index) => <div className="attachment-chip" key={`${file.filename}-${index}`}><FileText size={13} />{file.filename}<button type="button" aria-label={`Remove ${file.filename}`} onClick={() => setFiles((current) => current.filter((_, itemIndex) => itemIndex !== index))}>×</button></div>)}</div>}

      <button className="primary-button wide" onClick={submit} disabled={!canSend}>{send.isPending ? "Sending…" : <><Send size={14} /> Send email</>}</button>
      {!status.data?.smtpConfigured && <p className="settings-copy">Sending is disabled until the mail transport is configured and enabled under Email &amp; SMTP Settings.</p>}
    </div>

    <div className="settings-card email-ab">
      <div className="customer-panel-head">
        <div><div className="eyebrow">Campaign composer</div><h2><FlaskConical size={16} aria-hidden="true" /> A/B variants</h2><p>Draft two variants of the same campaign from an event template, preview both with sample data, then send Variant A and Variant B to two chosen recipients to compare them. This composer sends one message per variant through the existing broadcast path — it never invents results.</p></div>
      </div>

      <label>Base on an event template
        <select value={eventKey} onChange={(event) => loadEventIntoVariant(event.target.value, "A")}>
          <option value="">Start from scratch</option>
          {CUSTOMER_EMAIL_EVENTS.map((event) => <option key={event.key} value={event.key}>{event.label} · {event.category}</option>)}
        </select>
        <small>Loading an event fills Variant A with its default subject and body. Use “Copy A → B” to start Variant B from the same copy.</small>
      </label>

      <div className="email-ab-split">
        <label>Variant A share<input type="range" min={10} max={90} step={5} value={splitPct} onChange={(event) => setSplitPct(Number(event.target.value))} /></label>
        <span className="email-ab-split-figure" aria-live="polite">{splitPct}% A · {100 - splitPct}% B of a planned audience split</span>
        <button type="button" className="secondary-button" onClick={copyAToB}>Copy A → B</button>
      </div>

      <div className="email-ab-variants">
        <section className="email-ab-variant" aria-label="Variant A">
          <div className="email-ab-variant-head"><span className="email-ab-badge">Variant A</span><span className="email-ab-share">{splitPct}%</span></div>
          <label>Subject<input maxLength={CUSTOMER_EMAIL_SUBJECT_MAX} value={variantA.subject} onChange={(event) => setVariantA({ ...variantA, subject: event.target.value })} placeholder="Variant A subject" /></label>
          <label>Body<textarea rows={7} maxLength={CUSTOMER_EMAIL_BODY_MAX} value={variantA.body} onChange={(event) => setVariantA({ ...variantA, body: event.target.value })} placeholder="Variant A message body" spellCheck={true} /></label>
          <div className="email-ab-preview" aria-live="polite">
            <span className="email-ab-preview-heading">Preview · sample data · not sent</span>
            <strong>{variantA.subject || "Untitled variant A"}</strong>
            <p>{variantA.body ? renderCustomerEmailTemplate(variantA.body, VARIANT_PREVIEW_VALUES) : "Enter a body to preview it."}</p>
          </div>
          <label>Send Variant A to
            <select value={testUserA} onChange={(event) => setTestUserA(event.target.value ? Number(event.target.value) : "")}>
              <option value="">Choose recipient</option>
              {(customers.data || []).map((customer: any) => <option key={customer.id} value={customer.id}>{customer.name} — {customer.email}</option>)}
            </select>
          </label>
        </section>

        <section className="email-ab-variant" aria-label="Variant B">
          <div className="email-ab-variant-head"><span className="email-ab-badge">Variant B</span><span className="email-ab-share">{100 - splitPct}%</span></div>
          <label>Subject<input maxLength={CUSTOMER_EMAIL_SUBJECT_MAX} value={variantB.subject} onChange={(event) => setVariantB({ ...variantB, subject: event.target.value })} placeholder="Variant B subject" /></label>
          <label>Body<textarea rows={7} maxLength={CUSTOMER_EMAIL_BODY_MAX} value={variantB.body} onChange={(event) => setVariantB({ ...variantB, body: event.target.value })} placeholder="Variant B message body" spellCheck={true} /></label>
          <div className="email-ab-preview" aria-live="polite">
            <span className="email-ab-preview-heading">Preview · sample data · not sent</span>
            <strong>{variantB.subject || "Untitled variant B"}</strong>
            <p>{variantB.body ? renderCustomerEmailTemplate(variantB.body, VARIANT_PREVIEW_VALUES) : "Enter a body to preview it."}</p>
          </div>
          <label>Send Variant B to
            <select value={testUserB} onChange={(event) => setTestUserB(event.target.value ? Number(event.target.value) : "")}>
              <option value="">Choose recipient</option>
              {(customers.data || []).map((customer: any) => <option key={customer.id} value={customer.id}>{customer.name} — {customer.email}</option>)}
            </select>
          </label>
        </section>
      </div>

      <button className="primary-button wide" onClick={() => void submitAbTest()} disabled={!canSendAb}>{sendVariant.isPending ? "Queuing A/B test…" : <><FlaskConical size={14} /> Send A/B test</>}</button>

      <div className="email-ab-results" role="group" aria-label="Campaign results">
        <div className="email-ab-stat"><span>Variant A test sends · this session</span><strong><AnimatedNumber value={variantCounts.A} /></strong></div>
        <div className="email-ab-stat"><span>Variant B test sends · this session</span><strong><AnimatedNumber value={variantCounts.B} /></strong></div>
        <div className="email-ab-not-tracked" role="note">
          <strong>Open and click statistics are not recorded for email.</strong>
          <span>Delivery, open and click tracking is not implemented in the current system, so no open or click rate is shown for either variant. The counts above are test sends performed in this session — they are not engagement metrics.</span>
        </div>
      </div>

      {campaignMessage && <div role={campaignIsError ? "alert" : "status"} className={campaignIsError ? "communication-alert" : "test-notice"}>{campaignIsError ? <AlertCircle size={15} /> : <Check size={15} />}<span>{campaignMessage}</span></div>}
    </div>

    {message && <div role={messageIsError ? "alert" : "status"} className={messageIsError ? "communication-alert" : "test-notice"}>{messageIsError ? <AlertCircle size={15} /> : <Check size={15} />}<span>{message}</span></div>}
  </div>;
}
