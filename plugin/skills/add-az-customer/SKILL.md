---
name: add-az-customer
description: Build the command that gives a customer folder its own Azure CLI login (new-az-customer.ps1), for the user to run themselves.
argument-hint: "[folder] [tenant-id] [subscription-id] [-ResourceGroup rg] [-Name name] [-DeviceCode]"
disable-model-invocation: true
---

# Add an Azure customer

The user wants a folder (a customer folder under the Work root, or one repo) tied to one Azure tenant and subscription. Your job is to build the exact command. **The user runs it, not you.**

Arguments given: $ARGUMENTS

## Hard rules

- Never run the script, `az login`, or any other sign-in yourself, with any tool. The script opens a browser sign-in for the user. The guard denies agents running it.
- Never ask for, accept or repeat passwords, tokens or secrets. The script needs none from you.
- Don't create or edit `.azcustomer.json` yourself; the script writes it and records it as trusted.

## Gather

Ask only for what's missing, in one message:

| Parameter | Notes |
| --- | --- |
| `-Path` | Folder relative to the Work root (default `D:\Git\Work`, or `$env:AZ_WORK_ROOT`), e.g. `Contoso` or `Contoso\landing-zones`, or an absolute path. If the user says "this folder", use the session's working directory as an absolute path |
| `-TenantId` | GUID |
| `-SubscriptionId` | GUID. Must belong to that tenant (the script checks) |
| `-Name` (optional) | Profile name, lower-case letters, digits, hyphens. Defaults to the folder name. Reuse the same name to share one login across folders |
| `-ResourceGroup` (optional) | Limits agent changes in this folder to one resource group |
| `-DeviceCode` (optional) | Device-code sign-in, for no browser on this machine |
| `-Relogin` (optional) | Force a fresh sign-in (expired or wrong login) |
| `-Force` (optional) | Replace a folder's existing settings with different values |

Check GUIDs look like `00000000-0000-0000-0000-000000000000` and the name matches `^[a-z0-9][a-z0-9-]*$`. If you're unsure of a value, ask; don't guess.

## Give the command

Show it in a code block, single-quoting each value, with the real values filled in:

```text
! pwsh -NoProfile -File "${CLAUDE_PLUGIN_ROOT}/scripts/new-az-customer.ps1" -Path '<folder>' -TenantId <tenant-guid> -SubscriptionId <subscription-guid>
```

If they only have Windows PowerShell 5.1 (no `pwsh`), give this form instead:

```text
! powershell -NoProfile -ExecutionPolicy Bypass -File "${CLAUDE_PLUGIN_ROOT}/scripts/new-az-customer.ps1" -Path '<folder>' -TenantId <tenant-guid> -SubscriptionId <subscription-guid>
```

Tell the user:

- Type it at the Claude Code prompt (the leading `!` runs it as their own shell command), or paste it without the `!` into their own PowerShell window. A browser opens for the Azure sign-in; sign in to that tenant.
- If `!` can't wait for the sign-in, or with `-DeviceCode`, use their own PowerShell window.
- Re-running is safe: an identical folder setting is kept and a valid login is reused.
- Afterwards, start a new Claude session in that folder so the plugin loads its Azure instructions.

Then stop. Don't run anything to check the result unless the user asks; if they do, use the az prefix from the session instructions and only read (`az account show`).
