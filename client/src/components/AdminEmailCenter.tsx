import { useMemo, useState } from "react";
import { AlertCircle, Check, FileText, Paperclip, Send } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { visibilityAwareRefetchInterval } from "../visibility-aware-polling";
import { RichTextComposer } from "./RichTextComposer";
import type { ReusableTemplate } from "@shared/communication";

type Attachment = { filename: string; content: string; contentType?: string };
type Audience = "one" | "all";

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

    {message && <div role={messageIsError ? "alert" : "status"} className={messageIsError ? "communication-alert" : "test-notice"}>{messageIsError ? <AlertCircle size={15} /> : <Check size={15} />}<span>{message}</span></div>}
  </div>;
}
