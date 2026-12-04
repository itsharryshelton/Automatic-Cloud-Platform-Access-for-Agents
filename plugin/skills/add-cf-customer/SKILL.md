---
name: add-cf-customer
description: Build the command that gives a folder its own Cloudflare account ID and read/write API tokens (new-cf-customer.ps1), for the user to run themselves.
argument-hint: "[folder] [account-id] [-Name name] [-SingleToken] [-ResetTokens]"
disable-model-invocation: true
---

# Add a Cloudflare account to a folder

The user wants a folder (a customer folder, a whole root such as `Personal`, or one repo) tied to one Cloudflare account. Your job is to build the exact command. **The user runs it, not you.**

Arguments given: $ARGUMENTS

## Hard rules

- Never run the script yourself, with any tool. It prompts the user for API tokens; the guard denies agents running it.
- Never ask for, accept, store or repeat an API token. If the user pastes one into the chat anyway, don't use it: tell them to revoke it in the Cloudflare dashboard and create a new one, because it is now in the conversation.
- Don't create or edit `.cfcustomer.json` yourself, and never read anything under `.cloudflare-profiles`.

## Gather

Ask only for what's missing, in one message:

| Parameter | Notes |
| --- | --- |
| `-Path` | Folder relative to the Git root (default `D:\Git`, or `$env:CF_GIT_ROOT`), so include the root: `Work\Contoso`, `Personal`, `Work\Fabrikam\web-poc`. Or an absolute path. If the user says "this folder", use the session's working directory as an absolute path |
| `-AccountId` | 32 hex characters (Cloudflare dashboard > account home > Account ID) |
| `-Name` (optional) | Profile name, lower-case letters, digits, hyphens. Defaults to the folder name. Reuse a name (with the same account) to share stored tokens |
| `-SingleToken` (optional) | One token for read and write. No read-only protection: say so if they pick it |
| `-ResetTokens` (optional) | Replace stored tokens (rotation, or a token was rejected) |
| `-SkipAccountCheck` (optional) | For narrowly scoped tokens that can't prove they see the account |
| `-Force` (optional) | Replace a folder's existing settings with a different account |

Check the account ID matches `^[0-9a-fA-F]{32}$` and the name matches `^[a-z0-9][a-z0-9-]*$`. If unsure of a value, ask.

Remind the user they need two API tokens ready (a read-only one and a write one, unless `-SingleToken`), created in the Cloudflare dashboard. They paste them into the script's hidden prompt, never into the chat.

## Give the command

Recommend running it **in their own PowerShell window**, because it prompts for tokens:

```powershell
& '${CLAUDE_PLUGIN_ROOT}/scripts/new-cf-customer.ps1' -Path '<folder>' -AccountId <account-id>
```

If they keep tokens in a secret store, they can pass them instead of pasting: add `-ReadToken (Get-Secret <name>) -WriteToken (Get-Secret <name>)`.

When no prompt is needed (tokens already stored for that profile name, no `-ResetTokens`), they can also run it from the Claude Code prompt:

```text
! pwsh -NoProfile -File "${CLAUDE_PLUGIN_ROOT}/scripts/new-cf-customer.ps1" -Path '<folder>' -AccountId <account-id>
```

With only Windows PowerShell 5.1 (no `pwsh`):

```text
! powershell -NoProfile -ExecutionPolicy Bypass -File "${CLAUDE_PLUGIN_ROOT}/scripts/new-cf-customer.ps1" -Path '<folder>' -AccountId <account-id>
```

In their own Windows PowerShell 5.1 window, if script execution is blocked, run `Set-ExecutionPolicy -Scope Process Bypass` first, or use the `powershell -NoProfile -ExecutionPolicy Bypass -File ...` form there too (without the `!`).

Tell the user that re-running is safe (stored tokens are kept unless `-ResetTokens`), and to start a new Claude session in that folder afterwards so the plugin loads its Cloudflare instructions.

Then stop. Don't run anything to check the result unless the user asks; if they do, use the cf prefix from the session instructions and only read (`wrangler whoami`).
