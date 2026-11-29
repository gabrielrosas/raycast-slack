import { getPreferenceValues } from "@raycast/api";
import { createHash } from "node:crypto";
import { createSlackClient } from "../api/client";
import { authTest } from "../api/users";
import { Account, AccountSource } from "./types";

export function getPreferenceToken(): string | undefined {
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
