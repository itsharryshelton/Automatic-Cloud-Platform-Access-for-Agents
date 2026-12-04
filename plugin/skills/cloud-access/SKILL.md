---
name: cloud-access
description: Reference for per-folder cloud credentials (cloud-access plugin). Use when running az, Terraform, wrangler, cf or gh in a folder with a .azcustomer.json or .cfcustomer.json, when a credential prefix prints no az:/cf:/gh: line or a warning, when a login has expired, a Cloudflare token is rejected, gh returns 401/403 or mentions SAML/SSO, or when a tool call is denied or prompted by [guard-cloud-writes].
---

# Cloud access: prefixes, status lines and troubleshooting

At session start the plugin adds instructions for the folder the session opened in. This page covers the same ground for any folder, plus what to do when something goes wrong. The full write-up is the README at https://github.com/itsharryshelton/Automatic-Cloud-Platform-Access-for-Agents.

## The prefixes

Agent shells start with `-NoProfile`, so the user's folder hooks never run. Load credentials in the **same PowerShell command** as the tool that needs them, every time (use the PowerShell tool, not Git Bash):

```powershell
. "$HOME\.azure-profiles\az-customer-hook.ps1"; Update-AzCustomerEnv; az group list -o table
. "$HOME\.cloudflare-profiles\cf-customer-hook.ps1"; Update-CfCustomerEnv; wrangler whoami
. "$HOME\.gh-identity\gh-identity-hook.ps1"; Update-GhIdentityEnv; gh pr list
```

`AZ_PROFILE_ROOT` and `CF_PROFILE_ROOT` move the first two folders if the user set them.

Which customer applies is decided by the session's working directory: the nearest `.azcustomer.json` / `.cfcustomer.json` at or above it, and for `gh` the includeIf root it sits under. A linked worktree outside the Git root maps back to its main checkout.

## Status lines

| Line | Meaning |
| --- | --- |
| `az: <name> (subscription <id>[, resource group <rg>])` | Azure login for that customer is loaded |
| `cf: <name> (account <id>, read token)` | Cloudflare account and **read** token loaded |
| `gh: <login>` | `GH_TOKEN` set for that GitHub account |
| no line at all | No customer / mapped root here. Ask the user which account to use; don't fall back to another login |
| `az-customer: ignoring <file>: not created by ...` (or `cf-customer:`) | The settings file isn't trusted: someone else wrote it or it was edited. Tell the user to re-run the setup script for that folder |

Before the first Azure command in a task, check `az account show --query tenantId -o tsv` (with the prefix) matches `tenantId` in `.azcustomer.json`. If any Cloudflare result shows another account ID, stop and tell the user.

## Troubleshooting

Never fix these yourself with another login, `az login`, `gh auth ...`, `wrangler login`, or by reading token files. Tell the user what happened and which command fixes it. The setup scripts are the user's to run; the guard blocks agents running them.

| Symptom | Tell the user |
| --- | --- |
| az: `AADSTS...`, "token expired", "run az login" | Login expired: re-run the Azure setup (`/cloud-access:add-az-customer` gives the command; `-Relogin` forces a fresh sign-in) |
| az works but the tenant ID doesn't match | Stop. The folder's settings or login point at the wrong tenant |
| `cf-customer: no read token stored` or Cloudflare `9109` / `10000` / "Invalid API Token" | Token missing, expired or rotated: re-run `/cloud-access:add-cf-customer` with `-ResetTokens`. Never ask the user to paste a token into the chat |
| `gh-identity: gh isn't logged in as <user>` | Run `/cloud-access:setup-gh-identity` for that root |
| gh 401 / 403, "SAML", "SSO", "Resource protected by organization SAML enforcement" | The account needs SSO authorisation for that org (GitHub > Settings > Applications / SSH keys > Configure SSO). Stop; don't retry with another account |
| `Update-...Env` not recognised / hook file not found | The setup script hasn't been run on this machine yet |

## Guard decisions

Prompts and denials from the plugin's PreToolUse hook start with `[guard-cloud-writes]`. Any other prompt comes from Claude Code's own permission mode.

- **Denied** (Terraform/Pulumi apply, destroy, import, state changes; wrangler deploy/put/delete; cf create/update/delete; Cloudflare API writes; `cfw`, `Use-CfToken Write`): pipeline-only. Make the change in code and tell the user it's ready for the pipeline. Don't retry a variation of the command.
- **Denied, never relaxed**: logins and account switching (`az login`, `az account set`, `gh auth ...`, `wrangler login`), reading Cloudflare tokens, running the setup scripts, Azure changes outside the folder's resource group.
- **Ask**: Azure changes (say why it can't go through the pipeline first), remote `wrangler d1 execute`, and anything that could change the guard itself: the allow-list, the guard files, Claude `settings.json`, `.azcustomer.json` / `.cfcustomer.json`, the scripts' `allowed-markers.txt`, `~/.claude/plugins/`, plugin `hooks.json`, links to a `.claude` folder, and `claude plugin disable|uninstall|remove|update` / `marketplace remove|update`. Plain reads of those files (`cat`, `Get-Content`, `git diff` with no redirection or chaining) don't ask. Never try to switch the guard off.
- One command is judged as a whole: chaining an allowed command with a blocked one gets the stricter answer.
- **Denied, can't read the call**: the guard fails closed. Retry once; if it repeats, tell the user.

### Allow-list modes

The user's folder list is `%USERPROFILE%\.claude\hooks\local-apply-allowed.txt`. It matches the **session's** working directory and everything under it; the most specific entry wins. Don't `cd` into a listed folder to get a command through: if a change belongs in another folder, tell the user.

- Plain path (**ask mode**): the denied Terraform/Cloudflare changes become approval prompts. Still say what the change does before running it.
- `allow: <path>` (**allow mode**): those changes run without a prompt, and so do `az` changes inside the folder's resource group.

Logins, token reads, other resource groups and the guard's own files never relax. Never edit the list yourself; if a folder should be on it, tell the user.
