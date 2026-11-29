/**
 * Conversation IDs are not unique across workspaces (Slack Connect channels share
 * the same ID), so everything keyed by conversation uses `${teamId}:${convId}`.
 */
export type ConvRef = { teamId: string; id: string };

export function makeConvKey(teamId: string, convId: string): string {
  return `${teamId}:${convId}`;
}

export function convKey(conversation: ConvRef): string {
  return makeConvKey(conversation.teamId, conversation.id);
}

export function parseConvKey(key: string): ConvRef | null {
  const idx = key.indexOf(":");
  if (idx <= 0 || idx === key.length - 1) return null;
  return { teamId: key.slice(0, idx), id: key.slice(idx + 1) };
}

export function isConvKey(key: string): boolean {
  return parseConvKey(key) !== null;
}
