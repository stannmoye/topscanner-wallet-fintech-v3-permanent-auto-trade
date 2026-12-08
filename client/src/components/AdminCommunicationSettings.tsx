import { useEffect, useState } from "react";
import { AlertCircle, BookMarked, Check, Copy, ExternalLink, MessageSquare, Plus, RefreshCw, Save, ShieldCheck, Trash2, WalletCards } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { RichTextComposer } from "./RichTextComposer";
import {
  COMMUNICATION_TEMPLATE_DEFINITIONS,
  DEFAULT_COMMUNICATION_SETTINGS,
  REUSABLE_TEMPLATE_CHANNELS,
  createReusableTemplateId,
  renderMessageTemplate,
  validateCommunicationSettings,
  type CommunicationSettings,
  type CommunicationTemplateKey,
  type ReusableTemplate,
  type ReusableTemplateChannel,
} from "@shared/communication";

const PREVIEW_VALUES = {
  customerName: "Alex Morgan",
  customerEmail: "alex@example.com",
  platformName: "Arbitrade",
  date: "24 Oct 2026",
  reference: "ACT-123456",
};

const CHANNEL_LABELS: Record<ReusableTemplateChannel, string> = {
  email: "Email",
  whatsapp: "WhatsApp",
  both: "Email & WhatsApp",
};

export function AdminCommunicationSettings() {
  const settingsQuery = trpc.adminOperations.communicationSettings.useQuery(undefined, {
    retry: 2,
    staleTime: 30000,
    refetchOnWindowFocus: false,
  });
  const save = trpc.adminOperations.updateCommunicationSettings.useMutation({
    onSuccess: (savedSettings) => {
      setDraft(savedSettings);
      setDirty(false);
      setStatus("Message templates saved. Email sending and the WhatsApp sender can now load them.");
      setStatusIsError(false);
    },
    onError: (error) => {
      setStatus(error.message || "Message templates could not be saved.");
      setStatusIsError(true);
    },
  });
  const [draft, setDraft] = useState<CommunicationSettings>(DEFAULT_COMMUNICATION_SETTINGS);
  const [selectedTemplate, setSelectedTemplate] = useState<CommunicationTemplateKey>("generalSupport");
  const [selectedLibraryId, setSelectedLibraryId] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [status, setStatus] = useState("");
  const [statusIsError, setStatusIsError] = useState(false);

  useEffect(() => {
    if (settingsQuery.data && !dirty) setDraft(settingsQuery.data);
  }, [settingsQuery.data, dirty]);

  const patchDraft = (update: (current: CommunicationSettings) => CommunicationSettings) => {
    setDraft(current => update(current));
    setDirty(true);
    setStatus("");
    setStatusIsError(false);
  };
  const patchTemplate = (key: CommunicationTemplateKey, update: Partial<CommunicationSettings["templates"][CommunicationTemplateKey]>) => {
    patchDraft(current => ({
      ...current,
      templates: {
        ...current.templates,
        [key]: { ...current.templates[key], ...update },
      },
    }));
  };

  const library = draft.templateLibrary;
  const selectedLibrary = library.find(template => template.id === selectedLibraryId) || null;
  const patchLibrary = (id: string, update: Partial<ReusableTemplate>) => {
    patchDraft(current => ({
      ...current,
      templateLibrary: current.templateLibrary.map(template => template.id === id ? { ...template, ...update } : template),
    }));
  };
  const addLibraryTemplate = () => {
    const id = createReusableTemplateId();
    patchDraft(current => ({
      ...current,
      templateLibrary: [...current.templateLibrary, { id, name: "", channel: "email", subject: "", body: "" }],
    }));
    setSelectedLibraryId(id);
  };
  const removeLibraryTemplate = (id: string) => {
    patchDraft(current => ({
      ...current,
      templateLibrary: current.templateLibrary.filter(template => template.id !== id),
    }));
    if (selectedLibraryId === id) setSelectedLibraryId(null);
  };
  // A/B pairing: clone the selected template into a second library entry so an
  // administrator can edit two variants of the same campaign. This library stores
  // copy only — it never sends. Variants are sent from Email sending & status.
  const duplicateAsVariantB = (template: ReusableTemplate) => {
    const id = createReusableTemplateId();
    patchDraft(current => ({
      ...current,
      templateLibrary: [...current.templateLibrary, {
        id,
        name: `${template.name || "Untitled template"} (B variant)`,
        channel: template.channel,
        subject: template.subject,
        body: template.body,
      }],
    }));
    setSelectedLibraryId(id);
  };

  const validationErrors = validateCommunicationSettings(draft);
  const selectedDefinition = COMMUNICATION_TEMPLATE_DEFINITIONS.find(item => item.key === selectedTemplate) || COMMUNICATION_TEMPLATE_DEFINITIONS[0];
  const selectedMessage = draft.templates[selectedTemplate];
  const previewMessage = renderMessageTemplate(selectedMessage.body, PREVIEW_VALUES);
  const canSave = Boolean(settingsQuery.data) && !settingsQuery.isFetching && !save.isPending && validationErrors.length === 0;

  return (
    <div className="arb-page portal-page communication-settings-page">
      <div className="portal-page-top">
        <div>
          <div className="eyebrow">Reusable message copy</div>
          <h1>Message templates</h1>
          <p>Compose and save message templates once, then load them into Email sending or the WhatsApp sender. This menu composes and saves copy only — it never sends a message.</p>
        </div>
        <span className="admin-live-chip"><span className="pulse" /> Administrator controlled</span>
      </div>

      {settingsQuery.isLoading && <div className="test-notice" role="status"><RefreshCw size={15} /> Loading saved templates…</div>}
      {settingsQuery.isError && !settingsQuery.data && (
        <div className="communication-alert" role="alert">
          <AlertCircle size={17} />
          <div><strong>Saved templates could not be loaded.</strong><span>Your edits are not discarded, but saving remains disabled until the current templates load.</span></div>
          <button type="button" className="secondary-button" onClick={() => void settingsQuery.refetch()} disabled={settingsQuery.isFetching}><RefreshCw size={14} /> Retry</button>
        </div>
      )}
      {status && <div className={statusIsError ? "communication-alert" : "test-notice"} role={statusIsError ? "alert" : "status"}>{statusIsError ? <AlertCircle size={15} /> : <Check size={15} />}{status}</div>}

      <section className="settings-card communication-config-card" aria-labelledby="communication-library-heading">
        <div className="communication-card-heading">
          <span className="communication-card-icon"><BookMarked size={19} /></span>
          <div><div className="eyebrow">Reusable template library</div><h2 id="communication-library-heading">Saved templates</h2><p>Write a template once and reuse it in Email sending or the WhatsApp sender. Choose the channel each template belongs to, then load it in the matching composer. To prepare an A/B test, duplicate a template as a B variant and edit the copy.</p></div>
          <button type="button" className="secondary-button" onClick={addLibraryTemplate}><Plus size={14} /> New template</button>
        </div>
        {library.length === 0 ? (
          <div className="communication-library-empty"><BookMarked size={20} /><strong>No saved templates yet.</strong><span>Select “New template” to compose your first reusable message.</span></div>
        ) : (
          <div className="communication-template-layout">
            <nav className="communication-template-nav" aria-label="Saved templates">
              {library.map(template => (
                <button
                  key={template.id}
                  type="button"
                  className={selectedLibraryId === template.id ? "active" : ""}
                  aria-current={selectedLibraryId === template.id ? "true" : undefined}
                  onClick={() => setSelectedLibraryId(template.id)}
                >
                  <span><strong>{template.name || "Untitled template"}</strong><small>{template.subject || "No subject"}</small></span>
                  <em className="enabled">{CHANNEL_LABELS[template.channel]}</em>
                </button>
              ))}
            </nav>
            <div className="communication-template-editor">
              {selectedLibrary ? (
                <>
                  <div className="communication-template-editor-head">
                    <div><span className="eyebrow">Template editor</span><h3>{selectedLibrary.name || "Untitled template"}</h3></div>
                    <div className="communication-template-editor-actions">
                      <button type="button" className="secondary-button" onClick={() => duplicateAsVariantB(selectedLibrary)}><Copy size={14} /> Duplicate as B variant</button>
                      <button type="button" className="secondary-button" onClick={() => removeLibraryTemplate(selectedLibrary.id)}><Trash2 size={14} /> Remove</button>
                    </div>
                  </div>
                  <p className="settings-copy"><Copy size={13} aria-hidden="true" /> “Duplicate as B variant” copies this template into a second saved template so you can edit two versions of the same campaign. The library stores copy only — it never sends. Send Variant A and Variant B to different recipients from Email &amp; SMTP → Email Sending &amp; Status.</p>
                  <label className="communication-field">Template name
                    <input value={selectedLibrary.name} maxLength={120} onChange={event => patchLibrary(selectedLibrary.id, { name: event.target.value })} placeholder="e.g. Monthly account update" />
                  </label>
                  <label className="communication-field">Channel
                    <select value={selectedLibrary.channel} onChange={event => patchLibrary(selectedLibrary.id, { channel: event.target.value as ReusableTemplateChannel })}>
                      {REUSABLE_TEMPLATE_CHANNELS.map(channel => <option key={channel} value={channel}>{CHANNEL_LABELS[channel]}</option>)}
                    </select>
                    <small>Email templates appear in Email sending; WhatsApp templates appear in the WhatsApp sender; “Email &amp; WhatsApp” appears in both.</small>
                  </label>
                  <label className="communication-field">Subject / title
                    <input value={selectedLibrary.subject} maxLength={200} onChange={event => patchLibrary(selectedLibrary.id, { subject: event.target.value })} placeholder="Shown as the email subject (optional for WhatsApp)" />
                  </label>
                  <div className="communication-field">
                    <span>Message body</span>
                    <RichTextComposer value={selectedLibrary.body} onChange={(html) => patchLibrary(selectedLibrary.id, { body: html })} placeholder="Compose the reusable message…" ariaLabel="Template message body" minHeight={200} />
                  </div>
                </>
              ) : (
                <div className="communication-library-empty"><MessageSquare size={20} /><strong>Select a template to edit.</strong><span>Choose a template on the left, or create a new one.</span></div>
              )}
            </div>
          </div>
        )}
      </section>

      <section className="settings-card communication-config-card" aria-labelledby="communication-template-heading">
        <div className="communication-card-heading">
          <span className="communication-card-icon"><MessageSquare size={19} /></span>
          <div><div className="eyebrow">Customer support copy</div><h2 id="communication-template-heading">Support message templates</h2><p>Customize the message title and text shown for each support topic. Enabled templates appear in the customer WhatsApp message selector.</p></div>
        </div>
        <div className="communication-template-layout">
          <nav className="communication-template-nav" aria-label="Support templates">
            {COMMUNICATION_TEMPLATE_DEFINITIONS.map(definition => (
              <button
                key={definition.key}
                type="button"
                className={selectedTemplate === definition.key ? "active" : ""}
                aria-current={selectedTemplate === definition.key ? "true" : undefined}
                onClick={() => setSelectedTemplate(definition.key)}
              >
                <span><strong>{definition.label}</strong><small>{definition.description}</small></span>
                <em className={draft.templates[definition.key].enabled ? "enabled" : ""}>{draft.templates[definition.key].enabled ? "Enabled" : "Hidden"}</em>
              </button>
            ))}
          </nav>
          <div className="communication-template-editor">
            <div className="communication-template-editor-head"><div><span className="eyebrow">Template editor</span><h3>{selectedDefinition.label}</h3></div><label className="communication-template-toggle"><input type="checkbox" checked={selectedMessage.enabled} onChange={event => patchTemplate(selectedTemplate, { enabled: event.target.checked })} /> Available to customers</label></div>
            <label className="communication-field">Message title
              <input value={selectedMessage.title} maxLength={120} onChange={event => patchTemplate(selectedTemplate, { title: event.target.value })} />
            </label>
            <label className="communication-field">Message body
              <textarea value={selectedMessage.body} rows={8} maxLength={3000} onChange={event => patchTemplate(selectedTemplate, { body: event.target.value })} spellCheck={true} />
              <small>{selectedMessage.body.length.toLocaleString()} / 3,000 characters. Keep messages helpful and never ask for passwords, one-time codes, recovery phrases or private keys.</small>
            </label>
            <div className="communication-placeholder-list"><strong>Supported placeholders</strong><span>{"{{customerName}}"}</span><span>{"{{customerEmail}}"}</span><span>{"{{platformName}}"}</span><span>{"{{date}}"}</span><span>{"{{reference}}"}</span></div>
            <div className="communication-preview" aria-live="polite">
              <div className="communication-preview-heading"><span>Live preview</span><span>Sample customer data · not sent</span></div>
              <strong>{selectedMessage.title || "Untitled message"}</strong>
              <p>{previewMessage || "Enter a message body to preview its text."}</p>
            </div>
          </div>
        </div>
      </section>

      <section className="settings-card communication-config-card" aria-labelledby="communication-wallet-provider-heading">
        <div className="communication-card-heading">
          <span className="communication-card-icon"><WalletCards size={19} /></span>
          <div><div className="eyebrow">Future integration readiness</div><h2 id="communication-wallet-provider-heading">Wallet provider details</h2><p>Record the provider the team intends to evaluate so its integration details are available to administrators later.</p></div>
          <span className="communication-state-pill inactive">Not connected</span>
        </div>
        <div className="communication-inline-note"><ShieldCheck size={15} /><span>Provider execution is not implemented or enabled by this form. No API keys or account passwords are accepted here. A real adapter, private server-side credentials, sandbox verification and explicit approval are still required.</span></div>
        <div className="communication-form-grid">
          <label className="communication-field">Planned provider name
            <input value={draft.walletProvider.providerName} maxLength={120} onChange={event => patchDraft(current => ({ ...current, walletProvider: { ...current.walletProvider, providerName: event.target.value } }))} placeholder="Provider to evaluate later" />
          </label>
          <label className="communication-field">Internal account / connection label
            <input value={draft.walletProvider.accountLabel} maxLength={160} onChange={event => patchDraft(current => ({ ...current, walletProvider: { ...current.walletProvider, accountLabel: event.target.value } }))} placeholder="For example, primary wallet provider" />
          </label>
          <label className="communication-field communication-field-wide">Official provider documentation URL <span className="communication-optional">Optional</span>
            <input type="url" value={draft.walletProvider.documentationUrl} maxLength={500} onChange={event => patchDraft(current => ({ ...current, walletProvider: { ...current.walletProvider, documentationUrl: event.target.value } }))} placeholder="https://provider.example/docs" autoComplete="off" />
            <small>HTTPS only. This records a documentation reference; it does not establish a live connection.</small>
            {draft.walletProvider.documentationUrl && !/^https:\/\//i.test(draft.walletProvider.documentationUrl.trim()) && <span className="communication-field-error">Use a secure HTTPS URL.</span>}
          </label>
          {draft.walletProvider.documentationUrl && /^https:\/\//i.test(draft.walletProvider.documentationUrl.trim()) && (
            <a className="communication-doc-link" href={draft.walletProvider.documentationUrl} target="_blank" rel="noopener noreferrer"><ExternalLink size={14} /> Review provider documentation</a>
          )}
        </div>
      </section>

      {validationErrors.length > 0 && <div className="communication-validation-summary" role="alert"><strong>Resolve these settings before saving.</strong>{validationErrors.map(error => <span key={error}>{error}</span>)}</div>}
      <div className="communication-save-bar">
        <div><ShieldCheck size={16} /><span>Saved values are stored in the existing settings registry with the administrator ID. Provider secrets are never stored here.</span></div>
        <button type="button" className="primary-button" onClick={() => save.mutate(draft)} disabled={!canSave}>
          <Save size={15} /> {save.isPending ? "Saving templates…" : "Save message templates"}
        </button>
      </div>
    </div>
  );
}
