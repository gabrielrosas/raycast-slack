import { SlackApiError, SlackClient } from "./client";
import { UserInfo } from "./types";

type RawUser = {
  id: string;
  name: string;
  real_name: string;
  is_bot?: boolean;
  profile: {
    real_name: string;
    image_original: string;
    image_32: string;
    bot_id?: string;
  };
};

/**
 * Bots, apps and Slackbot. `is_app_user` is deliberately ignored: it flags users who
 * authorized the calling app, not users that are apps.
 */
export function isBotUser(user: Pick<RawUser, "id" | "is_bot" | "profile">): boolean {
  return Boolean(user.is_bot || user.profile?.bot_id || user.id === "USLACKBOT" || /^[BA]/.test(user.id));
}

function toUserInfo(user: RawUser): UserInfo {
  return {
    id: user.id,
    nickname: user.name,
    name: user.real_name || user.profile.real_name,
    image: user.profile.image_32,
    ...(isBotUser(user) && { isBot: true }),
  };
}

type GetUsersResponse = {
  ok: boolean;
  error?: string;
  members?: RawUser[];
  response_metadata?: { next_cursor?: string };
};

export async function getUsers(client: SlackClient): Promise<RawUser[]> {
  const out: RawUser[] = [];
  let cursor: string | undefined;
  do {
    console.log("getUsers", cursor || "start");
    const response = await client.get<GetUsersResponse>("/users.list", { params: { limit: 1000, cursor } });
    if (!response.data.ok) throw new SlackApiError(response.data.error ?? "unknown_error");
    out.push(...(response.data.members ?? []));
    cursor = response.data.response_metadata?.next_cursor || undefined;
  } while (cursor);
  return out;
}

export type AuthTestResult = {
  userId: string;
  userName: string;
  teamId: string;
  teamName: string;
  url: string;
};

/** `auth.test` for a given client. Throws `SlackApiError` when the token is rejected. */
export async function authTest(client: SlackClient): Promise<AuthTestResult> {
  const response = await client.get<{
    ok: boolean;
    error?: string;
    user_id: string;
    user: string;
    team_id: string;
    team: string;
    url: string;
  }>("/auth.test");
  if (!response.data.ok) throw new SlackApiError(response.data.error ?? "unknown_error");
  return {
    userId: response.data.user_id,
    userName: response.data.user,
    teamId: response.data.team_id,
    teamName: response.data.team,
    url: response.data.url,
  };
}

export function buildUserDirectory(users: RawUser[]): Record<string, UserInfo> {
  const dir: Record<string, UserInfo> = {};
  for (const user of users) dir[user.id] = toUserInfo(user);
  return dir;
}

type GetUserInfoResponse = {
  ok: boolean;
  error?: string;
  user?: RawUser;
};

export async function getUserInfo(client: SlackClient, userId: string): Promise<UserInfo | null> {
  try {
    const response = await client.get<GetUserInfoResponse>("/users.info", { params: { user: userId } });
    if (!response.data.ok || !response.data.user) return null;
    return toUserInfo(response.data.user);
  } catch (error) {
    console.error(`[users.info] Error fetching ${userId}:`, error);
    return null;
  }
}

export type { RawUser };
