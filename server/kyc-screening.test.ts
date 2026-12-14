import { describe, expect, it } from "vitest";
import {
  normalizeDateOfBirth,
  normalizeScreeningName,
  riskLevelForScore,
  scoreRisk,
  screenAgainstLists,
  type RiskRuleWeight,
  type RiskSignal,
  type ScreeningEntry,
} from "@shared/kyc-screening";

// Phase 5 of the KYC completion: the screening matcher and the risk scorer are
// pure, deterministic and offline, so they are exercised directly here rather
// than through the database. The matcher must never auto-flag the wrong person
// (a date-of-birth conflict downgrades or drops a weak match) and the score must
// stay an explainable weighted sum of the administrator-configured rules.

const entry = (overrides: Partial<ScreeningEntry> = {}): ScreeningEntry => ({
  listCode: "OFAC_SDN",
  name: "JOHN SMITH",
  dateOfBirth: null,
  countryCode: null,
  source: "US Treasury OFAC SDN",
  ...overrides,
});

describe("normalizeScreeningName", () => {
  it("upper-cases, strips diacritics and punctuation, and collapses spacing", () => {
    expect(normalizeScreeningName("  José  O'Brien-Álvarez ")).toBe("JOSE O BRIEN ALVAREZ");
    expect(normalizeScreeningName("Müller")).toBe("MULLER");
  });

  it("drops honorific and generational suffixes", () => {
    expect(normalizeScreeningName("John Smith Jr.")).toBe("JOHN SMITH");
    expect(normalizeScreeningName("Dr. Jane Doe III")).toBe("JANE DOE");
  });

  it("returns an empty string for missing input", () => {
    expect(normalizeScreeningName("")).toBe("");
    expect(normalizeScreeningName(undefined as unknown as string)).toBe("");
  });
});

describe("normalizeDateOfBirth", () => {
  it("reduces a usable date to YYYYMMDD digits", () => {
    expect(normalizeDateOfBirth("1980-01-02")).toBe("19800102");
    expect(normalizeDateOfBirth("1980/01/02")).toBe("19800102");
    expect(normalizeDateOfBirth("02.01.1980")).toBe("02011980");
  });

  it("returns null when the value cannot be reduced to eight digits", () => {
    expect(normalizeDateOfBirth("1980-1-2")).toBeNull();
    expect(normalizeDateOfBirth("")).toBeNull();
    expect(normalizeDateOfBirth(null)).toBeNull();
    expect(normalizeDateOfBirth(undefined)).toBeNull();
  });
});

describe("screenAgainstLists", () => {
  it("returns CLEAR with no matches when the subject name is empty", () => {
    expect(screenAgainstLists({ name: "" }, [entry()])).toEqual({ outcome: "CLEAR", matches: [] });
  });

  it("returns CLEAR when no watchlist entry matches", () => {
    expect(screenAgainstLists({ name: "Alice Johnson" }, [entry()]).outcome).toBe("CLEAR");
  });

  it("treats an exact name match as a STRONG MATCH", () => {
    const { outcome, matches } = screenAgainstLists({ name: "John Smith" }, [entry()]);
    expect(outcome).toBe("MATCH");
    expect(matches).toHaveLength(1);
    expect(matches[0].confidence).toBe("STRONG");
    expect(matches[0].nameScore).toBe(1);
  });

  it("matches order-insensitively across name tokens", () => {
    const { outcome, matches } = screenAgainstLists({ name: "SMITH JOHN" }, [entry({ name: "John Smith" })]);
    expect(outcome).toBe("MATCH");
    expect(matches[0].confidence).toBe("STRONG");
    expect(matches[0].nameScore).toBe(0.95);
  });

  it("treats a partial token-subset match as a POSSIBLE POTENTIAL_MATCH", () => {
    const { outcome, matches } = screenAgainstLists({ name: "John Smith" }, [entry({ name: "John" })]);
    expect(outcome).toBe("POTENTIAL_MATCH");
    expect(matches[0].confidence).toBe("POSSIBLE");
  });

  it("downgrades a strong match to POSSIBLE when the dates of birth conflict", () => {
    const { matches } = screenAgainstLists(
      { name: "John Smith", dateOfBirth: "1980-01-02" },
      [entry({ dateOfBirth: "1970-05-06" })],
    );
    expect(matches[0].confidence).toBe("POSSIBLE");
    expect(matches[0].dobMatched).toBe(false);
  });

  it("keeps a strong match when the dates of birth agree", () => {
    const { matches } = screenAgainstLists(
      { name: "John Smith", dateOfBirth: "1980-01-02" },
      [entry({ dateOfBirth: "19800102" })],
    );
    expect(matches[0].confidence).toBe("STRONG");
    expect(matches[0].dobMatched).toBe(true);
  });

  it("drops a weak match entirely when the dates of birth conflict", () => {
    const { outcome, matches } = screenAgainstLists(
      { name: "John Smith", dateOfBirth: "1980-01-02" },
      [entry({ name: "John", dateOfBirth: "1970-05-06" })],
    );
    expect(outcome).toBe("CLEAR");
    expect(matches).toHaveLength(0);
  });

  it("carries the list code and source onto each match", () => {
    const { matches } = screenAgainstLists({ name: "John Smith" }, [entry({ listCode: "EU_CONS", source: "EU Consolidated" })]);
    expect(matches[0].listCode).toBe("EU_CONS");
    expect(matches[0].source).toBe("EU Consolidated");
  });
});

describe("riskLevelForScore", () => {
  it("maps a score to the canonical risk level at the documented thresholds", () => {
    expect(riskLevelForScore(0)).toBe("LOW_RISK");
    expect(riskLevelForScore(0.29)).toBe("LOW_RISK");
    expect(riskLevelForScore(0.3)).toBe("MEDIUM_RISK");
    expect(riskLevelForScore(0.59)).toBe("MEDIUM_RISK");
    expect(riskLevelForScore(0.6)).toBe("HIGH_RISK");
    expect(riskLevelForScore(1)).toBe("HIGH_RISK");
  });
});

describe("scoreRisk", () => {
  const rules = (rows: Array<[string, number, boolean]>): RiskRuleWeight[] =>
    rows.map(([ruleCode, weight, enabled]) => ({ ruleCode, weight, enabled }));
  const signal = (ruleCode: string, triggered = true): RiskSignal => ({ ruleCode, triggered });

  it("sums the weights of the rules whose signals fired", () => {
    const { score, riskLevel, factors } = scoreRisk(
      rules([["SCREENING_HIT", 0.5, true], ["DUPLICATE_IDENTITY", 0.3, true]]),
      [signal("SCREENING_HIT"), signal("DUPLICATE_IDENTITY")],
    );
    expect(score).toBe(0.8);
    expect(riskLevel).toBe("HIGH_RISK");
    expect(factors.map(factor => factor.ruleCode)).toEqual(["SCREENING_HIT", "DUPLICATE_IDENTITY"]);
  });

  it("ignores disabled rules, untriggered signals and unknown rule codes", () => {
    const { score, factors } = scoreRisk(
      rules([["SCREENING_HIT", 0.5, false], ["DUPLICATE_IDENTITY", 0.3, true]]),
      [signal("SCREENING_HIT"), signal("DUPLICATE_IDENTITY", false), signal("NOT_CONFIGURED")],
    );
    expect(score).toBe(0);
    expect(factors).toHaveLength(0);
  });

  it("caps the score at 1 even when the weights sum higher", () => {
    const { score, riskLevel } = scoreRisk(
      rules([["SCREENING_HIT", 0.8, true], ["DUPLICATE_IDENTITY", 0.7, true]]),
      [signal("SCREENING_HIT"), signal("DUPLICATE_IDENTITY")],
    );
    expect(score).toBe(1);
    expect(riskLevel).toBe("HIGH_RISK");
  });

  it("rounds the score to five decimal places", () => {
    const { score } = scoreRisk(rules([["A", 0.123456, true]]), [signal("A")]);
    expect(score).toBe(0.12346);
  });

  it("returns LOW_RISK with no factors when nothing fires", () => {
    const { score, riskLevel, factors } = scoreRisk(rules([["SCREENING_HIT", 0.9, true]]), []);
    expect(score).toBe(0);
    expect(riskLevel).toBe("LOW_RISK");
    expect(factors).toEqual([]);
  });
});
