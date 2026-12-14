import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Stage S6, items 6 & 7 — customer KYC onboarding stepper and the notification
// preferences centre. These assertions read the sources directly (the
// source-contract pattern used across this repo) so the stepper, the guided
// live-camera document capture (with an upload fallback), the inline rejection
// rendering, the per-event preference toggles and their LOCKED-ON transactional
// handling and the wiring into App.tsx / the router cannot silently regress.

const kyc = readFileSync(new URL("./components/KycCenter.tsx", import.meta.url), "utf8");
const kycCss = readFileSync(new URL("./customer-kyc.css", import.meta.url), "utf8");
const documentCapture = readFileSync(
  new URL("./components/kyc/DocumentCapture.tsx", import.meta.url),
  "utf8",
);
const captureClient = readFileSync(
  new URL("./components/kyc/capture-client.ts", import.meta.url),
  "utf8",
);
const preferences = readFileSync(
  new URL("./components/CustomerNotificationPreferences.tsx", import.meta.url),
  "utf8",
);
const preferencesCss = readFileSync(
  new URL("./components/customer-notification-preferences.css", import.meta.url),
  "utf8",
);
const app = readFileSync(new URL("./App.tsx", import.meta.url), "utf8");
const routers = readFileSync(new URL("../../server/routers.ts", import.meta.url), "utf8");
const vitestConfig = readFileSync(new URL("../../vitest.config.ts", import.meta.url), "utf8");

describe("customer KYC onboarding stepper (item 6)", () => {
  it("renders a labelled visual stepper covering the real KYC stages plus an Approved milestone", () => {
    expect(kyc).toContain('<nav className="kyc-stepper" aria-label="Verification progress">');
    expect(kyc).toContain(
      'const stepperLabels: Record<string, string> = { EMAIL: "Email", PHONE: "Phone", ADDRESS: "Address", IDENTITY_DOCUMENT: "Documents", FACE_LIVENESS: "Review" };',
    );
    expect(kyc).toContain("stageList.map((s, index) =>");
    expect(kyc).toContain('aria-current={isCurrent ? "step" : undefined}');
    // The terminal "Approved" node closes the journey.
    expect(kyc).toContain("<b>Approved</b>");
    // Styling ships in the component's own stylesheet using design tokens.
    expect(kycCss).toContain(".kyc-stepper");
    expect(kycCss).toContain(".kyc-stepper-step.is-current");
  });

  it("provides a guided live-camera capture with on-screen instructions and an upload fallback", () => {
    // Live camera capture with document-positioning instructions.
    expect(documentCapture).toContain("navigator.mediaDevices.getUserMedia");
    expect(documentCapture).toContain('facingMode: "environment"');
    expect(documentCapture).toContain('instructionFor(config.data, "DOCUMENT_GUIDE"');
    expect(documentCapture).toContain('className="kyc-doc-video"');
    expect(documentCapture).toContain('className="kyc-doc-preview"');
    // File-upload fallback (image or PDF) and in-browser preview.
    expect(documentCapture).toContain('accept="image/*,application/pdf"');
    expect(documentCapture).toContain("URL.createObjectURL");
    // On-device OCR and the face descriptor come from self-hosted, license-clean assets.
    expect(captureClient).toContain('import("tesseract.js")');
    expect(captureClient).toContain('import("@vladmandic/face-api")');
    expect(captureClient).toContain("/api/kyc/capture/prepare-upload");
    // The capture component is mounted inside the identity-document stage.
    expect(kyc).toContain("<DocumentCapture documentType={form.documentType}");
    expect(kycCss).toContain(".kyc-doc-capture");
    expect(kycCss).toContain(".kyc-doc-video");
  });

  it("renders the server-provided rejection reason inline for the affected stage", () => {
    expect(kyc).toContain('className="kyc-rejection-reason"');
    expect(kyc).toContain("role=\"alert\"");
    expect(kyc).toContain("{current.failureReason}");
    expect(kycCss).toContain(".kyc-rejection-reason");
  });
});

describe("customer notification preferences centre (item 7)", () => {
  it("derives every toggle from the shared event catalogue instead of hand-listing events", () => {
    expect(preferences).toContain('from "@shared/customer-email-events"');
    expect(preferences).toContain("CUSTOMER_EMAIL_EVENTS");
    expect(preferences).toContain("CUSTOMER_EMAIL_EVENTS.filter(");
    expect(preferences).toContain('event.preference === "none" ? "none" : event.preference');
  });

  it("renders per-event toggles and locks transactional/security events on", () => {
    expect(preferences).toContain('role="switch"');
    expect(preferences).toContain("return event.transactional || event.preference === \"none\";");
    expect(preferences).toContain("disabled={eventLocked || update.isPending}");
    expect(preferences).toContain("Always on");
    expect(preferences).toContain("Locked on");
    expect(preferencesCss).toContain(".notification-switch");
  });

  it("reuses the existing email-preference procedures and table access", () => {
    expect(preferences).toContain("trpc.customer.emailPreferences.useQuery()");
    expect(preferences).toContain("trpc.customer.updateEmailPreferences.useMutation(");
    // No new endpoint was invented for preferences.
    expect(routers).toContain("emailPreferences: protectedProcedure.query(({ ctx }) => getCustomerEmailPreferences(ctx.user.id)),");
    expect(routers).toContain("updateEmailPreferences: protectedProcedure.input(");
  });

  it("mounts inside the existing notifications section, below the inbox", () => {
    expect(app).toContain(
      'lazy(() => import("@/components/CustomerNotificationPreferences").then((module) => ({ default: module.CustomerNotificationPreferences })))',
    );
    const render = '{section==="notifications"&&<Suspense fallback={<div className="empty-records" role="status">Loading notification preferences…</div>}><CustomerNotificationPreferences/></Suspense>}';
    expect(app).toContain(render);
    // Mounted after the notifications inbox, still inside the same section.
    expect(app.indexOf('{section==="notifications"&&<CustomerNotifications/>}')).toBeLessThan(
      app.indexOf(render),
    );
  });
});

describe("stage S6 contract test registration", () => {
  it("is registered in the vitest include list", () => {
    expect(vitestConfig).toContain("client/src/kyc-notification-preferences.contract.test.ts");
  });
});
