// Administrator "Edit Content" consoles.
//
// Two main menus:
//   * AdminEditCustomerUI  — every customer page appears as a sub-menu (by its
//     menu title); the administrator finds a word or phrase on the page, types a
//     replacement, submits, and the customer portal applies the rule to the live
//     DOM (see client/src/lib/ui-override-engine.ts).
//   * AdminEditCustomerData — find a customer by email and edit the records the
//     platform stores for them. Delivered in a later stage; the Customer UI menu
//     is live now.

import { useMemo, useState } from "react";
import { Check, Database, PenLine, ShieldCheck, Trash2, ToggleLeft, ToggleRight } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { CUSTOMER_UI_PAGE_GROUPS, customerUiPageLabel } from "@shared/customer-ui-pages";
import { MAX_UI_OVERRIDE_TEXT_LENGTH, type CustomerUiOverride } from "@shared/customer-ui-overrides";

type Notice = { kind: "success" | "error"; text: string } | null;

export function AdminEditCustomerUI() {
  const utils = trpc.useUtils();
  const rulesQuery = trpc.adminOperations.uiContent.list.useQuery();
  const [selectedSection, setSelectedSection] = useState<string>(CUSTOMER_UI_PAGE_GROUPS[0]?.pages[0]?.id ?? "dashboard");
  const [searchText, setSearchText] = useState("");
  const [replaceText, setReplaceText] = useState("");
  const [matchMode, setMatchMode] = useState<"contains" | "exact">("contains");
  const [everyPage, setEveryPage] = useState(false);
  const [reason, setReason] = useState("");
  const [notice, setNotice] = useState<Notice>(null);
  const [pendingId, setPendingId] = useState<number | null>(null);

  const invalidate = () => utils.adminOperations.uiContent.list.invalidate();

  const save = trpc.adminOperations.uiContent.save.useMutation({
    onSuccess: (rule) => {
      void invalidate();
      setSearchText("");
      setReplaceText("");
      setNotice({
        kind: "success",
        text: rule.scopeType === "global"
          ? `Saved. “${rule.searchText}” now reads “${rule.replaceText}” on every customer page.`
          : `Saved. “${rule.searchText}” now reads “${rule.replaceText}” on ${customerUiPageLabel(rule.section || "")}.`,
      });
    },
    onError: (error) => setNotice({ kind: "error", text: error.message }),
  });
  const remove = trpc.adminOperations.uiContent.remove.useMutation({
    onSuccess: () => { void invalidate(); setPendingId(null); setNotice({ kind: "success", text: "Rule removed. The original customer copy shows again." }); },
    onError: (error) => { setPendingId(null); setNotice({ kind: "error", text: error.message }); },
  });
  const toggle = trpc.adminOperations.uiContent.setEnabled.useMutation({
    onSuccess: (rule) => { void invalidate(); setPendingId(null); setNotice({ kind: "success", text: rule.enabled ? "Rule enabled on the customer UI." : "Rule disabled; the original customer copy shows again." }); },
    onError: (error) => { setPendingId(null); setNotice({ kind: "error", text: error.message }); },
  });

  const reasonValid = reason.trim().length >= 5;
  const canSubmit = searchText.trim().length > 0 && reasonValid && !save.isPending;
  const rules = rulesQuery.data ?? [];
  const visibleRules = useMemo(
    () => rules.filter((rule) => rule.scopeType === "global" || rule.section === selectedSection),
    [rules, selectedSection],
  );

  const guardedReason = (): string | null => {
    if (!reasonValid) {
      setNotice({ kind: "error", text: "Enter an administrator reason of at least 5 characters before enabling, disabling or removing a rule." });
      return null;
    }
    return reason.trim();
  };

  const submit = () => {
    if (!canSubmit) return;
    save.mutate({
      scopeType: everyPage ? "global" : "section",
      section: everyPage ? null : selectedSection,
      searchText,
      replaceText,
      matchMode,
      enabled: true,
      reason: reason.trim(),
    });
  };

  const onToggle = (rule: CustomerUiOverride) => {
    const value = guardedReason();
    if (!value) return;
    setPendingId(rule.id);
    toggle.mutate({ id: rule.id, enabled: !rule.enabled, reason: value });
  };

  const onRemove = (rule: CustomerUiOverride) => {
    const value = guardedReason();
    if (!value) return;
    setPendingId(rule.id);
    remove.mutate({ id: rule.id, reason: value });
  };

  return (
    <div className="arb-page portal-page">
      <div className="portal-page-top">
        <div>
          <div className="eyebrow">Edit Content · Customer UI</div>
          <h1>Edit the customer interface</h1>
          <p>Choose a customer page, find the text you want to change, type the replacement and submit. The change appears on the customer UI within a render; disabling or removing a rule restores the original copy exactly.</p>
        </div>
      </div>

      {notice && (
        <div className={notice.kind === "error" ? "auth-error" : "test-notice"} role={notice.kind === "error" ? "alert" : "status"}>
          <ShieldCheck size={14} /><span>{notice.text}</span>
        </div>
      )}

      <div style={{ display: "grid", gridTemplateColumns: "minmax(220px, 300px) 1fr", gap: 16, alignItems: "start" }}>
        <aside className="settings-card" aria-label="Customer pages">
          <div className="eyebrow">Customer pages</div>
          <h2>Every page as a sub-menu</h2>
          {CUSTOMER_UI_PAGE_GROUPS.map((group) => (
            <section key={group.id} aria-label={group.label} style={{ marginTop: 12 }}>
              <div className="eyebrow">{group.label}</div>
              <nav style={{ display: "grid", gap: 4, marginTop: 6 }}>
                {group.pages.map((page) => (
                  <button
                    key={page.id}
                    type="button"
                    className={selectedSection === page.id ? "active" : ""}
                    aria-current={selectedSection === page.id ? "page" : undefined}
                    onClick={() => setSelectedSection(page.id)}
                    style={{ textAlign: "left" }}
                  >
                    {page.label}
                  </button>
                ))}
              </nav>
            </section>
          ))}
        </aside>

        <div>
          <div className="settings-card">
            <div className="eyebrow">Editing page</div>
            <h2>{customerUiPageLabel(selectedSection)}</h2>
            <label>
              Find this text
              <input
                value={searchText}
                maxLength={MAX_UI_OVERRIDE_TEXT_LENGTH}
                placeholder="e.g. Withdraw funds"
                onChange={(event) => setSearchText(event.target.value)}
              />
            </label>
            <label>
              Replace it with
              <input
                value={replaceText}
                maxLength={MAX_UI_OVERRIDE_TEXT_LENGTH}
                placeholder="Type the replacement (leave blank to hide the text)"
                onChange={(event) => setReplaceText(event.target.value)}
              />
            </label>
            <div className="form-two">
              <label>
                Match
                <select value={matchMode} onChange={(event) => setMatchMode(event.target.value as "contains" | "exact")}>
                  <option value="contains">Any text that contains it</option>
                  <option value="exact">Only the exact text</option>
                </select>
              </label>
              <label style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 22 }}>
                <input type="checkbox" checked={everyPage} onChange={(event) => setEveryPage(event.target.checked)} />
                <span>Apply to every customer page</span>
              </label>
            </div>
            <label>
              Administrator reason (required, 5–500 characters)
              <textarea
                value={reason}
                maxLength={500}
                rows={2}
                placeholder="Explain why this customer copy is changing."
                onChange={(event) => setReason(event.target.value)}
              />
            </label>
            <button className="primary-button" disabled={!canSubmit} onClick={submit}>
              <PenLine size={14} /> {save.isPending ? "Saving…" : everyPage ? "Submit to every page" : `Submit to ${customerUiPageLabel(selectedSection)}`}
            </button>
          </div>

          <div className="settings-card">
            <div className="eyebrow">Active rules</div>
            <h2>Rules that affect {customerUiPageLabel(selectedSection)}</h2>
            <p>Includes rules scoped to this page and rules applied to every page.</p>
            {rulesQuery.isLoading && <div role="status">Loading rules…</div>}
            {rulesQuery.isError && <div className="auth-error" role="alert">Rules could not be read. {rulesQuery.error.message}</div>}
            {!rulesQuery.isLoading && !rulesQuery.isError && visibleRules.length === 0 && (
              <div className="empty-records">No rules for this page yet. Add one with the form above.</div>
            )}
            {visibleRules.map((rule) => (
              <div className="customer-table-row" key={rule.id}>
                <span>
                  <strong>“{rule.searchText}” → “{rule.replaceText}”</strong>
                  <small>{rule.scopeType === "global" ? "Every page" : customerUiPageLabel(rule.section || "")} · {rule.matchMode === "exact" ? "exact match" : "contains"} · {rule.enabled ? "enabled" : "disabled"}</small>
                </span>
                <span style={{ display: "flex", gap: 6, alignItems: "center" }}>
                  <button type="button" className={rule.enabled ? "enabled" : ""} disabled={pendingId === rule.id} onClick={() => onToggle(rule)} title={rule.enabled ? "Disable this rule" : "Enable this rule"}>
                    {rule.enabled ? <ToggleRight size={18} /> : <ToggleLeft size={18} />}
                  </button>
                  <button type="button" disabled={pendingId === rule.id} onClick={() => onRemove(rule)} title="Remove this rule">
                    <Trash2 size={16} />
                  </button>
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

export function AdminEditCustomerData() {
  return (
    <div className="arb-page portal-page">
      <div className="portal-page-top">
        <div>
          <div className="eyebrow">Edit Content · Customer Database</div>
          <h1>Edit each customer's stored details</h1>
          <p>Select a customer by email and edit the records the platform stores for them. This console is delivered in stages; Customer UI editing is live now.</p>
        </div>
      </div>
      <div className="settings-card">
        <div className="eyebrow">Next stage</div>
        <h2><Database size={16} /> Find by email, edit field by field</h2>
        <p>The next stage adds a find-by-email picker and a field-by-field editor for the safe customer record set — profile, contact and preference fields — with each change saved against a recorded reason and an audit entry, so the whole customer database can be edited from here.</p>
        <p>Money is never edited directly from this surface. Balances and ledger amounts stay on the audited credit and debit paths so every movement remains reconciled.</p>
        <div className="admin-note"><Check size={14} /><span>Nothing here is wired to customer money; the Customer UI editor above is active today.</span></div>
      </div>
    </div>
  );
}
