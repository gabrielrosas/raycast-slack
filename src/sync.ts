import { updateCommandMetadata, environment, LaunchType, showHUD } from "@raycast/api";

import { dayjs } from "./config/dayjs";
import { accountLabel, resolveAccounts } from "./common/accounts";
import { slackErrorCode } from "./common/api/client";
import { AccountSyncStats, syncAccount } from "./common/sync-account";
import { refreshUnreadCounts } from "./common/unread";

export default async function main() {
  console.log("launchType", environment.launchType);
  const userInitiated = environment.launchType === LaunchType.UserInitiated;

  const { accounts, primaryError } = await resolveAccounts();
  if (accounts.length === 0) {
    const reason = primaryError ? `token error: ${primaryError}` : "no workspace configured";
    console.log(`[sync] Nothing to sync (${reason})`);
    if (userInitiated) await showHUD(`Slack sync - ${reason}`, { clearRootSearch: true });
    return;
  }

  // One failing account (e.g. revoked token) must not stop the others.
  const settled = await Promise.allSettled(accounts.map((account) => syncAccount(account)));
  const synced: { label: string; stats: AccountSyncStats }[] = [];
  const failed: { label: string; code: string }[] = [];
  settled.forEach((result, i) => {
    const label = accountLabel(accounts[i]);
    if (result.status === "fulfilled") synced.push({ label, stats: result.value });
    else failed.push({ label, code: slackErrorCode(result.reason) });
  });

  const unread = await refreshUnreadCounts(accounts);

  const totals = synced.reduce(
    (acc, s) => ({ conversations: acc.conversations + s.stats.conversations, users: acc.users + s.stats.users }),
    { conversations: 0, users: 0 },
  );
  const failedText = failed.map((f) => `${f.label} (${f.code})`).join(", ");
  const time = dayjs().format("DD/MM/YYYY HH:mm");

  let subtitle: string;
  if (accounts.length === 1 && synced.length === 1) {
    subtitle = `🕓 ${time} - ${totals.conversations} conversations - ${totals.users} users`;
  } else {
    const parts = synced.map((s) => `${s.label} ${s.stats.conversations}`).join(" · ");
    subtitle = `🕓 ${time} - ${parts ? `${parts} conversations` : "sync failed"}${failed.length ? ` - ⚠️ ${failedText}` : ""}`;
  }
  await updateCommandMetadata({ subtitle });

  console.log({ ...totals, unread: unread.totalUnread, tracked: unread.tracked, failed });

  if (userInitiated) {
    await showHUD(
      `Slack sync - ${totals.conversations} conversations - ${totals.users} users - ${unread.totalUnread} unread${
        failed.length ? ` - failed: ${failedText}` : ""
      }`,
      { clearRootSearch: true },
    );
  }
}
