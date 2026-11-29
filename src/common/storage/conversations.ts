import { LocalStorage } from "@raycast/api";
import { convKey } from "../accounts/keys";
import type { Account } from "../accounts/types";
import { Conversation } from "../api/types";

const keyFor = (teamId: string) => `conversations:${teamId}`;

/** Conversations of one workspace, keyed by conversation ID. */
export async function loadConversations(teamId: string): Promise<Record<string, Conversation>> {
  try {
    const json = await LocalStorage.getItem<string>(keyFor(teamId));
    const parsed = json ? (JSON.parse(json) as Record<string, Conversation>) : {};
    const out: Record<string, Conversation> = {};
    for (const [id, c] of Object.entries(parsed)) out[id] = c.teamId ? c : { ...c, teamId };
    return out;
  } catch (error) {
    console.error(error);
    return {};
  }
}

export async function saveConversations(teamId: string, conversations: Record<string, Conversation>): Promise<void> {
  await LocalStorage.setItem(keyFor(teamId), JSON.stringify(conversations));
}

export async function removeConversations(teamId: string): Promise<void> {
  await LocalStorage.removeItem(keyFor(teamId));
}

/** Conversations of every account merged in memory, keyed by `${teamId}:${convId}`. */
export async function loadAllConversations(accounts: Pick<Account, "teamId">[]): Promise<Record<string, Conversation>> {
  const perTeam = await Promise.all(accounts.map((a) => loadConversations(a.teamId)));
  const out: Record<string, Conversation> = {};
  for (const record of perTeam) {
    for (const c of Object.values(record)) out[convKey(c)] = c;
  }
  return out;
}

export type ConversationPatch = {
  teamId: string;
  id: string;
  patch: Partial<Pick<Conversation, "lastUsed" | "unreadCount">>;
};

/**
 * Applies patches by reading each workspace key fresh and writing it back, so a UI
 * update never overwrites what the background sync stored in the meantime.
 */
export async function updateConversations(patches: ConversationPatch[]): Promise<void> {
  const byTeam = new Map<string, ConversationPatch[]>();
  for (const p of patches) byTeam.set(p.teamId, [...(byTeam.get(p.teamId) ?? []), p]);

  for (const [teamId, teamPatches] of byTeam) {
    const current = await loadConversations(teamId);
    let changed = false;
    const next = { ...current };
    for (const { id, patch } of teamPatches) {
      if (!next[id]) continue;
      next[id] = { ...next[id], ...patch };
      changed = true;
    }
    if (changed) await saveConversations(teamId, next);
  }
}

export async function updateConversation(teamId: string, id: string, patch: ConversationPatch["patch"]): Promise<void> {
  await updateConversations([{ teamId, id, patch }]);
}
