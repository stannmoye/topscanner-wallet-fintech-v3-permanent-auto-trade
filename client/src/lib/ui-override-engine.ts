/**
 * Customer UI override engine.
 *
 * The administrator "Edit Content → Customer UI" console stores search/replace
 * rules; this module applies them to the live customer DOM at runtime so an
 * administrator can edit existing customer copy without touching every
 * component. It mirrors the proven approach of the DOM auto-translator
 * (client/src/i18n/dom-translator.ts): walk text nodes and a small set of
 * human-readable attributes, and keep a MutationObserver so newly rendered
 * content is handled as the single-page app re-renders.
 *
 * Each node remembers the English source it was overridden from, so removing or
 * disabling a rule restores the original copy exactly, and React overwriting a
 * node with fresh English is detected and re-processed instead of looping.
 */

import { applyOverrideRules, ruleAppliesToSection, type CustomerUiOverrideRule } from "@shared/customer-ui-overrides";
import { isCatalogableCustomerUiString, sanitizeCustomerUiStrings } from "@shared/customer-ui-strings";
import { readPortalRoute } from "./portal-route";

/** Elements whose text content must never be overridden (machine/code values). */
const SKIP_TAGS = new Set([
  "SCRIPT", "STYLE", "NOSCRIPT", "TEXTAREA", "CODE", "PRE",
  "SVG", "CANVAS", "IFRAME", "TEMPLATE", "OPTION", "SELECT",
]);

/** Human-readable attributes an override may rewrite, matching the translator. */
const TRANSLATABLE_ATTRIBUTES = ["placeholder", "title", "aria-label", "alt"] as const;

/** The customer workspace opens on the dashboard, which has no URL section param. */
export const DEFAULT_CUSTOMER_SECTION = "dashboard";

type TextRecord = { src: string; out: string };

export type UiOverrideEngine = {
  /** Replace the rule set and re-apply across the whole document. */
  setRules: (rules: CustomerUiOverrideRule[]) => void;
  /** Re-read the active section from the URL and re-apply (used after a rule poll). */
  refresh: () => void;
  /**
   * The de-identified original strings the current page renders, bounded and
   * de-duplicated, for the administrator editor's catalogue report.
   */
  collectRenderedStrings: () => string[];
  /** Disconnect the observer and stop applying. */
  destroy: () => void;
};

/** The customer section currently in the URL (dashboard when unset). */
export function activeCustomerSection(): string {
  return readPortalRoute().section || DEFAULT_CUSTOMER_SECTION;
}

function isSkippedElement(element: Element | null): boolean {
  let current: Element | null = element;
  while (current) {
    if (SKIP_TAGS.has(current.tagName)) return true;
    if (current.hasAttribute("data-no-override") || current.hasAttribute("data-no-translate")) return true;
    current = current.parentElement;
  }
  return false;
}

function walkElements(root: Node, visit: (element: Element) => void): void {
  if (root.nodeType === Node.ELEMENT_NODE && !isSkippedElement(root as Element)) visit(root as Element);
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
  let node = walker.nextNode();
  while (node) {
    if (!isSkippedElement(node as Element)) visit(node as Element);
    node = walker.nextNode();
  }
}

export function createUiOverrideEngine(): UiOverrideEngine {
  const textRecords = new WeakMap<Node, TextRecord>();
  const attributeRecords = new WeakMap<Element, Map<string, TextRecord>>();
  let allRules: CustomerUiOverrideRule[] = [];
  let section = activeCustomerSection();
  let active = computeActive(allRules, section);
  let observer: MutationObserver | null = null;

  function computeActive(rules: CustomerUiOverrideRule[], forSection: string): CustomerUiOverrideRule[] {
    return rules.filter((rule) => rule.enabled && ruleAppliesToSection(rule, forSection));
  }

  function applyTextNode(node: Node): void {
    if (isSkippedElement(node.parentElement)) return;
    const current = node.nodeValue ?? "";
    const record = textRecords.get(node);
    // If React replaced this node's content, `current` is fresh English and must
    // become the new source; otherwise reuse the remembered English original.
    const src = record && current === record.out ? record.src : current;
    const out = active.length ? applyOverrideRules(src, active) : src;
    if (out !== current) node.nodeValue = out;
    if (out === src) textRecords.delete(node);
    else textRecords.set(node, { src, out });
  }

  function applyAttribute(element: Element, attribute: string): void {
    if (!element.hasAttribute(attribute)) return;
    const records = attributeRecords.get(element) ?? new Map<string, TextRecord>();
    const record = records.get(attribute);
    const current = element.getAttribute(attribute) ?? "";
    const src = record && current === record.out ? record.src : current;
    const out = active.length ? applyOverrideRules(src, active) : src;
    if (out !== current) element.setAttribute(attribute, out);
    if (out === src) records.delete(attribute);
    else records.set(attribute, { src, out });
    attributeRecords.set(element, records);
  }

  function applySubtree(root: Node): void {
    if (!root) return;
    if (root.nodeType === Node.TEXT_NODE) {
      applyTextNode(root);
      return;
    }
    walkElements(root, (element) => {
      for (const attribute of TRANSLATABLE_ATTRIBUTES) applyAttribute(element, attribute);
    });
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let node = walker.nextNode();
    while (node) {
      applyTextNode(node);
      node = walker.nextNode();
    }
  }

  function applyAll(): void {
    if (typeof document === "undefined" || !document.body) return;
    applySubtree(document.body);
  }

  /** The English source a text node was overridden from (or its current value). */
  function originalText(node: Node): string {
    const current = node.nodeValue ?? "";
    const record = textRecords.get(node);
    return record && current === record.out ? record.src : current;
  }

  /** The English source an attribute was overridden from (or its current value). */
  function originalAttribute(element: Element, attribute: string): string {
    const record = attributeRecords.get(element)?.get(attribute);
    const current = element.getAttribute(attribute) ?? "";
    return record && current === record.out ? record.src : current;
  }

  /**
   * Collect the de-identified original strings this page renders — text nodes and
   * the same human-readable attributes the engine overrides. The filter from
   * shared/customer-ui-strings.ts drops numbers, e-mail addresses, URLs and
   * currency values and caps the result, so no customer data is reported.
   */
  function collectStrings(): string[] {
    if (typeof document === "undefined" || !document.body) return [];
    const candidates: string[] = [];
    const textWalker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let node = textWalker.nextNode();
    while (node) {
      if (!isSkippedElement(node.parentElement)) {
        const value = originalText(node);
        if (isCatalogableCustomerUiString(value)) candidates.push(value);
      }
      node = textWalker.nextNode();
    }
    walkElements(document.body, (element) => {
      for (const attribute of TRANSLATABLE_ATTRIBUTES) {
        if (!element.hasAttribute(attribute)) continue;
        const value = originalAttribute(element, attribute);
        if (isCatalogableCustomerUiString(value)) candidates.push(value);
      }
    });
    return sanitizeCustomerUiStrings(candidates);
  }

  function syncSection(): boolean {
    const next = activeCustomerSection();
    if (next === section) return false;
    const previous = active;
    section = next;
    active = computeActive(allRules, section);
    // Nothing was applied under the old section and nothing applies now, so a
    // full-document walk would be pure waste (the common case: no rules set).
    if (active.length || previous.length) applyAll();
    return true;
  }

  function handleMutations(mutations: MutationRecord[]): void {
    if (syncSection()) return;
    if (!active.length) return;
    for (const mutation of mutations) {
      if (mutation.type === "characterData") {
        if (mutation.target) applyTextNode(mutation.target);
      } else if (mutation.type === "attributes") {
        if (mutation.target instanceof Element && mutation.attributeName) applyAttribute(mutation.target, mutation.attributeName);
      } else if (mutation.type === "childList") {
        mutation.addedNodes.forEach((node) => applySubtree(node));
      }
    }
  }

  if (typeof document !== "undefined" && document.body) {
    observer = new MutationObserver(handleMutations);
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: [...TRANSLATABLE_ATTRIBUTES],
    });
    // No rules exist yet at construction, so the first full-document walk is
    // skipped; setRules() runs it if and when overrides actually arrive.
    if (active.length) applyAll();
  }

  return {
    setRules(rules: CustomerUiOverrideRule[]) {
      const previous = active;
      allRules = Array.isArray(rules) ? rules : [];
      section = activeCustomerSection();
      active = computeActive(allRules, section);
      // Skip the full-document walk when neither the previous nor the new rule
      // set applies — otherwise the 60 s uiOverrides poll re-walked the whole
      // page every minute even with no rules configured.
      if (active.length || previous.length) applyAll();
    },
    refresh() {
      const previous = active;
      section = activeCustomerSection();
      active = computeActive(allRules, section);
      // Called on every section change; only walk the document when overrides
      // actually apply (before or after), so navigation stays cheap by default.
      if (active.length || previous.length) applyAll();
    },
    collectRenderedStrings: collectStrings,
    destroy() {
      observer?.disconnect();
      observer = null;
    },
  };
}
