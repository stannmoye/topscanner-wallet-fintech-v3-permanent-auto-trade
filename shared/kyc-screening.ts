/**
 * Pure, dependency-free screening and risk-scoring helpers.
 *
 * The matching engine is deliberately deterministic and offline: it compares a
 * subject (a customer's name, date of birth and country) against administrator-
 * imported watchlist entries and returns an explainable outcome. The risk score
 * is a transparent weighted sum of the administrator-configured rules — no
 * black-box scoring — so a reviewer can always see why a profile was flagged.
 */

export type ScreeningSubject = { name: string; dateOfBirth?: string | null; countryCode?: string | null };
export type ScreeningEntry = {
  listCode: string;
  name: string;
  dateOfBirth?: string | null;
  countryCode?: string | null;
  source?: string | null;
};
export type ScreeningMatch = {
  listCode: string;
  entryName: string;
  confidence: "STRONG" | "POSSIBLE";
  nameScore: number;
  dobMatched: boolean | null;
  source: string | null;
};
export type ScreeningOutcome = "CLEAR" | "POTENTIAL_MATCH" | "MATCH";

const NAME_SUFFIXES = new Set(["JR", "SR", "II", "III", "IV", "V", "MR", "MRS", "MS", "DR"]);

/** Upper-case, strip diacritics and punctuation, drop honorific suffixes, collapse spaces. */
export function normalizeScreeningName(value: string): string {
  const cleaned = String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase()
    .replace(/[^A-Z0-9\s]/g, " ")
    .split(/\s+/)
    .filter(token => token && !NAME_SUFFIXES.has(token));
  return cleaned.join(" ").trim();
}

/** Order-insensitive token key, so "SMITH JOHN" and "JOHN SMITH" collide. */
function tokenKey(normalized: string): string {
  return normalized.split(/\s+/).filter(Boolean).sort().join(" ");
}

function tokenSubset(candidate: string, container: string): boolean {
  const containerTokens = new Set(container.split(/\s+/).filter(Boolean));
  const candidateTokens = candidate.split(/\s+/).filter(Boolean);
  if (!candidateTokens.length) return false;
  return candidateTokens.every(token => containerTokens.has(token));
}

/** Reduce a date of birth to a comparable `YYYYMMDD` string, or null when unusable. */
export function normalizeDateOfBirth(value: string | null | undefined): string | null {
  if (!value) return null;
  const digits = String(value).replace(/\D/g, "");
  return digits.length === 8 ? digits : null;
}

/**
 * Screen a subject against the imported watchlist entries.
 *
 * Rules: an exact (or order-insensitive) name match is STRONG; a partial
 * token-subset match is POSSIBLE. A confirmed date-of-birth mismatch downgrades a
 * strong match and drops an already-weak one, so two different people who share a
 * common name are not auto-flagged.
 */
export function screenAgainstLists(subject: ScreeningSubject, entries: ScreeningEntry[]): { outcome: ScreeningOutcome; matches: ScreeningMatch[] } {
  const subjectNorm = normalizeScreeningName(subject.name);
  const subjectKey = tokenKey(subjectNorm);
  if (!subjectNorm) return { outcome: "CLEAR", matches: [] };
  const subjectDob = normalizeDateOfBirth(subject.dateOfBirth);
  const matches: ScreeningMatch[] = [];
  for (const entry of entries || []) {
    const entryNorm = normalizeScreeningName(entry.name);
    if (!entryNorm) continue;
    const exact = entryNorm === subjectNorm;
    const keyEqual = tokenKey(entryNorm) === subjectKey;
    const subset = !exact && !keyEqual && (tokenSubset(entryNorm, subjectNorm) || tokenSubset(subjectNorm, entryNorm));
    if (!exact && !keyEqual && !subset) continue;
    const entryDob = normalizeDateOfBirth(entry.dateOfBirth);
    const dobMatched = subjectDob && entryDob ? subjectDob === entryDob : null;
    let strength: "STRONG" | "POSSIBLE" = exact || keyEqual ? "STRONG" : "POSSIBLE";
    if (dobMatched === false) {
      if (!exact && !keyEqual) continue; // weak name plus a date-of-birth conflict is almost certainly a different person
      strength = "POSSIBLE";
    }
    matches.push({
      listCode: entry.listCode,
      entryName: entry.name,
      confidence: strength,
      nameScore: exact ? 1 : keyEqual ? 0.95 : 0.6,
      dobMatched,
      source: entry.source ?? null,
    });
  }
  const outcome: ScreeningOutcome = matches.some(match => match.confidence === "STRONG") ? "MATCH" : matches.length ? "POTENTIAL_MATCH" : "CLEAR";
  return { outcome, matches };
}

export type RiskRuleWeight = { ruleCode: string; weight: number; enabled: boolean };
export type RiskSignal = { ruleCode: string; triggered: boolean; detail?: string };
export type RiskFactor = { ruleCode: string; weight: number; detail: string };

export function riskLevelForScore(score: number): string {
  if (score >= 0.6) return "HIGH_RISK";
  if (score >= 0.3) return "MEDIUM_RISK";
  return "LOW_RISK";
}

/** Weighted, explainable risk score: the sum of every enabled rule whose signal fired, capped at 1. */
export function scoreRisk(rules: RiskRuleWeight[], signals: RiskSignal[]): { score: number; riskLevel: string; factors: RiskFactor[] } {
  const weightByRule = new Map((rules || []).filter(rule => rule.enabled).map(rule => [rule.ruleCode, Math.min(1, Math.max(0, Number(rule.weight) || 0))]));
  const factors: RiskFactor[] = (signals || [])
    .filter(signal => signal.triggered && weightByRule.has(signal.ruleCode))
    .map(signal => ({ ruleCode: signal.ruleCode, weight: weightByRule.get(signal.ruleCode) as number, detail: signal.detail || "" }));
  const score = Math.min(1, factors.reduce((sum, factor) => sum + factor.weight, 0));
  return { score: Number(score.toFixed(5)), riskLevel: riskLevelForScore(score), factors };
}
