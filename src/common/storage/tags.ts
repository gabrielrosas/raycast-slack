import { LocalStorage, Color } from "@raycast/api";

export type Tag = {
  id: string;
  name: string;
  color: Color;
};

const TAGS_KEY = "tags";
const CONVERSATION_TAGS_KEY = "conversation_tags";

export const TAG_COLORS: { name: string; value: Color }[] = [
  { name: "Blue", value: Color.Blue },
  { name: "Green", value: Color.Green },
  { name: "Red", value: Color.Red },
  { name: "Yellow", value: Color.Yellow },
  { name: "Purple", value: Color.Purple },
  { name: "Orange", value: Color.Orange },
  { name: "Magenta", value: Color.Magenta },
];

export async function getTags(): Promise<Tag[]> {
  const json = await LocalStorage.getItem<string>(TAGS_KEY);
  return json ? JSON.parse(json) : [];
}

export async function saveTags(tags: Tag[]): Promise<void> {
  await LocalStorage.setItem(TAGS_KEY, JSON.stringify(tags));
}

export async function getConversationTags(): Promise<Record<string, string[]>> {
  const json = await LocalStorage.getItem<string>(CONVERSATION_TAGS_KEY);
  return json ? JSON.parse(json) : {};
}

export async function saveConversationTags(mapping: Record<string, string[]>): Promise<void> {
  await LocalStorage.setItem(CONVERSATION_TAGS_KEY, JSON.stringify(mapping));
}

/** `key` is the composite `${teamId}:${convId}`. */
export async function toggleTagOnConversation(key: string, tagId: string): Promise<Record<string, string[]>> {
  const mapping = await getConversationTags();
  const current = mapping[key] || [];
  const nextTags = current.includes(tagId) ? current.filter((id) => id !== tagId) : [...current, tagId];
  const next = { ...mapping, [key]: nextTags };
  await saveConversationTags(next);
  return next;
}

export async function deleteTag(tagId: string): Promise<void> {
  const [tags, mapping] = await Promise.all([getTags(), getConversationTags()]);

  await saveTags(tags.filter((t) => t.id !== tagId));

  const next: Record<string, string[]> = {};
  for (const [key, ids] of Object.entries(mapping)) next[key] = ids.filter((id) => id !== tagId);
  await saveConversationTags(next);
}

/** Drops the tag assignments of one workspace. Tag definitions are global and stay. */
export async function removeTeamFromConversationTags(teamId: string): Promise<void> {
  const prefix = `${teamId}:`;
  const mapping = await getConversationTags();
  const next: Record<string, string[]> = {};
  for (const [key, ids] of Object.entries(mapping)) if (!key.startsWith(prefix)) next[key] = ids;
  await saveConversationTags(next);
}
