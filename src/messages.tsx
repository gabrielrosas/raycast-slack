import { Action, ActionPanel, Clipboard, Detail, Icon, LaunchProps, List, Toast, showToast } from "@raycast/api";
import { useEffect, useState } from "react";

import { Account, accountColor, accountLabel, findAccountByDomain, resolveAccounts } from "./common/accounts";
import { SlackApiError } from "./common/api/client";
import { conversationDeepLink } from "./common/api/data";
import { fetchAndBuildThread } from "./common/flows";
import { ParsedChannelUrl, ParsedSlackUrl, ParsedThreadUrl, parseSlackMessageUrl } from "./common/slack-url";
import { loadConversations } from "./common/storage/conversations";
import MessagesDetail from "./components/messages-detail";
import { NO_ACCOUNTS_DESCRIPTION, NoAccountsActions } from "./components/no-accounts";
import RangePicker from "./components/range-picker";

const ERROR_HINTS: Record<string, string> = {
  not_in_channel: "Você não é membro deste canal.",
  channel_not_found: "Canal não encontrado ou sem acesso.",
  thread_not_found: "Essa mensagem não inicia uma thread.",
  missing_scope: "Falta um scope no token (channels:history, groups:history, im:history, mpim:history).",
  invalid_auth: "Token inválido ou expirado.",
  not_authed: "Workspace sem token configurado.",
  ratelimited: "Rate limit do Slack atingido. Tente em alguns segundos.",
};

const EMPTY_MARKDOWN = `# Slack Show Messages

Copie a URL (ou o ID) de uma thread, canal ou DM do Slack e abra este comando novamente.

Formatos aceitos:
- Thread: \`https://{workspace}.slack.com/archives/{C…}/p…\`
- Canal: \`https://{workspace}.slack.com/archives/{C…}\`
- ID puro: \`C0AAPQN0UEL\` (canal/grupo) ou \`D01ABC123\` (DM)

Alternativa: abra **Slack Conversations**, selecione um canal e use a ação **Show Messages**.
`;

type LaunchContext = { url?: string; teamId?: string };

type State =
  | { kind: "loading" }
  | { kind: "empty" }
  | { kind: "no-accounts" }
  | { kind: "pick-account"; parsed: ParsedSlackUrl; candidates: Account[] }
  | { kind: "thread"; account: Account; parsed: ParsedThreadUrl; markdown: string }
  | { kind: "channel"; account: Account; parsed: ParsedChannelUrl }
  | { kind: "error"; message: string; parsed?: ParsedSlackUrl };

/**
 * Which account to use for a pasted URL / ID: (1) explicit teamId from the launch context,
 * (2) URL subdomain, (3) the channel ID in the cached conversations, (4) the only account.
 * Returns the candidates to choose from when it can't decide.
 */
async function resolveAccountFor(
  parsed: ParsedSlackUrl,
  accounts: Account[],
  teamIdHint?: string,
): Promise<Account | Account[]> {
  const byTeam = teamIdHint ? accounts.find((a) => a.teamId === teamIdHint) : undefined;
  if (byTeam) return byTeam;

  const byDomain = findAccountByDomain(accounts, parsed.workspace);
  if (byDomain) return byDomain;

  if (accounts.length === 1) return accounts[0];

  const caches = await Promise.all(accounts.map((a) => loadConversations(a.teamId)));
  const matches = accounts.filter((_, i) => Boolean(caches[i][parsed.channelId]));
  if (matches.length === 1) return matches[0];
  return matches.length > 1 ? matches : accounts;
}

export default function Command(props: LaunchProps<{ launchContext?: LaunchContext }>) {
  const [state, setState] = useState<State>({ kind: "loading" });

  const open = async (input: ParsedSlackUrl, account: Account) => {
    // A bare ID has no workspace in it: point the "original link" at the resolved workspace.
    const parsed: ParsedSlackUrl = input.workspace
      ? input
      : { ...input, originalUrl: conversationDeepLink(account.teamId, input.channelId) };
    if (parsed.kind === "channel") {
      return setState({ kind: "channel", account, parsed });
    }

    setState({ kind: "loading" });
    try {
      const { markdown } = await fetchAndBuildThread(account, parsed.channelId, parsed.threadTs, parsed.originalUrl);
      setState({ kind: "thread", account, parsed, markdown });
    } catch (error) {
      const code = error instanceof SlackApiError ? error.code : "unknown_error";
      const hint = ERROR_HINTS[code] ?? `Erro: ${code}`;
      console.error("[messages] thread fetch failed", error);
      await showToast({ style: Toast.Style.Failure, title: "Falha ao buscar thread", message: hint });
      setState({ kind: "error", message: hint, parsed });
    }
  };

  const load = async () => {
    setState({ kind: "loading" });
    const { accounts } = await resolveAccounts();
    if (accounts.length === 0) return setState({ kind: "no-accounts" });

    const fromContext = props.launchContext?.url;
    const candidate = fromContext ?? (await Clipboard.readText()) ?? "";
    const parsed = parseSlackMessageUrl(candidate);
    if (!parsed) return setState({ kind: "empty" });

    const resolved = await resolveAccountFor(parsed, accounts, props.launchContext?.teamId);
    if (Array.isArray(resolved)) return setState({ kind: "pick-account", parsed, candidates: resolved });
    await open(parsed, resolved);
  };

  useEffect(() => {
    load();
  }, []);

  if (state.kind === "loading") {
    return <Detail isLoading markdown="" />;
  }

  if (state.kind === "no-accounts") {
    return <Detail markdown={`# Slack Show Messages\n\n${NO_ACCOUNTS_DESCRIPTION}`} actions={<NoAccountsActions />} />;
  }

  if (state.kind === "empty") {
    return (
      <Detail
        markdown={EMPTY_MARKDOWN}
        actions={
          <ActionPanel>
            <Action title="Reload" icon={Icon.ArrowClockwise} onAction={load} />
          </ActionPanel>
        }
      />
    );
  }

  if (state.kind === "pick-account") {
    return (
      <List
        navigationTitle="Escolha o workspace"
        searchBarPlaceholder={`Qual workspace tem ${state.parsed.channelId}?`}
      >
        <List.Section title="Escolha o workspace" subtitle={state.parsed.channelId}>
          {state.candidates.map((account) => (
            <List.Item
              key={account.teamId}
              title={accountLabel(account)}
              subtitle={account.domain}
              icon={{ source: Icon.Building, tintColor: accountColor(account) }}
              actions={
                <ActionPanel>
                  <Action
                    title="Show Messages"
                    icon={Icon.MagnifyingGlass}
                    onAction={() => open(state.parsed, account)}
                  />
                </ActionPanel>
              }
            />
          ))}
        </List.Section>
      </List>
    );
  }

  if (state.kind === "error") {
    return (
      <Detail
        markdown={`# Erro\n\n${state.message}\n\n${state.parsed ? `URL: ${state.parsed.originalUrl}` : ""}`}
        actions={
          <ActionPanel>
            <Action title="Reload" icon={Icon.ArrowClockwise} onAction={load} />
            {state.parsed && <Action.OpenInBrowser title="Open Original in Slack" url={state.parsed.originalUrl} />}
          </ActionPanel>
        }
      />
    );
  }

  if (state.kind === "channel") {
    return (
      <RangePicker account={state.account} channelId={state.parsed.channelId} originalUrl={state.parsed.originalUrl} />
    );
  }

  const { account, parsed, markdown } = state;
  const stem = `slack-thread-${account.teamId}-${parsed.channelId}-${parsed.threadTs.replace(".", "_")}`;
  return (
    <MessagesDetail
      markdown={markdown}
      filenameStem={stem}
      summaryKey={parsed.threadTs}
      channelId={`${account.teamId}-${parsed.channelId}`}
    />
  );
}
