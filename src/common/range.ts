import { dayjs } from "../config/dayjs";
import { getAccountClient } from "./accounts";
import type { Account } from "./accounts/types";
import { getChannelLastRead } from "./api/conversations";

export type RangeType = "today" | "24h" | "7d" | "30d" | "unread" | "custom";

export type ComputedRange = { oldest?: string; latest?: string };

export function rangeLabelFor(type: RangeType, oldest?: string, latest?: string): string {
  switch (type) {
    case "today":
      return "hoje";
    case "24h":
      return "últimas 24h";
    case "7d":
      return "últimos 7 dias";
    case "30d":
      return "últimos 30 dias";
    case "unread":
      return "não lidas";
    case "custom":
      if (oldest && latest) {
        return `${dayjs.unix(Number(oldest)).format("DD/MM/YYYY")} → ${dayjs.unix(Number(latest)).format("DD/MM/YYYY")}`;
      }
      return "customizado";
  }
}

export async function computeRange(
  account: Account,
  type: RangeType,
  channelId: string,
  oldestDate?: Date,
  latestDate?: Date,
): Promise<ComputedRange> {
  switch (type) {
    case "today":
      return { oldest: String(dayjs().startOf("day").unix()) };
    case "24h":
      return { oldest: String(dayjs().subtract(24, "hour").unix()) };
    case "7d":
      return { oldest: String(dayjs().subtract(7, "day").unix()) };
    case "30d":
      return { oldest: String(dayjs().subtract(30, "day").unix()) };
    case "unread": {
      const lastRead = await getChannelLastRead(await getAccountClient(account), channelId);
      return lastRead ? { oldest: lastRead } : {};
    }
    case "custom":
      return {
        oldest: oldestDate ? String(dayjs(oldestDate).unix()) : undefined,
        latest: latestDate ? String(dayjs(latestDate).unix()) : undefined,
      };
  }
}
