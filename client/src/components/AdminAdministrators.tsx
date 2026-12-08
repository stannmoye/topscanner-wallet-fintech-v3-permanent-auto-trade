import { useMemo, useState } from "react";
import { RefreshCw, ShieldCheck, SlidersHorizontal, Trash2, UserPlus } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { adminNavigationGroups } from "@/admin-navigation";
import { useAdminPermissions } from "@/admin-permission-session";
import { ADMIN_PERMISSION_GROUP_IDS, type AdminPermissionGroupId } from "@shared/admin-permissions";

/**
 * Administrators menu.
 *
 * Every account with the administrator role receives the crypto-deposit
 * detection alert email (see `notifyAdminsOfCryptoDeposit`). This page is the
 * single place to see who is currently notified, add a new administrator and
 * revoke administrator access. Adding an administrator creates a normal
 * password login; the role alone opens this portal.
 */
export function AdminAdministrators() {
  const utils = trpc.useUtils();
  const list = trpc.adminOperations.adminAccounts.useQuery();
  // The viewer's own permission summary: only the first-created (main)
  // administrator is allowed to change another administrator's menus.
  const adminPermissionSummary = useAdminPermissions();
  const isMainAdmin = adminPermissionSummary?.isMainAdmin ?? false;
  // One checkbox per menu unit. Option ids come from the server's canonical unit
  // list so an invalid id can never be submitted; labels come from the shared
  // navigation registry so they never drift from the portal.
  const permissionOptions = useMemo(
    () => ADMIN_PERMISSION_GROUP_IDS.map((id) => ({ id, label: adminNavigationGroups.find((group) => group.id === id)?.label ?? id })),
    [],
  );
  const [editingId, setEditingId] = useState<number | null>(null);
  const [draft, setDraft] = useState<AdminPermissionGroupId[]>([]);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [message, setMessage] = useState("");
  const [messageKind, setMessageKind] = useState<"success" | "error">("success");

  const create = trpc.adminOperations.createAdminAccount.useMutation({
    onSuccess: async (created) => {
      setName("");
      setEmail("");
      setPassword("");
      setMessageKind("success");
      setMessage(`${created.name} <${created.email}> can now sign in and will receive crypto-deposit alerts.`);
      await utils.adminOperations.adminAccounts.invalidate();
    },
    onError: (error) => {
      setMessageKind("error");
      setMessage(error.message);
    },
  });

  const remove = trpc.adminOperations.removeAdminAccount.useMutation({
    onSuccess: async () => {
      setMessageKind("success");
      setMessage("Administrator access removed. The account is kept as a normal customer record.");
      await utils.adminOperations.adminAccounts.invalidate();
    },
    onError: (error) => {
      setMessageKind("error");
      setMessage(error.message);
    },
  });

  const updatePermissions = trpc.adminOperations.updateAdminPermissions.useMutation({
    onSuccess: async () => {
      setEditingId(null);
      setMessageKind("success");
      setMessage("Menu permissions updated. The change is enforced immediately.");
      await utils.adminOperations.adminAccounts.invalidate();
    },
    onError: (error) => {
      setMessageKind("error");
      setMessage(error.message);
    },
  });

  const toggleEditor = (account: { id: number; grantedGroups: readonly AdminPermissionGroupId[] | null }) => {
    if (editingId === account.id) {
      setEditingId(null);
      return;
    }
    setDraft(account.grantedGroups ? [...account.grantedGroups] : permissionOptions.map((option) => option.id));
    setEditingId(account.id);
  };

  const submit = () => {
    if (name.trim().length < 2 || !email.trim() || password.length < 10) {
      setMessageKind("error");
      setMessage("Enter a name, a valid email and a password of at least 10 characters.");
      return;
    }
    create.mutate({ name: name.trim(), email: email.trim(), password });
  };

  const accounts = list.data ?? [];

  return (
    <div className="arb-page portal-page">
      <div className="portal-page-top">
        <div>
          <div className="eyebrow">Access control · Notifications</div>
          <h1>Administrators</h1>
          <p>
            Everyone listed here is an administrator and receives an email whenever a crypto deposit is detected or
            recorded, using the shared transport configured under Email &amp; SMTP. Add an administrator to notify
            another mailbox. Every administrator is created with full access to the entire application; the
            first-created (main) administrator can edit any other administrator&apos;s menus from this page.
          </p>
        </div>
      </div>

      <div className="settings-card">
        <div className="eyebrow">Add administrator</div>
        <h2>Create a new administrator account</h2>
        <div className="form-two">
          <label>
            Full name
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Jane Doe" />
          </label>
          <label>
            Email address
            <input value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@wisebond.org" />
          </label>
        </div>
        <label>
          Password
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="At least 10 characters" />
          <small>The administrator signs in with this email and password; the administrator role is what opens this portal.</small>
        </label>
        {message && (
          <div className={messageKind === "error" ? "auth-error" : "test-notice"}>
            <ShieldCheck size={14} />
            <span>{message}</span>
          </div>
        )}
        <button className="primary-button" disabled={create.isPending} onClick={submit}>
          {create.isPending ? "Creating administrator…" : "Add administrator"}
          <UserPlus size={14} />
        </button>
      </div>

      <div className="settings-card">
        <div className="eyebrow">
          Notification recipients <button className="secondary-button" onClick={() => list.refetch()}><RefreshCw size={13} /> Refresh</button>
        </div>
        <h2>Current administrators</h2>
        {list.isLoading && <div className="empty-records" role="status">Loading administrators…</div>}
        {list.isError && <div className="auth-error">Could not load administrators.</div>}
        {!list.isLoading && accounts.length === 0 && <div className="empty-records">No administrator accounts found.</div>}
        {accounts.map((account) => {
          const editing = editingId === account.id;
          return (
            <div className="admin-account-block" key={account.id}>
              <div className="customer-table-row">
                <span>
                  <strong>
                    {account.name}
                    {account.isMainAdmin ? <em className="admin-account-badge">Main administrator</em> : null}
                  </strong>
                  <small>{account.email}</small>
                </span>
                <b>
                  {account.isMainAdmin
                    ? "Full access — always"
                    : account.fullAccess
                      ? "Full access"
                      : `${account.grantedGroups?.length ?? 0} of ${permissionOptions.length} menus`}
                </b>
                {isMainAdmin && !account.isMainAdmin ? (
                  <button
                    className="secondary-button"
                    type="button"
                    onClick={() => toggleEditor(account)}
                    title="Edit this administrator's menu permissions"
                  >
                    <SlidersHorizontal size={13} /> {editing ? "Close" : "Permissions"}
                  </button>
                ) : null}
                <button
                  className="secondary-button"
                  disabled={remove.isPending}
                  onClick={() => remove.mutate({ userId: account.id })}
                  title="Revoke administrator access"
                >
                  <Trash2 size={13} /> Remove
                </button>
              </div>
              {editing ? (
                <div className="admin-permission-editor">
                  <p>
                    Tick the menus this administrator may open. Each menu is enforced by the server, so clearing one
                    revokes both the page and its operations immediately.
                  </p>
                  <div className="admin-permission-tools">
                    <button className="secondary-button" type="button" onClick={() => setDraft(permissionOptions.map((option) => option.id))}>
                      Grant all
                    </button>
                    <button className="secondary-button" type="button" onClick={() => setDraft([])}>
                      Clear all
                    </button>
                  </div>
                  <div className="admin-permission-grid">
                    {permissionOptions.map((option) => (
                      <label className="admin-permission-option" key={option.id}>
                        <input
                          type="checkbox"
                          checked={draft.includes(option.id)}
                          onChange={(event) =>
                            setDraft((current) =>
                              event.target.checked ? [...current, option.id] : current.filter((id) => id !== option.id),
                            )
                          }
                        />
                        <span>{option.label}</span>
                      </label>
                    ))}
                  </div>
                  <div className="admin-permission-actions">
                    <button
                      className="primary-button"
                      type="button"
                      disabled={updatePermissions.isPending}
                      onClick={() => updatePermissions.mutate({ userId: account.id, grantedGroups: draft })}
                    >
                      {updatePermissions.isPending ? "Saving permissions…" : "Save permissions"}
                      <ShieldCheck size={14} />
                    </button>
                    <button className="secondary-button" type="button" onClick={() => setEditingId(null)}>
                      Cancel
                    </button>
                  </div>
                </div>
              ) : null}
            </div>
          );
        })}
        <p className="admin-wallet-note">
          <ShieldCheck size={14} />
          <span>
            You cannot remove your own administrator access, and at least one administrator must remain. Removing an
            administrator revokes portal and notification access but keeps the account record.
          </span>
        </p>
      </div>
    </div>
  );
}

export default AdminAdministrators;
