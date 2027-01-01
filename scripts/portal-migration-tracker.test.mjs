import { describe, expect, it } from "vitest";
import { classifyPortalMigrationRecord } from "./portal-migration-tracker.mjs";

const checksum = "a".repeat(64);

describe("classifyPortalMigrationRecord", () => {
  it("allows a migration with no prior record to run", () => {
    expect(classifyPortalMigrationRecord(null, checksum).action).toBe("run");
  });

  it("skips a successfully applied migration with the same checksum", () => {
    expect(classifyPortalMigrationRecord({ checksum, status: "applied" }, checksum).action).toBe("skip");
  });

  it("labels an operator-confirmed baseline distinctly", () => {
    const result = classifyPortalMigrationRecord({ checksum, status: "baseline_confirmed" }, checksum);
    expect(result.action).toBe("skip");
    expect(result.reason).toContain("not independently verified");
  });

  it.each(["started", "failed"])("blocks automatic retry after status %s", (status) => {
    expect(classifyPortalMigrationRecord({ checksum, status }, checksum).action).toBe("stop");
  });

  it("blocks a changed SQL checksum", () => {
    expect(classifyPortalMigrationRecord({ checksum, status: "applied" }, "b".repeat(64)).action).toBe("stop");
  });

  it("blocks unknown statuses", () => {
    expect(classifyPortalMigrationRecord({ checksum, status: "mystery" }, checksum).action).toBe("stop");
  });
});

describe("classifyPortalMigrationRecord replay-safe recovery", () => {
  it("re-runs a declared replay-safe migration after a failed partial attempt", () => {
    const result = classifyPortalMigrationRecord({ checksum, status: "failed" }, checksum, { replaySafe: true });
    expect(result.action).toBe("run");
    expect(result.reason).toContain("replay-safe");
  });

  it("re-runs a declared replay-safe migration left in the started state", () => {
    expect(classifyPortalMigrationRecord({ checksum, status: "started" }, checksum, { replaySafe: true }).action).toBe("run");
  });

  it("re-applies a replay-safe migration whose checked-out SQL changed", () => {
    const result = classifyPortalMigrationRecord({ checksum, status: "applied" }, "b".repeat(64), { replaySafe: true });
    expect(result.action).toBe("run");
  });

  it("still skips an unchanged, already-applied replay-safe migration", () => {
    expect(classifyPortalMigrationRecord({ checksum, status: "applied" }, checksum, { replaySafe: true }).action).toBe("skip");
  });

  it("keeps the strict stop for a non-replay-safe migration", () => {
    expect(classifyPortalMigrationRecord({ checksum, status: "failed" }, checksum).action).toBe("stop");
    expect(classifyPortalMigrationRecord({ checksum, status: "failed" }, checksum, { replaySafe: false }).action).toBe("stop");
  });
});
