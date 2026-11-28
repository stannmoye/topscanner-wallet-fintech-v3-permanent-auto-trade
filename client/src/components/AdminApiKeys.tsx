import { useState } from "react";
import { Check, ExternalLink, KeyRound, PlugZap, RefreshCw, ShieldAlert, ShieldCheck, Trash2, Zap } from "lucide-react";
import { trpc } from "@/lib/trpc";

/**
 * Admin — API Keys & Providers.
 *
 * The one place an administrator enters and saves the keys the platform's API
 * integrations use. Keys are posted to the server, validated, encrypted at rest
 * and applied on the next request, so no redeploy is needed to add or rotate a
 * key. Live tests run the real adapter request and report the outcome without
 * ever echoing the secret back to the browser.
 */

type CredentialSource = "saved" | "environment" | "missing";

type TenderCredential = {
  id: string;
  label: string;
  adapter: string;
  help: string;
  docsUrl: string;
  placeholder: string;
  envKeys: string[];
  configured: boolean;
  source: CredentialSource;
  hint: string;
  updatedAt: string | null;
};

type PlatformProvider = {
  id: string;
  label: string;
  category: string;
  kind: string;
  configured: boolean;
  passiveStatus: string;
  probeSupported?: boolean;
};

type ManagedProviderKey = {
  id: string;
  providerId: string;
  label: string;
  envKey: string;
  baseUrlEnvKey?: string;
  help: string;
  docsUrl: string;
  configured: boolean;
  source: CredentialSource;
  hint: string;
  updatedAt: string | null;
};

const SOURCE_META: Record<CredentialSource, { label: string; tone: string }> = {
  saved: { label: "Saved in admin portal", tone: "is-ok" },
  environment: { label: "From environment variable", tone: "is-minor" },
  missing: { label: "Not configured", tone: "is-critical" },
};

export function AdminApiKeys() {
  const utils = trpc.useUtils();
  const query = trpc.adminOperations.tenderApiKeys.list.useQuery(undefined, { refetchOnWindowFocus: true });
  const providerKeyQuery = trpc.adminOperations.providerApiKeys.list.useQuery(undefined, { refetchOnWindowFocus: true });
  const health = trpc.adminOperations.apiHealth.useQuery(undefined, { refetchOnWindowFocus: true });
  const save = trpc.adminOperations.tenderApiKeys.save.useMutation();
  const clear = trpc.adminOperations.tenderApiKeys.clear.useMutation();
  const test = trpc.adminOperations.tenderApiKeys.test.useMutation();
  const saveProviderKey = trpc.adminOperations.providerApiKeys.save.useMutation();
  const clearProviderKey = trpc.adminOperations.providerApiKeys.clear.useMutation();
  const probeProvider = trpc.adminOperations.probeApiProvider.useMutation();

  const [reason, setReason] = useState("Admin API key update");
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [providerDrafts, setProviderDrafts] = useState<Record<string, string>>({});
  const [saveNotes, setSaveNotes] = useState<Record<string, string>>({});
  const [testNotes, setTestNotes] = useState<Record<string, string>>({});

  const credentials = (query.data?.credentials ?? []) as TenderCredential[];
  const providerKeys = (providerKeyQuery.data?.credentials ?? []) as ManagedProviderKey[];
  const keyedProviderIds = new Set(providerKeys.map((provider) => provider.providerId));
  const platformProviders = ((health.data?.providers ?? []) as PlatformProvider[])
    .filter((provider) => provider.kind !== "tender" && !keyedProviderIds.has(provider.id));
  const missingCount = credentials.filter((credential) => !credential.configured).length;
  const reasonReady = reason.trim().length >= 3;

  const note = (map: Record<string, string>, id: string) => map[id] ?? "";

  const applySave = async (id: string) => {
    const value = (drafts[id] ?? "").trim();
    if (value.length < 8) {
      setSaveNotes((current) => ({ ...current, [id]: "Enter the full API key (at least 8 characters)." }));
      return;
    }
    if (!reasonReady) {
      setSaveNotes((current) => ({ ...current, [id]: "Provide a reason of at least 3 characters." }));
      return;
    }
    try {
      await save.mutateAsync({ id, value, reason: reason.trim() });
      setDrafts((current) => ({ ...current, [id]: "" }));
      setSaveNotes((current) => ({ ...current, [id]: "API key saved and active. It will be used on the next request." }));
      await utils.adminOperations.tenderApiKeys.list.invalidate();
      await utils.adminOperations.apiHealth.invalidate();
    } catch (error) {
      setSaveNotes((current) => ({ ...current, [id]: error instanceof Error ? error.message : "The key could not be saved." }));
    }
  };

  const applyClear = async (id: string) => {
    if (!reasonReady) {
      setSaveNotes((current) => ({ ...current, [id]: "Provide a reason of at least 3 characters." }));
      return;
    }
    try {
      await clear.mutateAsync({ id, reason: reason.trim() });
      setSaveNotes((current) => ({ ...current, [id]: "Saved key removed. The environment fallback (if any) now applies." }));
      await utils.adminOperations.tenderApiKeys.list.invalidate();
      await utils.adminOperations.apiHealth.invalidate();
    } catch (error) {
      setSaveNotes((current) => ({ ...current, [id]: error instanceof Error ? error.message : "The key could not be removed." }));
    }
  };

  const applyTest = async (id: string) => {
    setTestNotes((current) => ({ ...current, [id]: "Running a live request…" }));
    try {
      const result = await test.mutateAsync({ id });
      setTestNotes((current) => ({ ...current, [id]: `${result.ok ? "✓" : "✗"} ${result.message}` }));
      await utils.adminOperations.tenderApiKeys.list.invalidate();
    } catch (error) {
      setTestNotes((current) => ({ ...current, [id]: error instanceof Error ? error.message : "The test could not run." }));
    }
  };

  const applyProviderSave = async (id: string) => {
    const value = (providerDrafts[id] ?? "").trim();
    if (value.length < 8) {
      setSaveNotes((current) => ({ ...current, [id]: "Enter the full API key (at least 8 characters)." }));
      return;
    }
    if (!reasonReady) {
      setSaveNotes((current) => ({ ...current, [id]: "Provide a reason of at least 3 characters." }));
      return;
    }
    try {
      await saveProviderKey.mutateAsync({ id, value, reason: reason.trim() });
      setProviderDrafts((current) => ({ ...current, [id]: "" }));
      setSaveNotes((current) => ({ ...current, [id]: "API key saved and active. It will be used on the next request." }));
      await utils.adminOperations.providerApiKeys.list.invalidate();
      await utils.adminOperations.apiHealth.invalidate();
    } catch (error) {
      setSaveNotes((current) => ({ ...current, [id]: error instanceof Error ? error.message : "The key could not be saved." }));
    }
  };

  const applyProviderClear = async (id: string) => {
    if (!reasonReady) {
      setSaveNotes((current) => ({ ...current, [id]: "Provide a reason of at least 3 characters." }));
      return;
    }
    try {
      await clearProviderKey.mutateAsync({ id, reason: reason.trim() });
      setSaveNotes((current) => ({ ...current, [id]: "Saved key removed. The environment fallback (if any) now applies." }));
      await utils.adminOperations.providerApiKeys.list.invalidate();
      await utils.adminOperations.apiHealth.invalidate();
    } catch (error) {
      setSaveNotes((current) => ({ ...current, [id]: error instanceof Error ? error.message : "The key could not be removed." }));
    }
  };

  const applyProviderTest = async (providerId: string, keyId: string) => {
    setTestNotes((current) => ({ ...current, [keyId]: "Running a live provider probe…" }));
    try {
      const outcome = await probeProvider.mutateAsync({ providerId });
      const result = outcome.result;
      setTestNotes((current) => ({
        ...current,
        [keyId]: result
          ? `${result.status === "ok" ? "✓" : "✗"} ${result.errorMessage || `${result.status} (${result.statusCode ?? "no response"})`}`
          : outcome.reason || "No probe result was returned.",
      }));
      await utils.adminOperations.apiHealth.invalidate();
    } catch (error) {
      setTestNotes((current) => ({ ...current, [keyId]: error instanceof Error ? error.message : "The provider probe could not run." }));
    }
  };

  return (
    <div className="arb-page portal-page admin-diagnostics">
      <header className="portal-page-top">
        <div>
          <div className="eyebrow">Integrations · API keys &amp; providers</div>
          <h1>API Keys &amp; Providers</h1>
          <p>Enter and save keys for tender sources and the platform's AI, image, transcription and Maps integrations. Saved keys are encrypted at rest, audited and used on the next request — no redeploy. Tender tests use the actual adapter; other provider tests run the API health probe.</p>
        </div>
        <button className="secondary-button" type="button" onClick={() => { void query.refetch(); void providerKeyQuery.refetch(); void health.refetch(); }} disabled={query.isFetching || providerKeyQuery.isFetching || health.isFetching}>
          <RefreshCw size={14} /> Refresh
        </button>
      </header>

      {query.isError && <div className="admin-ops-empty error" role="alert">The API keys could not be read. {query.error.message}</div>}
      {providerKeyQuery.isError && <div className="admin-ops-empty error" role="alert">The platform API keys could not be read. {providerKeyQuery.error.message}</div>}
      {query.isLoading && <div role="status">Loading API keys…</div>}

      {!query.isLoading && missingCount > 0 && (
        <div className="admin-ops-empty error" role="alert">
          <ShieldAlert size={14} /> {missingCount} tender source{missingCount === 1 ? "" : "s"} cannot be fetched until a key is saved. The ingestion worker records them as unhealthy.
        </div>
      )}

      {(credentials.length > 0 || providerKeys.length > 0) && (
        <section className="settings-card" aria-label="Change reason">
          <label className="admin-policy-reason">
            Reason for these API key changes (required, 3–500 characters)
            <textarea maxLength={500} rows={2} value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Explain why this API key is being added, rotated or removed." />
          </label>
          <p className="admin-trading-global-controls__footnote">Every save and removal is written to the administrator audit log. A key is never displayed again after it is saved — only its last four characters are shown for reference.</p>
        </section>
      )}

      {credentials.map((credential) => {
        const source = SOURCE_META[credential.source];
        const busy = save.isPending || clear.isPending;
        const draft = drafts[credential.id] ?? "";
        return (
          <section className="settings-card" key={credential.id} aria-label={credential.label}>
            <div className="api-access-section-heading">
              <h2><KeyRound size={15} /> {credential.label}</h2>
              <span className={`api-status ${credential.configured ? "on" : "off"}`}>{source.label}</span>
            </div>
            <p>{credential.help} <a href={credential.docsUrl} target="_blank" rel="noreferrer noopener">Open provider documentation <ExternalLink size={12} /></a></p>

            <div className="customer-table-row">
              <span>
                <strong>Current key</strong>
                <small>
                  {credential.configured
                    ? <>{credential.hint}{credential.updatedAt ? ` · saved ${new Date(credential.updatedAt).toLocaleString()}` : ""}</>
                    : <>No key saved and no environment variable ({credential.envKeys.join(" / ")}) is set.</>}
                </small>
              </span>
              <b>{credential.configured ? <ShieldCheck size={15} /> : <ShieldAlert size={15} />}</b>
            </div>

            <div className="form-two">
              <label>
                New API key
                <input
                  type="password"
                  autoComplete="off"
                  spellCheck={false}
                  value={draft}
                  placeholder={credential.placeholder}
                  onChange={(event) => setDrafts((current) => ({ ...current, [credential.id]: event.target.value }))}
                />
              </label>
            </div>

            <div className="per-customer-controls">
              <button className="primary-button" type="button" disabled={busy || draft.trim().length < 8 || !reasonReady} onClick={() => void applySave(credential.id)}>
                {save.isPending ? "Saving…" : "Save key"} <Check size={14} />
              </button>
              <button className="secondary-button" type="button" disabled={!credential.configured || test.isPending} onClick={() => void applyTest(credential.id)}>
                {test.isPending ? "Testing…" : "Test key"} <Zap size={14} />
              </button>
              <button className="secondary-button" type="button" disabled={busy || credential.source !== "saved" || !reasonReady} onClick={() => void applyClear(credential.id)}>
                Remove saved key <Trash2 size={14} />
              </button>
            </div>

            {note(saveNotes, credential.id) && <div className="test-notice" role="status" aria-live="polite"><ShieldCheck size={14} /><span>{note(saveNotes, credential.id)}</span></div>}
            {note(testNotes, credential.id) && <div className="test-notice" role="status" aria-live="polite"><PlugZap size={14} /><span>{note(testNotes, credential.id)}</span></div>}
          </section>
        );
      })}

      {providerKeys.map((credential) => {
        const source = SOURCE_META[credential.source];
        const draft = providerDrafts[credential.id] ?? "";
        const provider = (health.data?.providers ?? []).find((item) => item.id === credential.providerId) as PlatformProvider | undefined;
        const busy = saveProviderKey.isPending || clearProviderKey.isPending;
        return (
          <section className="settings-card" key={credential.id} aria-label={credential.label}>
            <div className="api-access-section-heading">
              <h2><KeyRound size={15} /> {credential.label}</h2>
              <span className={`api-status ${credential.configured ? "on" : "off"}`}>{source.label}</span>
            </div>
            <p>{credential.help} <a href={credential.docsUrl} target="_blank" rel="noreferrer noopener">Open provider documentation <ExternalLink size={12} /></a></p>
            <div className="customer-table-row">
              <span>
                <strong>Current key</strong>
                <small>{credential.configured ? <>{credential.hint}{credential.updatedAt ? ` · saved ${new Date(credential.updatedAt).toLocaleString()}` : ""}</> : <>No saved key or {credential.envKey} environment fallback is set.</>}</small>
                {credential.baseUrlEnvKey && <small>Endpoint remains server-configured with {credential.baseUrlEnvKey}.</small>}
              </span>
              <b>{credential.configured ? <ShieldCheck size={15} /> : <ShieldAlert size={15} />}</b>
            </div>
            <div className="form-two">
              <label>
                New API key
                <input type="password" autoComplete="off" spellCheck={false} value={draft} placeholder={`Paste the ${credential.label} API key`} onChange={(event) => setProviderDrafts((current) => ({ ...current, [credential.id]: event.target.value }))} />
              </label>
            </div>
            <div className="per-customer-controls">
              <button className="primary-button" type="button" disabled={busy || draft.trim().length < 8 || !reasonReady} onClick={() => void applyProviderSave(credential.id)}>
                {saveProviderKey.isPending ? "Saving…" : "Save key"} <Check size={14} />
              </button>
              <button className="secondary-button" type="button" disabled={!credential.configured || !provider?.probeSupported || probeProvider.isPending} onClick={() => void applyProviderTest(credential.providerId, credential.id)}>
                {probeProvider.isPending ? "Testing…" : "Test connection"} <Zap size={14} />
              </button>
              <button className="secondary-button" type="button" disabled={busy || credential.source !== "saved" || !reasonReady} onClick={() => void applyProviderClear(credential.id)}>
                Remove saved key <Trash2 size={14} />
              </button>
            </div>
            {note(saveNotes, credential.id) && <div className="test-notice" role="status" aria-live="polite"><ShieldCheck size={14} /><span>{note(saveNotes, credential.id)}</span></div>}
            {note(testNotes, credential.id) && <div className="test-notice" role="status" aria-live="polite"><PlugZap size={14} /><span>{note(testNotes, credential.id)}</span></div>}
          </section>
        );
      })}

      <section className="settings-card" aria-label="Platform API services">
        <div className="api-access-section-heading">
          <h2>Platform API services</h2>
          <span className="admin-live-chip"><PlugZap size={13} /> {platformProviders.length} services</span>
        </div>
        <p>Public market feeds and other non-keyed services are shown here. Open <strong>Diagnostics &amp; Health → API health</strong> for their status and safe probes.</p>
        {platformProviders.length === 0 && !health.isLoading && <div className="empty-records">No platform services are registered.</div>}
        <div className="admin-api-grid">
          {platformProviders.map((provider) => (
            <div className="api-admin-card" key={provider.id}>
              <div className="api-admin-icon"><PlugZap size={17} /></div>
              <div><strong>{provider.label}</strong><span>{provider.category}</span></div>
              <span className={`api-status ${provider.configured ? "on" : "off"}`}>{provider.configured ? provider.passiveStatus : "not configured"}</span>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
