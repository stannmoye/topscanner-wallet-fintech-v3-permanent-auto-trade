import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Phase 4 of the owner-directed KYC plan: the administrator control plane. The
// roadmap (§8) requires the admin portal to drive the withdrawal limits and the
// live camera capture policy, and to drop the earlier "draft-only" banners once
// the controls are live. These source-contract assertions pin that wiring so the
// admin editors cannot silently detach from the server endpoints, and so the
// draft-only messaging cannot creep back in.

const controlCenter = readFileSync(new URL("../client/src/components/AdminKycControlCenter.tsx", import.meta.url), "utf8");
const adminCss = readFileSync(new URL("../client/src/admin-kyc.css", import.meta.url), "utf8");

describe("KYC administrator control plane (Phase 4)", () => {
  it("registers the Access & limits and Capture & providers regions", () => {
    expect(controlCenter).toContain('"overview" | "workflow" | "access" | "capture"');
    expect(controlCenter).toContain('{ id: "access", label: "Access & limits", icon: Wallet }');
    expect(controlCenter).toContain('{ id: "capture", label: "Capture & providers", icon: Camera }');
    expect(controlCenter).toContain('{region === "access" && renderAccess()}');
    expect(controlCenter).toContain('{region === "capture" && renderCapture()}');
  });

  it("wires the withdrawal-limits editor to the live admin endpoints", () => {
    expect(controlCenter).toContain("trpc.adminOperations.kycAccessConfig.useQuery");
    expect(controlCenter).toContain("trpc.adminOperations.updateKycWithdrawalLimits.useMutation");
    expect(controlCenter).toContain("saveLimits.mutate({ enforcementEnabled, rows })");
    // Per-level × per-currency ceilings plus the global enforcement toggle.
    expect(controlCenter).toContain("perTransactionMinor");
    expect(controlCenter).toContain("dailyMinor");
    expect(controlCenter).toContain("monthlyMinor");
    expect(controlCenter).toContain("FALLBACK_CURRENCY");
    expect(controlCenter).toContain("enforcementEnabled");
  });

  it("wires the capture editor to the live challenge and instruction config", () => {
    expect(controlCenter).toContain("trpc.adminOperations.updateKycCaptureConfig.useMutation");
    expect(controlCenter).toContain("saveCapture.mutate({ challenges, instructions })");
    expect(controlCenter).toContain("moveChallenge");
    expect(controlCenter).toContain("updateChallenge");
    expect(controlCenter).toContain("updateInstruction");
  });

  it("removes the draft-only banners now that the controls are live", () => {
    expect(controlCenter).not.toContain("customer enforcement is not enabled here");
    expect(controlCenter).not.toContain("Admin phase · customer flow pending");
    expect(controlCenter).not.toContain("Save draft settings");
    expect(controlCenter).not.toContain("KYC settings draft");
    expect(controlCenter).not.toContain("Thresholds are draft-only");
  });

  it("ships the styling for the new editors", () => {
    expect(adminCss).toContain(".kyc-admin-limits-table");
    expect(adminCss).toContain(".kyc-admin-limits-add");
    expect(adminCss).toContain(".kyc-admin-capture-card");
    expect(adminCss).toContain(".kyc-admin-toggle");
  });
});
