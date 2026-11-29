import { Color } from "@raycast/api";
import { createSlackClient, SlackApiError, SlackClient, slackErrorCode } from "../api/client";
import { ensureMigrated } from "../migration";
import {
  deleteLocalToken,
  getLocalToken,
  loadStoredAccounts,
  removeStoredAccount,
  setLocalToken,
  updateStoredAccount,
  upsertStoredAccount,
} from "../storage/accounts";
import { removeConversations } from "../storage/conversations";
import { removeTeamFromFollows } from "../storage/follows";
import { removeTeamFromConversationTags } from "../storage/tags";
import { removeUserDirectory } from "../storage/users";
import { authTestAccount, getPreferenceToken, hashToken } from "./auth";
import { Account } from "./types";

export * from "./types";
export * from "./keys";
export { authTestAccount, domainFromUrl, hashToken } from "./auth";

export const ACCOUNT_COLORS: { name: string; value: Color }[] = [
  { name: "Blue", value: Color.Blue },
  { name: "Purple", value: Color.Purple },
  { name: "Orange", value: Color.Orange },
  { name: "Green", value: Color.Green },
  { name: "Magenta", value: Color.Magenta },
  { name: "Yellow", value: Color.Yellow },
  { name: "Red", value: Color.Red },
];

export function accountLabel(account: Account): string {
  return account.alias?.trim() || account.teamName || account.domain || account.teamId;
}

/** Stable color per account: the chosen one, or one derived from the team ID. */
export function accountColor(account: Account): Color {
  if (account.color) return account.color;
  let sum = 0;
  for (const ch of account.teamId) sum += ch.charCodeAt(0);
  return ACCOUNT_COLORS[sum % ACCOUNT_COLORS.length].value;
}

export function findAccountByDomain(accounts: Account[], domain: string | undefined): Account | undefined {
  if (!domain) return undefined;
  const d = domain.toLowerCase();
  return accounts.find((a) => a.domain.toLowerCase() === d);
}

export async function getAccountToken(account: Account): Promise<string | undefined> {
  if (account.source === "preference") return getPreferenceToken();
  return getLocalToken(account.teamId);
}

export async function getAccountClient(account: Account): Promise<SlackClient> {
  const token = await getAccountToken(account);
  if (!token) throw new SlackApiError("not_authed", `No token for workspace ${accountLabel(account)}`);
  return createSlackClient(token);
}

export type AccountsState = {
  /** Primary (preference) account first, then local ones in the order they were added. */
  accounts: Account[];
  /** Slack error code when the `token` preference is set but `auth.test` rejected it. */
  primaryError?: string;
};

/**
 * Joins the `token` preference (primary account) with the accounts added in Slack Workspaces.
 * `auth.test` for the preference token runs only when the token changed since it was cached.
 */
export async function resolveAccounts(): Promise<AccountsState> {
  await ensureMigrated();
  const stored = await loadStoredAccounts();
  const prefToken = getPreferenceToken();
  let primary = stored.find((a) => a.source === "preference");
  let primaryError: string | undefined;

  if (!prefToken) {
    primary = undefined;
  } else {
    const hash = hashToken(prefToken);
    if (!primary || primary.tokenHash !== hash) {
      try {
        const fresh = await authTestAccount(prefToken, "preference");
        const sameTeam = primary?.teamId === fresh.teamId;
        const next: Account = {
          ...fresh,
          alias: sameTeam ? primary?.alias : undefined,
          color: sameTeam ? primary?.color : undefined,
          status: sameTeam ? primary?.status : undefined,
        };
        if (primary && !sameTeam) await removeStoredAccount(primary.teamId);
        await upsertStoredAccount(next);
        primary = next;
      } catch (error) {
        const code = slackErrorCode(error);
        console.error("[accounts] auth.test failed for the token preference:", code);
        if (error instanceof SlackApiError) {
          primaryError = code;
          if (primary) primary = { ...primary, status: { ...primary.status, ok: false, error: code } };
        }
      }
    }
  }

  const locals = stored.filter((a) => a.source === "local" && a.teamId !== primary?.teamId);
  return { accounts: primary ? [primary, ...locals] : locals, primaryError };
}

export async function getAccounts(): Promise<Account[]> {
  return (await resolveAccounts()).accounts;
}

/**
 * Validates a token with `auth.test` and stores it as a local account. Throws `SlackApiError`
 * (`invalid_auth`, `already_added`, …) without saving anything when it can't be added.
 */
export async function addLocalAccount(token: string, meta: { alias?: string; color?: Color } = {}): Promise<Account> {
  const fresh = await authTestAccount(token.trim(), "local");
  const { accounts } = await resolveAccounts();
  if (accounts.some((a) => a.teamId === fresh.teamId)) {
    throw new SlackApiError("already_added", `${fresh.teamName} is already added`);
  }
  const usedColors = new Set(accounts.map(accountColor));
  const account: Account = {
    ...fresh,
    alias: meta.alias?.trim() || undefined,
    color: meta.color ?? ACCOUNT_COLORS.find((c) => !usedColors.has(c.value))?.value,
  };
  await setLocalToken(account.teamId, token.trim());
  await upsertStoredAccount(account);
  return account;
}

export async function updateAccountMeta(teamId: string, meta: { alias?: string; color?: Color }): Promise<void> {
  await updateStoredAccount(teamId, (a) => ({ ...a, alias: meta.alias?.trim() || undefined, color: meta.color }));
}

/** Re-runs `auth.test` for an account and records the result in its status. */
export async function revalidateAccount(account: Account): Promise<Account> {
  try {
    const token = await getAccountToken(account);
    if (!token) throw new SlackApiError("not_authed");
    const fresh = await authTestAccount(token, account.source);
    let updated: Account = account;
    await updateStoredAccount(account.teamId, (a) => {
      updated = {
        ...a,
        teamName: fresh.teamName,
        url: fresh.url,
        domain: fresh.domain,
        userId: fresh.userId,
        userName: fresh.userName,
        tokenHash: fresh.tokenHash,
        status: { ...a.status, ok: true, error: undefined },
      };
      return updated;
    });
    return updated;
  } catch (error) {
    const code = slackErrorCode(error);
    await updateStoredAccount(account.teamId, (a) => ({ ...a, status: { ...a.status, ok: false, error: code } }));
    throw error;
  }
}

/**
 * Removes a workspace and everything cached for it: token, `conversations:T`, `users:T` and the
 * `T:*` entries of follows, ignored and tag assignments. Tag definitions are global and stay.
 */
export async function removeAccount(teamId: string): Promise<void> {
  await removeStoredAccount(teamId);
  await Promise.all([
    deleteLocalToken(teamId),
    removeConversations(teamId),
    removeUserDirectory(teamId),
    removeTeamFromFollows(teamId),
    removeTeamFromConversationTags(teamId),
  ]);
}
