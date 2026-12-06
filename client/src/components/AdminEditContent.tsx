// Administrator "Edit Content" consoles.
//
// Two main menus:
//   * AdminEditCustomerUI  — every customer page appears as a sub-menu (by its
//     menu title); the administrator finds a word or phrase on the page, types a
//     replacement, submits, and the customer portal applies the rule to the live
//     DOM (see client/src/lib/ui-override-engine.ts). The page's real strings are
//     catalogued by the portal so the administrator can target an exact string,
//     preview what a rule affects, revert to the original copy and review the
//     page's change history.
//   * AdminEditCustomerData — find a customer by email and edit the records the
//     platform stores for them (profile, account controls and preferences), one
//     field at a time, audited. Money is never edited here.

import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, Check, Database, History, PenLine, RotateCcw, Save, Search, ShieldCheck, ToggleLeft, ToggleRight, Trash2 } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { CUSTOMER_UI_PAGE_GROUPS, customerUiPageLabel } from "@shared/customer-ui-pages";
import { GROUP_LABELS, type CustomerDataGroup } from "@shared/customer-data-fields";
import {
  MAX_UI_OVERRIDE_TEXT_LENGTH,
  applyOverrideRules,
  type CustomerUiOverride,
  type CustomerUiOverrideRule,
} from "@shared/customer-ui-overrides";
import {
  MAX_CATALOG_SEARCH_QUERY_LENGTH,
  MAX_CATALOG_SEARCH_RESULTS,
  MIN_CATALOG_SEARCH_QUERY_LENGTH,
  type CatalogMatchType,
  type CatalogSearchMatch,
} from "@shared/customer-ui-strings";

type Notice = { kind: "success" | "error"; text: string } | null;

const PREVIEW_LIMIT = 20;

/** Human label for how a catalogue result matched the administrator's search. */
function matchLabel(type: CatalogMatchType): string {
  return type === "exact" ? "Exact match" : type === "contains" ? "Contains" : "Closest match";
}

/** Human label for an audit action written by the override service. */
function historyActionLabel(action: string): string {
  switch (action) {
    case "content.ui_override.created": return "Added";
    case "content.ui_override.updated": return "Updated";
    case "content.ui_override.deleted": return "Removed";
    case "content.ui_override.enabled": return "Enabled";
    case "content.ui_override.disabled": return "Disabled";
    default: return action.replace(/^content\.ui_override\./, "");
  }
}

/** Human label for a customer-database audit action. */
function recordActionLabel(action: string): string {
  switch (action) {
    case "content.customer_record.updated": return "Record updated";
    case "content.customer_record.reverted": return "Record reverted";
    default: return action.replace(/^content\.customer_record\./, "");
  }
}

/** Which Edit Content menu a unified-history entry belongs to. */
function menuLabel(kind: string): string {
  return kind === "database" ? "Customer Database" : "Customer UI";
}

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
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [bulkPending, setBulkPending] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [unifiedOpen, setUnifiedOpen] = useState(false);
  // Search-first flow: the administrator proves a string exists (and where)
  // before a change is allowed, then edits only that verified string.
  const [searchInput, setSearchInput] = useState("");
  const [submittedQuery, setSubmittedQuery] = useState("");
  const [selectedMatch, setSelectedMatch] = useState<CatalogSearchMatch | null>(null);

  const catalogQuery = trpc.adminOperations.uiContent.strings.useQuery({ section: selectedSection });
  // Cross-page finder over the whole catalogue, so "does this copy exist, and
  // on which page?" is answered before anything can be submitted.
  const searchEnabled = submittedQuery.trim().length >= MIN_CATALOG_SEARCH_QUERY_LENGTH;
  const catalogSearch = trpc.adminOperations.uiContent.search.useQuery(
    { query: submittedQuery, limit: MAX_CATALOG_SEARCH_RESULTS },
    { enabled: searchEnabled },
  );
  const historyQuery = trpc.adminOperations.uiContent.history.useQuery(
    { section: selectedSection },
    { enabled: historyOpen },
  );
  // Governance view: every change across both Edit Content menus, newest first.
  const unifiedQuery = trpc.adminOperations.editContent.history.useQuery(
    { limit: 100 },
    { enabled: unifiedOpen },
  );

  const invalidate = () => utils.adminOperations.uiContent.list.invalidate();

  // A rule applies to whichever page is selected; the selection is page-scoped,
  // so clear any bulk selection when the administrator switches pages.
  useEffect(() => { setSelectedIds(new Set()); setNotice(null); }, [selectedSection]);

  const save = trpc.adminOperations.uiContent.save.useMutation({
    onSuccess: (rule) => {
      void invalidate();
      setSearchText("");
      setReplaceText("");
      setSearchInput("");
      setSubmittedQuery("");
      setSelectedMatch(null);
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
    onSuccess: () => { void invalidate(); setPendingId(null); void historyQuery.refetch(); void unifiedQuery.refetch(); setNotice({ kind: "success", text: "Rule removed. The original customer copy shows again." }); },
    onError: (error) => { setPendingId(null); setNotice({ kind: "error", text: error.message }); },
  });
  const toggle = trpc.adminOperations.uiContent.setEnabled.useMutation({
    onSuccess: (rule) => { void invalidate(); setPendingId(null); void historyQuery.refetch(); void unifiedQuery.refetch(); setNotice({ kind: "success", text: rule.enabled ? "Rule enabled on the customer UI." : "Rule disabled; the original customer copy shows again." }); },
    onError: (error) => { setPendingId(null); setNotice({ kind: "error", text: error.message }); },
  });
  // A quiet twin of `toggle` for bulk edits, so the shared notice is not clobbered.
  const bulkToggle = trpc.adminOperations.uiContent.setEnabled.useMutation();

  const reasonValid = reason.trim().length >= 5;
  // Submission is gated on a confirmed catalogue pick, not free-typed text: the
  // rule can only target copy the customer portal has actually reported.
  const hasVerifiedSelection = selectedMatch !== null
    && selectedMatch.stringText === searchText
    && (everyPage || selectedMatch.section === selectedSection);
  const canSubmit = hasVerifiedSelection && reasonValid && !save.isPending;
  const rules = rulesQuery.data ?? [];
  const visibleRules = useMemo(
    () => rules.filter((rule) => rule.scopeType === "global" || rule.section === selectedSection),
    [rules, selectedSection],
  );
  const catalog = catalogQuery.data ?? [];
  const matches = catalogSearch.data ?? [];
  const matchPageCount = useMemo(() => new Set(matches.map((match) => match.section)).size, [matches]);

  // A live preview of what the draft rule would change, computed against the
  // page's real reported strings so the administrator sees the effect before
  // submitting instead of guessing.
  const draftRule = useMemo<CustomerUiOverrideRule | null>(() => {
    if (!searchText.trim()) return null;
    return {
      id: 0,
      scopeType: everyPage ? "global" : "section",
      section: everyPage ? null : selectedSection,
      searchText,
      replaceText,
      matchMode,
      enabled: true,
    };
  }, [searchText, replaceText, matchMode, everyPage, selectedSection]);

  const preview = useMemo(() => {
    if (!draftRule) return [] as Array<{ before: string; after: string }>;
    const affected: Array<{ before: string; after: string }> = [];
    for (const entry of catalog) {
      const after = applyOverrideRules(entry.stringText, [draftRule]);
      if (after !== entry.stringText) affected.push({ before: entry.stringText, after });
      if (affected.length >= PREVIEW_LIMIT) break;
    }
    return affected;
  }, [draftRule, catalog]);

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

  // "Revert to original" removes the rule entirely so the page shows its real copy.
  const onRevert = (rule: CustomerUiOverride) => {
    const value = guardedReason();
    if (!value) return;
    setPendingId(rule.id);
    remove.mutate({ id: rule.id, reason: value });
  };

  const toggleSelected = (id: number) => {
    setSelectedIds((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };

  const bulkSetEnabled = async (enabled: boolean) => {
    const value = guardedReason();
    if (!value) return;
    if (selectedIds.size === 0) { setNotice({ kind: "error", text: "Select at least one rule to update." }); return; }
    setBulkPending(true);
    try {
      for (const id of selectedIds) await bulkToggle.mutateAsync({ id, enabled, reason: value });
      setNotice({ kind: "success", text: enabled ? `Enabled ${selectedIds.size} rule(s) on the customer UI.` : `Disabled ${selectedIds.size} rule(s); the original copy shows again.` });
      setSelectedIds(new Set());
    } catch (error) {
      setNotice({ kind: "error", text: error instanceof Error ? error.message : "The bulk update could not be completed." });
    } finally {
      setBulkPending(false);
      void invalidate();
      void historyQuery.refetch();
      void unifiedQuery.refetch();
    }
  };

  // Step 1 — run the cross-page search. Anything the administrator types here is
  // only a query; the rule's search text is set from a picked result below.
  const runSearch = () => {
    const value = searchInput.trim();
    if (value.length < MIN_CATALOG_SEARCH_QUERY_LENGTH) {
      setNotice({ kind: "error", text: "Type at least two characters of the customer copy to search for it." });
      return;
    }
    setNotice(null);
    setSelectedMatch(null);
    setSearchText("");
    setSubmittedQuery(value);
  };

  // Selecting a result is the verification step: it fixes the page and the exact
  // string, so the submitted rule always targets copy that really exists.
  const selectMatch = (match: CatalogSearchMatch) => {
    setSelectedSection(match.section);
    setSearchText(match.stringText);
    setMatchMode("exact");
    setSelectedMatch(match);
    setNotice(null);
  };

  const choosePage = (id: string) => {
    setSelectedSection(id);
    setSelectedMatch(null);
    setSearchText("");
    setNotice(null);
  };

  // A string picked from the page's own catalogue is itself a verified selection.
  const useCatalogString = (entry: { stringText: string; seenCount: number; lastSeenAt: string }) => {
    selectMatch({
      section: selectedSection,
      stringText: entry.stringText,
      seenCount: entry.seenCount,
      lastSeenAt: entry.lastSeenAt,
      matchType: "exact",
      score: 1,
    });
  };

  return (
    <div className="arb-page portal-page">
      <div className="portal-page-top">
        <div>
          <div className="eyebrow">Edit Content · Customer UI</div>
          <h1>Edit the customer interface</h1>
          <p>Search the customer copy across every page to confirm it really exists and see which page shows it, select the exact string you meant, type the replacement, then submit. A change can only be submitted for copy the customer portal has actually reported, so you can never target text that is not there. The change appears on the customer UI within a render; disabling or reverting a rule restores the original copy exactly.</p>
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
                    onClick={() => choosePage(page.id)}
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
            <div className="eyebrow">Step 1 · Find the text you want to change</div>
            <h2>{customerUiPageLabel(selectedSection)}</h2>
            <p>Search the live customer copy across every page. The results tell you whether the text exists and exactly which page shows it (or the closest match), so pick the one you meant. A change can only be submitted for a string the portal has actually reported.</p>

            <div style={{ display: "flex", gap: 8, alignItems: "flex-end", flexWrap: "wrap" }}>
              <label style={{ flex: "1 1 260px" }}>
                Search the customer copy
                <input
                  value={searchInput}
                  maxLength={MAX_CATALOG_SEARCH_QUERY_LENGTH}
                  placeholder="e.g. Withdraw funds"
                  onChange={(event) => setSearchInput(event.target.value)}
                  onKeyDown={(event) => { if (event.key === "Enter") runSearch(); }}
                />
              </label>
              <button className="primary-button" type="button" disabled={!searchInput.trim() || catalogSearch.isFetching} onClick={runSearch}>
                <Search size={14} /> {catalogSearch.isFetching ? "Searching…" : "Search"}
              </button>
            </div>

            {searchEnabled && catalogSearch.isLoading && <div role="status">Searching every customer page…</div>}
            {searchEnabled && catalogSearch.isError && (
              <div className="auth-error" role="alert">The search could not be run. {catalogSearch.error.message}</div>
            )}
            {searchEnabled && !catalogSearch.isLoading && !catalogSearch.isError && matches.length === 0 && (
              <div className="empty-records">No customer page has reported “{submittedQuery}”. Check the wording, or open that page once as a customer so the portal catalogues it — a change can only be submitted for text that really exists.</div>
            )}
            {matches.length > 0 && (
              <>
                <p role="status">Found {matches.length} match(es) across {matchPageCount} page(s). Select the one you meant:</p>
                <div style={{ maxHeight: 280, overflowY: "auto", display: "grid", gap: 4 }}>
                  {matches.map((match) => {
                    const active = selectedMatch?.section === match.section && selectedMatch?.stringText === match.stringText;
                    return (
                      <button
                        key={`${match.section}:${match.stringText}`}
                        type="button"
                        className={active ? "active" : ""}
                        aria-pressed={active}
                        onClick={() => selectMatch(match)}
                        title="Use this exact text"
                        style={{ textAlign: "left" }}
                      >
                        <span style={{ display: "flex", gap: 8, alignItems: "center" }}>
                          <span className="eyebrow" style={{ minWidth: 96 }}>{matchLabel(match.matchType)}</span>
                          <span>
                            <strong>{match.stringText}</strong>
                            <small>{customerUiPageLabel(match.section)}</small>
                          </span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              </>
            )}

            <details style={{ marginTop: 10 }}>
              <summary>Or browse what {customerUiPageLabel(selectedSection)} has catalogued</summary>
              {catalogQuery.isLoading && <div role="status">Loading this page's text…</div>}
              {!catalogQuery.isLoading && catalog.length === 0 && (
                <div className="empty-records">No strings have been catalogued for this page yet. Open the page once as a customer, then return here.</div>
              )}
              {catalog.length > 0 && (
                <div style={{ maxHeight: 180, overflowY: "auto", display: "grid", gap: 4, marginTop: 6 }}>
                  {catalog.map((entry) => (
                    <button
                      key={entry.stringText}
                      type="button"
                      onClick={() => useCatalogString(entry)}
                      title="Use this exact string"
                      style={{ textAlign: "left", display: "flex", gap: 8, alignItems: "center" }}
                    >
                      <Search size={13} /><span>{entry.stringText}</span>
                    </button>
                  ))}
                </div>
              )}
            </details>
          </div>

          <div className="settings-card">
            <div className="eyebrow">Step 2 · Choose the replacement</div>
            {selectedMatch ? (
              <div className="test-notice" role="status">
                <ShieldCheck size={14} />
                <span>Changing “{selectedMatch.stringText}” on {customerUiPageLabel(selectedMatch.section)} — {matchLabel(selectedMatch.matchType).toLowerCase()}.</span>
              </div>
            ) : (
              <div className="empty-records">Search above and select the exact text before choosing a replacement.</div>
            )}
            <label>
              Replace it with
              <input
                value={replaceText}
                maxLength={MAX_UI_OVERRIDE_TEXT_LENGTH}
                placeholder="Type the replacement (leave blank to hide the text)"
                onChange={(event) => setReplaceText(event.target.value)}
                disabled={!selectedMatch}
              />
            </label>
            <div className="form-two">
              <label>
                Match
                <select value={matchMode} disabled={!selectedMatch} onChange={(event) => setMatchMode(event.target.value as "contains" | "exact")}>
                  <option value="contains">Any text that contains it</option>
                  <option value="exact">Only the exact text</option>
                </select>
              </label>
              <label style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 22 }}>
                <input type="checkbox" checked={everyPage} onChange={(event) => setEveryPage(event.target.checked)} />
                <span>Apply to every customer page</span>
              </label>
            </div>

            {draftRule && (
              <div className="settings-card" style={{ marginTop: 8 }} aria-label="Preview">
                <div className="eyebrow">Preview</div>
                {preview.length === 0 ? (
                  <p>No catalogued string on this page matches yet. It may still apply to text loaded later on the live page.</p>
                ) : (
                  <>
                    <p>This rule changes {preview.length === PREVIEW_LIMIT ? `${PREVIEW_LIMIT}+` : preview.length} string(s) on {everyPage ? "every page" : customerUiPageLabel(selectedSection)}:</p>
                    {preview.map((item) => (
                      <div className="customer-table-row" key={item.before}>
                        <span>
                          <strong>{item.before}</strong>
                          <small>→ {item.after || "(hidden)"}</small>
                        </span>
                      </div>
                    ))}
                  </>
                )}
              </div>
            )}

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
            {!hasVerifiedSelection && (
              <small style={{ display: "block", marginTop: 6 }}>Select a reported string above to enable submission — this stops a rule from targeting text that is not on the customer UI.</small>
            )}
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
            {visibleRules.length > 0 && (
              <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", marginBottom: 8 }}>
                <span className="eyebrow">{selectedIds.size} selected</span>
                <button type="button" disabled={bulkPending} onClick={() => void bulkSetEnabled(true)}>Enable selected</button>
                <button type="button" disabled={bulkPending} onClick={() => void bulkSetEnabled(false)}>Disable selected</button>
              </div>
            )}
            {visibleRules.map((rule) => (
              <div className="customer-table-row" key={rule.id}>
                <span style={{ display: "flex", gap: 8, alignItems: "flex-start" }}>
                  <input
                    type="checkbox"
                    aria-label={`Select rule ${rule.searchText}`}
                    checked={selectedIds.has(rule.id)}
                    onChange={() => toggleSelected(rule.id)}
                  />
                  <span>
                    <strong>“{rule.searchText}” → “{rule.replaceText}”</strong>
                    <small>{rule.scopeType === "global" ? "Every page" : customerUiPageLabel(rule.section || "")} · {rule.matchMode === "exact" ? "exact match" : "contains"} · {rule.enabled ? "enabled" : "disabled"}</small>
                  </span>
                </span>
                <span style={{ display: "flex", gap: 6, alignItems: "center" }}>
                  <button type="button" className={rule.enabled ? "enabled" : ""} disabled={pendingId === rule.id} onClick={() => onToggle(rule)} title={rule.enabled ? "Disable this rule (keeps it for later)" : "Enable this rule"}>
                    {rule.enabled ? <ToggleRight size={18} /> : <ToggleLeft size={18} />}
                  </button>
                  <button type="button" disabled={pendingId === rule.id} onClick={() => onRevert(rule)} title="Revert to original (removes this rule)">
                    <RotateCcw size={16} />
                  </button>
                  <button type="button" disabled={pendingId === rule.id} onClick={() => onRevert(rule)} title="Delete this rule">
                    <Trash2 size={16} />
                  </button>
                </span>
              </div>
            ))}
          </div>

          <div className="settings-card">
            <div className="eyebrow">Change history</div>
            <h2>Recent changes to {customerUiPageLabel(selectedSection)}</h2>
            <button type="button" onClick={() => setHistoryOpen((open) => !open)}>
              <History size={14} /> {historyOpen ? "Hide history" : "Show history"}
            </button>
            {historyOpen && historyQuery.isLoading && <div role="status">Loading history…</div>}
            {historyOpen && historyQuery.isError && <div className="auth-error" role="alert">History could not be read. {historyQuery.error.message}</div>}
            {historyOpen && !historyQuery.isLoading && !historyQuery.isError && (historyQuery.data ?? []).length === 0 && (
              <div className="empty-records">No recorded changes for this page yet.</div>
            )}
            {historyOpen && (historyQuery.data ?? []).map((entry) => (
              <div className="customer-table-row" key={entry.id}>
                <span>
                  <strong>{historyActionLabel(entry.action)}</strong>
                  <small>
                    {String((entry.metadata?.searchText as string) ?? "")}
                    {entry.metadata?.replaceText !== undefined ? ` → ${String(entry.metadata.replaceText)}` : ""}
                  </small>
                  {entry.reason && <small>Reason: {entry.reason}</small>}
                </span>
                <span><small>{entry.createdAt ? new Date(entry.createdAt).toLocaleString() : ""}</small></span>
              </div>
            ))}
          </div>

          <div className="settings-card">
            <div className="eyebrow">Governance</div>
            <h2><ShieldCheck size={16} /> All Edit Content changes (both menus)</h2>
            <p>Every customer UI copy change and every customer database change in one place, newest first — read from the append-only audit trail.</p>
            <button type="button" onClick={() => setUnifiedOpen((open) => !open)}>
              <History size={14} /> {unifiedOpen ? "Hide all changes" : "Show all changes"}
            </button>
            {unifiedOpen && unifiedQuery.isLoading && <div role="status">Loading all changes…</div>}
            {unifiedOpen && unifiedQuery.isError && <div className="auth-error" role="alert">All changes could not be read. {unifiedQuery.error.message}</div>}
            {unifiedOpen && !unifiedQuery.isLoading && !unifiedQuery.isError && (unifiedQuery.data ?? []).length === 0 && (
              <div className="empty-records">No Edit Content changes have been recorded yet.</div>
            )}
            {unifiedOpen && (unifiedQuery.data ?? []).map((entry) => (
              <div className="customer-table-row" key={entry.id}>
                <span>
                  <strong>{entry.kind === "database" ? recordActionLabel(entry.action) : historyActionLabel(entry.action)}</strong>
                  <small>
                    {menuLabel(entry.kind)}
                    {entry.metadata?.field ? ` · ${String(entry.metadata.field)}` : ""}
                    {entry.metadata?.searchText !== undefined ? ` · “${String(entry.metadata.searchText)}” → “${String(entry.metadata.replaceText ?? "")}”` : ""}
                  </small>
                  {entry.reason && <small>Reason: {entry.reason}</small>}
                </span>
                <span><small>{entry.createdAt ? new Date(entry.createdAt).toLocaleString() : ""}</small></span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

type CustomerFieldView = {
  key: string;
  label: string;
  group: CustomerDataGroup;
  kind: "text" | "boolean" | "enum" | "stringList";
  store: "profile" | "controls" | "preferences";
  options?: string[];
  sensitive: boolean;
  help?: string;
  value: string | boolean | string[];
};

/** One editable customer field: shows the current value and saves a change. */
function CustomerFieldRow({
  field,
  version,
  reasonValid,
  saving,
  onSave,
  onRevert,
}: {
  field: CustomerFieldView;
  version: string;
  reasonValid: boolean;
  saving: boolean;
  onSave: (value: string | boolean, confirm: boolean) => void;
  onRevert: (confirm: boolean) => void;
}) {
  const initialText = Array.isArray(field.value) ? field.value.join(", ") : String(field.value ?? "");
  const [text, setText] = useState(initialText);
  const [flag, setFlag] = useState(Boolean(field.value));
  const [confirmed, setConfirmed] = useState(false);

  const save = () => onSave(field.kind === "boolean" ? flag : text, field.sensitive ? confirmed : true);
  const revert = () => onRevert(field.sensitive ? confirmed : true);

  return (
    <div className="customer-table-row">
      <span>
        <strong>{field.label}</strong>
        {field.help && <small>{field.help}</small>}
      </span>
      <span style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", justifyContent: "flex-end" }}>
        {field.kind === "boolean" ? (
          <label style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <input type="checkbox" checked={flag} onChange={(event) => setFlag(event.target.checked)} />
            <span>{flag ? "Yes" : "No"}</span>
          </label>
        ) : field.kind === "enum" ? (
          <select value={text} onChange={(event) => setText(event.target.value)}>
            <option value="">—</option>
            {(field.options ?? []).map((option) => <option key={option} value={option}>{option}</option>)}
          </select>
        ) : (
          <input
            value={text}
            placeholder={field.kind === "stringList" ? "Comma-separated" : ""}
            onChange={(event) => setText(event.target.value)}
            style={{ minWidth: 220 }}
          />
        )}
        {field.sensitive && (
          <label style={{ display: "flex", alignItems: "center", gap: 6 }} title="Sensitive change">
            <input type="checkbox" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} />
            <AlertTriangle size={13} />
            <span>Confirm</span>
          </label>
        )}
        <button
          type="button"
          disabled={saving || !reasonValid || (field.sensitive && !confirmed)}
          title={!reasonValid ? "Enter an administrator reason above first" : "Revert this field to its most recently recorded earlier value"}
          onClick={revert}
        >
          <RotateCcw size={14} /> Revert to previous
        </button>
        <button
          type="button"
          disabled={saving || !reasonValid || (field.sensitive && !confirmed)}
          title={!reasonValid ? "Enter an administrator reason above first" : "Save this field"}
          onClick={save}
          data-version={version}
        >
          <Save size={14} /> Save
        </button>
      </span>
    </div>
  );
}

const STAKE_OPEN_STATES = ["PENDING", "PROCESSING", "ACTIVE", "REWARD_ACCRUING", "SETTLING"];

/** One Stake & Earn position: read-only money figures + safe edits. */
function StakePositionRow({
  position,
  reasonValid,
  saving,
  onSaveMaturity,
  onSetCompounding,
}: {
  position: {
    id: number;
    positionCode: string;
    productName: string;
    category: string;
    asset: string;
    principalMinor: number;
    rewardMinor: number;
    annualRateBps: number;
    status: string;
    compounding: boolean;
    maturityAction: "SETTLE" | "ROLLOVER";
    openedAt: string;
    maturityAt: string;
  };
  reasonValid: boolean;
  saving: boolean;
  onSaveMaturity: (maturityAction: "SETTLE" | "ROLLOVER") => void;
  onSetCompounding: (compounding: boolean) => void;
}) {
  const [maturity, setMaturity] = useState<"SETTLE" | "ROLLOVER">(position.maturityAction);
  const isOpen = STAKE_OPEN_STATES.includes(position.status);
  return (
    <div className="customer-table-row">
      <span>
        <strong>{position.productName}</strong>
        <small>{position.positionCode} · {position.asset} · {position.status} · {(position.annualRateBps / 100).toFixed(2)}% APY</small>
        <small>principal {position.principalMinor.toLocaleString()} · reward {position.rewardMinor.toLocaleString()} · matures {position.maturityAt ? new Date(position.maturityAt).toLocaleDateString() : "—"}</small>
      </span>
      <span style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", justifyContent: "flex-end" }}>
        <label style={{ display: "flex", alignItems: "center", gap: 6 }}>
          Maturity action
          <select value={maturity} disabled={!isOpen || saving} onChange={(event) => setMaturity(event.target.value as "SETTLE" | "ROLLOVER")}>
            <option value="SETTLE">Settle to wallet</option>
            <option value="ROLLOVER">Roll over</option>
          </select>
        </label>
        <button
          type="button"
          disabled={!isOpen || saving || !reasonValid || maturity === position.maturityAction}
          title={!reasonValid ? "Enter an administrator reason above first" : "Save the maturity action"}
          onClick={() => onSaveMaturity(maturity)}
        >
          <Save size={14} /> Save
        </button>
        <label style={{ display: "flex", alignItems: "center", gap: 6 }} title="Compound this position's rewards back into principal">
          <input type="checkbox" checked={position.compounding} disabled={!isOpen || saving || !reasonValid} onChange={(event) => onSetCompounding(event.target.checked)} />
          <span>Compound</span>
        </label>
      </span>
    </div>
  );
}

export function AdminEditCustomerData() {
  const [emailInput, setEmailInput] = useState("");
  const [submittedEmail, setSubmittedEmail] = useState("");
  const [reason, setReason] = useState("");
  const [notice, setNotice] = useState<Notice>(null);

  const directory = trpc.adminOperations.customers.useQuery();
  const record = trpc.adminOperations.customerData.get.useQuery(
    { email: submittedEmail },
    { enabled: submittedEmail.length > 0 },
  );
  const data = record.data;
  const records = trpc.adminOperations.customerData.records.useQuery(
    { email: data?.customer.email ?? "" },
    { enabled: Boolean(data?.customer.email) },
  );
  const updateField = trpc.adminOperations.customerData.updateField.useMutation({
    onSuccess: (result) => {
      void record.refetch();
      void history.refetch();
      setNotice({ kind: "success", text: `Saved. The customer sees the new value on their next render. (${result.value === "" || (Array.isArray(result.value) && result.value.length === 0) ? "value cleared" : "updated"})` });
    },
    onError: (error) => setNotice({ kind: "error", text: error.message }),
  });
  const revertField = trpc.adminOperations.customerData.revertField.useMutation({
    onSuccess: (result) => {
      void record.refetch();
      void history.refetch();
      setNotice({ kind: "success", text: `Reverted. The field now holds its most recently recorded earlier value. (${result.value === "" || (Array.isArray(result.value) && result.value.length === 0) ? "value cleared" : "restored"})` });
    },
    onError: (error) => setNotice({ kind: "error", text: error.message }),
  });
  const [historyOpen, setHistoryOpen] = useState(false);
  const history = trpc.adminOperations.customerData.history.useQuery(
    { email: data?.customer.email ?? "" },
    { enabled: Boolean(data?.customer.email) && historyOpen },
  );

  // Stake & Earn ("yield"): the customer's stake figures (read-only) plus the
  // safe non-money records an administrator may edit. Money is never edited here.
  const stake = trpc.adminOperations.customerData.stake.useQuery(
    { email: data?.customer.email ?? "" },
    { enabled: Boolean(data?.customer.email) },
  );
  const afterStakeChange = (text: string) => {
    void stake.refetch();
    void history.refetch();
    setNotice({ kind: "success", text });
  };
  const setMaturity = trpc.adminOperations.customerData.setStakeMaturityAction.useMutation({
    onSuccess: () => afterStakeChange("Saved. The position's maturity action is updated."),
    onError: (error) => setNotice({ kind: "error", text: error.message }),
  });
  const setCompounding = trpc.adminOperations.customerData.setStakeCompounding.useMutation({
    onSuccess: () => afterStakeChange("Saved. The position's compounding preference is updated."),
    onError: (error) => setNotice({ kind: "error", text: error.message }),
  });
  const archiveGoal = trpc.adminOperations.customerData.archiveStakeGoal.useMutation({
    onSuccess: () => afterStakeChange("Saved. The savings goal is archived."),
    onError: (error) => setNotice({ kind: "error", text: error.message }),
  });
  const removeWaitlist = trpc.adminOperations.customerData.removeStakeWaitlist.useMutation({
    onSuccess: () => afterStakeChange("Saved. The customer is removed from that waitlist."),
    onError: (error) => setNotice({ kind: "error", text: error.message }),
  });
  const stakeSaving = setMaturity.isPending || setCompounding.isPending || archiveGoal.isPending || removeWaitlist.isPending;

  const reasonValid = reason.trim().length >= 5;

  const submitLookup = () => {
    const email = emailInput.trim().toLowerCase();
    if (!email) return;
    setNotice(null);
    setSubmittedEmail(email);
  };

  const groups: CustomerDataGroup[] = ["profile", "controls", "preferences"];
  const fieldsByGroup = useMemo(() => {
    const map = new Map<CustomerDataGroup, CustomerFieldView[]>();
    for (const field of (data?.fields ?? []) as CustomerFieldView[]) {
      const list = map.get(field.group) ?? [];
      list.push(field);
      map.set(field.group, list);
    }
    return map;
  }, [data]);

  return (
    <div className="arb-page portal-page">
      <div className="portal-page-top">
        <div>
          <div className="eyebrow">Edit Content · Customer Database</div>
          <h1>Edit a customer's stored details</h1>
          <p>Find a customer by e-mail, then change any field below. Every change is validated, saved against a recorded reason and audited with the old and new value. Balances and money are never edited here — those stay on the audited ledger.</p>
        </div>
      </div>

      {notice && (
        <div className={notice.kind === "error" ? "auth-error" : "test-notice"} role={notice.kind === "error" ? "alert" : "status"}>
          <ShieldCheck size={14} /><span>{notice.text}</span>
        </div>
      )}

      <div className="settings-card">
        <div className="eyebrow">Find the customer</div>
        <div style={{ display: "flex", gap: 8, alignItems: "flex-end", flexWrap: "wrap" }}>
          <label style={{ flex: "1 1 260px" }}>
            Customer e-mail
            <input
              list="customer-email-options"
              value={emailInput}
              placeholder="customer@example.com"
              onChange={(event) => setEmailInput(event.target.value)}
              onKeyDown={(event) => { if (event.key === "Enter") submitLookup(); }}
            />
          </label>
          <button className="primary-button" type="button" onClick={submitLookup} disabled={!emailInput.trim() || record.isFetching}>
            <Search size={14} /> {record.isFetching ? "Searching…" : "Find customer"}
          </button>
        </div>
        <datalist id="customer-email-options">
          {(directory.data ?? []).slice(0, 500).map((customer) => <option key={customer.id} value={customer.email} />)}
        </datalist>
        <label style={{ marginTop: 8 }}>
          Administrator reason (required, 5–500 characters) — applies to every save below
          <textarea
            value={reason}
            maxLength={500}
            rows={2}
            placeholder="Explain why these customer records are changing."
            onChange={(event) => setReason(event.target.value)}
          />
        </label>
      </div>

      {submittedEmail && record.isLoading && <div className="settings-card" role="status">Loading the customer's records…</div>}
      {submittedEmail && record.isError && <div className="settings-card auth-error" role="alert">The customer's records could not be loaded. {record.error.message}</div>}
      {submittedEmail && !record.isLoading && !record.isError && data === null && (
        <div className="settings-card empty-records">No customer exists with the e-mail “{submittedEmail}”.</div>
      )}

      {data && (
        <div className="settings-card">
          <div className="eyebrow">Editing customer</div>
          <h2><Database size={16} /> {data.customer.name || data.customer.email}</h2>
          <p>{data.customer.email}{data.customer.createdAt ? ` · joined ${new Date(data.customer.createdAt).toLocaleDateString()}` : ""}</p>
          {groups.map((group) => (
            <section key={group} aria-label={GROUP_LABELS[group]} style={{ marginTop: 12 }}>
              <div className="eyebrow">{GROUP_LABELS[group]}</div>
              {(fieldsByGroup.get(group) ?? []).length === 0 ? (
                <div className="empty-records">No editable fields in this group.</div>
              ) : (
                (fieldsByGroup.get(group) ?? []).map((field) => (
                  <CustomerFieldRow
                    key={`${field.key}:${data.versions[field.store]}`}
                    field={field}
                    version={data.versions[field.store]}
                    reasonValid={reasonValid}
                    saving={updateField.isPending || revertField.isPending}
                    onSave={(value, confirm) => updateField.mutate({
                      email: data.customer.email,
                      field: field.key,
                      value,
                      reason: reason.trim(),
                      expectedVersion: data.versions[field.store],
                      confirm,
                    })}
                    onRevert={(confirm) => revertField.mutate({
                      email: data.customer.email,
                      field: field.key,
                      reason: reason.trim(),
                      confirm,
                    })}
                  />
                ))
              )}
            </section>
          ))}
        </div>
      )}

      {data && (
        <div className="settings-card">
          <div className="eyebrow">Change history</div>
          <h2><History size={16} /> Recent changes to this customer's records</h2>
          <button type="button" onClick={() => setHistoryOpen((open) => !open)}>
            <History size={14} /> {historyOpen ? "Hide history" : "Show history"}
          </button>
          {historyOpen && history.isLoading && <div role="status">Loading history…</div>}
          {historyOpen && history.isError && <div className="auth-error" role="alert">History could not be read. {history.error.message}</div>}
          {historyOpen && !history.isLoading && !history.isError && (history.data ?? []).length === 0 && (
            <div className="empty-records">No recorded changes for this customer yet.</div>
          )}
          {historyOpen && (history.data ?? []).map((entry) => (
            <div className="customer-table-row" key={entry.id}>
              <span>
                <strong>{recordActionLabel(entry.action)} · {entry.field || "field"}</strong>
                <small>{String(entry.previous ?? "(none)")} → {String(entry.next ?? "(none)")}</small>
                {entry.reason && <small>Reason: {entry.reason}</small>}
              </span>
              <span><small>{entry.createdAt ? new Date(entry.createdAt).toLocaleString() : ""}</small></span>
            </div>
          ))}
        </div>
      )}

      {records.data && (
        <div className="settings-card">
          <div className="eyebrow">Read-only records — the rest of this customer's database</div>
          <h2><Database size={16} /> KYC, wallets, ledger, trades, devices &amp; API access</h2>
          <p>These records are shown for oversight only. Money and compliance changes keep their dedicated audited workflows — nothing here can be edited on this screen.</p>

          <section aria-label="KYC profile" style={{ marginTop: 12 }}>
            <div className="eyebrow">KYC profile</div>
            {records.data.kyc ? (
              <>
                <div className="customer-table-row"><span><strong>Overall status</strong></span><span>{records.data.kyc.overallStatus}</span></div>
                <div className="customer-table-row"><span><strong>Current level</strong></span><span>{records.data.kyc.currentLevel}</span></div>
                <div className="customer-table-row"><span><strong>Risk level</strong></span><span>{records.data.kyc.riskLevel}</span></div>
                <div className="customer-table-row"><span><strong>Grandfathered</strong></span><span>{records.data.kyc.grandfathered ? "Yes" : "No"}</span></div>
              </>
            ) : <div className="empty-records">No KYC profile has been created for this customer.</div>}
          </section>

          <section aria-label="Wallet balances" style={{ marginTop: 12 }}>
            <div className="eyebrow">Wallets</div>
            {records.data.balances.length === 0 ? <div className="empty-records">No wallets.</div> : records.data.balances.map((balance) => (
              <div className="customer-table-row" key={balance.currency}>
                <span><strong>{balance.currency}</strong></span>
                <span>available {balance.availableMinor.toLocaleString()} · locked {balance.lockedMinor.toLocaleString()} · promotional {balance.promotionalMinor.toLocaleString()} · earned {balance.earnedMinor.toLocaleString()}</span>
              </div>
            ))}
            <small>Amounts are the stored minor units of each currency.</small>
          </section>

          <section aria-label="Recent ledger" style={{ marginTop: 12 }}>
            <div className="eyebrow">Recent ledger entries (latest {records.data.ledger.length})</div>
            {records.data.ledger.length === 0 ? <div className="empty-records">No ledger entries.</div> : records.data.ledger.map((entry) => (
              <div className="customer-table-row" key={entry.id}>
                <span><strong>{entry.entryType}</strong><small>{new Date(entry.createdAt).toLocaleString()}</small></span>
                <span>{entry.amountMinor.toLocaleString()} {entry.currency}</span>
              </div>
            ))}
          </section>

          <section aria-label="Recent trades" style={{ marginTop: 12 }}>
            <div className="eyebrow">Recent trades (latest {records.data.trades.length})</div>
            {records.data.trades.length === 0 ? <div className="empty-records">No trades.</div> : records.data.trades.map((trade) => (
              <div className="customer-table-row" key={trade.id}>
                <span><strong>{trade.transactionReference || `trade-${trade.id}`}</strong><small>{trade.stage}</small></span>
                <span>{trade.status}{trade.creditedRewardMinor !== null ? ` · credited ${trade.creditedRewardMinor.toLocaleString()}` : ""}</span>
              </div>
            ))}
          </section>

          <section aria-label="Devices and sessions" style={{ marginTop: 12 }}>
            <div className="eyebrow">Devices &amp; sessions ({records.data.devices.length})</div>
            {records.data.devices.length === 0 ? <div className="empty-records">No devices recorded.</div> : records.data.devices.map((device) => (
              <div className="customer-table-row" key={device.id}>
                <span><strong>{device.deviceName || "Unknown device"}</strong><small>{[device.deviceType, device.platform, device.browser].filter(Boolean).join(" · ")}</small></span>
                <span>{device.status} · seen {device.lastSeenAt ? new Date(device.lastSeenAt).toLocaleString() : "—"}</span>
              </div>
            ))}
          </section>

          <section aria-label="API access" style={{ marginTop: 12 }}>
            <div className="eyebrow">API access ({records.data.apiKeys.length})</div>
            {records.data.apiKeys.length === 0 ? <div className="empty-records">No API keys.</div> : records.data.apiKeys.map((key) => (
              <div className="customer-table-row" key={key.id}>
                <span><strong>{key.name}</strong><small>{key.keyPrefix}… · {key.environment}</small></span>
                <span>{key.status}{key.lastUsedAt ? ` · last used ${new Date(key.lastUsedAt).toLocaleString()}` : ""}</span>
              </div>
            ))}
          </section>
        </div>
      )}

      {data && stake.data && (
        <div className="settings-card">
          <div className="eyebrow">Stake &amp; Earn — figures (read-only) and safe records (editable)</div>
          <h2><Database size={16} /> Stake &amp; Earn positions, goals &amp; waitlist</h2>
          <p>Principal, rewards and totals are shown for oversight and are never edited here — they move only through the audited stake engine. You can change the safe, non-money records: a position's maturity action and compounding preference, a savings goal's status and a waitlist entry.</p>

          <section aria-label="Stake summary" style={{ marginTop: 12 }}>
            <div className="eyebrow">Summary</div>
            <div className="customer-table-row"><span><strong>Allocated principal</strong></span><span>{stake.data.summary.allocatedMinor.toLocaleString()}</span></div>
            <div className="customer-table-row"><span><strong>Rewards posted</strong></span><span>{stake.data.summary.rewardsMinor.toLocaleString()}</span></div>
            <div className="customer-table-row"><span><strong>Open positions</strong></span><span>{stake.data.summary.activePositions} · completed {stake.data.summary.completedPositions}</span></div>
            <small>{stake.data.deskEnabled ? "The Stake & Earn desk is enabled." : "The Stake & Earn desk is currently paused by the administrator."} Amounts are stored minor units.</small>
          </section>

          <section aria-label="Stake positions" style={{ marginTop: 12 }}>
            <div className="eyebrow">Positions ({stake.data.positions.length})</div>
            {stake.data.positions.length === 0 ? <div className="empty-records">This customer has no Stake &amp; Earn positions.</div> : stake.data.positions.map((position) => (
              <StakePositionRow
                key={`${position.id}:${position.maturityAction}:${position.compounding}`}
                position={position}
                reasonValid={reasonValid}
                saving={stakeSaving}
                onSaveMaturity={(maturityAction) => setMaturity.mutate({ email: data.customer.email, positionId: position.id, maturityAction, reason: reason.trim() })}
                onSetCompounding={(compounding) => setCompounding.mutate({ email: data.customer.email, positionId: position.id, compounding, reason: reason.trim() })}
              />
            ))}
          </section>

          <section aria-label="Savings goals" style={{ marginTop: 12 }}>
            <div className="eyebrow">Savings goals ({stake.data.goals.length})</div>
            {stake.data.goals.length === 0 ? <div className="empty-records">No savings goals.</div> : stake.data.goals.map((goal) => (
              <div className="customer-table-row" key={goal.id}>
                <span><strong>{goal.label}</strong><small>target {goal.targetMinor.toLocaleString()} {goal.asset} · progress {goal.progressMinor.toLocaleString()} · {goal.status}</small></span>
                <span>
                  <button
                    type="button"
                    disabled={stakeSaving || !reasonValid}
                    title={!reasonValid ? "Enter an administrator reason above first" : "Archive this savings goal"}
                    onClick={() => archiveGoal.mutate({ email: data.customer.email, goalId: goal.id, reason: reason.trim() })}
                  >
                    <Trash2 size={14} /> Archive
                  </button>
                </span>
              </div>
            ))}
          </section>

          <section aria-label="Stake waitlist" style={{ marginTop: 12 }}>
            <div className="eyebrow">Waitlist ({stake.data.waitlist.length})</div>
            {stake.data.waitlist.length === 0 ? <div className="empty-records">No waitlist entries.</div> : stake.data.waitlist.map((entry) => (
              <div className="customer-table-row" key={entry.id}>
                <span><strong>{entry.productName}</strong><small>{entry.asset} · {entry.status}</small></span>
                <span>
                  <button
                    type="button"
                    disabled={stakeSaving || !reasonValid}
                    title={!reasonValid ? "Enter an administrator reason above first" : "Remove this waitlist entry"}
                    onClick={() => removeWaitlist.mutate({ email: data.customer.email, productId: entry.productId, reason: reason.trim() })}
                  >
                    <Trash2 size={14} /> Remove
                  </button>
                </span>
              </div>
            ))}
          </section>
        </div>
      )}

      <div className="settings-card">
        <div className="eyebrow">About this menu</div>
        <h2><Check size={16} /> Safe records only, audited and reversible</h2>
        <p>This editor covers the customer's profile, account controls and preferences. Every save is recorded with the acting administrator, the old and new value, and your reason. "Revert to previous" restores the most recently recorded earlier value as its own audited change.</p>
        <p>Money is never edited directly from this surface. Balances and ledger amounts stay on the audited credit and debit paths so every movement remains reconciled. The customer's other records — KYC, wallets, ledger, trades, devices and API access — are shown read-only above for oversight.</p>
        <p>Access is restricted to administrators: every action here is role-checked and rate-limited, and the audit trail is append-only — historical entries are never edited or deleted.</p>
      </div>
    </div>
  );
}

