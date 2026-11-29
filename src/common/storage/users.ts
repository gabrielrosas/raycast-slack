import { LocalStorage } from "@raycast/api";
import { UserInfo } from "../api/types";

const keyFor = (teamId: string) => `users:${teamId}`;

export async function loadUserDirectory(teamId: string): Promise<Record<string, UserInfo>> {
  try {
    const json = await LocalStorage.getItem<string>(keyFor(teamId));
    return json ? JSON.parse(json) : {};
  } catch (error) {
    console.error(error);
    return {};
  }
}

export async function saveUserDirectory(teamId: string, directory: Record<string, UserInfo>): Promise<void> {
  try {
    await LocalStorage.setItem(keyFor(teamId), JSON.stringify(directory));
  } catch (error) {
    console.error(error);
  }
}

export async function removeUserDirectory(teamId: string): Promise<void> {
  await LocalStorage.removeItem(keyFor(teamId));
}
