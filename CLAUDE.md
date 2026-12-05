# Slack Raycast Extension

## Project overview

Raycast extension for working with Slack: launch conversations, view threads/channels as Markdown, and run AI actions (translate, summarize, ask) on top. Uses the Slack Web API with one user token per workspace (multiple workspaces supported); caches conversations, users, and account metadata per workspace in Raycast's LocalStorage.

## Architecture

Commands live at `src/` root (Raycast convention — file name = command `name` in `package.json`). Shared UI lives in `src/components/`. Pure helpers, API layer, markdown rendering, and storage wrappers live in `src/common/`.

```
src/
├── conversations.tsx         # Slack Conversations — 3-line wrapper over ConversationsList
├── dms.tsx                   # Slack DMs — wrapper, initialType="im"
├── group-dms.tsx             # Slack Group DMs — wrapper, initialType="mpim"
├── channels.tsx              # Slack Channels — wrapper, initialType="channels"
├── messages.tsx              # Slack Show Messages — entry point, branches on URL kind
├── unread.tsx                # Slack Following — followed conversations + unread tracking
├── tags.tsx                  # Slack Conversation Tags
├── workspaces.tsx            # Slack Workspaces — add/edit/re-validate/sync/remove accounts
├── sync.ts                   # Background sync (every 10min), every account with allSettled
├── components/
│   ├── conversations-list.tsx # The actual list: search, type/tag filter, tags, follow/ignore, actions
│   ├── bot-accessory.ts      # "Bot" tag accessory + colors shared by the list and Following
│   ├── range-picker.tsx      # List of presets (Hoje, Não lidas, 24h, 7d, 30d, Customizado) + push-based Detail
│   ├── messages-detail.tsx   # Detail with actions: Copy / Export / Ask AI / Translate / Summarize
│   ├── summary.tsx           # AI summary view (structured Markdown output)
│   ├── translate.tsx         # AI translation view (uses Default Language preference)
│   └── ask-ai.tsx            # Form + Detail for free-form questions about the conversation
└── common/
    ├── api/                  # Slack Web API layer (split per resource)
    │   ├── client.ts         # createSlackClient(token) (memoized) + SlackApiError + slackErrorCode
    │   ├── types.ts          # SlackMessage, SlackBlock, RichText*, Conversation, UserInfo
    │   ├── users.ts          # users.list, users.info, auth.test, buildUserDirectory
    │   ├── conversations.ts  # conversations.list/info, channel unread + last_read
    │   ├── messages.ts       # conversations.history, conversations.replies
    │   └── data.ts           # getData(client, account) used by sync + conversationDeepLink
    ├── markdown/             # Slack content → Markdown
    │   ├── builder.ts        # buildThreadMarkdown / buildChannelMarkdown
    │   ├── blocks.ts         # rich_text blocks → Markdown (primary path)
    │   ├── mrkdwn.ts         # legacy mrkdwn text-field fallback
    │   └── emoji.ts          # :shortcode: → Unicode (with curated table)
    ├── storage/              # LocalStorage wrappers
    │   ├── accounts.ts       # `accounts` (no tokens) + `account_token:T`; writes serialized
    │   ├── conversations.ts  # `conversations:T`, loadAllConversations, updateConversations (patches)
    │   ├── users.ts          # `users:T`
    │   ├── follows.ts        # followed/ignored composite keys, getTrackedKeys, MAX_TRACKED (global)
    │   └── tags.ts           # tags (global) + conversation_tags (composite keys)
    ├── migration.ts          # ensureMigrated(): v1 global keys → v2 per-workspace keys
    ├── sync-account.ts       # syncAccount(account): fetch + cache + status for one workspace
    ├── unread.ts             # refreshUnreadCounts(accounts), shared by Sync and Following
    ├── flows.ts              # fetchAndBuildThread / fetchAndBuildChannel — wraps API + enrichment + render
    ├── range.ts              # RangeType union + computeRange + rangeLabelFor
    ├── slack-url.ts          # Parses thread URL, channel URL, or bare channel/DM ID
    ├── user-resolver.ts      # collectUserIds, enrichUserDirectory, resolveChannelName
    ├── workspace.ts          # resolveWorkspaceUrl(account), messagePermalink, showMessagesQuicklink(url, teamId)
    ├── slack.ts              # openConversation (Raycast open()), openSlackUnreads(teamId)
    └── preferences.ts        # getDefaultLanguage()
config/
└── dayjs.ts                  # dayjs + utc plugin
```

## Conventions

- **One list, many commands**: `components/conversations-list.tsx` holds all the list logic. Each root command is a wrapper passing `initialType`, which only *pre-selects* the dropdown filter — the user can still change it. To add another pre-filtered command: new wrapper in `src/`, new entry in `package.json` `commands` (the `name` must match the filename). Tags can't become commands — they're created at runtime, `package.json` is static.
- **Accounts**: the `token` preference (optional, `password`) is the primary account; more workspaces are added in Slack Workspaces and their tokens live in LocalStorage under `account_token:${teamId}`. Tokens never go into the `Account` object, never get logged. Get accounts with `resolveAccounts()` / `getAccounts()` (they also run the storage migration). Never hardcode secrets.
- **HTTP**: one axios instance per token from `createSlackClient`. Feature code gets it with `getAccountClient(account)` and passes it as the first argument of every `common/api` function. Don't import `axios` directly in feature code, and don't read preferences at module top level.
- **Conversation keys**: conversation IDs are not unique across workspaces (Slack Connect). Anything keyed by conversation (React keys, follows, ignored, tag assignments, merged lists) uses `convKey(c)` = `${teamId}:${convId}`. Per-workspace caches (`conversations:T`, `users:T`) keep plain IDs.
- **Storage updates**: patch through `updateConversations` (re-reads the key) instead of writing a whole object held in UI state; keep updates immutable.
- **Bot tag**: `isBotUser()` in `common/api/users.ts` (`is_bot`, `profile.bot_id`, `USLACKBOT`, B/A ids; not `is_app_user`) sets `isBot` on `UserInfo` and, for DMs, on `Conversation` during sync. Optional field, no migration: old caches get it on the next sync. The tag is gray (`Color.SecondaryText`, never a workspace color) and shows even with one account. Type filter "Bots & Apps" and the search term "bot" use it.
- **Multi-account UI**: workspace tag accessory and the Workspace dropdown section only render with 2+ accounts, so single-account UI stays unchanged.
- **Errors**: API functions throw `SlackApiError` with the Slack `error` code (e.g. `not_in_channel`, `missing_scope`). Callers map to user-friendly hints via local `ERROR_HINTS` maps.
- **Markdown rendering** prefers structured `blocks` (rich_text) over the legacy `text` field. `hasRichText()` is the guard.
- **AI prompts** are written in English (instructions). The output language is parametric via the `Default Language` preference.
- **Re-entry**: Show Messages accepts `LaunchProps.launchContext` `{ url, teamId? }` so quicklinks in the rendered markdown can re-open the command into a specific thread of a specific workspace. Account resolution: `teamId` → URL subdomain → only account → channel ID in caches → picker.

## Commands (npm scripts)

- `npm run dev` — Raycast develop mode
- `npm run build` — Production build
- `npm run lint` — ESLint + Prettier + Raycast validations (the `author` check calls the Raycast API and currently fails with 404 for `gabriel-rosas`; ESLint and Prettier are the parts that matter locally)
- `npm run fix-lint` — Auto-fix lint issues

## Pending review points (to discuss)

These predate the recent restructure. Line refs may be stale. Items 1, 2, 3, 4, 6 and 10 were resolved by the multi-workspace work (kept here struck through for history).

1. ~~**AppleScript command injection**~~ *(resolved: `openConversation` uses Raycast `open()`)* — `conversations.tsx` and `unread.tsx` interpolate `conversation.url` into `do shell script "open '...'"`. If a value ever contains `'` or `;` it becomes local RCE. Switch to `child_process.execFile` or Raycast's `open()` API (already imported elsewhere).
2. ~~**Mutation of `state` before `setState`**~~ *(resolved: immutable updates + `updateConversations`)* — `conversations.tsx` and `unread.tsx` mutate `state[id]` in place, then call `setState({...state})`. Works by accident; should use immutable updates.
3. ~~**Recursive pagination without bounds**~~ *(resolved: `while` loops)* — `getConversations` / `getUsers` in `common/api/conversations.ts` and `common/api/users.ts` still recurse. For large workspaces this is O(n²) memory. Convert to a `while` loop accumulating into one array.
4. ~~**`MAX_TRACKED` constant duplicated**~~ *(resolved)* — `common/storage/follows.ts` defines the constant but `toggleFollow` uses the literal `25`. They can drift.
5. **Mixed PT/EN UI strings** — "Ir"/"Ver"/"Nenhuma conversa não lida" live next to "Follow"/"Mark as Read"/"Refresh". Pick one language for the whole extension.
6. ~~**Refresh logic duplicated**~~ *(resolved: `common/unread.ts`)* — `unread.tsx` duplicates `sync.ts` for unread counts. Extract a `refreshUnreadCounts(state)` helper to `common/`.
7. **`Mark as Read` doesn't update `lastUsed`** — `unread.tsx` zeros `unreadCount` but skips `lastUsed`, while `conversations.tsx` updates both. Decide whether this asymmetry is intentional.
8. **`dayjs` UTC plugin unused** — `config/dayjs.ts` extends UTC, but everything still formats in local time. Remove the plugin or actually use it.
9. **`refreshKey` workaround in `tags.tsx`** — Forces remount via `tag.id + refreshKey`. `usePromise.revalidate()` is enough.
10. ~~**No invalid-token feedback**~~ *(resolved: API throws `SlackApiError`, account status + failure toast + Slack Workspaces)* — If `xoxp-...` is invalid/expired, `getConversations` logs and returns `[]`; UI shows empty list silently. Surface the auth error.
