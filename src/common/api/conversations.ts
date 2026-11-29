import { SlackApiError, SlackClient } from "./client";
import { ChannelInfo } from "./types";

export type RawConversation = {
  id: string;
  updated: number;
  user?: string;
  name?: string;
  name_normalized?: string;
  is_im?: boolean;
  is_mpim?: boolean;
  is_channel?: boolean;
  is_private?: boolean;
  is_archived?: boolean;
  is_user_deleted?: boolean;
  context_team_id: string;
  topic?: { value: string };
};

type GetConversationsResponse = {
  ok: boolean;
  error?: string;
  channels?: RawConversation[];
  response_metadata?: { next_cursor?: string };
};

/** All conversations the user is in. Throws `SlackApiError` so the sync can flag the account. */
export async function getConversations(client: SlackClient): Promise<RawConversation[]> {
  const out: RawConversation[] = [];
  let cursor: string | undefined;
  do {
    console.log("getConversations", cursor || "start");
    const response = await client.get<GetConversationsResponse>("/conversations.list", {
      params: {
        limit: 1000,
        cursor,
        types: "im,mpim,public_channel,private_channel",
        exclude_archived: true,
      },
    });
    if (!response.data.ok) throw new SlackApiError(response.data.error ?? "unknown_error");
    out.push(...(response.data.channels ?? []));
    cursor = response.data.response_metadata?.next_cursor || undefined;
  } while (cursor);
  return out;
}

type GetConversationInfoFullResponse = {
  ok: boolean;
  error?: string;
  channel?: ChannelInfo;
};

export async function getConversationInfo(client: SlackClient, channelId: string): Promise<ChannelInfo | null> {
  try {
    const response = await client.get<GetConversationInfoFullResponse>("/conversations.info", {
      params: { channel: channelId },
    });
    if (!response.data.ok) return null;
    return response.data.channel ?? null;
  } catch (error) {
    console.error(`[info] Error fetching ${channelId}:`, error);
    return null;
  }
}

export async function getChannelLastRead(client: SlackClient, channelId: string): Promise<string | null> {
  try {
    const response = await client.get<{ ok: boolean; channel?: { last_read?: string } }>("/conversations.info", {
      params: { channel: channelId },
    });
    if (!response.data.ok) return null;
    return response.data.channel?.last_read ?? null;
  } catch (error) {
    console.error(`[info] Error fetching last_read for ${channelId}:`, error);
    return null;
  }
}

type GetConversationInfoResponse = {
  ok: boolean;
  channel?: {
    unread_count?: number;
    unread_count_display?: number;
    last_read?: string;
  };
};

type GetHistoryResponse = {
  ok: boolean;
  messages: { ts: string }[];
};

export async function getConversationUnreadCount(
  client: SlackClient,
  channelId: string,
): Promise<{ unreadCount: number } | null> {
  try {
    const infoResponse = await client.get<GetConversationInfoResponse>("/conversations.info", {
      params: { channel: channelId },
    });
    const ch = infoResponse.data.channel;
    if (!infoResponse.data.ok || !ch) return null;

    if (ch.unread_count !== undefined) {
      return { unreadCount: ch.unread_count_display ?? ch.unread_count };
    }

    if (!ch.last_read) return { unreadCount: 0 };

    const historyResponse = await client.get<GetHistoryResponse>("/conversations.history", {
      params: { channel: channelId, oldest: ch.last_read, limit: 100 },
    });

    const unread = (historyResponse.data.messages || []).filter((m) => m.ts !== ch.last_read);
    return { unreadCount: unread.length };
  } catch (error) {
    console.error(`[info] Error fetching ${channelId}:`, error);
    return null;
  }
}
