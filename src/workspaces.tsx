import {
  Action,
  ActionPanel,
  Alert,
  Color,
  Form,
  Icon,
  List,
  Toast,
  confirmAlert,
  openExtensionPreferences,
  showToast,
  useNavigation,
} from "@raycast/api";
import { usePromise } from "@raycast/utils";

import { dayjs } from "./config/dayjs";
import {
  ACCOUNT_COLORS,
  Account,
  accountColor,
  accountLabel,
  addLocalAccount,
  removeAccount,
  resolveAccounts,
  revalidateAccount,
  updateAccountMeta,
} from "./common/accounts";
import { slackErrorCode } from "./common/api/client";
import { syncAccount } from "./common/sync-account";

const ERROR_HINTS: Record<string, string> = {
  invalid_auth: "Token inválido ou expirado.",
  not_authed: "Nenhum token informado.",
  token_revoked: "Token revogado.",
  account_inactive: "Conta desativada neste workspace.",
  already_added: "Esse workspace já foi adicionado.",
  missing_scope: "Falta um scope no token (veja o README).",
  network_error: "Sem conexão com o Slack.",
  ratelimited: "Rate limit do Slack atingido. Tente em alguns segundos.",
};

const hintFor = (error: unknown) => {
  const code = slackErrorCode(error);
  return ERROR_HINTS[code] ?? `Erro: ${code}`;
};

const AUTO_COLOR = "auto";

async function syncWithToast(account: Account) {
  const toast = await showToast({ style: Toast.Style.Animated, title: `Syncing ${accountLabel(account)}…` });
  try {
    const stats = await syncAccount(account);
    toast.style = Toast.Style.Success;
    toast.title = `${accountLabel(account)} synced`;
    toast.message = `${stats.conversations} conversations · ${stats.users} users`;
  } catch (error) {
    toast.style = Toast.Style.Failure;
    toast.title = `Sync failed: ${accountLabel(account)}`;
    toast.message = hintFor(error);
  }
}

function ColorDropdown({ defaultValue }: { defaultValue?: string }) {
  return (
    <Form.Dropdown id="color" title="Color" defaultValue={defaultValue ?? AUTO_COLOR}>
      <Form.Dropdown.Item value={AUTO_COLOR} title="Automatic" icon={Icon.Circle} />
      {ACCOUNT_COLORS.map((c) => (
        <Form.Dropdown.Item
          key={c.value}
          value={c.value}
          title={c.name}
          icon={{ source: Icon.Circle, tintColor: c.value }}
        />
      ))}
    </Form.Dropdown>
  );
}

const colorFromForm = (value: string) => (value === AUTO_COLOR ? undefined : (value as Color));

function AddWorkspaceForm({ onChanged }: { onChanged: () => void }) {
  const { pop } = useNavigation();

  async function handleSubmit(values: { token: string; alias: string; color: string }) {
    if (!values.token.trim()) {
      await showToast({ style: Toast.Style.Failure, title: "Informe o token (xoxp-…)" });
      return;
    }
    const toast = await showToast({ style: Toast.Style.Animated, title: "Validating token…" });
    let account: Account;
    try {
      account = await addLocalAccount(values.token, { alias: values.alias, color: colorFromForm(values.color) });
    } catch (error) {
      toast.style = Toast.Style.Failure;
      toast.title = "Workspace not added";
      toast.message = hintFor(error);
      return;
    }
    toast.style = Toast.Style.Success;
    toast.title = `Added ${account.teamName}`;
    onChanged();
    pop();
    await syncWithToast(account);
    onChanged();
  }

  return (
    <Form
      navigationTitle="Add Workspace"
      actions={
        <ActionPanel>
          <Action.SubmitForm title="Add Workspace" icon={Icon.PlusCircle} onSubmit={handleSubmit} />
        </ActionPanel>
      }
    >
      <Form.Description text="User token (xoxp-…) of a Slack app installed in the workspace, with the same scopes as the primary token (see README). It is validated with auth.test before being saved." />
      <Form.PasswordField id="token" title="Slack Token" placeholder="xoxp-..." />
      <Form.TextField id="alias" title="Alias" placeholder="Optional short label, e.g. BWZ, Personal" />
      <ColorDropdown />
    </Form>
  );
}

function EditWorkspaceForm({ account, onChanged }: { account: Account; onChanged: () => void }) {
  const { pop } = useNavigation();

  async function handleSubmit(values: { alias: string; color: string }) {
    await updateAccountMeta(account.teamId, { alias: values.alias, color: colorFromForm(values.color) });
    onChanged();
    pop();
  }

  return (
    <Form
      navigationTitle={`Edit ${account.teamName}`}
      actions={
        <ActionPanel>
          <Action.SubmitForm title="Save" icon={Icon.Check} onSubmit={handleSubmit} />
        </ActionPanel>
      }
    >
      <Form.Description title="Workspace" text={`${account.teamName} (${account.domain}.slack.com)`} />
      <Form.TextField id="alias" title="Alias" defaultValue={account.alias ?? ""} placeholder={account.teamName} />
      <ColorDropdown defaultValue={account.color} />
    </Form>
  );
}

function statusAccessories(account: Account): List.Item.Accessory[] {
  const out: List.Item.Accessory[] = [];
  if (account.source === "preference")
    out.push({ tag: { value: "Primary (Preferences)", color: Color.SecondaryText } });
  if (account.status?.lastSyncAt) {
    const counts = account.status.conversations !== undefined ? `${account.status.conversations} conversations · ` : "";
    out.push({ text: `${counts}${dayjs(account.status.lastSyncAt).format("DD/MM HH:mm")}`, tooltip: "Last sync" });
  } else {
    out.push({ text: "never synced" });
  }
  if (account.status && !account.status.ok) {
    out.push({
      icon: { source: Icon.ExclamationMark, tintColor: Color.Red },
      tooltip: ERROR_HINTS[account.status.error ?? ""] ?? account.status.error ?? "error",
    });
  } else {
    out.push({ icon: { source: Icon.CheckCircle, tintColor: Color.Green }, tooltip: "OK" });
  }
  return out;
}

export default function Command() {
  const { data, isLoading, revalidate } = usePromise(resolveAccounts);
  const accounts = data?.accounts ?? [];
  const primaryMissing = Boolean(data?.primaryError) && !accounts.some((a) => a.source === "preference");

  const addAction = (
    <Action.Push
      title="Add Workspace"
      icon={Icon.PlusCircle}
      shortcut={{ modifiers: ["cmd"], key: "n" }}
      target={<AddWorkspaceForm onChanged={revalidate} />}
    />
  );

  const handleRemove = async (account: Account) => {
    const confirmed = await confirmAlert({
      title: `Remove ${accountLabel(account)}?`,
      message:
        "Deletes the token and the cached conversations, users, follows, ignored and tag assignments of this workspace. Tag definitions stay.",
      primaryAction: { title: "Remove", style: Alert.ActionStyle.Destructive },
    });
    if (!confirmed) return;
    await removeAccount(account.teamId);
    await showToast({ style: Toast.Style.Success, title: `Removed ${accountLabel(account)}` });
    revalidate();
  };

  const handleRevalidate = async (account: Account) => {
    const toast = await showToast({ style: Toast.Style.Animated, title: `Validating ${accountLabel(account)}…` });
    try {
      await revalidateAccount(account);
      toast.style = Toast.Style.Success;
      toast.title = `${accountLabel(account)} is valid`;
    } catch (error) {
      toast.style = Toast.Style.Failure;
      toast.title = `${accountLabel(account)} is invalid`;
      toast.message = hintFor(error);
    }
    revalidate();
  };

  return (
    <List isLoading={isLoading} searchBarPlaceholder="Search workspaces...">
      {primaryMissing && (
        <List.Item
          title="Slack Token (Preferences)"
          subtitle={ERROR_HINTS[data?.primaryError ?? ""] ?? data?.primaryError}
          icon={{ source: Icon.ExclamationMark, tintColor: Color.Red }}
          actions={
            <ActionPanel>
              <Action title="Open Extension Preferences" icon={Icon.Gear} onAction={openExtensionPreferences} />
              {addAction}
            </ActionPanel>
          }
        />
      )}
      {accounts.map((account) => (
        <List.Item
          key={account.teamId}
          title={accountLabel(account)}
          subtitle={`${account.alias ? `${account.teamName} · ` : ""}${account.domain}.slack.com · ${account.userName}`}
          icon={{ source: Icon.Building, tintColor: accountColor(account) }}
          accessories={statusAccessories(account)}
          actions={
            <ActionPanel>
              <Action
                title="Sync Now"
                icon={Icon.ArrowClockwise}
                onAction={async () => {
                  await syncWithToast(account);
                  revalidate();
                }}
              />
              <Action.Push
                title="Edit"
                icon={Icon.Pencil}
                shortcut={{ modifiers: ["cmd"], key: "e" }}
                target={<EditWorkspaceForm account={account} onChanged={revalidate} />}
              />
              <Action
                title="Re-Validate Token"
                icon={Icon.CheckCircle}
                shortcut={{ modifiers: ["cmd"], key: "r" }}
                onAction={() => handleRevalidate(account)}
              />
              {addAction}
              {account.source === "preference" ? (
                <Action title="Open Extension Preferences" icon={Icon.Gear} onAction={openExtensionPreferences} />
              ) : (
                <Action
                  title="Remove Workspace"
                  icon={Icon.Trash}
                  style={Action.Style.Destructive}
                  shortcut={{ modifiers: ["ctrl"], key: "x" }}
                  onAction={() => handleRemove(account)}
                />
              )}
            </ActionPanel>
          }
        />
      ))}
      {!isLoading && accounts.length === 0 && !primaryMissing && (
        <List.EmptyView
          icon={Icon.PlusCircle}
          title="Add a Slack Workspace"
          description="Add a workspace with its user token (xoxp-…), or set the Slack Token preference."
          actions={
            <ActionPanel>
              {addAction}
              <Action title="Open Extension Preferences" icon={Icon.Gear} onAction={openExtensionPreferences} />
            </ActionPanel>
          }
        />
      )}
    </List>
  );
}
