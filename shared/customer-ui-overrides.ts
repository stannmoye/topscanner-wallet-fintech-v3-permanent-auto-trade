// Shared contract for the administrator "Edit Content → Customer UI" feature.
//
// The customer workspace has no translation dictionaries: its copy is written
// directly in JSX. Rather than refactor every component, an administrator stores
// small search/replace rules and the customer portal applies them to the live
// DOM at runtime (see client/src/lib/ui-override-engine.ts). This module owns the
// rule shape, the sanitising/validation helpers and the pure text transform so
// the admin console, the customer portal and the server all agree on the exact
// same semantics.

import { CUSTOMER_UI_PAGE_IDS } from "./customer-ui-pages";
import { MAX_CATALOG_STRING_LENGTH } from "./customer-ui-strings";

export const CUSTOMER_UI_OVERRIDE_SCOPE_TYPES = ["section", "global"] as const;
export type CustomerUiOverrideScopeType = (typeof CUSTOMER_UI_OVERRIDE_SCOPE_TYPES)[number];

export const CUSTOMER_UI_OVERRIDE_MATCH_MODES = ["contains", "exact"] as const;
export type CustomerUiOverrideMatchMode = (typeof CUSTOMER_UI_OVERRIDE_MATCH_MODES)[number];

/** Longest search/replacement string an administrator may store. */
export const MAX_UI_OVERRIDE_TEXT_LENGTH = 400;

export type CustomerUiOverride = {
  id: number;
  scopeType: CustomerUiOverrideScopeType;
  /** Customer page id the rule is scoped to, or null for a global rule. */
  section: string | null;
  searchText: string;
  replaceText: string;
  matchMode: CustomerUiOverrideMatchMode;
  enabled: boolean;
  createdBy: number | null;
  updatedBy: number | null;
  createdAt: Date | string;
  updatedAt: Date | string;
};

/** The minimal shape the customer portal needs to apply a rule. */
export type CustomerUiOverrideRule = Pick<
  CustomerUiOverride,
  "id" | "scopeType" | "section" | "searchText" | "replaceText" | "matchMode" | "enabled"
>;

/** Remove control characters, collapse nothing and cap the length. */
export function cleanOverrideText(value: unknown): string {
  return String(value ?? "")
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .slice(0, MAX_UI_OVERRIDE_TEXT_LENGTH);
}

export function isCustomerUiScopeType(value: unknown): value is CustomerUiOverrideScopeType {
  return value === "section" || value === "global";
}

export function isCustomerUiMatchMode(value: unknown): value is CustomerUiOverrideMatchMode {
  return value === "contains" || value === "exact";
}

/**
 * Normalise an incoming rule into the stored shape and report the reasons it is
 * invalid. The server re-runs this so a hand-crafted request can never persist a
 * malformed rule.
 */
export function normalizeCustomerUiOverrideInput(input: unknown): {
  value: {
    scopeType: CustomerUiOverrideScopeType;
    section: string | null;
    searchText: string;
    replaceText: string;
    matchMode: CustomerUiOverrideMatchMode;
  };
  errors: string[];
} {
  const source = input && typeof input === "object" ? (input as Record<string, unknown>) : {};
  const errors: string[] = [];
  const scopeType: CustomerUiOverrideScopeType = isCustomerUiScopeType(source.scopeType) ? source.scopeType : "section";
  if (!isCustomerUiScopeType(source.scopeType)) errors.push("Choose whether this rule applies to one page or to every page.");
  const matchMode: CustomerUiOverrideMatchMode = isCustomerUiMatchMode(source.matchMode) ? source.matchMode : "contains";
  if (!isCustomerUiMatchMode(source.matchMode)) errors.push("Choose whether the search matches the exact text or any text that contains it.");

  const rawSection = typeof source.section === "string" ? source.section.trim() : "";
  let section: string | null = null;
  if (scopeType === "section") {
    if (!rawSection) errors.push("Choose the customer page this rule edits.");
    else if (!CUSTOMER_UI_PAGE_IDS.has(rawSection)) errors.push("That customer page is not recognised.");
    else section = rawSection;
  }

  const searchText = cleanOverrideText(source.searchText);
  if (!searchText.trim()) errors.push("Enter the text you want to find on the customer page.");
  if (searchText.length > MAX_UI_OVERRIDE_TEXT_LENGTH) errors.push(`The text to find must be ${MAX_UI_OVERRIDE_TEXT_LENGTH} characters or fewer.`);
  const replaceText = cleanOverrideText(source.replaceText);
  if (replaceText.length > MAX_UI_OVERRIDE_TEXT_LENGTH) errors.push(`The replacement text must be ${MAX_UI_OVERRIDE_TEXT_LENGTH} characters or fewer.`);

  return { value: { scopeType, section, searchText, replaceText, matchMode }, errors };
}

/**
 * Collapse runs of whitespace and trim, exactly as the catalogue normalises a
 * reported string (`normalizeCatalogString`). The catalogue stores a normalised,
 * length-capped copy of the real text node, so matching has to happen on the
 * same normalised footing or an administrator's save silently does nothing.
 */
function normalizeForMatch(value: unknown): string {
  return String(value ?? "").replace(/\s+/g, " ").trim();
}

/**
 * True when a rule targets the whole of a text node.
 *
 * The administrator always builds a rule from a catalogue string, which is the
 * whitespace-normalised, `MAX_CATALOG_STRING_LENGTH`-capped copy of the live
 * node. So a node is targeted when its normalised text equals the (normalised)
 * search text, or — when the catalogue capped the string — when the search text
 * is a prefix of the node's normalised text. The latter is what lets an edit of
 * a paragraph longer than the catalogue cap still land instead of silently
 * failing the exact comparison.
 */
function overrideTargetsWholeNode(source: unknown, searchText: unknown): boolean {
  const normalizedSource = normalizeForMatch(source);
  const normalizedSearch = normalizeForMatch(searchText);
  if (!normalizedSearch) return false;
  if (normalizedSource === normalizedSearch) return true;
  // The catalogue caps the stored copy at `MAX_CATALOG_STRING_LENGTH` and can cut
  // on a space, so the cap test uses the raw search text length (trimming the
  // normalised form could drop that boundary character).
  const searchWasCapped = String(searchText ?? "").length >= MAX_CATALOG_STRING_LENGTH;
  return searchWasCapped && normalizedSource.startsWith(normalizedSearch);
}

/**
 * Apply one rule to a single string. Text nodes are small fragments of a page
 * sentence, so the leading/trailing whitespace a JSX text node can carry is
 * preserved: `exact` compares the trimmed value but keeps the surrounding
 * whitespace; `contains` replaces every occurrence in place.
 *
 * Both modes first check whether the rule targets the whole node on a
 * whitespace-insensitive basis (see `overrideTargetsWholeNode`), which is how a
 * catalogue-derived rule reliably changes the customer UI even when the live
 * node differs in whitespace or is longer than the catalogue cap.
 */
export function applyOverrideRule(source: string, rule: CustomerUiOverrideRule): string {
  if (!rule.enabled || !rule.searchText) return source;
  if (overrideTargetsWholeNode(source, rule.searchText)) {
    const leading = source.match(/^\s*/)?.[0] ?? "";
    const trailing = source.match(/\s*$/)?.[0] ?? "";
    return `${leading}${rule.replaceText}${trailing}`;
  }
  if (rule.matchMode === "exact") return source;
  return source.split(rule.searchText).join(rule.replaceText);
}

/** Apply an ordered list of rules to a string, left to right. */
export function applyOverrideRules(source: string, rules: readonly CustomerUiOverrideRule[]): string {
  let output = source;
  for (const rule of rules) {
    if (!rule.enabled || !rule.searchText) continue;
    output = applyOverrideRule(output, rule);
  }
  return output;
}

/** True when a rule is in scope for the currently rendered customer section. */
export function ruleAppliesToSection(rule: Pick<CustomerUiOverrideRule, "scopeType" | "section">, section: string | null): boolean {
  if (rule.scopeType === "global") return true;
  return rule.section !== null && rule.section === section;
}
