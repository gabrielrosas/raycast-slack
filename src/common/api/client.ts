import axios, { AxiosInstance } from "axios";

export type SlackClient = AxiosInstance;

const clients = new Map<string, SlackClient>();

/**
 * Returns an axios instance bound to one Slack token, memoized per token. Feature code
 * gets clients through `getAccountClient(account)` in `common/accounts`, never by token.
 */
export function createSlackClient(token: string): SlackClient {
  let client = clients.get(token);
  if (!client) {
    client = axios.create({
      baseURL: "https://slack.com/api",
      headers: { Authorization: `Bearer ${token}` },
    });
    clients.set(token, client);
  }
  return client;
}

export class SlackApiError extends Error {
  code: string;
  constructor(code: string, message?: string) {
    super(message ?? code);
    this.code = code;
    this.name = "SlackApiError";
  }
}

/** Slack error code for any thrown value (`network_error` when the request never got an answer). */
export function slackErrorCode(error: unknown): string {
  if (error instanceof SlackApiError) return error.code;
  if (axios.isAxiosError(error)) return error.response ? `http_${error.response.status}` : "network_error";
  return "unknown_error";
}

// Legacy single-token client. Removed once every API function takes a client.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { token: legacyToken } = require("@raycast/api").getPreferenceValues() as { token?: string };
export const slackAxios = createSlackClient(legacyToken ?? "");
