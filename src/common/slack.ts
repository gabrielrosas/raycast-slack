import { runAppleScript } from "run-applescript";
import { closeMainWindow, open, PopToRootType } from "@raycast/api";
import { Conversation } from "./api/types";
import { conversationDeepLink } from "./api/data";

/** Opens a conversation in the Slack app, in the workspace it was synced from. */
export async function openConversation(conversation: Conversation) {
  // Rebuilt from teamId + id instead of trusting the stored URL; `open()` avoids the shell entirely.
  await open(conversationDeepLink(conversation.teamId, conversation.id));
}

/** Switches the Slack app to `teamId` (when given) and opens its Unreads view. */
export async function openSlackUnreads(teamId?: string) {
  await closeMainWindow({ clearRootSearch: true, popToRootType: PopToRootType.Immediate });
  if (teamId) await open(`slack://open?team=${teamId}`);
  await runAppleScript(`
    tell application "Slack" to activate
    delay 1
    tell application "System Events" to tell process "Slack"
      set frontmost to true
      delay 0.3
      key code 0 using {command down, shift down}
    end tell
  `);
}
