import { useEffect, useState } from "react";
import { AlertCircle, ArrowDown, ArrowUp, Check, Plus, RefreshCw, Save, ScrollText, ShieldCheck, Trash2 } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { DEFAULT_CUSTOMER_TERMS, MAX_TERMS_SECTIONS, type CustomerTermsContent, type CustomerTermsSection } from "@shared/customer-terms";

/** A blank, safe starting draft so the editor never opens with undefined fields. */
function emptyDraft(): CustomerTermsContent {
  return { ...DEFAULT_CUSTOMER_TERMS, sections: DEFAULT_CUSTOMER_TERMS.sections.map((section) => ({ ...section })) };
}

export function AdminCustomerTerms() {
  const settingsQuery = trpc.adminOperations.customerTerms.get.useQuery(undefined, {
    retry: 2,
    staleTime: 30000,
    refetchOnWindowFocus: false,
  });
  const historyQuery = trpc.adminOperations.customerTerms.history.useQuery({ limit: 25 }, {
    staleTime: 15000,
    refetchOnWindowFocus: false,
  });
  const save = trpc.adminOperations.customerTerms.save.useMutation({
    onSuccess: async () => {
      setDraft((current) => ({ ...current }));
      setDirty(false);
      setStatus("Terms & Conditions saved. New customers will be greeted with this version on their first sign-in.");
      setStatusIsError(false);
      await Promise.all([settingsQuery.refetch(), historyQuery.refetch()]);
    },
    onError: (error) => {
      setStatus(error.message || "The Terms & Conditions could not be saved.");
      setStatusIsError(true);
    },
  });

  const [draft, setDraft] = useState<CustomerTermsContent>(emptyDraft);
  const [reason, setReason] = useState("");
  const [dirty, setDirty] = useState(false);
  const [status, setStatus] = useState("");
  const [statusIsError, setStatusIsError] = useState(false);

  useEffect(() => {
    if (settingsQuery.data && !dirty) {
      setDraft({ ...settingsQuery.data, sections: settingsQuery.data.sections.map((section) => ({ ...section })) });
    }
  }, [settingsQuery.data, dirty]);

  const patch = (update: Partial<CustomerTermsContent>) => {
    setDraft((current) => ({ ...current, ...update }));
    setDirty(true);
    setStatus("");
    setStatusIsError(false);
  };

  const patchSection = (index: number, update: Partial<CustomerTermsSection>) => {
    setDraft((current) => ({
      ...current,
      sections: current.sections.map((section, position) => (position === index ? { ...section, ...update } : section)),
    }));
    setDirty(true);
    setStatus("");
    setStatusIsError(false);
  };

  const addSection = () => {
    if (draft.sections.length >= MAX_TERMS_SECTIONS) return;
    patch({ sections: [...draft.sections, { heading: `${draft.sections.length + 1}. New section`, body: "" }] });
  };

  const removeSection = (index: number) => {
    patch({ sections: draft.sections.filter((_, position) => position !== index) });
  };

  const moveSection = (index: number, direction: -1 | 1) => {
    const target = index + direction;
    if (target < 0 || target >= draft.sections.length) return;
    const next = draft.sections.slice();
    const [item] = next.splice(index, 1);
    next.splice(target, 0, item);
    patch({ sections: next });
  };

  const validationErrors: string[] = [];
  if (!draft.version.trim()) validationErrors.push("A version is required so acceptances can be tracked.");
  if (!draft.title.trim()) validationErrors.push("A page title is required.");
  if (!draft.sections.length) validationErrors.push("At least one Terms section is required.");
  draft.sections.forEach((section) => {
    if (!section.body.trim()) validationErrors.push(`“${section.heading || "Untitled section"}” needs body text.`);
  });
  const canSave = Boolean(settingsQuery.data) && !settingsQuery.isFetching && !save.isPending && validationErrors.length === 0;

  const submit = () => {
    const trimmedReason = reason.trim();
    if (trimmedReason.length < 5) {
      setStatus("Add an administrator note of at least 5 characters describing this change — it is recorded in the audit trail.");
      setStatusIsError(true);
      return;
    }
    save.mutate({ content: draft, reason: trimmedReason });
  };

  const resetToDefault = () => {
    setDraft(emptyDraft());
    setDirty(true);
    setStatus("Loaded the shipped default wording. Save to publish it, or continue editing.");
    setStatusIsError(false);
  };

  return (
    <div className="arb-page portal-page communication-settings-page customer-terms-page">
      <div className="portal-page-top">
        <div>
          <div className="eyebrow">Customer first-login agreement</div>
          <h1>Terms &amp; Conditions</h1>
          <p>Author the full-page agreement every customer is greeted with on their first sign-in. Customers must actively accept the live version before the portal opens; acceptance is recorded per version, so later sign-ins skip the page until you publish a new version.</p>
        </div>
        <span className="admin-live-chip"><span className="pulse" /> Administrator controlled</span>
      </div>

      {settingsQuery.isLoading && <div className="test-notice" role="status"><RefreshCw size={15} /> Loading the Terms &amp; Conditions…</div>}
      {settingsQuery.isError && !settingsQuery.data && (
        <div className="communication-alert" role="alert">
          <AlertCircle size={17} />
          <div><strong>The Terms &amp; Conditions could not be loaded.</strong><span>Your edits are not discarded, but saving remains disabled until the stored document loads.</span></div>
          <button type="button" className="secondary-button" onClick={() => void settingsQuery.refetch()} disabled={settingsQuery.isFetching}><RefreshCw size={14} /> Retry</button>
        </div>
      )}
      {status && <div className={statusIsError ? "communication-alert" : "test-notice"} role={statusIsError ? "alert" : "status"}>{statusIsError ? <AlertCircle size={15} /> : <Check size={15} />}{status}</div>}

      <section className="settings-card communication-config-card" aria-labelledby="terms-heading">
        <div className="communication-card-heading">
          <span className="communication-card-icon"><ScrollText size={19} /></span>
          <div>
            <div className="eyebrow">Page header</div>
            <h2 id="terms-heading">How the agreement opens</h2>
            <p>The version, heading and introductory copy shown at the top of the full-page agreement.</p>
          </div>
          <span className="communication-state-pill ready">{draft.version.trim() ? `v${draft.version.trim()}` : "No version"}</span>
        </div>

        <div className="communication-form-grid">
          <label className="communication-field">Version
            <input value={draft.version} maxLength={40} onChange={(event) => patch({ version: event.target.value })} placeholder="1.0" />
            <small>Displayed to customers and stored with each acceptance. Bump it to re-ask every customer.</small>
          </label>
          <label className="communication-field">Eyebrow label
            <input value={draft.eyebrow} maxLength={600} onChange={(event) => patch({ eyebrow: event.target.value })} placeholder="Legal · Customer agreement" />
            <small>The small label above the title.</small>
          </label>
          <label className="communication-field communication-field-wide">Page title
            <input value={draft.title} maxLength={200} onChange={(event) => patch({ title: event.target.value })} placeholder="Terms & Conditions" />
          </label>
          <label className="communication-field communication-field-wide">Subtitle
            <input value={draft.subtitle} maxLength={8000} onChange={(event) => patch({ subtitle: event.target.value })} placeholder="Please read this agreement carefully before you enter the platform." />
          </label>
          <label className="communication-field communication-field-wide">Introduction
            <textarea value={draft.intro} maxLength={8000} rows={4} onChange={(event) => patch({ intro: event.target.value })} placeholder="Welcome to Arbitrade…" />
            <small>The lead paragraph shown before the numbered sections.</small>
          </label>
        </div>
      </section>

      <section className="settings-card communication-config-card" aria-labelledby="terms-sections-heading">
        <div className="communication-card-heading">
          <span className="communication-card-icon"><ScrollText size={19} /></span>
          <div>
            <div className="eyebrow">Agreement body</div>
            <h2 id="terms-sections-heading">Sections</h2>
            <p>Each section has a heading and a body. Separate paragraphs inside a body with a blank line.</p>
          </div>
        </div>

        <div className="customer-terms-section-list">
          {draft.sections.map((section, index) => (
            <article className="customer-terms-section-card" key={index}>
              <div className="customer-terms-section-head">
                <span className="customer-terms-section-number">{index + 1}</span>
                <label className="communication-field">Heading
                  <input value={section.heading} maxLength={200} onChange={(event) => patchSection(index, { heading: event.target.value })} placeholder="1. Section heading" />
                </label>
                <div className="customer-terms-section-tools">
                  <button type="button" className="secondary-button" aria-label="Move section up" disabled={index === 0} onClick={() => moveSection(index, -1)}><ArrowUp size={14} /></button>
                  <button type="button" className="secondary-button" aria-label="Move section down" disabled={index === draft.sections.length - 1} onClick={() => moveSection(index, 1)}><ArrowDown size={14} /></button>
                  <button type="button" className="secondary-button" aria-label="Remove section" disabled={draft.sections.length <= 1} onClick={() => removeSection(index)}><Trash2 size={14} /></button>
                </div>
              </div>
              <label className="communication-field">Body
                <textarea value={section.body} maxLength={8000} rows={6} onChange={(event) => patchSection(index, { body: event.target.value })} placeholder="Write the section text. Leave a blank line between paragraphs." />
              </label>
            </article>
          ))}
        </div>
        <button type="button" className="secondary-button" disabled={draft.sections.length >= MAX_TERMS_SECTIONS} onClick={addSection}><Plus size={14} /> Add section</button>
      </section>

      <section className="settings-card communication-config-card" aria-labelledby="terms-consent-heading">
        <div className="communication-card-heading">
          <span className="communication-card-icon"><ShieldCheck size={19} /></span>
          <div>
            <div className="eyebrow">Consent wording</div>
            <h2 id="terms-consent-heading">Yes / no question and buttons</h2>
            <p>The question, the two answers, and the labels on the buttons customers press to accept, decline or sign out.</p>
          </div>
        </div>

        <div className="communication-form-grid">
          <label className="communication-field communication-field-wide">Question
            <input value={draft.acceptanceQuestion} maxLength={600} onChange={(event) => patch({ acceptanceQuestion: event.target.value })} placeholder="Do you agree to these Terms & Conditions?" />
          </label>
          <label className="communication-field">Yes answer
            <input value={draft.yesLabel} maxLength={600} onChange={(event) => patch({ yesLabel: event.target.value })} placeholder="Yes, I agree" />
          </label>
          <label className="communication-field">No answer
            <input value={draft.noLabel} maxLength={600} onChange={(event) => patch({ noLabel: event.target.value })} placeholder="No, I do not agree" />
          </label>
          <label className="communication-field">Accept button
            <input value={draft.acceptButtonLabel} maxLength={600} onChange={(event) => patch({ acceptButtonLabel: event.target.value })} placeholder="Accept & enter the portal" />
          </label>
          <label className="communication-field">Decline heading
            <input value={draft.declineTitle} maxLength={600} onChange={(event) => patch({ declineTitle: event.target.value })} placeholder="You must accept to continue" />
          </label>
          <label className="communication-field communication-field-wide">Decline message
            <textarea value={draft.declineMessage} maxLength={8000} rows={3} onChange={(event) => patch({ declineMessage: event.target.value })} placeholder="You indicated that you do not agree…" />
          </label>
          <label className="communication-field communication-field-wide">Footnote
            <textarea value={draft.footnote} maxLength={8000} rows={2} onChange={(event) => patch({ footnote: event.target.value })} placeholder="This agreement is recorded against your account…" />
          </label>
        </div>
      </section>

      <div className="communication-inline-note"><ShieldCheck size={15} /><span>The customer must select “{draft.yesLabel || "Yes"}” and press accept before the portal opens. A decline is recorded but never unlocks the portal. The document is stored in the server-side settings registry and each save is written to the administrator audit trail.</span></div>

      <div className="customer-terms-save-row">
        <label className="communication-field">Administrator note
          <input value={reason} maxLength={500} onChange={(event) => setReason(event.target.value)} placeholder="Describe this change (recorded in the audit trail)" />
        </label>
        <button type="button" className="secondary-button" onClick={resetToDefault}>Load shipped default</button>
      </div>

      {validationErrors.length > 0 && <div className="communication-validation-summary" role="alert"><strong>Resolve these before saving.</strong>{validationErrors.map((error) => <span key={error}>{error}</span>)}</div>}

      <div className="communication-save-bar">
        <div><ShieldCheck size={16} /><span>{dirty ? "You have unsaved changes." : "All changes saved."} Publishing a new version re-asks every customer on their next sign-in.</span></div>
        <button type="button" className="primary-button" onClick={submit} disabled={!canSave}>
          <Save size={15} /> {save.isPending ? "Saving…" : "Save Terms & Conditions"}
        </button>
      </div>

      <section className="settings-card" aria-labelledby="terms-history-heading">
        <div className="eyebrow">Audit</div>
        <h2 id="terms-history-heading">Recent activity</h2>
        {historyQuery.isLoading && <p className="auth-subtitle">Loading the audit trail…</p>}
        {historyQuery.data && historyQuery.data.length === 0 && <p className="auth-subtitle">No saves or acceptances recorded yet.</p>}
        <div className="customer-terms-history">
          {(historyQuery.data || []).map((entry) => (
            <div className="customer-terms-history-row" key={entry.id}>
              <span className={`customer-terms-history-action action-${entry.action.split(".")[1] || "other"}`}>{entry.action.replace("customer_terms.", "")}</span>
              <span className="customer-terms-history-reason">{entry.reason || "—"}</span>
              <span className="customer-terms-history-meta">#{entry.entityId}</span>
              <time>{new Date(entry.createdAt).toLocaleString()}</time>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

export default AdminCustomerTerms;
