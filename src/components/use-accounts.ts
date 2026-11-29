import { showToast, Toast } from "@raycast/api";
import { useEffect } from "react";
import { accountLabel, AccountsState } from "../common/accounts";

let toastShown = false;

/** Shows one failure toast per command launch when an account can't authenticate. */
export function useAccountErrorToast(state: AccountsState | undefined) {
  useEffect(() => {
    if (!state || toastShown) return;
    const failing = state.accounts.filter((a) => a.status && !a.status.ok);
    const messages = failing.map((a) => `${accountLabel(a)}: ${a.status?.error ?? "error"}`);
    if (state.primaryError && !failing.some((a) => a.source === "preference")) {
      messages.unshift(`Slack Token preference: ${state.primaryError}`);
    }
    if (messages.length === 0) return;
    toastShown = true;
    showToast({ style: Toast.Style.Failure, title: "Slack workspace error", message: messages.join(" · ") });
  }, [state]);
}
