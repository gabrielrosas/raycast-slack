import { Color, Icon, List } from "@raycast/api";
import { Conversation } from "../common/api/types";

/** Gray on purpose: no workspace color (`ACCOUNT_COLORS`) uses it, so it never reads as a workspace tag. */
export const BOT_TAG_COLOR = Color.SecondaryText;
export const BOT_ICON = Icon.ComputerChip;

/** Extra search term so typing "bot" lists every bot/app DM. */
export const BOT_SEARCH_TERM = "bot";

export function botAccessories(conversation: Conversation): List.Item.Accessory[] {
  return conversation.isBot
    ? [
        {
          tag: { value: "Bot", color: BOT_TAG_COLOR },
          icon: { source: BOT_ICON, tintColor: BOT_TAG_COLOR },
          tooltip: "Bot / App",
        },
      ]
    : [];
}
