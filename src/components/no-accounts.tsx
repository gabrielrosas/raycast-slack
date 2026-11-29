import { Action, ActionPanel, Icon, LaunchType, List, launchCommand, openExtensionPreferences } from "@raycast/api";

export function openWorkspacesCommand() {
  return launchCommand({ name: "workspaces", type: LaunchType.UserInitiated });
}

export function NoAccountsActions() {
  return (
    <ActionPanel>
      <Action title="Add Workspace" icon={Icon.PlusCircle} onAction={openWorkspacesCommand} />
      <Action title="Open Extension Preferences" icon={Icon.Gear} onAction={openExtensionPreferences} />
    </ActionPanel>
  );
}

export const NO_ACCOUNTS_DESCRIPTION =
  "No Slack workspace is configured. Add one in Slack Workspaces, or set the Slack Token preference.";

/** Empty state for lists when there is no account at all. */
export function NoAccountsEmptyView({ primaryError }: { primaryError?: string }) {
  return (
    <List.EmptyView
      icon={Icon.PlusCircle}
      title="Add a Slack Workspace"
      description={
        primaryError ? `The Slack Token preference was rejected (${primaryError}).` : NO_ACCOUNTS_DESCRIPTION
      }
      actions={<NoAccountsActions />}
    />
  );
}
