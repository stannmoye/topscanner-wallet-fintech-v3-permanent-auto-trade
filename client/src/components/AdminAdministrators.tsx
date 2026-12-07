import { useState } from "react";
import { RefreshCw, ShieldCheck, Trash2, UserPlus } from "lucide-react";
import { trpc } from "@/lib/trpc";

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
            another mailbox.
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
        {accounts.map((account) => (
          <div className="customer-table-row" key={account.id}>
            <span>
              <strong>{account.name}</strong>
              <small>{account.email}</small>
            </span>
            <b>
              {account.createdAt ? `Added ${new Date(account.createdAt).toLocaleDateString()}` : "Administrator"}
            </b>
            <button
              className="secondary-button"
              disabled={remove.isPending}
              onClick={() => remove.mutate({ userId: account.id })}
              title="Revoke administrator access"
            >
              <Trash2 size={13} /> Remove
            </button>
          </div>
        ))}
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
