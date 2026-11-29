# Changelog

## [Unreleased]

### Added

- **Multiple Slack workspaces.** New **Slack Workspaces** command to add (validated with `auth.test`), edit (alias, color), re-validate, sync and remove workspaces. The `Slack Token` preference stays as the primary workspace and is now optional.
- Unified search: Slack Conversations / DMs / Group DMs / Channels list conversations of every workspace together, with a workspace tag (only when 2+ workspaces) and a Workspace section in the filter dropdown. The workspace name/alias is searchable.
- Slack Following shows followed/unread conversations of every workspace; Follow from Clipboard accepts a Slack URL or a bare ID.
- Slack Show Messages picks the workspace from the quicklink, the URL subdomain or the cached conversations, and asks when an ID is ambiguous.

### Changed

- Cache is stored per workspace (`conversations:T`, `users:T`) and follows / ignored / tag assignments use `${teamId}:${conversationId}` keys. Existing data is migrated automatically on first run; the old keys are kept as a backup.
- Slack Sync syncs every workspace independently: a failing token no longer stops the others, and its error shows in the subtitle, the HUD and Slack Workspaces.
- The unread-tracking limit (25) is global across workspaces.

### Fixed

- Opening a conversation no longer goes through a shell command (`open()` instead of AppleScript `do shell script`).
- An invalid or expired token is reported instead of showing an empty list.

## [1.0.0] - 2026-04-07

### Added

- **Slack Conversations** command — searchable list of all Slack conversations (DMs, group DMs, public and private channels)
- **Slack Conversation Tags** command — create, edit and delete tags to organize conversations
- **Slack Sync** command — background sync of conversations and users every 10 minutes
- Fuzzy search with accent/case insensitive matching across names, topics and tags
- Tag filtering via dropdown in the search bar
- Detail panel for group DMs showing member list (toggle with `Cmd+D`)
- Tag assignment on conversations via submenu (`Cmd+T`)
- Conversations sorted by last used
- Group DM names sorted alphabetically, excluding the current user
- Current user detection via `auth.test` API
- Slack token stored securely in Raycast Preferences
- Custom icons for each command
