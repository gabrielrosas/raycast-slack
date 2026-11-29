import { LocalStorage } from "@raycast/api";
import { convKey } from "../accounts/keys";
import { Conversation } from "../api/types";

/** Max conversations checked for unread per sync, across all workspaces. */
export const MAX_TRACKED = 25;

const FOLLOWED_KEY = "followed_conversations";
const IGNORED_KEY = "ignored_conversations";

// Both lists hold composite keys: `${teamId}:${convId}`.

export async function getFollowed(): Promise<string[]> {
  const json = await LocalStorage.getItem<string>(FOLLOWED_KEY);
  return json ? JSON.parse(json) : [];
}

export async function saveFollowed(keys: string[]): Promise<void> {
  await LocalStorage.setItem(FOLLOWED_KEY, JSON.stringify(keys));
}

export async function toggleFollow(key: string): Promise<string[]> {
  const keys = await getFollowed();
  const updated = keys.includes(key)
    ? keys.filter((k) => k !== key)
    : keys.length >= MAX_TRACKED
      ? keys
      : [...keys, key];
  await saveFollowed(updated);
  return updated;
}

export async function getIgnored(): Promise<string[]> {
  const json = await LocalStorage.getItem<string>(IGNORED_KEY);
  return json ? JSON.parse(json) : [];
}

export async function saveIgnored(keys: string[]): Promise<void> {
  await LocalStorage.setItem(IGNORED_KEY, JSON.stringify(keys));
}

/**
 * Keys of the conversations whose unread count gets refreshed: followed first, then the
 * most recently used ones (not ignored), up to MAX_TRACKED in total across workspaces.
 * `conversations` is keyed by composite key (see `loadAllConversations`).
 */
export function getTrackedKeys(
  conversations: Record<string, Conversation>,
  followed: string[],
  ignored: string[],
): string[] {
  const tracked = new Set<string>(followed.filter((key) => conversations[key]).slice(0, MAX_TRACKED));
  const ignoredSet = new Set(ignored);

  if (tracked.size < MAX_TRACKED) {
    const remaining = Object.values(conversations)
      .filter((c) => !tracked.has(convKey(c)) && !ignoredSet.has(convKey(c)) && c.lastUsed)
      .sort((a, b) => (b.lastUsed || 0) - (a.lastUsed || 0));

    for (const conv of remaining) {
      if (tracked.size >= MAX_TRACKED) break;
      tracked.add(convKey(conv));
    }
  }

  return Array.from(tracked);
}

export async function toggleIgnore(key: string): Promise<string[]> {
  const keys = await getIgnored();
  const updated = keys.includes(key) ? keys.filter((k) => k !== key) : [...keys, key];
  await saveIgnored(updated);
  return updated;
}

/** Drops every followed/ignored entry of one workspace. */
export async function removeTeamFromFollows(teamId: string): Promise<void> {
  const prefix = `${teamId}:`;
  const [followed, ignored] = await Promise.all([getFollowed(), getIgnored()]);
  await Promise.all([
    saveFollowed(followed.filter((k) => !k.startsWith(prefix))),
    saveIgnored(ignored.filter((k) => !k.startsWith(prefix))),
  ]);
}
