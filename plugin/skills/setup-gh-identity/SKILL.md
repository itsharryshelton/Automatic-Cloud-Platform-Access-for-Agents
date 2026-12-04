---
name: setup-gh-identity
description: Build the command that maps a root folder (Work, Personal, ...) to a GitHub account for the gh CLI (setup-gh-identity.ps1), for the user to run themselves.
argument-hint: "[root] [github-login] [-Org org]"
disable-model-invocation: true
---

# Map a root folder to a GitHub account

The user wants `gh` in every repo under a root folder to act as one GitHub account. Your job is to build the exact command. **The user runs it, not you.**

Arguments given: $ARGUMENTS

## Hard rules

- Never run the script, `gh auth login`, `gh auth switch`, `gh auth token` or any other `gh auth` command yourself. The script may open a browser sign-in; the guard denies agents running it.
- Never ask for, accept or repeat a token or password.
- Don't edit the user's git config files yourself.

## Gather

The script needs an `includeIf "gitdir:..."` entry for the root in the global git config already. You may check which roots exist with a read-only command:

```powershell
git config --global --get-regexp '^includeif\.gitdir'
```

If the root has no entry, stop and point the user at the README section "Per-folder git identity and SSH key", which sets one up.

Ask only for what's missing, in one message:

| Parameter | Notes |
| --- | --- |
| `-Root` | Root folder name as it appears in the includeIf path (`Work`, `Personal`), or the full root path |
| `-User` | GitHub login. Enterprise managed users keep their `_shortcode` suffix |
| `-Org` (optional) | An org the account must reach; the script checks it, catching SSO problems |
| `-NoLogin` (optional) | Record the mapping without starting a sign-in |

With no `-Root`/`-User`, the script only shows the status of every root and refreshes its hook.

## Give the command

If gh isn't signed in to that account yet, the script starts a browser sign-in that waits for the user to press Enter, so recommend their own PowerShell window:

```powershell
& '${CLAUDE_PLUGIN_ROOT}/scripts/setup-gh-identity.ps1' -Root <root> -User <login>
```

If the account is already signed in to gh (or for status only), they can run it from the Claude Code prompt instead:

```text
! pwsh -NoProfile -File "${CLAUDE_PLUGIN_ROOT}/scripts/setup-gh-identity.ps1" -Root <root> -User <login>
```

With only Windows PowerShell 5.1 (no `pwsh`), use `powershell -NoProfile -ExecutionPolicy Bypass -File` in place of `pwsh -NoProfile -File`, in either form:

```text
! powershell -NoProfile -ExecutionPolicy Bypass -File "${CLAUDE_PLUGIN_ROOT}/scripts/setup-gh-identity.ps1" -Root <root> -User <login>
```

Tell the user:

- Sign in **as that account** in the browser. If the browser is already signed in to GitHub as someone else, open the link in a private window.
- The script puts the previously active gh account back afterwards.
- Start a new Claude session afterwards so the plugin loads the updated root-to-account list.

Then stop.
