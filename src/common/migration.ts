import { LocalStorage } from "@raycast/api";
import { authTestAccount, domainFromUrl, getPreferenceToken } from "./accounts/auth";
import { makeConvKey } from "./accounts/keys";
import type { Account } from "./accounts/types";
import { conversationDeepLink } from "./api/data";
import { Conversation } from "./api/types";
import { loadStoredAccounts, upsertStoredAccount } from "./storage/accounts";
import { getFollowed, getIgnored, saveFollowed, saveIgnored } from "./storage/follows";
import { getConversationTags, saveConversationTags } from "./storage/tags";

const VERSION_KEY = "storage_version";
const CURRENT_VERSION = 2;

type LegacyCurrentUser = { id?: string; name?: string; team_id?: string; url?: string };

async function readJson<T>(key: string): Promise<T | undefined> {
  const json = await LocalStorage.getItem<string>(key);
  if (!json) return undefined;
  try {
    return JSON.parse(json) as T;
  } catch (error) {
    console.error(`[migration] could not parse ${key}`, error);
    return undefined;
  }
}

const prefixKey = (teamId: string, key: string) => (key.includes(":") ? key : makeConvKey(teamId, key));

/**
 * v1 → v2: single global cache → per-workspace keys + composite `${teamId}:${convId}` keys.
 * Every step is idempotent and the version is written last, so a concurrent run (sync in
 * background + a UI command) or a crash halfway leads to the same end state.
 * Legacy keys (`conversations`, `users`, `currentUser`) are kept as a rollback backup.
 */
async function migrateToV2(): Promise<void> {
  const version = Number((await LocalStorage.getItem(VERSION_KEY)) ?? 0);
  if (version >= CURRENT_VERSION) return;

  const [currentUser, legacyConversations, legacyUsers] = await Promise.all([
    readJson<LegacyCurrentUser>("currentUser"),
    readJson<Record<string, Omit<Conversation, "teamId"> & { teamId?: string }>>("conversations"),
    readJson<Record<string, unknown>>("users"),
  ]);

  // 1. Find the team of the existing data, without network when possible.
  let teamId = currentUser?.team_id;
  if (!teamId && legacyConversations) {
    for (const c of Object.values(legacyConversations)) {
      const match = c.url?.match(/[?&]team=([A-Z0-9]+)/i);
      if (match) {
        teamId = match[1];
        break;
      }
    }
  }
  let freshAccount: Account | undefined;
  const prefToken = getPreferenceToken();
  if (!teamId && prefToken) {
    try {
      freshAccount = await authTestAccount(prefToken, "preference");
      teamId = freshAccount.teamId;
    } catch (error) {
      console.error("[migration] auth.test failed", error);
    }
  }

  if (teamId) {
    const T = teamId;

    // 2. conversations → conversations:T (keeping lastUsed / unreadCount).
    if (legacyConversations) {
      const existing = (await readJson<Record<string, Conversation>>(`conversations:${T}`)) ?? {};
      const merged: Record<string, Conversation> = {};
      for (const [id, c] of Object.entries(legacyConversations)) {
        merged[id] = { ...c, teamId: T, url: conversationDeepLink(T, c.id ?? id) };
      }
      for (const [id, c] of Object.entries(existing)) {
        merged[id] = {
          ...c,
          lastUsed: c.lastUsed ?? merged[id]?.lastUsed,
          unreadCount: c.unreadCount ?? merged[id]?.unreadCount,
        };
      }
      await LocalStorage.setItem(`conversations:${T}`, JSON.stringify(merged));
    }

    // 3. users → users:T
    if (legacyUsers && !(await LocalStorage.getItem(`users:${T}`))) {
      await LocalStorage.setItem(`users:${T}`, JSON.stringify(legacyUsers));
    }

    // 4. Primary account from the cached auth.test. No tokenHash, so the next
    //    resolveAccounts() refreshes it (team name included) when online.
    const stored = await loadStoredAccounts();
    if (!stored.some((a) => a.teamId === T)) {
      const url = currentUser?.url ?? freshAccount?.url ?? "";
      const account: Account = freshAccount ?? {
        teamId: T,
        teamName: domainFromUrl(url) || T,
        url,
        domain: domainFromUrl(url),
        userId: currentUser?.id ?? "",
        userName: currentUser?.name ?? "",
        source: "preference",
      };
      await upsertStoredAccount(account);
    }

    // 5. follows / ignored / tag assignments → composite keys. Only bare IDs get prefixed.
    const [followed, ignored, convTags] = await Promise.all([getFollowed(), getIgnored(), getConversationTags()]);
    await saveFollowed(followed.map((k) => prefixKey(T, k)));
    await saveIgnored(ignored.map((k) => prefixKey(T, k)));
    const nextTags: Record<string, string[]> = {};
    for (const [key, ids] of Object.entries(convTags)) {
      const newKey = prefixKey(T, key);
      nextTags[newKey] = Array.from(new Set([...(nextTags[newKey] ?? []), ...ids]));
    }
    await saveConversationTags(nextTags);
  }

  // 6. Version last.
  await LocalStorage.setItem(VERSION_KEY, CURRENT_VERSION);
}

let running: Promise<void> | null = null;

/** Runs the storage migration once per process. Called by `resolveAccounts()`, so by every command. */
export function ensureMigrated(): Promise<void> {
  if (!running) {
    running = migrateToV2().catch((error) => {
      console.error("[migration] failed", error);
      running = null;
    });
  }
  return running;
}
