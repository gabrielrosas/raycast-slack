import { LocalStorage } from "@raycast/api";
import { Account } from "../accounts/types";

const ACCOUNTS_KEY = "accounts";
const tokenKey = (teamId: string) => `account_token:${teamId}`;

export async function loadStoredAccounts(): Promise<Account[]> {
  try {
    const json = await LocalStorage.getItem<string>(ACCOUNTS_KEY);
    return json ? (JSON.parse(json) as Account[]) : [];
  } catch (error) {
    console.error(error);
    return [];
  }
}

async function saveStoredAccounts(accounts: Account[]): Promise<void> {
  await LocalStorage.setItem(ACCOUNTS_KEY, JSON.stringify(accounts));
}

// Accounts are synced in parallel and each one records its status with a read-modify-write
// of the same key. Serializing the writes keeps one account's update from erasing another's.
let queue: Promise<unknown> = Promise.resolve();
function serialized<T>(task: () => Promise<T>): Promise<T> {
  const run = queue.then(task, task);
  queue = run.catch(() => undefined);
  return run;
}

/** Inserts or replaces the account with the same `teamId`, keeping its position. */
export function upsertStoredAccount(account: Account): Promise<void> {
  return serialized(async () => {
    const accounts = await loadStoredAccounts();
    const idx = accounts.findIndex((a) => a.teamId === account.teamId);
    const next = idx >= 0 ? accounts.map((a, i) => (i === idx ? account : a)) : [...accounts, account];
    await saveStoredAccounts(next);
  });
}

/** Read-modify-write of one account. No-op when the account is not stored. */
export function updateStoredAccount(teamId: string, update: (account: Account) => Account): Promise<void> {
  return serialized(async () => {
    const accounts = await loadStoredAccounts();
    if (!accounts.some((a) => a.teamId === teamId)) return;
    await saveStoredAccounts(accounts.map((a) => (a.teamId === teamId ? update(a) : a)));
  });
}

export function removeStoredAccount(teamId: string): Promise<void> {
  return serialized(async () => {
    const accounts = await loadStoredAccounts();
    await saveStoredAccounts(accounts.filter((a) => a.teamId !== teamId));
  });
}

export async function getLocalToken(teamId: string): Promise<string | undefined> {
  return LocalStorage.getItem<string>(tokenKey(teamId));
}

export async function setLocalToken(teamId: string, token: string): Promise<void> {
  await LocalStorage.setItem(tokenKey(teamId), token);
}

export async function deleteLocalToken(teamId: string): Promise<void> {
  await LocalStorage.removeItem(tokenKey(teamId));
}
