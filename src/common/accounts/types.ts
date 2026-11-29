import { Color } from "@raycast/api";

export type AccountSource = "preference" | "local";

export type AccountStatus = {
  ok: boolean;
  /** Slack error code (e.g. `invalid_auth`) from the last failed call. */
  error?: string;
  lastSyncAt?: number;
  conversations?: number;
  users?: number;
};

/**
 * A Slack workspace the extension talks to. Tokens never live here: the primary
 * account reads the `token` preference, local accounts read `account_token:${teamId}`.
 */
export type Account = {
  /** `T…` from `auth.test`. Primary key of the account. */
  teamId: string;
  teamName: string;
  /** `https://acme.slack.com/` */
  url: string;
  /** `acme`, derived from `url`. Used to match pasted Slack URLs to an account. */
  domain: string;
  userId: string;
  userName: string;
  /** Short label shown in lists ("BWZ", "Pessoal"). */
  alias?: string;
  color?: Color;
  source: AccountSource;
  /** Short hash of the token that produced the cached `auth.test` data. Detects a changed preference. */
  tokenHash?: string;
  status?: AccountStatus;
};
