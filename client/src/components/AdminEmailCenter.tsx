import { useRef, useState } from "react";
import { Paperclip, Send } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { visibilityAwareRefetchInterval } from "../visibility-aware-polling";

export function AdminEmailCenter() {
  const customers = trpc.adminOperations.customers.useQuery(undefined, { refetchInterval: (query) => visibilityAwareRefetchInterval(15000, query.state.fetchFailureCount) });
  const status = trpc.adminOperations.emailStatus.useQuery(undefined, { refetchInterval: (query) => visibilityAwareRefetchInterval(15000, query.state.fetchFailureCount) });
  const recipients = trpc.adminOperations.emailRecipients.useQuery();
  const editor = useRef<HTMLDivElement>(null);

  const [userId, setUserId] = useState<number | "">("");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [broadcastSubject, setBroadcastSubject] = useState("");
  const [files, setFiles] = useState<{ filename: string; content: string; contentType?: string }[]>([]);
  const [message, setMessage] = useState("");

  const send = trpc.adminOperations.sendCustomerEmail.useMutation({ onSuccess: () => { setMessage("Message queued. It will send only after SMTP is configured and the customer inbox is verified."); setSubject(""); setBody(""); }, onError: e => setMessage(e.message) });
  const test = trpc.adminOperations.sendTestEmail.useMutation({ onSuccess: () => setMessage("Test message queued for delivery. Check the recipient inbox after SMTP processes the outbox."), onError: e => setMessage(e.message) });
  const compose = trpc.adminOperations.composeEmail.useMutation();
  const reports = trpc.adminOperations.runDailyReports.useMutation();

  const selectedCustomer = (customers.data || []).find((c: any) => c.id === userId);

  const encode = (file: File) => new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1] || "");
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });

  const addFiles = async (list: FileList | null) => {
    if (!list) return;
    const added: { filename: string; content: string; contentType?: string }[] = [];
    for (const file of Array.from(list).slice(0, 10)) {
      if (file.size > 25_000_000) continue;
      added.push({ filename: file.name, content: await encode(file), contentType: file.type || "application/octet-stream" });
    }
    setFiles(current => [...current, ...added].slice(0, 10));
  };

  const submitBroadcast = async () => {
    const html = editor.current?.innerHTML || "";
    if (!selected.length || !broadcastSubject.trim() || !html.trim()) {
      setMessage("Choose recipients, a subject, and message content."); return;
    }
    try {
      await compose.mutateAsync({ recipients: selected, subject: broadcastSubject, htmlBody: html, attachments: files });
      setMessage("Message sent to the selected recipients.");
      setBroadcastSubject(""); setFiles([]); if (editor.current) editor.current.innerHTML = "";
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Message delivery failed.");
    }
  };

  return <div className="portal-page arb-page">
    <div className="portal-page-top"><div><div className="eyebrow">Outbound communication</div><h1>Email sending &amp; status</h1><p>This menu owns every outbound message. Check the shared mail transport, send one-to-one to a verified customer, and compose to admin recipients. Configure the transport under Email &amp; SMTP → Email &amp; SMTP Settings.</p></div></div>
    <div className="settings-card"><div className="customer-panel-head"><div><div className="eyebrow">Transport status</div><h2>{status.data?.smtpConfigured ? "SMTP configured" : "SMTP not configured"}</h2></div><span className={status.data?.smtpConfigured ? "admin-live-chip" : "status-pill warning"}>{status.data?.smtpConfigured ? "Ready" : "Disabled"}</span></div>
      <p className="settings-copy">The mail transport is configured once under Email &amp; SMTP → Email &amp; SMTP Settings. Credentials are stored server-side, encrypted, and are never returned to the browser. No email is sent while the transport is disabled.</p>
      <p className="settings-copy">Daily digest: {status.data?.dailyDigestSchedule ? `${status.data.dailyDigestSchedule.time} · ${status.data.dailyDigestSchedule.timezone}` : "not configured (set EMAIL_DAILY_DIGEST_TIME and EMAIL_DAILY_DIGEST_TIMEZONE on the host)"}.</p>
      <button type="button" className="secondary-button" onClick={() => test.mutate({})} disabled={test.isPending || !status.data?.smtpConfigured}>{test.isPending ? "Queuing…" : "Send test to admin inbox"}</button>
    </div>
    <div className="settings-card"><div className="eyebrow">Customer message</div><h2>Send one email to one customer</h2>
      <label>Customer<select value={userId} onChange={e => setUserId(e.target.value ? Number(e.target.value) : "")}><option value="">Choose customer</option>{(customers.data || []).map((customer: any) => <option key={customer.id} value={customer.id}>{customer.name} — {customer.email} {customer.emailVerified ? "(verified)" : "(unverified)"}</option>)}</select></label>
      {selectedCustomer && <p className="settings-copy">Inbox: {selectedCustomer.emailVerified ? "verified" : "not verified"}. Direct mail is blocked until the customer verifies the inbox.</p>}
      <label>Subject<input maxLength={160} value={subject} onChange={e => setSubject(e.target.value)} /></label>
      <label>Message<textarea rows={7} maxLength={8000} value={body} onChange={e => setBody(e.target.value)} /></label>
      <button className="primary-button" disabled={!selectedCustomer?.emailVerified || !subject.trim() || !body.trim() || send.isPending} onClick={() => selectedCustomer && send.mutate({ userId: selectedCustomer.id, subject, body })}>{send.isPending ? "Queuing…" : "Queue email"}</button>
      {selectedCustomer?.emailVerified && <button type="button" className="secondary-button" disabled={!status.data?.smtpConfigured || test.isPending} onClick={() => test.mutate({ userId: selectedCustomer.id })}>Send test to selected customer</button>}
    </div>
    <div className="settings-card"><div className="eyebrow">Recipient broadcast</div><h2>Compose to admin recipients</h2>
      <p className="settings-copy">Messages use the same saved transport as supported system emails. Confirm recipients and content before sending.</p>
      <div className="recipient-picker">{(recipients.data || []).map((recipient: any) => <label key={recipient.email}><input type="checkbox" checked={selected.includes(recipient.email)} onChange={event => setSelected(current => event.target.checked ? [...current, recipient.email] : current.filter(item => item !== recipient.email))} /><span><strong>{recipient.name || recipient.email}</strong><small>{recipient.email}</small></span></label>)}</div>
      <label>Subject<input value={broadcastSubject} onChange={event => setBroadcastSubject(event.target.value)} placeholder="Account update" maxLength={200} /></label>
      <div className="rich-toolbar"><button type="button" onClick={() => document.execCommand("bold")}><b>B</b></button><button type="button" onClick={() => document.execCommand("italic")}><i>I</i></button><button type="button" onClick={() => document.execCommand("insertUnorderedList")}>• List</button><button type="button" onClick={() => { const url = window.prompt("Link URL"); if (url && /^https?:\/\//i.test(url)) document.execCommand("createLink", false, url); }}>Link</button></div>
      <div ref={editor} className="rich-editor" contentEditable suppressContentEditableWarning data-placeholder="Compose an email to selected recipients…" />
      <label className="attachment-dropzone"><Paperclip size={15} /> Add attachments<input type="file" multiple hidden onChange={event => addFiles(event.target.files)} /></label>
      {files.map((file, index) => <div className="attachment-chip" key={`${file.filename}-${index}`}>{file.filename}<button type="button" onClick={() => setFiles(current => current.filter((_, itemIndex) => itemIndex !== index))}>×</button></div>)}
      <button className="primary-button wide" onClick={submitBroadcast} disabled={compose.isPending || !status.data?.smtpConfigured}><Send size={14} />{compose.isPending ? "Sending…" : "Send email"}</button>
      <button className="secondary-button wide" onClick={() => reports.mutate({ force: true })} disabled={reports.isPending}>{reports.isPending ? "Running reports…" : "Run daily reports now"}</button>
    </div>
    {message && <div role="status" className="test-notice">{message}</div>}
  </div>;
}
