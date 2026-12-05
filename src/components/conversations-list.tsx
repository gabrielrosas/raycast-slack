import { Image, List, Color, ActionPanel, Action, Icon, closeMainWindow, PopToRootType } from "@raycast/api";
import { usePromise } from "@raycast/utils";
import { Account, accountColor, accountLabel, convKey, resolveAccounts } from "../common/accounts";
import { Conversation } from "../common/api/types";
import { Tag, getTags, getConversationTags, toggleTagOnConversation } from "../common/storage/tags";
import { getFollowed, toggleFollow, getIgnored, toggleIgnore } from "../common/storage/follows";
import { loadAllConversations, updateConversation } from "../common/storage/conversations";
import { openConversation, openSlackUnreads } from "../common/slack";
import { useCallback, useEffect, useMemo, useState } from "react";
import { NoAccountsEmptyView } from "./no-accounts";
import RangePicker from "./range-picker";
import { useAccountErrorToast } from "./use-accounts";
import { BOT_ICON, BOT_SEARCH_TERM, BOT_TAG_COLOR, botAccessories } from "./bot-accessory";

function normalize(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

/** `extraFields`: tag names, "bot" for bot/app DMs and, with 2+ accounts, the workspace label (same weight as tags). */
function scoreMatch(query: string, conversation: Conversation, extraFields: string[]): number {
  if (!query) return 0;

  const terms = normalize(query).split(/\s+/).filter(Boolean);
  const fields = [conversation.name, conversation.topic || "", conversation.id, ...extraFields].map(normalize);
  const joined = fields.join(" ");

  let score = 0;

  for (const term of terms) {
    const found = fields.some((f) => f.includes(term));
    if (!found) return -1;

    if (fields.some((f) => f.startsWith(term))) score += 3;
    else if (fields.some((f) => f.split(/[\s,]+/).some((word) => word.startsWith(term)))) score += 2;
    else score += 1;
  }

  if (normalize(conversation.name).startsWith(normalize(query))) score += 5;
  if (joined.includes(normalize(query))) score += 2;

  return score;
}

const FILTER_ALL = "all";
const TYPE_PREFIX = "type:";
const TAG_PREFIX = "tag:";
const WORKSPACE_PREFIX = "ws:";

/** Keys the type filter accepts. Most map 1:1 to a `Conversation["type"]`; `channels` groups both kinds. */
export type TypeFilter = "im" | "mpim" | "channels" | "channel" | "private_channel" | "bots";

const CONVERSATION_TYPES: {
  value: TypeFilter;
  title: string;
  icon: Icon;
  color: Color;
  types: Conversation["type"][];
  /** Extra condition on top of `types`. */
  match?: (conversation: Conversation) => boolean;
}[] = [
  { value: "im", title: "DMs", icon: Icon.Person, color: Color.SecondaryText, types: ["im"] },
  { value: "mpim", title: "Group DMs", icon: Icon.TwoPeople, color: Color.Yellow, types: ["mpim"] },
  {
    value: "channels",
    title: "Channels",
    icon: Icon.Hashtag,
    color: Color.Blue,
    types: ["channel", "private_channel"],
  },
  { value: "channel", title: "Public Channels", icon: Icon.Hashtag, color: Color.Blue, types: ["channel"] },
  {
    value: "private_channel",
    title: "Private Channels",
    icon: Icon.Lock,
    color: Color.Red,
    types: ["private_channel"],
  },
  {
    value: "bots",
    title: "Bots & Apps",
    icon: BOT_ICON,
    color: BOT_TAG_COLOR,
    types: ["im"],
    match: (c) => Boolean(c.isBot),
  },
];

function matchesFilter(conversation: Conversation, filter: string, convTags: Record<string, string[]>): boolean {
  if (filter === FILTER_ALL) return true;
  if (filter.startsWith(TYPE_PREFIX)) {
    const key = filter.slice(TYPE_PREFIX.length);
    const entry = CONVERSATION_TYPES.find((t) => t.value === key);
    if (!entry) return true;
    return entry.types.includes(conversation.type) && (!entry.match || entry.match(conversation));
  }
  if (filter.startsWith(TAG_PREFIX)) {
    return (convTags[convKey(conversation)] || []).includes(filter.slice(TAG_PREFIX.length));
  }
  if (filter.startsWith(WORKSPACE_PREFIX)) {
    return conversation.teamId === filter.slice(WORKSPACE_PREFIX.length);
  }
  return true;
}

async function loadListData() {
  const accountsState = await resolveAccounts();
  const conversations = await loadAllConversations(accountsState.accounts);
  return { accountsState, conversations };
}

function MpimDetail({ conversation }: { conversation: Conversation }) {
  const members = conversation.name.split(", ").filter(Boolean);
  return <List.Item.Detail markdown={`## Members (${members.length})\n${members.map((m) => `- ${m}`).join("\n")}`} />;
}

type ConversationItemProps = {
  conversation: Conversation;
  /** Set only when there are 2+ accounts: drives the workspace accessory and Open Unreads target. */
  workspace?: Account;
  account?: Account;
  showDetail: boolean;
  setShowDetail: (v: boolean) => void;
  convTags: Record<string, string[]>;
  tagsById: Record<string, Tag>;
  allTags: Tag[];
  isFollowed: boolean;
  isIgnored: boolean;
  onOpen: (conversation: Conversation, notClose?: boolean) => void;
  onToggleTag: (key: string, tagId: string) => void;
  onToggleFollow: (key: string) => void;
  onToggleIgnore: (key: string) => void;
};

function ConversationItem({
  conversation,
  workspace,
  account,
  showDetail,
  setShowDetail,
  convTags,
  tagsById,
  allTags,
  isFollowed,
  isIgnored,
  onOpen,
  onToggleTag,
  onToggleFollow,
  onToggleIgnore,
}: ConversationItemProps) {
  const key = convKey(conversation);
  return (
    <List.Item
      title={conversation.type === "mpim" && conversation.topic ? conversation.topic : conversation.name}
      subtitle={!showDetail && conversation.type === "mpim" && conversation.topic ? conversation.name : undefined}
      icon={{
        source: conversation.image,
        ...(conversation.type === "im" && { mask: Image.Mask.Circle }),
        ...(conversation.type === "channel" && { tintColor: Color.Blue }),
        ...(conversation.type === "private_channel" && { tintColor: Color.Red }),
        ...(conversation.type === "mpim" && { tintColor: Color.Yellow }),
      }}
      accessories={
        showDetail
          ? []
          : [
              ...(isFollowed ? [{ icon: { source: Icon.Eye, tintColor: Color.Green } }] : []),
              ...(isIgnored ? [{ icon: { source: Icon.EyeDisabled, tintColor: Color.SecondaryText } }] : []),
              ...(convTags[key] || [])
                .map((id) => tagsById[id])
                .filter(Boolean)
                .map((tag) => ({ tag: { value: tag.name, color: tag.color } })),
              ...botAccessories(conversation),
              ...(workspace
                ? [{ tag: { value: accountLabel(workspace), color: accountColor(workspace) }, tooltip: "Workspace" }]
                : []),
            ]
      }
      detail={showDetail && conversation.type === "mpim" ? <MpimDetail conversation={conversation} /> : undefined}
      actions={
        <ActionPanel>
          <Action title="Ir" icon={Icon.ArrowNe} onAction={() => onOpen(conversation)} />
          <Action
            title="Ver"
            icon={Icon.Eye}
            shortcut={{ modifiers: ["opt"], key: "return" }}
            onAction={() => onOpen(conversation, true)}
          />
          <Action
            title={showDetail ? "Hide Members" : "Show Members"}
            icon={Icon.Sidebar}
            onAction={() => setShowDetail(!showDetail)}
            shortcut={{ modifiers: ["opt"], key: "d" }}
          />
          <Action
            title={isFollowed ? "Unfollow" : "Follow"}
            icon={isFollowed ? Icon.EyeDisabled : Icon.Eye}
            shortcut={{ modifiers: ["opt"], key: "f" }}
            onAction={() => onToggleFollow(key)}
          />
          <Action
            title={isIgnored ? "Unignore" : "Ignore"}
            icon={isIgnored ? Icon.Undo : Icon.XMarkCircle}
            shortcut={{ modifiers: ["opt"], key: "i" }}
            onAction={() => onToggleIgnore(key)}
          />
          {account && (
            <Action.Push
              title="Show Messages"
              icon={Icon.Bubble}
              shortcut={{ modifiers: ["opt"], key: "m" }}
              target={
                <RangePicker
                  account={account}
                  channelId={conversation.id}
                  originalUrl={conversation.url}
                  channelName={conversation.name}
                  channelIsPrivate={conversation.type !== "channel"}
                />
              }
            />
          )}
          {allTags.length > 0 && (
            <ActionPanel.Submenu title="Tags" icon={Icon.Tag} shortcut={{ modifiers: ["opt", "shift"], key: "t" }}>
              {allTags.map((tag) => {
                const isActive = (convTags[key] || []).includes(tag.id);
                return (
                  <Action
                    key={tag.id}
                    title={`${isActive ? "Remove" : "Add"} "${tag.name}"`}
                    icon={{ source: isActive ? Icon.CheckCircle : Icon.Circle, tintColor: tag.color }}
                    onAction={() => onToggleTag(key, tag.id)}
                  />
                );
              })}
            </ActionPanel.Submenu>
          )}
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

export type ConversationsListProps = {
  /** Pre-selects this type in the filter dropdown. The user can still change it. */
  initialType?: TypeFilter;
};

export default function ConversationsList({ initialType }: ConversationsListProps = {}) {
  const initialEntry = initialType ? CONVERSATION_TYPES.find((t) => t.value === initialType) : undefined;

  const { data, isLoading } = usePromise(loadListData);
  const [state, setState] = useState<Record<string, Conversation>>();
  const [search, setSearch] = useState("");
  const [showDetail, setShowDetail] = useState(false);
  const { data: allTags } = usePromise(getTags);
  const [convTags, setConvTags] = useState<Record<string, string[]>>({});
  const [filter, setFilter] = useState<string>(initialType ? `${TYPE_PREFIX}${initialType}` : FILTER_ALL);
  const [followed, setFollowed] = useState<string[]>([]);
  const [ignored, setIgnored] = useState<string[]>([]);

  useEffect(() => {
    getConversationTags().then(setConvTags);
    getFollowed().then(setFollowed);
    getIgnored().then(setIgnored);
  }, []);

  useAccountErrorToast(data?.accountsState);
  const accounts = useMemo(() => data?.accountsState.accounts ?? [], [data]);
  const accountsById = useMemo(() => new Map(accounts.map((a) => [a.teamId, a])), [accounts]);
  const accountOrder = useMemo(() => new Map(accounts.map((a, i) => [a.teamId, i])), [accounts]);
  const multiAccount = accounts.length >= 2;

  const handlerOpenConversation = useCallback(async (conversation: Conversation, notCloseMainWindow = false) => {
    const patch = { lastUsed: Date.now(), unreadCount: 0 };
    const key = convKey(conversation);
    setState((prev) => (prev && prev[key] ? { ...prev, [key]: { ...prev[key], ...patch } } : prev));
    await updateConversation(conversation.teamId, conversation.id, patch);
    await openConversation(conversation);
    if (!notCloseMainWindow) {
      closeMainWindow({ clearRootSearch: true, popToRootType: PopToRootType.Immediate });
    } else {
      closeMainWindow({ popToRootType: PopToRootType.Suspended });
    }
  }, []);

  useEffect(() => {
    if (data) {
      setState(data.conversations);
    }
  }, [data]);

  const tagsById = useMemo(() => {
    const map: Record<string, Tag> = {};
    for (const tag of allTags || []) map[tag.id] = tag;
    return map;
  }, [allTags]);

  const getSearchExtras = useCallback(
    (conversation: Conversation) => {
      const extras = (convTags[convKey(conversation)] || []).map((id) => tagsById[id]?.name).filter(Boolean);
      if (conversation.isBot) extras.push(BOT_SEARCH_TERM);
      const account = multiAccount ? accountsById.get(conversation.teamId) : undefined;
      return account ? [...extras, accountLabel(account)] : extras;
    },
    [convTags, tagsById, multiAccount, accountsById],
  );

  const handleToggleTag = useCallback(async (key: string, tagId: string) => {
    setConvTags(await toggleTagOnConversation(key, tagId));
  }, []);

  const handleToggleFollow = useCallback(async (key: string) => {
    setFollowed(await toggleFollow(key));
  }, []);

  const handleToggleIgnore = useCallback(async (key: string) => {
    setIgnored(await toggleIgnore(key));
  }, []);

  const conversations = useMemo(() => {
    if (!state) return null;

    // lastUsed is an absolute timestamp, so workspaces interleave naturally.
    // Stable tie-break: primary account first, then name.
    const all = Object.values(state).sort((a, b) => {
      if (a.lastUsed && b.lastUsed && a.lastUsed !== b.lastUsed) return b.lastUsed - a.lastUsed;
      if (a.lastUsed && !b.lastUsed) return -1;
      if (!a.lastUsed && b.lastUsed) return 1;
      const order = (accountOrder.get(a.teamId) ?? 0) - (accountOrder.get(b.teamId) ?? 0);
      return order !== 0 ? order : a.name.localeCompare(b.name);
    });

    const filtered = all.filter((c) => matchesFilter(c, filter, convTags));

    if (!search) return filtered;

    return filtered
      .map((c) => ({ conversation: c, score: scoreMatch(search, c, getSearchExtras(c)) }))
      .filter((r) => r.score > 0)
      .sort((a, b) => b.score - a.score || (b.conversation.lastUsed || 0) - (a.conversation.lastUsed || 0))
      .map((r) => r.conversation);
  }, [state, search, getSearchExtras, filter, convTags, accountOrder]);

  return (
    <List
      isLoading={isLoading}
      filtering={false}
      isShowingDetail={showDetail}
      searchBarPlaceholder={`Search ${initialEntry ? initialEntry.title.toLowerCase() : "conversations"}...`}
      onSearchTextChange={setSearch}
      searchBarAccessory={
        <List.Dropdown tooltip="Filter" onChange={setFilter} value={filter}>
          <List.Dropdown.Item title="All" value={FILTER_ALL} icon={Icon.Dot} />
          <List.Dropdown.Section title="Type">
            {CONVERSATION_TYPES.map((t) => (
              <List.Dropdown.Item
                key={t.value}
                title={t.title}
                value={`${TYPE_PREFIX}${t.value}`}
                icon={{ source: t.icon, tintColor: t.color }}
              />
            ))}
          </List.Dropdown.Section>
          {multiAccount && (
            <List.Dropdown.Section title="Workspace">
              {accounts.map((account) => (
                <List.Dropdown.Item
                  key={account.teamId}
                  title={accountLabel(account)}
                  value={`${WORKSPACE_PREFIX}${account.teamId}`}
                  icon={{ source: Icon.Building, tintColor: accountColor(account) }}
                />
              ))}
            </List.Dropdown.Section>
          )}
          {allTags && allTags.length > 0 && (
            <List.Dropdown.Section title="Tags">
              {allTags.map((tag) => (
                <List.Dropdown.Item
                  key={tag.id}
                  title={tag.name}
                  value={`${TAG_PREFIX}${tag.id}`}
                  icon={{ source: Icon.Tag, tintColor: tag.color }}
                />
              ))}
            </List.Dropdown.Section>
          )}
        </List.Dropdown>
      }
    >
      {conversations?.map((conversation) => (
        <ConversationItem
          key={convKey(conversation)}
          conversation={conversation}
          account={accountsById.get(conversation.teamId)}
          workspace={multiAccount ? accountsById.get(conversation.teamId) : undefined}
          showDetail={showDetail}
          setShowDetail={setShowDetail}
          convTags={convTags}
          tagsById={tagsById}
          allTags={allTags || []}
          isFollowed={followed.includes(convKey(conversation))}
          isIgnored={ignored.includes(convKey(conversation))}
          onOpen={handlerOpenConversation}
          onToggleTag={handleToggleTag}
          onToggleFollow={handleToggleFollow}
          onToggleIgnore={handleToggleIgnore}
        />
      ))}
      {!isLoading && data && accounts.length === 0 && (
        <NoAccountsEmptyView primaryError={data.accountsState.primaryError} />
      )}
      {!isLoading && accounts.length > 0 && conversations?.length === 0 && (
        <List.EmptyView
          icon={Icon.MagnifyingGlass}
          title="No Conversations Found"
          description={
            filter === FILTER_ALL
              ? "Try a different search term."
              : "No conversation matches this filter. Change it in the dropdown above."
          }
        />
      )}
    </List>
  );
}
