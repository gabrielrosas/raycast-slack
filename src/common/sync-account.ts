import { accountLabel, getAccountClient } from "./accounts";
import type { Account } from "./accounts/types";
import { slackErrorCode } from "./api/client";
import { getData } from "./api/data";
import { updateStoredAccount } from "./storage/accounts";
import { loadConversations, saveConversations } from "./storage/conversations";
import { saveUserDirectory } from "./storage/users";

export type AccountSyncStats = { conversations: number; users: number };

/**
 * Syncs conversations + users of one account into `conversations:T` / `users:T` and records
 * the outcome in the account status. On failure the cache is left untouched and the error rethrown.
 */
export async function syncAccount(account: Account): Promise<AccountSyncStats> {
  try {
    const client = await getAccountClient(account);
    const lastData = await loadConversations(account.teamId);
    const { stats, conversations, users } = await getData(client, account, lastData);

    await saveConversations(account.teamId, conversations);
    await saveUserDirectory(account.teamId, users);
    await updateStoredAccount(account.teamId, (a) => ({
      ...a,
      status: { ok: true, lastSyncAt: Date.now(), conversations: stats.conversations, users: stats.users },
    }));
    return stats;
  } catch (error) {
    const code = slackErrorCode(error);
    console.error(`[sync] ${accountLabel(account)} failed:`, code);
    await updateStoredAccount(account.teamId, (a) => ({ ...a, status: { ...a.status, ok: false, error: code } }));
    throw error;
  }
}
