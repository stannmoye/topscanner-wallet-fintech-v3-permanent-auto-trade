import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  CUSTOMER_TERMS_SETTING_KEY,
  DEFAULT_CUSTOMER_TERMS,
  isTermsAcceptanceCurrent,
  normalizeCustomerTermsContent,
  validateCustomerTermsContent,
} from "@shared/customer-terms";

// The owner asked for two features:
//  1. Terms & Conditions that a customer accepts once, at registration, editable
//     from the admin portal. The portal itself is never gated: it opens
//     immediately for every signed-in account.
//  2. A globe language switcher, available from registration through sign-in to
//     the portal, that lists every supported language.
// These tests pin the wiring, the store, the registration-time acceptance and
// the removal of the old first-login gate so a refactor cannot silently break it.

const navigation = readFileSync(new URL("./admin-navigation.ts", import.meta.url), "utf8");
const app = readFileSync(new URL("./App.tsx", import.meta.url), "utf8");
const routers = readFileSync(new URL("../../server/routers.ts", import.meta.url), "utf8");
const service = readFileSync(new URL("../../server/customerTerms.ts", import.meta.url), "utf8");
const schema = readFileSync(new URL("../../drizzle/schema.ts", import.meta.url), "utf8");
const shared = readFileSync(new URL("../../shared/customer-terms.ts", import.meta.url), "utf8");
const serverEntry = readFileSync(new URL("../../server/_core/index.ts", import.meta.url), "utf8");
const admin = readFileSync(new URL("./components/AdminCustomerTerms.tsx", import.meta.url), "utf8");
const globe = readFileSync(new URL("./components/LanguageGlobeMenu.tsx", import.meta.url), "utf8");
const authScreen = readFileSync(new URL("./components/CustomerAuthScreen.tsx", import.meta.url), "utf8");
const css = readFileSync(new URL("./customer-auth.css", import.meta.url), "utf8");

describe("Terms & Conditions shared contract", () => {
  it("ships a complete, ready-to-read default document", () => {
    expect(DEFAULT_CUSTOMER_TERMS.title).toBeTruthy();
    expect(DEFAULT_CUSTOMER_TERMS.version).toBeTruthy();
    expect(DEFAULT_CUSTOMER_TERMS.sections.length).toBeGreaterThanOrEqual(10);
    expect(DEFAULT_CUSTOMER_TERMS.yesLabel).toBeTruthy();
    expect(DEFAULT_CUSTOMER_TERMS.noLabel).toBeTruthy();
    expect(CUSTOMER_TERMS_SETTING_KEY).toBe("customer.terms_of_service");
  });

  it("coerces malformed input back to a safe document rather than throwing", () => {
    const normalized = normalizeCustomerTermsContent({ title: "", sections: [] });
    expect(normalized.title).toBe(DEFAULT_CUSTOMER_TERMS.title);
    expect(normalized.sections.length).toBeGreaterThan(0);
    expect(normalizeCustomerTermsContent(null).version).toBe(DEFAULT_CUSTOMER_TERMS.version);
  });

  it("requires a title, a version and non-empty section bodies", () => {
    expect(validateCustomerTermsContent({ title: "T", version: "1", sections: [{ heading: "H", body: "B" }] })).toEqual([]);
    expect(validateCustomerTermsContent({ version: "1", sections: [] }).length).toBeGreaterThan(0);
    expect(validateCustomerTermsContent({ title: "T", version: "1", sections: [{ heading: "H", body: "" }] }).length).toBeGreaterThan(0);
  });

  it("treats an acceptance as current only when it matches the live version", () => {
    expect(isTermsAcceptanceCurrent("1.0", "1.0")).toBe(true);
    expect(isTermsAcceptanceCurrent("1.0", "2.0")).toBe(false);
    expect(isTermsAcceptanceCurrent("", "1.0")).toBe(false);
  });
});

describe("Terms & Conditions store and endpoints", () => {
  it("ships the migration and the acceptance columns", () => {
    expect(existsSync(new URL("../../drizzle/0150_customer_terms_acceptance.sql", import.meta.url))).toBe(true);
    const migration = readFileSync(new URL("../../drizzle/0150_customer_terms_acceptance.sql", import.meta.url), "utf8");
    expect(migration).toContain("termsAcceptedVersion");
    expect(migration).toContain("termsAcceptedAt");
    expect(migration).toContain("termsDeclinedAt");
    expect(schema).toContain('termsAcceptedVersion: varchar("termsAcceptedVersion"');
  });

  it("persists the document in the settings registry and audits every change", () => {
    expect(service).toContain("CUSTOMER_TERMS_SETTING_KEY");
    expect(service).toContain("saveCustomerTermsContent");
    expect(service).toContain("recordSignupTermsAcceptance");
    expect(service).toContain("listCustomerTermsAudit");
    expect(service).toContain("customer_terms.administrator_saved");
    expect(service).toContain("customer_terms.accepted");
  });

  it("records the version that is live at sign-up so the stored acceptance is version-scoped", () => {
    expect(service).toContain("termsAcceptedVersion: content.version");
    expect(service).toContain("onDuplicateKeyUpdate");
  });

  it("serves the document publicly and keeps the administrator editor behind the admin router", () => {
    expect(routers).toContain("customerTerms: router(");
    expect(routers).toContain("document: publicProcedure");
    expect(routers).toContain("getCustomerTermsContent");
    expect(routers).toContain("saveCustomerTermsContent");
    // The admin editor is mounted inside adminOperations, behind adminProcedure.
    expect(routers).toContain("adminOperations");
    expect(routers).toContain("listCustomerTermsAudit");
  });
});

describe("Registration-time acceptance, no sign-in gate", () => {
  it("captures explicit consent on the Create Account form and sends it with the registration", () => {
    expect(authScreen).toContain("const [acceptedTerms, setAcceptedTerms] = useState(false)");
    expect(authScreen).toContain("termsAccepted: true");
    expect(authScreen).toContain('id="cust-auth-terms-consent"');
    expect(authScreen).toContain("trpc.customerTerms.document.useQuery");
  });

  it("refuses a registration without consent and records it once the account exists", () => {
    expect(serverEntry).toContain("termsAccepted !== true");
    expect(serverEntry).toContain("recordSignupTermsAcceptance(user.id)");
  });

  it("no longer gates the portal: the workspace renders directly and the gate file is gone", () => {
    expect(app).not.toContain("CustomerTermsGate");
    expect(app).toContain("<CustomerWorkspace user={auth.data}/>");
    expect(existsSync(new URL("./components/CustomerTermsGate.tsx", import.meta.url))).toBe(false);
  });

  it("still offers a read-only Terms preview styled for multiple devices", () => {
    expect(css).toContain(".cust-auth-consent");
    expect(css).toContain(".cust-auth-terms-modal");
    expect(css).toContain(".terms-gate-scroll");
    expect(css).toContain("@media(max-width:560px)");
  });
});

describe("Admin Terms & Conditions editor", () => {
  it("is registered as an admin destination and mounted", () => {
    expect(navigation).toContain('target: "customerTerms"');
    expect(app).toContain("const AdminCustomerTerms = lazy(");
    expect(app).toContain('section==="customerTerms"&&');
  });

  it("edits every part of the document and records an administrator note", () => {
    expect(admin).toContain("adminOperations.customerTerms.get.useQuery");
    expect(admin).toContain("adminOperations.customerTerms.save.useMutation");
    expect(admin).toContain("adminOperations.customerTerms.history.useQuery");
    expect(admin).toContain("administrator note");
    expect(admin).toContain("addSection");
    expect(admin).toContain("moveSection");
  });
});

describe("Global language switcher", () => {
  it("lists every supported language from the app language context", () => {
    expect(globe).toContain("useLanguage()");
    expect(globe).toContain("supported.map");
    expect(globe).toContain("setLanguage");
    expect(globe).toContain("data-no-translate");
  });

  it("is mounted on registration, sign-in and the portal", () => {
    expect(authScreen).toContain('<LanguageGlobeMenu variant="auth" />');
    expect(app).toContain('<LanguageGlobeMenu variant="portal"/>');
  });

  it("is styled and positioned for multiple devices", () => {
    expect(css).toContain(".lang-globe-trigger");
    expect(css).toContain(".lang-globe-menu");
    expect(css).toContain(".cust-auth-lang-bar");
    expect(css).toContain('[dir="rtl"] .lang-globe-menu');
    expect(css).toContain(".lang-globe--portal");
    // On phones the auth trigger can sit left of the page edge, so the dropdown
    // is centred on the full-width header instead of anchored to the button.
    expect(css).toContain(".lang-globe--auth .lang-globe-menu{right:auto;left:50%;transform:translateX(-50%)");
    expect(css).toContain("@keyframes langGlobeInCenter");
  });

  it("shares one language catalogue with the shared i18n module", () => {
    expect(shared).toBeTruthy();
    const languages = readFileSync(new URL("./i18n/languages.ts", import.meta.url), "utf8");
    expect(languages).toContain("SUPPORTED_LANGUAGES");
  });
});
