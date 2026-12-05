import {
  Image,
  List,
  Color,
  ActionPanel,
  Action,
  Icon,
  closeMainWindow,
  PopToRootType,
  Clipboard,
  showToast,
  Toast,
} from "@raycast/api";
import { usePromise } from "@raycast/utils";
import {
  Account,
  accountColor,
  accountLabel,
  convKey,
  findAccountByDomain,
  makeConvKey,
  resolveAccounts,
} from "./common/accounts";
import { Conversation } from "./common/api/types";
import { parseSlackMessageUrl } from "./common/slack-url";
import { loadAllConversations, updateConversations } from "./common/storage/conversations";
import { toggleIgnore, toggleFollow, getFollowed, MAX_TRACKED } from "./common/storage/follows";
import { openConversation, openSlackUnreads } from "./common/slack";
import { refreshUnreadCounts } from "./common/unread";
import { botAccessories } from "./components/bot-accessory";
import { NoAccountsEmptyView } from "./components/no-accounts";
import { useAccountErrorToast } from "./components/use-accounts";
import { useCallback, useEffect, useMemo, useState } from "react";

async function loadData() {
  const accountsState = await resolveAccounts();
  const conversations = await loadAllConversations(accountsState.accounts);
  return { accountsState, conversations };
}

type ClipboardMatch = { key: string } | { error: string };

/**
 * Clipboard → conversation key. Accepts a Slack URL (account by subdomain) or a bare ID
 * (looked up in every account; ambiguous when it exists in more than one).
 */
function matchClipboard(
  text: string | undefined,
  accounts: Account[],
  conversations: Record<string, Conversation>,
): ClipboardMatch {
  const parsed = parseSlackMessageUrl(text);
  if (!parsed) return { error: "Invalid conversation ID" };

  const byDomain = findAccountByDomain(accounts, parsed.workspace);
  if (byDomain) {
    const key = makeConvKey(byDomain.teamId, parsed.channelId);
    return conversations[key] ? { key } : { error: "Invalid conversation ID" };
  }

  const keys = accounts.map((a) => makeConvKey(a.teamId, parsed.channelId)).filter((key) => conversations[key]);
  if (keys.length === 0) return { error: "Invalid conversation ID" };
  if (keys.length > 1) return { error: "ID ambíguo: cole a URL" };
  return { key: keys[0] };
}

export default function Command() {
  const { data, isLoading } = usePromise(loadData);
  const [state, setState] = useState<Record<string, Conversation>>();
  const [followed, setFollowed] = useState<string[]>([]);

  useAccountErrorToast(data?.accountsState);
  const accounts = useMemo(() => data?.accountsState.accounts ?? [], [data]);
  const accountsById = useMemo(() => new Map(accounts.map((a) => [a.teamId, a])), [accounts]);
  const multiAccount = accounts.length >= 2;

  useEffect(() => {
    if (data) setState(data.conversations);
    getFollowed().then(setFollowed);
  }, [data]);

  const [isRefreshing, setIsRefreshing] = useState(false);

  const patchState = useCallback((keys: string[], patch: Partial<Conversation>) => {
    setState((prev) => {
      if (!prev) return prev;
      const next = { ...prev };
      for (const key of keys) if (next[key]) next[key] = { ...next[key], ...patch };
      return next;
    });
  }, []);

  const handleRefresh = useCallback(async () => {
    if (accounts.length === 0) return;
    setIsRefreshing(true);
    try {
      const result = await refreshUnreadCounts(accounts);
      setState(result.conversations);
    } finally {
      setIsRefreshing(false);
    }
  }, [accounts]);

  const handleFollowFromClipboard = useCallback(async () => {
    if (!state) return;
    const match = matchClipboard(await Clipboard.readText(), accounts, state);
    if ("error" in match) {
      await showToast({ style: Toast.Style.Failure, title: match.error });
      return;
    }
    const conversation = state[match.key];
    if (followed.includes(match.key)) {
      await showToast({ style: Toast.Style.Failure, title: "Already following", message: conversation.name });
      return;
    }
    if (followed.length >= MAX_TRACKED) {
      await showToast({ style: Toast.Style.Failure, title: `Limit of ${MAX_TRACKED} followed conversations reached` });
      return;
    }
    setFollowed(await toggleFollow(match.key));
    await showToast({ style: Toast.Style.Success, title: "Following", message: conversation.name });
  }, [state, followed, accounts]);

  const handleOpen = useCallback(
    async (conversation: Conversation) => {
      const patch = { unreadCount: 0, lastUsed: Date.now() };
      patchState([convKey(conversation)], patch);
      await updateConversations([{ teamId: conversation.teamId, id: conversation.id, patch }]);
      await openConversation(conversation);
      closeMainWindow({ clearRootSearch: true, popToRootType: PopToRootType.Immediate });
    },
    [patchState],
  );

  const handleMarkAsRead = useCallback(
    async (conversation: Conversation) => {
      patchState([convKey(conversation)], { unreadCount: 0 });
      await updateConversations([{ teamId: conversation.teamId, id: conversation.id, patch: { unreadCount: 0 } }]);
    },
    [patchState],
  );

  const handleMarkAllRead = useCallback(async () => {
    if (!state) return;
    const unread = Object.values(state).filter((c) => (c.unreadCount || 0) > 0);
    patchState(unread.map(convKey), { unreadCount: 0 });
    await updateConversations(unread.map((c) => ({ teamId: c.teamId, id: c.id, patch: { unreadCount: 0 } })));
  }, [state, patchState]);

  const handleToggleFollow = useCallback(async (conversation: Conversation) => {
    setFollowed(await toggleFollow(convKey(conversation)));
  }, []);

  const handleToggleIgnore = useCallback(
    async (conversation: Conversation) => {
      await toggleIgnore(convKey(conversation));
      await handleMarkAsRead(conversation);
    },
    [handleMarkAsRead],
  );

  const { followedConvs, unreadConvs } = useMemo(() => {
    if (!state) return { followedConvs: [], unreadConvs: [] };

    const followedSet = new Set(followed);
    const all = Object.values(state);

    const followedConvs = all
      .filter((c) => followedSet.has(convKey(c)))
      .sort((a, b) => (b.unreadCount || 0) - (a.unreadCount || 0));

    const unreadConvs = all
      .filter((c) => !followedSet.has(convKey(c)) && (c.unreadCount || 0) > 0)
      .sort((a, b) => (b.unreadCount || 0) - (a.unreadCount || 0));

    return { followedConvs, unreadConvs };
  }, [state, followed]);

  const isEmpty = followedConvs.length === 0 && unreadConvs.length === 0;

  const renderItem = (conversation: Conversation, isFollowed: boolean) => (
    <UnreadItem
      key={convKey(conversation)}
      conversation={conversation}
      workspace={multiAccount ? accountsById.get(conversation.teamId) : undefined}
      isFollowed={isFollowed}
      onOpen={handleOpen}
      onMarkAsRead={handleMarkAsRead}
      onMarkAllRead={handleMarkAllRead}
      onToggleFollow={handleToggleFollow}
      onToggleIgnore={handleToggleIgnore}
      onRefresh={handleRefresh}
      onFollowFromClipboard={handleFollowFromClipboard}
    />
  );

  return (
    <List isLoading={isLoading || isRefreshing} searchBarPlaceholder="Search unread conversations...">
      {!isLoading && data && accounts.length === 0 && (
        <NoAccountsEmptyView primaryError={data.accountsState.primaryError} />
      )}
      {accounts.length > 0 && isEmpty && (
        <List.EmptyView
          title="Nenhuma conversa não lida"
          description="Tudo em dia!"
          actions={
            <ActionPanel>
              <Action
                title="Follow from Clipboard"
                icon={Icon.Clipboard}
                shortcut={{ modifiers: ["opt", "shift"], key: "f" }}
                onAction={handleFollowFromClipboard}
              />
              <Action
                title="Refresh"
                icon={Icon.ArrowClockwise}
                shortcut={{ modifiers: ["cmd"], key: "r" }}
                onAction={handleRefresh}
              />
              <Action
                title="Open Unreads"
                icon={Icon.Tray}
                shortcut={{ modifiers: ["opt", "shift"], key: "a" }}
                onAction={() => openSlackUnreads()}
              />
            </ActionPanel>
          }
        />
      )}
      {followedConvs.length > 0 && (
        <List.Section title="Following">{followedConvs.map((c) => renderItem(c, true))}</List.Section>
      )}
      {unreadConvs.length > 0 && (
        <List.Section title="Unread">{unreadConvs.map((c) => renderItem(c, false))}</List.Section>
      )}
    </List>
  );
}

type UnreadItemProps = {
  conversation: Conversation;
  /** Set only when there are 2+ accounts. */
  workspace?: Account;
  isFollowed: boolean;
  onOpen: (conversation: Conversation) => void;
  onMarkAsRead: (conversation: Conversation) => void;
  onMarkAllRead: () => void;
  onToggleFollow: (conversation: Conversation) => void;
  onToggleIgnore: (conversation: Conversation) => void;
  onRefresh: () => void;
  onFollowFromClipboard: () => void;
};

function UnreadItem({
  conversation,
  workspace,
  isFollowed,
  onOpen,
  onMarkAsRead,
  onMarkAllRead,
  onToggleFollow,
  onToggleIgnore,
  onRefresh,
  onFollowFromClipboard,
}: UnreadItemProps) {
  const count = conversation.unreadCount || 0;

  return (
    <List.Item
      title={conversation.type === "mpim" && conversation.topic ? conversation.topic : conversation.name}
      subtitle={conversation.type === "mpim" && conversation.topic ? conversation.name : undefined}
      icon={{
        source: conversation.image,
        ...(conversation.type === "im" && { mask: Image.Mask.Circle }),
        ...(conversation.type === "channel" && { tintColor: Color.Blue }),
        ...(conversation.type === "private_channel" && { tintColor: Color.Red }),
        ...(conversation.type === "mpim" && { tintColor: Color.Yellow }),
      }}
      accessories={[
        ...(count > 0 ? [{ text: { value: `${count}`, color: Color.Red } }] : [{ text: "0" }]),
        ...(isFollowed ? [{ icon: { source: Icon.Eye, tintColor: Color.Green } }] : []),
        ...botAccessories(conversation),
        ...(workspace
          ? [{ tag: { value: accountLabel(workspace), color: accountColor(workspace) }, tooltip: "Workspace" }]
          : []),
      ]}
      actions={
        <ActionPanel>
          <Action title="Open" icon={Icon.ArrowNe} onAction={() => onOpen(conversation)} />
          <Action
            title="Mark as Read"
            icon={Icon.Check}
            shortcut={{ modifiers: ["opt"], key: "r" }}
            onAction={() => onMarkAsRead(conversation)}
          />
          <Action
            title="Mark All as Read"
            icon={Icon.CheckCircle}
            shortcut={{ modifiers: ["cmd", "shift"], key: "r" }}
            onAction={onMarkAllRead}
          />
          <Action
            title={isFollowed ? "Unfollow" : "Follow"}
            icon={isFollowed ? Icon.EyeDisabled : Icon.Eye}
            shortcut={{ modifiers: ["opt"], key: "f" }}
            onAction={() => onToggleFollow(conversation)}
          />
          <Action
            title="Ignore"
            icon={Icon.XMarkCircle}
            shortcut={{ modifiers: ["opt"], key: "i" }}
            onAction={() => onToggleIgnore(conversation)}
          />
          <Action
            title="Refresh"
            icon={Icon.ArrowClockwise}
            shortcut={{ modifiers: ["cmd"], key: "r" }}
            onAction={onRefresh}
          />
          <Action
            title="Follow from Clipboard"
            icon={Icon.Clipboard}
            shortcut={{ modifiers: ["opt", "shift"], key: "f" }}
            onAction={onFollowFromClipboard}
          />
          <Action
            title="Open Unreads"
            icon={Icon.Tray}
            shortcut={{ modifiers: ["opt", "shift"], key: "a" }}
            onAction={() => openSlackUnreads(workspace?.teamId)}
          />
        </ActionPanel>
      }
    />
  );
}
