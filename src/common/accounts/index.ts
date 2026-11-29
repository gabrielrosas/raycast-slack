import { Color, getPreferenceValues } from "@raycast/api";
import { createHash } from "node:crypto";
import { createSlackClient, SlackApiError, SlackClient, slackErrorCode } from "../api/client";
import { authTest } from "../api/users";
import { getLocalToken, loadStoredAccounts, removeStoredAccount, upsertStoredAccount } from "../storage/accounts";
import { Account, AccountSource } from "./types";

export * from "./types";
export * from "./keys";

export const ACCOUNT_COLORS: { name: string; value: Color }[] = [
  { name: "Blue", value: Color.Blue },
  { name: "Purple", value: Color.Purple },
  { name: "Orange", value: Color.Orange },
  { name: "Green", value: Color.Green },
  { name: "Magenta", value: Color.Magenta },
  { name: "Yellow", value: Color.Yellow },
  { name: "Red", value: Color.Red },
];

function getPreferenceToken(): string | undefined {
  const { token } = getPreferenceValues<{ token?: string }>();
  return token?.trim() || undefined;
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex").slice(0, 16);
}

/** `https://acme.slack.com/` → `acme`. */
export function domainFromUrl(url: string): string {
  try {
    return new URL(url).hostname.split(".")[0] ?? "";
  } catch {
    return "";
  }
}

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

/** Runs `auth.test` with a raw token and builds the Account record for it (no alias/color). */
export async function authTestAccount(token: string, source: AccountSource): Promise<Account> {
  const info = await authTest(createSlackClient(token));
  return {
    teamId: info.teamId,
    teamName: info.teamName,
    url: info.url,
    domain: domainFromUrl(info.url),
    userId: info.userId,
    userName: info.userName,
    source,
    tokenHash: hashToken(token),
  };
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
