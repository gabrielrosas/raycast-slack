import type { Account } from "./accounts/types";

const HTTPS_PERMALINK = /^(https?:\/\/[a-z0-9-]+\.slack\.com\/)/i;
const RAYCAST_AUTHOR = "gabriel-rosas";

/** Base URL for permalinks: the host of the pasted permalink, else the account's workspace URL. */
export function resolveWorkspaceUrl(account: Account, originalUrl?: string): string | undefined {
  if (originalUrl) {
    const match = originalUrl.match(HTTPS_PERMALINK);
    if (match) return match[1];
  }
  return account.url || undefined;
}

export function messagePermalink(workspaceUrl: string, channelId: string, ts: string): string {
  const compact = ts.replace(".", "");
  return `${workspaceUrl}archives/${channelId}/p${compact}`;
}

export function showMessagesQuicklink(slackPermalink: string, teamId?: string): string {
  const ctx = encodeURIComponent(JSON.stringify(teamId ? { url: slackPermalink, teamId } : { url: slackPermalink }));
  return `raycast://extensions/${RAYCAST_AUTHOR}/slack/messages?launchContext=${ctx}`;
}
