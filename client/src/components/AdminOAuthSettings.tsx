import { useEffect, useState } from "react";
import { AlertCircle, Check, ExternalLink, KeyRound, RefreshCw, Save, ShieldCheck } from "lucide-react";
import { trpc } from "@/lib/trpc";
import {
  OAUTH_PROVIDER_DEFINITIONS,
  OAUTH_PROVIDER_IDS,
  type AdminOAuthSettingsView,
  type OAuthProviderId,
} from "@shared/oauth-providers";

type ProviderDraft = {
  enabled: boolean;
  clientId: string;
  /** Write-only. Empty means "keep the saved secret"; never pre-filled from the server. */
  clientSecret: string;
  tenant: string;
};

type DraftMap = Record<OAuthProviderId, ProviderDraft>;

type ConfiguredMap = Record<OAuthProviderId, { configured: boolean; hint: string }>;

const EMPTY_DRAFT: DraftMap = {
  google: { enabled: false, clientId: "", clientSecret: "", tenant: "" },
  microsoft: { enabled: false, clientId: "", clientSecret: "", tenant: "common" },
};

const EMPTY_CONFIGURED: ConfiguredMap = {
  google: { configured: false, hint: "" },
  microsoft: { configured: false, hint: "" },
};

function draftFromView(view: AdminOAuthSettingsView): DraftMap {
  const next: DraftMap = { ...EMPTY_DRAFT };
  for (const provider of view.providers) {
    next[provider.id] = {
      enabled: provider.enabled,
      clientId: provider.clientId,
      clientSecret: "",
      tenant: provider.tenant,
    };
  }
  return next;
}

function configuredFromView(view: AdminOAuthSettingsView): ConfiguredMap {
  const next: ConfiguredMap = { ...EMPTY_CONFIGURED };
  for (const provider of view.providers) {
    next[provider.id] = { configured: provider.clientSecretConfigured, hint: provider.clientSecretHint };
  }
  return next;
}

export function AdminOAuthSettings() {
  const settingsQuery = trpc.adminOperations.oauthProviderSettings.useQuery(undefined, {
    retry: 2,
    staleTime: 30000,
    refetchOnWindowFocus: false,
  });
  const save = trpc.adminOperations.updateOAuthProviderSettings.useMutation({
    onSuccess: (view) => {
      setDraft(draftFromView(view));
      setConfigured(configuredFromView(view));
      setDirty(false);
      setStatus("Sign-in provider settings saved. Enabled providers with a Client ID and Client Secret are now offered to customers.");
      setStatusIsError(false);
    },
    onError: (error) => {
      setStatus(error.message || "Sign-in provider settings could not be saved.");
      setStatusIsError(true);
    },
  });
  const [draft, setDraft] = useState<DraftMap>(EMPTY_DRAFT);
  const [configured, setConfigured] = useState<ConfiguredMap>(EMPTY_CONFIGURED);
  const [reason, setReason] = useState("");
  const [dirty, setDirty] = useState(false);
  const [status, setStatus] = useState("");
  const [statusIsError, setStatusIsError] = useState(false);

  useEffect(() => {
    if (settingsQuery.data && !dirty) {
      setDraft(draftFromView(settingsQuery.data));
      setConfigured(configuredFromView(settingsQuery.data));
    }
  }, [settingsQuery.data, dirty]);

  const patchProvider = (id: OAuthProviderId, update: Partial<ProviderDraft>) => {
    setDraft((current) => ({ ...current, [id]: { ...current[id], ...update } }));
    setDirty(true);
    setStatus("");
    setStatusIsError(false);
  };

  const origin = typeof window !== "undefined" ? window.location.origin : "";
  const callbackUrlFor = (id: OAuthProviderId) => `${origin}/api/customer/oauth/${id}/callback`;

  const validationErrors: string[] = [];
  for (const id of OAUTH_PROVIDER_IDS) {
    const provider = draft[id];
    const definition = OAUTH_PROVIDER_DEFINITIONS[id];
    if (provider.enabled && !provider.clientId.trim()) {
      validationErrors.push(`${definition.label} is enabled but needs a Client ID.`);
    }
    if (provider.enabled && !provider.clientSecret.trim() && !configured[id].configured) {
      validationErrors.push(`${definition.label} is enabled but needs a Client Secret.`);
    }
  }
  const canSave = Boolean(settingsQuery.data) && !settingsQuery.isFetching && !save.isPending && validationErrors.length === 0;

  const submit = () => {
    save.mutate({
      reason: reason.trim() || undefined,
      providers: OAUTH_PROVIDER_IDS.map((id) => ({
        id,
        enabled: draft[id].enabled,
        clientId: draft[id].clientId.trim(),
        clientSecret: draft[id].clientSecret,
        tenant: draft[id].tenant.trim(),
      })),
    });
  };

  return (
    <div className="arb-page portal-page communication-settings-page oauth-providers-page">
      <div className="portal-page-top">
        <div>
          <div className="eyebrow">Customer social sign-in</div>
          <h1>Google &amp; Microsoft sign-in</h1>
          <p>Save the OAuth client credentials your customers sign in with. Customers can sign up or sign in directly with their Google or Microsoft account, and are then asked to confirm their first and last name before the customer portal opens. Provider secrets are stored server-side only — the console never displays them again after saving.</p>
        </div>
        <span className="admin-live-chip"><span className="pulse" /> Administrator controlled</span>
      </div>

      {settingsQuery.isLoading && <div className="test-notice" role="status"><RefreshCw size={15} /> Loading provider configuration…</div>}
      {settingsQuery.isError && !settingsQuery.data && (
        <div className="communication-alert" role="alert">
          <AlertCircle size={17} />
          <div><strong>Provider configuration could not be loaded.</strong><span>Your edits are not discarded, but saving remains disabled until the current configuration loads.</span></div>
          <button type="button" className="secondary-button" onClick={() => void settingsQuery.refetch()} disabled={settingsQuery.isFetching}><RefreshCw size={14} /> Retry</button>
        </div>
      )}
      {status && <div className={statusIsError ? "communication-alert" : "test-notice"} role={statusIsError ? "alert" : "status"}>{statusIsError ? <AlertCircle size={15} /> : <Check size={15} />}{status}</div>}

      {OAUTH_PROVIDER_IDS.map((id) => {
        const definition = OAUTH_PROVIDER_DEFINITIONS[id];
        const provider = draft[id];
        const state = configured[id];
        return (
          <section className="settings-card communication-config-card" aria-labelledby={`oauth-${id}-heading`} key={id}>
            <div className="communication-card-heading">
              <span className="communication-card-icon"><KeyRound size={19} /></span>
              <div>
                <div className="eyebrow">OpenID Connect · {definition.label}</div>
                <h2 id={`oauth-${id}-heading`}>Continue with {definition.label}</h2>
                <p>{definition.description} Register the callback URL below in the {definition.label} console, then paste the client ID and client secret here.</p>
              </div>
              <span className={provider.enabled ? "communication-state-pill ready" : "communication-state-pill inactive"}>{provider.enabled ? "Enabled" : "Disabled"}</span>
            </div>

            <label className="communication-enable-row">
              <input type="checkbox" checked={provider.enabled} onChange={(event) => patchProvider(id, { enabled: event.target.checked })} />
              <span><strong>Offer {definition.label} on the customer sign-in screen</strong><small>A disabled provider is never shown to customers, even when credentials are saved. Only an enabled provider with a Client ID and a Client Secret is offered.</small></span>
            </label>

            <div className="communication-form-grid">
              <label className="communication-field">Client ID
                <input value={provider.clientId} maxLength={400} onChange={(event) => patchProvider(id, { clientId: event.target.value })} placeholder={`${definition.label} OAuth client ID`} autoComplete="off" spellCheck={false} />
                <small>The public application (client) identifier issued by {definition.label}.</small>
              </label>
              <label className="communication-field">Client Secret
                <input type="password" value={provider.clientSecret} maxLength={2000} onChange={(event) => patchProvider(id, { clientSecret: event.target.value })} placeholder={state.configured ? `Saved ${state.hint} — leave blank to keep` : "Paste the client secret"} autoComplete="new-password" spellCheck={false} />
                <small>{state.configured ? "A secret is already saved. Leave blank to keep it, or type a new value to replace it." : "Stored server-side only and never shown again after saving."}</small>
              </label>
              {definition.tenantRequired && (
                <label className="communication-field">Tenant / authority
                  <input value={provider.tenant} maxLength={120} onChange={(event) => patchProvider(id, { tenant: event.target.value })} placeholder="common" autoComplete="off" spellCheck={false} />
                  <small>Use <code>common</code> for any Microsoft account, <code>organizations</code> for work/school accounts only, or a specific tenant ID/domain.</small>
                </label>
              )}
              <label className="communication-field communication-field-wide">Authorised redirect URI
                <input value={callbackUrlFor(id)} readOnly onFocus={(event) => event.currentTarget.select()} />
                <small>Add this exact URL as an authorised redirect URI in the {definition.label} console.</small>
              </label>
            </div>

            <a className="communication-doc-link" href={definition.setupDocumentationUrl} target="_blank" rel="noopener noreferrer"><ExternalLink size={14} /> {definition.label} setup documentation</a>
          </section>
        );
      })}

      <div className="communication-inline-note"><ShieldCheck size={15} /><span>Client secrets are stored in the server-side settings registry and are never returned to the browser. Disabling a provider hides its buttons immediately without deleting saved credentials; unable to complete a configured provider causes a fail-closed refusal, never a silent fallback.</span></div>

      <label className="communication-field">Administrator note <span className="communication-optional">Optional</span>
        <input value={reason} maxLength={500} onChange={(event) => setReason(event.target.value)} placeholder="Recorded with the change in the administrator audit trail" />
      </label>

      {validationErrors.length > 0 && <div className="communication-validation-summary" role="alert"><strong>Resolve these settings before saving.</strong>{validationErrors.map((error) => <span key={error}>{error}</span>)}</div>}

      <div className="communication-save-bar">
        <div><ShieldCheck size={16} /><span>Saved values are stored in the existing settings registry with the administrator ID. Secrets are masked on read and are write-only through this form.</span></div>
        <button type="button" className="primary-button" onClick={submit} disabled={!canSave}>
          <Save size={15} /> {save.isPending ? "Saving providers…" : "Save sign-in providers"}
        </button>
      </div>
    </div>
  );
}
