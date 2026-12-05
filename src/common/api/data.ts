import { Icon } from "@raycast/api";
import type { Account } from "../accounts/types";
import { SlackClient } from "./client";
import { getConversations } from "./conversations";
import { buildUserDirectory, getUsers } from "./users";
import { Conversation, UserInfo } from "./types";

export function conversationDeepLink(teamId: string, conversationId: string): string {
  return `slack://channel?team=${teamId}&id=${conversationId}`;
}

/**
 * Fetches conversations + users of one account and formats them, keeping `lastUsed`
 * and `unreadCount` from the previous cache of the same account.
 */
export async function getData(
  client: SlackClient,
  account: Pick<Account, "teamId" | "userId">,
  lastData: Record<string, Conversation> = {},
) {
  const [conversations, users] = await Promise.all([getConversations(client), getUsers(client)]);
  const currentUserId = account.userId;

  const userDirectory = buildUserDirectory(users);
  const byNickname: Record<string, UserInfo> = {};
  for (const u of Object.values(userDirectory)) byNickname[u.nickname] = u;

  const formatMembers = (name_normalized: string) => {
    try {
      const members_names = name_normalized!.match(/mpdm-(.*)-\d*/)?.[1].split("--") || [];
      if (members_names.length > 0) {
        const members = members_names
          .map((name) => byNickname[name])
          .filter((user) => user && (!currentUserId || user.id !== currentUserId));
        return members
          .map((user) => user.name)
          .sort((a, b) => a.localeCompare(b))
          .join(", ");
      }
    } catch (error) {
      console.error(error);
    }
    return name_normalized;
  };

  const conversationsFormat: Record<string, Conversation> = {};
  for (const conversation of conversations) {
    if (conversation.is_user_deleted) continue;

    // The account's team, not `context_team_id`: in Slack Connect / Enterprise Grid they can differ,
    // and the desktop app needs the workspace the user is signed in to.
    const base = {
      id: conversation.id,
      teamId: account.teamId,
      url: conversationDeepLink(account.teamId, conversation.id),
      lastUsed: lastData[conversation.id]?.lastUsed || null,
      topic: conversation.topic?.value || undefined,
      unreadCount: lastData[conversation.id]?.unreadCount ?? 0,
    };

    if (conversation.is_im) {
      const user = userDirectory[conversation.user!];
      if (!user) continue;
      conversationsFormat[conversation.id] = {
        ...base,
        name: user.name,
        type: "im",
        image: user.image,
        ...(user.isBot && { isBot: true }),
      };
    } else if (conversation.is_channel && !conversation.is_mpim) {
      conversationsFormat[conversation.id] = {
        ...base,
        name: conversation.name_normalized!,
        type: conversation.is_private ? "private_channel" : "channel",
        image: conversation.is_private ? Icon.Lock : Icon.Hashtag,
      };
    } else if (conversation.is_mpim) {
      conversationsFormat[conversation.id] = {
        ...base,
        name: formatMembers(conversation.name_normalized!),
        type: "mpim",
        image: Icon.TwoPeople,
      };
    }
  }

  return {
    stats: {
      conversations: Object.keys(conversationsFormat).length,
      users: users.length,
    },
    conversations: conversationsFormat,
    users: userDirectory,
  };
}
