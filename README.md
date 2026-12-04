# Automatic Cloud Platform Access for Agents

Per-folder cloud logins for Azure (`az`), Cloudflare (`cf`, `wrangler`) and the GitHub CLI (`gh`) on Windows.

`cd` into a customer folder and the right credentials switch in automatically; leave it and they switch back. AI agents (Claude Code, T3 Code) get the same credentials through a one-line prefix, and a guard hook stops them making cloud changes that should go through a pipeline.

For Claude Code it ships as a plugin, `cloud-access`: the guard, the agent instructions and the setup scripts in one install.

> [!WARNING]
> This is just a way I found that works for multiple customer access across repos/folders; I am not claiming this to be the best way or the most secure way, the secrets are encrypted when used properly. Use your own judgement :)
>
> This is designed for Windows without needing WSL methods; and designed when a sandbox per repo/customer isn't possible (e.g. running on own machine/single box).

## Contents

| File | Purpose |
| --- | --- |
| [.claude-plugin/marketplace.json](.claude-plugin/marketplace.json) | Marketplace listing for the `cloud-access` plugin |
| [plugin/](plugin/) | The `cloud-access` Claude Code plugin |
| [plugin/scripts/new-az-customer.ps1](plugin/scripts/new-az-customer.ps1) | Azure login per customer folder |
| [plugin/scripts/new-cf-customer.ps1](plugin/scripts/new-cf-customer.ps1) | Cloudflare account ID and API tokens per folder |
| [plugin/scripts/setup-gh-identity.ps1](plugin/scripts/setup-gh-identity.ps1) | GitHub account per root folder |
| [plugin/hooks/guard-cloud-writes.mjs](plugin/hooks/guard-cloud-writes.mjs) | Claude Code hook that blocks or prompts on cloud changes (entry point) |
| [plugin/hooks/guard-cloud-writes-rules.mjs](plugin/hooks/guard-cloud-writes-rules.mjs) | The guard's rules |
| [plugin/hooks/session-context.mjs](plugin/hooks/session-context.mjs) | Claude Code hook that tells agents how to load the folder's credentials |
| [plugin/hooks/cloud-access-lib.mjs](plugin/hooks/cloud-access-lib.mjs) | Shared by both hooks: settings files, trusted-file lists, worktrees |
| [plugin/hooks/hooks.json](plugin/hooks/hooks.json) | Registers the hooks |
| [plugin/skills/](plugin/skills/) | `cloud-access` reference skill, plus `add-az-customer`, `add-cf-customer` and `setup-gh-identity` |
| [plugin/examples/local-apply-allowed.txt](plugin/examples/local-apply-allowed.txt) | Sample list of folders where the guard relaxes |
| [plugin/examples/rules/](plugin/examples/rules/) | Sample agent rules, as the scripts generate them without the plugin |

## Requirements

- Windows, PowerShell 7 or Windows PowerShell 5.1
- `git`, plus whichever of `az`, `gh`, `cf` / `wrangler` you use
- Node.js (for the Claude Code hooks)
- Claude Code 2.1.295 or later for the guard to fail closed (`onFailure`)

## Install

In Claude Code:

```text
/plugin marketplace add itsharryshelton/Automatic-Cloud-Platform-Access-for-Agents
/plugin install cloud-access@automatic-cloud-platform-access
```

On Claude Code 2.1.275 or later, one line does both: `/plugin install cloud-access --marketplace itsharryshelton/Automatic-Cloud-Platform-Access-for-Agents`.

Or from a terminal:

```powershell
claude plugin marketplace add itsharryshelton/Automatic-Cloud-Platform-Access-for-Agents
claude plugin install cloud-access@automatic-cloud-platform-access
```

Start a new session afterwards. The plugin gives you:

- **The guard** (section 5), registered for you.
- **Agent instructions at session start**, and for each subagent. When the session's folder has a customer, Claude is told the prefix to use, with your real paths. Nothing is added in folders without one.
- **Skills:** `/cloud-access:add-az-customer`, `/cloud-access:add-cf-customer` and `/cloud-access:setup-gh-identity` build the setup command for you to run (Claude never runs it, and never sees your tokens). `cloud-access` is a reference Claude loads itself when something goes wrong.
- **The scripts**, in the plugin folder. The skills point at them, or clone this repo and run them from `plugin\scripts\`.

You still run the scripts once per customer (sections 1-3); the plugin doesn't sign in to anything.

Install it at **user** scope (the default) so the guard covers every folder. A project or local install only protects that one project.

### Why it isn't in Anthropic's plugin directory

Anthropic's plugin directory only accepts hooks and scripts from Verified organizations. This plugin is mostly hooks (the guard and the session instructions) and scripts (the hook code and the setup scripts), so with those removed there would be nothing left to enforce anything. It's only available from this repo's own marketplace, using the commands above.

Installing from a GitHub marketplace means you're trusting this repo's code to run on your machine, so read the hooks in [plugin/hooks/](plugin/hooks/) before you install, as you would any script.

### Moving from a manual install

If you copied the guard into `%USERPROFILE%\.claude\hooks\` and registered it in `settings.json` before:

1. Remove the `guard-cloud-writes.mjs` entry from `PreToolUse` in `%USERPROFILE%\.claude\settings.json`, so the guard doesn't run twice. You can delete the old `guard-cloud-writes.mjs` too.
2. Leave `local-apply-allowed.txt` where it is. The plugin reads the folder list from the same place.
3. Delete the generated rules in `%USERPROFILE%\.claude\rules\` (`azure-customer-credentials.md`, `cloudflare-customer-credentials.md`, `github-identity.md`). The plugin loads the same instructions itself. Re-running a script with the plugin installed at user scope no longer writes them, and tells you if an old one is still there. A project or local install only covers that project, so the scripts still write the rules then.

### Updating

The plugin has no fixed version, so each commit to this repo is a new version. To pick them up, either:

- turn on auto-update for the `automatic-cloud-platform-access` marketplace in `/plugin` > **Marketplaces**, or
- update by hand, then restart Claude Code:

  ```powershell
  claude plugin marketplace update automatic-cloud-platform-access
  claude plugin update cloud-access@automatic-cloud-platform-access
  ```

Updating replaces the plugin folder. Your folder list, customer settings, logins and tokens live outside it and are kept.

Because users install the guard straight from this GitHub repo, anyone (or any agent) who can push to it decides what guard everyone gets on their next update. If you fork it, protect the main branch (required reviews, no force-push) and keep push access tight.

## Folder layout

The scripts assume your repos live under one Git root, split into roots such as `Work` and `Personal`, with customers as folders under `Work`:

```text
D:\Git\
  Work\
    Contoso\          <- .azcustomer.json / .cfcustomer.json here covers every repo below
      app-repo\
      infra-repo\     <- or put one here to override for a single repo
    Fabrikam\
  Personal\           <- a .cfcustomer.json here covers all personal repos
```

The defaults are `D:\Git` and `D:\Git\Work`. Override them per run with `-GitRoot` / `-WorkRoot`, or set them once:

```powershell
$env:CF_GIT_ROOT  = 'C:\src'
$env:AZ_WORK_ROOT = 'C:\src\Work'
```

All three scripts are safe to re-run. Re-running refreshes the hook and agent rule, keeps existing logins and tokens, and refuses to overwrite a folder's settings with different values unless you pass `-Force`.

The examples run the scripts from a clone of this repo. With the plugin installed you don't need the clone: run `/cloud-access:add-az-customer` (or `add-cf-customer`, `setup-gh-identity`) in Claude Code and it gives you the full command, pointing at the plugin's copy of the script.

After the first run, restart open terminals (including VS Code's) and start new Claude sessions so the hooks and rules load.

## 1. Azure

[new-az-customer.ps1](plugin/scripts/new-az-customer.ps1) does the following:

- writes `<folder>\.azcustomer.json` (name, tenant, subscription, optional resource group)
- gives the customer its own az login in `%USERPROFILE%\.azure-profiles\<name>\`
- opens a browser sign-in for that tenant, or reuses the login if it is still valid
- checks the subscription really belongs to that tenant

`-Path` is relative to the Work root.

```powershell
# Set up a customer
.\plugin\scripts\new-az-customer.ps1 -Path Contoso `
    -TenantId 00000000-0000-0000-0000-000000000000 `
    -SubscriptionId 11111111-1111-1111-1111-111111111111

# One repo pinned to a different subscription, sharing the customer's login
.\plugin\scripts\new-az-customer.ps1 -Path 'Contoso\landing-zones' -Name contoso `
    -TenantId <tenant-guid> -SubscriptionId <other-subscription-guid>

# Limit agent changes to one resource group
.\plugin\scripts\new-az-customer.ps1 -Path 'Fabrikam\web-poc' -Name fabrikam-poc `
    -TenantId <tenant-guid> -SubscriptionId <subscription-guid> -ResourceGroup rg-web-poc

# Sign in with a device code (no browser on this machine)
.\plugin\scripts\new-az-customer.ps1 -Path Northwind -TenantId <guid> -SubscriptionId <guid> -DeviceCode

# Login expired: re-run the same command, or force a fresh sign-in
.\plugin\scripts\new-az-customer.ps1 -Path Contoso -TenantId <guid> -SubscriptionId <guid> -Relogin
```

With `-ResourceGroup`, the script lists your role assignments after login. If your rights go beyond that resource group (for example Owner on the subscription), only the agent guard enforces the limit, not Azure. A service principal scoped to the resource group would make it a hard limit.

| Switch | Effect |
| --- | --- |
| `-Name <name>` | Profile name (default: folder name, lower case, hyphens) |
| `-ResourceGroup <rg>` | Default `az` to this group and limit agent changes to it |
| `-DeviceCode` | Sign in with a device code instead of a browser |
| `-Relogin` | Force a fresh sign-in |
| `-SkipLogin` | Write the settings now, sign in later |
| `-Force` | Replace a folder's existing settings |
| `-NoProfileInstall` | Don't add the hook to your PowerShell profile |
| `-NoAgentRule` | Don't write the Claude rule |
| `-AgentRule` | Write the Claude rule even when the plugin is installed (it is skipped by default then) |

Inside a customer folder:

```powershell
cd D:\Git\Work\Contoso
# az: contoso (subscription 1111...)
az account show --query name -o tsv
terraform plan      # uses ARM_TENANT_ID / ARM_SUBSCRIPTION_ID
```

## 2. Cloudflare

[new-cf-customer.ps1](plugin/scripts/new-cf-customer.ps1) does the following:

- writes `<folder>\.cfcustomer.json` (name and account ID, no secrets)
- stores a read and a write API token in `%USERPROFILE%\.cloudflare-profiles\<name>\`, encrypted with Windows DPAPI (only your Windows user on this PC can decrypt them)
- checks each token is active and can see the account before saving anything

`-Path` is relative to the Git root, so include `Work\` or `Personal\`.

```powershell
# Set up an account (prompts for the read token, then the write token; input is hidden)
.\plugin\scripts\new-cf-customer.ps1 -Path 'Work\Contoso' -AccountId 0123456789abcdef0123456789abcdef

# Cover every personal repo with one account
.\plugin\scripts\new-cf-customer.ps1 -Path Personal -AccountId <32-hex>

# Pass tokens from a secret store instead of pasting them
.\plugin\scripts\new-cf-customer.ps1 -Path 'Work\Contoso' -AccountId <32-hex> `
    -ReadToken (Get-Secret contoso-cf-read) -WriteToken (Get-Secret contoso-cf-write)

# One token for both read and write (proofs of concept, API token limits)
.\plugin\scripts\new-cf-customer.ps1 -Path 'Work\Fabrikam\web-poc' -Name fabrikam-poc `
    -AccountId <32-hex> -SingleToken

# Another folder on the same account: reuses the stored token, no prompt
.\plugin\scripts\new-cf-customer.ps1 -Path 'Work\Fabrikam\web-poc-nfr' -Name fabrikam-poc `
    -AccountId <same 32-hex> -SingleToken

# Rotate tokens
.\plugin\scripts\new-cf-customer.ps1 -Path 'Work\Contoso' -AccountId <32-hex> -ResetTokens
```

Where the settings file goes:

- **On a customer folder:** covers every repo under it.
- **On a whole root:** for example `-Path Personal` covers every personal repo.
- **On one repo:** overrides the folder above it (nearest wins). It is added to that repo's `.git\info\exclude` so it is never committed.

| Switch | Effect |
| --- | --- |
| `-Name <name>` | Profile name (default: folder name) |
| `-SingleToken` | One token used as both read and write (no read-only protection) |
| `-ResetTokens` | Replace stored tokens |
| `-SkipAccountCheck` | Token must be active, but skip proving it can see the account (for narrowly scoped tokens; double-check the account ID) |
| `-SkipVerify` | Don't call the Cloudflare API at all |
| `-Force`, `-NoProfileInstall`, `-NoAgentRule`, `-AgentRule` | As for Azure |

Inside a Cloudflare folder, in your own terminal, `cf`, `wrangler` and Terraform use `CLOUDFLARE_ACCOUNT_ID` and the read token by default:

```powershell
cd D:\Git\Work\Contoso\app-repo
# cf: contoso (account 0123..., read token)
wrangler whoami
wrangler tail

cfw wrangler deploy     # run one command with the write token
Use-CfToken Write       # stay on the write token until you leave the folder
Use-CfToken Read        # back to read
```

The prompt shows `[cf:WRITE]` in red while the write token is active.

## 3. GitHub

Two parts, both keyed on the root folder a repo sits in:

- **Git** (clone, push, pull) uses an SSH key and author per root, through `includeIf` in your global git config.
- **`gh`** (PRs, issues, releases, `gh api`) can't use SSH, and its active account is global. [setup-gh-identity.ps1](plugin/scripts/setup-gh-identity.ps1) sets `GH_TOKEN` per root so `gh` acts as the right account.

`setup-gh-identity.ps1` needs an `includeIf` entry per root, because it stores the GitHub login as `github.user` in that root's config file. The SSH key and author in the same file are optional, but without them git pushes as whichever key SSH offers first, which may be a different account from `gh`.

### Per-folder git identity and SSH key (optional)

```text
~\.gitconfig                  only includeIf rules, one per root
  |-- D:/Git/Work/*      -> D:\Git\.gitconfig-work      -> ~/.ssh/id_ed25519_work
  '-- D:/Git/Personal/*  -> D:\Git\.gitconfig-personal  -> ~/.ssh/id_ed25519_personal
```

Skip any step you already have. Replace `<name>` with the root's label (for example `work`) and `<email>` with that account's email.

1. Generate a key for the root, and set a passphrase when prompted:

   ```powershell
   ssh-keygen -t ed25519 -C "<email>" -f "$HOME\.ssh\id_ed25519_<name>"
   ```

   This writes the private key `id_ed25519_<name>` (never share or commit it) and the public key `id_ed25519_<name>.pub`.

2. Copy the public key:

   ```powershell
   Get-Content "$HOME\.ssh\id_ed25519_<name>.pub" | Set-Clipboard
   ```

3. Sign in to GitHub as **that account**, go to Settings > SSH and GPG keys > New SSH key, choose **Authentication Key**, paste and save. If the organisation uses SAML SSO, click **Configure SSO** next to the key and authorise it.

4. Test the key on its own:

   ```powershell
   ssh -i "$HOME\.ssh\id_ed25519_<name>" -o IdentitiesOnly=yes -T git@github.com
   # Hi <github-username>! You've successfully authenticated, ...
   ```

5. Create the root's config file, for example `D:\Git\.gitconfig-<name>`:

   ```ini
   [user]
       name = Your Name
       email = <email>
   [core]
       sshCommand = ssh -i ~/.ssh/id_ed25519_<name> -o IdentitiesOnly=yes
   ```

   Don't add `[github]` yourself; `setup-gh-identity.ps1` writes `github.user` here.

6. Add the rule to the **end** of `~\.gitconfig` (not the file from step 5):

   ```ini
   [includeIf "gitdir/i:D:/Git/<Name>/"]
       path = D:/Git/.gitconfig-<name>
   ```

   Use forward slashes and keep the trailing `/` (this folder and everything under it). `/i` makes the match case-insensitive.

7. Check it inside a repo under that root. Rules only apply inside a git repo, so these return nothing in a bare folder:

   ```powershell
   git config user.email                        # <email>
   git config --show-origin core.sshCommand     # the <name> key, from .gitconfig-<name>
   git ls-remote origin                         # reaches GitHub as the right account
   ```

If pushes go to the wrong account, or you see "Permission denied" or "Repository not found":

- Check `sshCommand` has `-o IdentitiesOnly=yes`. Without it, SSH may offer another key first and GitHub signs you in as that account.
- Check the remote is SSH (`git@github.com:...`), not HTTPS. HTTPS remotes ignore the SSH key. Switch with `git remote set-url origin git@github.com:<org>/<repo>.git`.
- A clone can use the wrong key, because the folder rule matches a repo that doesn't exist yet. Force the key for the clone; after that the rule takes over:

  ```powershell
  git -c core.sshCommand="ssh -i ~/.ssh/id_ed25519_<name> -o IdentitiesOnly=yes" clone git@github.com:<org>/<repo>.git
  ```

If you don't want per-folder SSH keys, the config file can hold just `[user]`, or nothing at all; the `includeIf` entry is all `setup-gh-identity.ps1` needs.

### `gh` account per root

Map each root to an account. This opens a browser sign-in if `gh` doesn't have that account yet:

```powershell
.\plugin\scripts\setup-gh-identity.ps1 -Root Work     -User jdoe-work
.\plugin\scripts\setup-gh-identity.ps1 -Root Personal -User octocat

# Enterprise managed user, and check it can reach the org (catches SSO problems)
.\plugin\scripts\setup-gh-identity.ps1 -Root Client -User jdoe_acme -Org acme-corp

# Status of every root, and refresh the hook and rule
.\plugin\scripts\setup-gh-identity.ps1
```

Sign in **as that account** in the browser. If the browser is already signed in to GitHub as someone else, open the link in a private window. Afterwards the script restores your previous active `gh` account.

The folder decides the account, not the repo's remote. A work repo cloned under `Personal` acts as your personal account.

## 4. Agents

Agent shells start with `-NoProfile`, so the folder hooks never run there. Agents are told to load credentials with a prefix in the same PowerShell command:

```powershell
. "$HOME\.azure-profiles\az-customer-hook.ps1"; Update-AzCustomerEnv; az group list -o table
. "$HOME\.cloudflare-profiles\cf-customer-hook.ps1"; Update-CfCustomerEnv; wrangler whoami
. "$HOME\.gh-identity\gh-identity-hook.ps1"; Update-GhIdentityEnv; gh pr list
```

Each prints a line (`az:` / `cf:` / `gh:`) naming the customer or account. No line means no customer there, and the agent should ask you. Worktrees outside the Git root (T3, Claude) map back to the repo they came from.

How they are told depends on whether the plugin is installed:

- **With the plugin**, a hook ([session-context.mjs](plugin/hooks/session-context.mjs)) checks the session's folder when a session starts, resumes, clears, compacts or forks, and again for each subagent (`SubagentStart`), since subagents don't see the session's start-up context. If it finds a `.azcustomer.json` or `.cfcustomer.json` at or above it, or the folder sits under a root mapped for `gh`, it adds the matching instructions, with your real paths and the customer's IDs. Otherwise it adds nothing. It also flags a settings file the scripts didn't write, so the agent knows the prefix will ignore it.
- **Without the plugin**, the scripts write the same instructions as rules to `%USERPROFILE%\.claude\rules\`, which Claude loads in every session. [plugin/examples/rules/](plugin/examples/rules/) has samples. With the plugin installed at user scope the scripts skip this, unless you pass `-AgentRule`. A project or local install doesn't count, because the rules apply everywhere.

The plugin only looks at the folder the session started in. If an agent moves to another customer's folder mid-session, the `cloud-access` skill tells it what to do.

T3 Code's Claude threads load the plugin (or the rules) and the guard. Its Codex, OpenCode and Cursor agents do not.

## 5. The guard

Cloud changes are meant to go through pipelines (Well in my opinion :D). [guard-cloud-writes.mjs](plugin/hooks/guard-cloud-writes.mjs) is a Claude Code `PreToolUse` hook that checks every shell command (`Bash`, `PowerShell`, and `Monitor` scripts) and file edit (`Write`, `Edit`, `NotebookEdit`) an agent makes.

It only checks agent tool calls. Commands you type in Claude Code with `!`, or in your own terminal, run as normal. That's why the setup skills hand you a `!` command instead of running the script themselves.

It also only checks tools that run commands or write files. Claude's own `Read` and `Grep` tools aren't checked, so "always blocked" reads below are about shell commands.

### Install

The plugin registers it for you (see [Install](#install)), fail-closed, in [plugin/hooks/hooks.json](plugin/hooks/hooks.json). Nothing to copy.

Fail-closed only covers the guard breaking, not the plugin being off: if the plugin is disabled or uninstalled, the guard goes with it, with no warning. The guard asks before any agent command or edit that would do that (see Rules), but you can still do it yourself in `/plugin`. Check `/plugin` shows `cloud-access` as enabled if prompts you expect stop appearing.

#### Without the plugin

Copy the guard's three files and the sample folder list to `%USERPROFILE%\.claude\hooks\`:

```powershell
New-Item -ItemType Directory -Force "$HOME\.claude\hooks" | Out-Null
Copy-Item .\plugin\hooks\guard-cloud-writes*.mjs, .\plugin\hooks\cloud-access-lib.mjs "$HOME\.claude\hooks\"
if (-not (Test-Path "$HOME\.claude\hooks\local-apply-allowed.txt")) {
    Copy-Item .\plugin\examples\local-apply-allowed.txt "$HOME\.claude\hooks\"
}
```

Then register it in `%USERPROFILE%\.claude\settings.json`. Don't do this as well as installing the plugin, or the guard runs twice:

```json
{
  "hooks": {
    "PreToolUse": [
      {
        "matcher": "Bash|PowerShell|Monitor|Write|Edit|NotebookEdit",
        "hooks": [
          {
            "type": "command",
            "command": "node \"C:/Users/<you>/.claude/hooks/guard-cloud-writes.mjs\"",
            "timeout": 10,
            "onFailure": "block"
          }
        ]
      }
    ]
  }
}
```

### Test

Pipe a fake tool call in, from a clone of this repo (or use the copy in `%USERPROFILE%\.claude\hooks\` for a manual install):

```powershell
'{"tool_name":"Bash","tool_input":{"command":"terraform apply"},"cwd":"D:\\Git\\Work\\Contoso"}' |
    node .\plugin\hooks\guard-cloud-writes.mjs
# {"hookSpecificOutput":{..."permissionDecision":"deny",...}}

'{"tool_name":"Bash","tool_input":{"command":"claude plugin disable cloud-access"},"cwd":"D:\\Git"}' |
    node .\plugin\hooks\guard-cloud-writes.mjs
# {"hookSpecificOutput":{..."permissionDecision":"ask",...}}
```

To try the folder list without touching your real one, run the test with `$env:USERPROFILE` pointing at a scratch folder that holds `.claude\hooks\local-apply-allowed.txt`. The session hook can be tested the same way:

```powershell
'{"hook_event_name":"SessionStart","source":"startup","cwd":"D:\\Git\\Work\\Contoso"}' |
    node .\plugin\hooks\session-context.mjs
# {"hookSpecificOutput":{"hookEventName":"SessionStart","additionalContext":"# Azure customer credentials ..."}}
```

Inside Claude Code, `/plugin` should list `cloud-access` as enabled.

### Rules

By default (folder not in the list):

| Decision | Commands |
| --- | --- |
| Block | `terraform` / `tofu` / `terragrunt` apply, destroy, import, taint, state changes |
| Block | `pulumi up` / `destroy` |
| Block | `cfw`, `Use-CfToken Write` |
| Block | `wrangler deploy` / `put` / `delete` / `create` / `secret` / `versions deploy` (except `--local`) |
| Block | `cf ... create` / `update` / `delete` / `purge` / `deploy` |
| Block | POST / PUT / PATCH / DELETE calls to `api.cloudflare.com` |
| Ask | `az` changes (create, delete, update, start/stop, assign, run-command, deployment and so on) |
| Ask | Az PowerShell `New-` / `Set-` / `Remove-Az*`, `az rest` writes, management API writes |
| Ask | `wrangler d1 execute` against the remote database |
| Allow | Reads: list, show, get, what-if, `terraform plan` / `validate`, `wrangler dev` / `tail`, `gh pr create`, `gh api` |

Always blocked, whatever the list says:

- `az login` / `logout`, `az account set`, `Connect-AzAccount`
- `gh auth login` / `logout` / `switch` / `refresh` / `token`
- `cf auth login` / `logout`, `wrangler login` / `logout`
- shell commands reading Cloudflare token files, or `Get-CfCustomerToken`
- running the setup scripts (`new-az-customer.ps1`, `new-cf-customer.ps1`, `setup-gh-identity.ps1`) in any form: `& 'path'`, `. path`, `.\path`, `pwsh -File` / `-Command`, `Start-Process`, `Invoke-Expression`, `cmd /c`. They sign in and take tokens, so you run them. Reading them, `git` commands on them and editing them are fine

Always ask, whatever the list says. This stops an agent unlocking itself:

- agent edits to the folder list, the guard's files, Claude `settings.json` / `settings.local.json` (absolute or relative paths), `.azcustomer.json`, `.cfcustomer.json`, or the scripts' `allowed-markers.txt`; commands mentioning `disableAllHooks` or `enabledPlugins`
- anything touching `%USERPROFILE%\.claude\plugins\` (the plugin cache, marketplaces, `installed_plugins.json`, `known_marketplaces.json`), deleting or moving a `plugins` folder next to `.claude`, and edits to any plugin's `hooks/hooks.json`
- creating a junction or symbolic link that mentions a `.claude` folder
- `claude plugin disable` / `uninstall` / `remove` / `rm` / `update` and `claude plugin marketplace remove` / `rm` / `update` (also as `/plugin ...` passed to `claude -p`)

File edits are matched on the path Windows really writes, so `settings.json::$DATA`, `x\..\settings.json`, trailing dots, `\\?\` prefixes, 8.3 short names and junctions don't get round it.

A single read-only command (`cat`, `Get-Content`, `rg`, `ls`, `git diff` / `log` / `show` / `status`, `node --check` and the like), with no redirection, no chaining and only read-only pipes, doesn't ask: reading `settings.json` is fine, `cat x > .claude\settings.json` asks.

Each command is judged as a whole and the strictest rule wins. In an allow-listed folder, `terraform apply; gh auth token` is still blocked, because of the second half.

Input the guard can't read (malformed or missing tool input) is denied, not let through.

When the folder has a `resourceGroup` in `.azcustomer.json`:

- **Block:** `az` / Az PowerShell changes naming any other resource group
- **Block:** creating, changing or deleting resource groups
- **Ask:** changes that name no resource group (check they only touch the right one)
- Reading other resource groups is fine.

The guard uses the nearest `.azcustomer.json` the scripts wrote (it checks the same trusted-file list as the PowerShell hooks), skipping any it didn't write, so a settings file dropped into a repo can't lift the customer's limit. A linked worktree outside the Git root uses its main checkout's settings.

### The folder list

The list lives at `%USERPROFILE%\.claude\hooks\local-apply-allowed.txt`, for the plugin and a manual install alike. It stays outside the plugin because the plugin's folder is replaced on every update. No file means an empty list. The path is fixed on purpose: there is no setting or environment variable to move it, so an agent can't point the guard at a list of its own.

It takes one folder per line, and everything under it counts. Lines starting `#` are comments. [plugin/examples/local-apply-allowed.txt](plugin/examples/local-apply-allowed.txt) is a starting point.

```text
D:\Git\Personal\SomeRepo
allow: D:\Git\Work\Fabrikam\web-poc
```

- **Ask mode** (plain path): the blocked Terraform and Cloudflare changes become approval prompts.
- **Allow mode** (`allow:` prefix): those changes run with no prompt, and so do `az` changes inside the folder's resource group. `az` changes naming no resource group still ask.

Logins, token reads, other resource groups and the guard's own files never relax. The most specific listed folder wins. Add folders yourself; agent edits always prompt.

The match uses the agent session's working directory, so open the session in the listed folder or below it. A session started in a parent folder or a T3 worktree won't match.

That cuts both ways: a session opened in a listed folder stays relaxed even if the agent then `cd`s somewhere else within a command, because the guard only sees where the session is, not where a command runs. Keep the list to folders where that's acceptable.

### If the guard breaks

With `"onFailure": "block"` it fails closed: if Node is missing or the script errors, agent tool calls are blocked. The guard also denies by itself when it can't read a tool call or its rules fail to load, and it always runs, whatever path it's started by (junctions, short names). Disable the plugin in `/plugin` (or, for a manual install, remove it in `/hooks`), or fix the script. Claude Code versions before 2.1.295 don't know `onFailure`, and there a broken guard lets tool calls through.

The session hook never blocks anything: if it fails, the session just starts without the instructions.

Guard prompts start with `[guard-cloud-writes]`. Any other approval prompt comes from Claude Code's own permission mode.

## Where things live

| Path | Contents |
| --- | --- |
| `<folder>\.azcustomer.json` | Azure customer settings (no secrets) |
| `<folder>\.cfcustomer.json` | Cloudflare account settings (no secrets) |
| `%USERPROFILE%\.azure-profiles\` | Per-customer az logins, az hook, trusted-folder list |
| `%USERPROFILE%\.cloudflare-profiles\` | DPAPI-encrypted tokens, cf hook, trusted-folder list |
| `%USERPROFILE%\.gh-identity\` | gh hook (tokens stay in gh's own keyring) |
| `<git root>\.gitconfig-<root>` | SSH key, author and `github.user` per root |
| `Documents\PowerShell\profile.ps1` | Loads the three hooks (also `WindowsPowerShell\`) |
| `%USERPROFILE%\.claude\plugins\` | The installed plugin (managed by Claude Code) |
| `%USERPROFILE%\.claude\hooks\local-apply-allowed.txt` | Folders where the guard relaxes |
| `%USERPROFILE%\.claude\rules\` | Generated agent rules (only without the plugin) |

The hooks only trust settings files the scripts wrote (path plus SHA-256 list), so a `.azcustomer.json` or `.cfcustomer.json` committed in someone else's repo is ignored with a warning. If you edit one by hand, re-run the script for that folder to trust it again.

## Security notes

- **Azure logins are your own interactive account with its full rights.** There is no read-only Azure credential; the guard and agent rules are what limit an agent. If you want to limit further, I'd suggest go with an App Reg method instead.
- **Cloudflare folders using `-SingleToken` have no read-only protection.** The guard is the only thing stopping an agent writing there.
- **The guard matches command text.** A change hidden in a script file or built at runtime can get past it. Treat it as a safety net, not a security boundary.
- **The guard is part of the plugin.** Disabling or uninstalling the plugin turns it off. Agents get a prompt before they can do that; you don't.
- **Tokens are DPAPI-encrypted per Windows user.** Anything running as you on the same PC (including agents) can decrypt them; the guard blocks the obvious ways, but it is not a sandbox.
- **SSH private keys stay in `%USERPROFILE%\.ssh\`.** Only upload the `.pub` file, use a passphrase on every key, and delete a lost or leaked key in GitHub straight away.
- **Keep profile folders inside your user profile.** The scripts warn if they are elsewhere, because those folders hold refresh tokens.

## License

[Apache License 2.0](LICENSE)
