import { convKey } from "./accounts/keys";
import { getAccountClient } from "./accounts";
import type { Account } from "./accounts/types";
import { SlackClient } from "./api/client";
import { getConversationUnreadCount } from "./api/conversations";
import { Conversation } from "./api/types";
import { ConversationPatch, loadAllConversations, updateConversations } from "./storage/conversations";
import { getFollowed, getIgnored, getTrackedKeys } from "./storage/follows";

export type UnreadRefreshResult = {
  /** All conversations of all accounts after the refresh, keyed by composite key. */
  conversations: Record<string, Conversation>;
  tracked: number;
  /** How many tracked conversations have unread messages. */
  totalUnread: number;
};

/**
 * Refreshes `unreadCount` of the tracked conversations (followed + recent, MAX_TRACKED in
 * total across workspaces), each one with its own account's client. Shared by Sync and Following.
 */
export async function refreshUnreadCounts(accounts: Account[]): Promise<UnreadRefreshResult> {
  const [all, followed, ignored] = await Promise.all([loadAllConversations(accounts), getFollowed(), getIgnored()]);
  const keys = getTrackedKeys(all, followed, ignored);
  console.log(`[unread] Checking ${keys.length} conversations for unread`);

  const clients = new Map<string, SlackClient>();
  await Promise.all(
    accounts.map(async (account) => {
      try {
        clients.set(account.teamId, await getAccountClient(account));
      } catch (error) {
        console.error(error);
      }
    }),
  );

  const results = await Promise.all(
    keys.map(async (key): Promise<ConversationPatch | null> => {
      const conversation = all[key];
      const client = clients.get(conversation.teamId);
      if (!client) return null;
      const info = await getConversationUnreadCount(client, conversation.id);
      return info
        ? { teamId: conversation.teamId, id: conversation.id, patch: { unreadCount: info.unreadCount } }
        : null;
    }),
  );
  const patches = results.filter((p): p is ConversationPatch => p !== null);

  await updateConversations(patches);

  const next = { ...all };
  for (const p of patches) {
    const key = convKey(p);
    next[key] = { ...next[key], ...p.patch };
  }

  return {
    conversations: next,
    tracked: keys.length,
    totalUnread: patches.filter((p) => (p.patch.unreadCount ?? 0) > 0).length,
  };
}
