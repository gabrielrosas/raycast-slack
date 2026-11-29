import { getAccountClient } from "./accounts";
import type { Account } from "./accounts/types";
import { getChannelMessages, getThreadReplies } from "./api/messages";
import { buildChannelMarkdown, buildThreadMarkdown } from "./markdown/builder";
import { ComputedRange } from "./range";
import { loadAndEnrichUsers, resolveChannelName } from "./user-resolver";
import { resolveWorkspaceUrl } from "./workspace";

export type ThreadResult = { markdown: string; messageCount: number };

export async function fetchAndBuildThread(
  account: Account,
  channelId: string,
  threadTs: string,
  originalUrl: string,
): Promise<ThreadResult> {
  const messages = await getThreadReplies(await getAccountClient(account), channelId, threadTs);
  const [users, channel] = await Promise.all([
    loadAndEnrichUsers(account, messages),
    resolveChannelName(account, channelId),
  ]);
  const workspaceUrl = resolveWorkspaceUrl(account, originalUrl);

  const markdown = buildThreadMarkdown({
    messages,
    channelName: channel.name,
    channelIsPrivate: channel.isPrivate,
    originalUrl,
    users,
    channelId,
    workspaceUrl,
    teamId: account.teamId,
  });

  return { markdown, messageCount: messages.length };
}

export type ChannelResult = { markdown: string; truncated: boolean; messageCount: number };

export async function fetchAndBuildChannel(
  account: Account,
  channelId: string,
  range: ComputedRange,
  rangeLabel: string,
  originalUrl: string,
  channelName?: string,
  channelIsPrivate?: boolean,
): Promise<ChannelResult> {
  const fetched = await getChannelMessages(await getAccountClient(account), channelId, range);

  let resolvedName = channelName;
  let resolvedPrivate = channelIsPrivate;
  if (resolvedName === undefined) {
    const channel = await resolveChannelName(account, channelId);
    resolvedName = channel.name;
    resolvedPrivate = channel.isPrivate;
  }

  const users = await loadAndEnrichUsers(account, fetched.messages);
  const workspaceUrl = resolveWorkspaceUrl(account, originalUrl);

  const markdown = buildChannelMarkdown({
    messages: fetched.messages,
    channelName: resolvedName,
    channelIsPrivate: resolvedPrivate,
    originalUrl,
    users,
    rangeLabel,
    truncated: fetched.truncated,
    channelId,
    workspaceUrl,
    teamId: account.teamId,
  });

  return { markdown, truncated: fetched.truncated, messageCount: fetched.messages.length };
}
