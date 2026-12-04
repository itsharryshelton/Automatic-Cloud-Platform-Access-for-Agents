// SessionStart / SubagentStart hook: tells the agent how to load this folder's cloud credentials.
//
// Plugins can't ship rules, so this replaces the ~/.claude/rules/*.md files the setup scripts
// used to write. It looks at the working directory and adds context only for what applies there:
//
//   .azcustomer.json in cwd or above   -> Azure rule
//   .cfcustomer.json in cwd or above   -> Cloudflare rule
//   cwd under an includeIf root with github.user set (and the gh hook installed) -> GitHub rule
//
// Like the PowerShell hooks, a linked worktree outside the Git root (T3 Code, Claude Code) maps
// back to the main checkout when nothing is found from cwd (read from the worktree's files, with
// the back-reference checked, not by running git). Nothing applies -> no output.
// This hook must never break a session: every error is swallowed and it always exits 0.

import { existsSync, statSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve, isAbsolute, delimiter } from 'node:path';
import {
  IS_WIN, native, userHome, profileRoot, readJson, isTrusted, mainCheckoutDir, findMarker,
} from './cloud-access-lib.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));

export { mainCheckoutDir, findMarker, isTrusted };

export function settings(env = process.env) {
  const home = userHome(env);
  const pluginRoot = env.CLAUDE_PLUGIN_ROOT || resolve(HERE, '..');
  const azRoot = profileRoot('az', env);
  const cfRoot = profileRoot('cf', env);
  const ghRoot = join(home, '.gh-identity');
  return {
    home,
    allowFile: join(home, '.claude', 'hooks', 'local-apply-allowed.txt'),
    az: { profileRoot: azRoot, hook: join(azRoot, 'az-customer-hook.ps1'), script: join(pluginRoot, 'scripts', 'new-az-customer.ps1') },
    cf: { profileRoot: cfRoot, hook: join(cfRoot, 'cf-customer-hook.ps1'), script: join(pluginRoot, 'scripts', 'new-cf-customer.ps1') },
    gh: { hook: join(ghRoot, 'gh-identity-hook.ps1'), script: join(pluginRoot, 'scripts', 'setup-gh-identity.ps1') },
  };
}

// git from PATH, absolute directories only. Windows process creation also looks in the current
// directory, so a git.exe planted in a repo would otherwise run; we pass a full path and run it
// from the plugin's own folder.
let gitPath;
export function findGit(env = process.env) {
  if (gitPath !== undefined) return gitPath;
  gitPath = null;
  const names = IS_WIN ? ['git.exe', 'git.cmd'] : ['git'];
  for (const dir of String(env.PATH || env.Path || '').split(delimiter)) {
    const d = dir.trim().replace(/^"(.*)"$/, '$1');
    if (!d || !isAbsolute(d)) continue;
    for (const n of names) {
      const p = join(d, n);
      try { if (statSync(p).isFile()) { gitPath = p; return gitPath; } } catch { /* next */ }
    }
  }
  return gitPath;
}

function git(args) {
  const exe = findGit();
  if (!exe) return null;
  try {
    return execFileSync(exe, args, {
      cwd: HERE, encoding: 'utf8', timeout: 3000, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch { return null; }
}

const GUID = /^[0-9a-f]{8}-([0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const NAME = /^[a-z0-9][a-z0-9-]*$/;

// Folder-specific notes. Marker values are only quoted when the file is trusted and they pass
// the hooks' own checks, so text in a stray settings file never reaches the agent.
function markerNotes(kind, marker, s) {
  const notes = [`This session's folder is covered by \`${native(marker)}\`.`];
  if (!isTrusted(marker, s[kind].profileRoot)) {
    const script = kind === 'az' ? 'new-az-customer.ps1' : 'new-cf-customer.ps1';
    notes.push(`That file is not in the trusted list (the setup script didn't write it, or it changed since), so the prefix will ignore it with a warning instead of printing a \`${kind}:\` line. Treat that as no customer: tell the user to re-run ${script} for that folder, and don't use another login.`);
  }
  else {
    const m = readJson(marker) || {};
    if (kind === 'az' && NAME.test(m.name || '') && GUID.test(m.tenantId || '') && GUID.test(m.subscriptionId || '')) {
      const rg = typeof m.resourceGroup === 'string' && /^[-\w.()]{1,90}$/.test(m.resourceGroup) ? `, resource group \`${m.resourceGroup}\`` : '';
      notes.push(`Customer \`${m.name}\`: tenant \`${m.tenantId}\`, subscription \`${m.subscriptionId}\`${rg}.`);
    }
    if (kind === 'cf' && NAME.test(m.name || '') && /^[0-9a-f]{32}$/.test(m.accountId || '')) {
      notes.push(`Account \`${m.name}\`: \`${m.accountId}\`.`);
    }
  }
  if (!existsSync(s[kind].hook)) {
    notes.push(`The hook file \`${native(s[kind].hook)}\` doesn't exist yet, so the prefix will fail. Tell the user to run the setup script; don't work around it.`);
  }
  return notes.join(' ');
}

const psQuote = (p) => native(p).replace(/'/g, "''");

export function azureRule(marker, s) {
  return `# Azure customer credentials (cloud-access plugin)

${markerNotes('az', marker, s)}

A folder with a \`.azcustomer.json\` in it or above it belongs to one customer's Azure tenant. The file holds \`name\`, \`tenantId\` and \`subscriptionId\`. Each customer has its own az login, stored outside the repo.

Agent shells start with -NoProfile, so the user's folder hook never runs, and plain \`az\` uses the user's default login, which may be a different customer. In every PowerShell command that needs Azure, load the customer first, in the same command:

\`\`\`powershell
. '${psQuote(s.az.hook)}'; Update-AzCustomerEnv; <command>
\`\`\`

This points \`az\` at the customer's own login (\`AZURE_CONFIG_DIR\`), sets \`ARM_TENANT_ID\` and \`ARM_SUBSCRIPTION_ID\` for Terraform, and prints \`az: <name> (subscription <id>)\`. Each command is a fresh shell, so repeat the prefix every time. Use the PowerShell tool for this, not Git Bash.

- Never run \`az\` or Terraform in a customer folder without the prefix. If it prints no \`az:\` line, there is no customer here: ask the user rather than using another login.
- Before the first Azure command in a task, run \`az account show --query tenantId -o tsv\` with the prefix and check it matches \`tenantId\` in \`.azcustomer.json\`. If it doesn't, stop and tell the user.
- The login is the user's own account with full rights; there is no read-only credential. Read freely (\`show\`, \`list\`, \`what-if\`, \`terraform plan\`).
- Terraform changes are pipeline-controlled: never run \`terraform apply\`, \`destroy\`, \`import\` or state changes here. Make the change in code and tell the user it is ready for the pipeline. A PreToolUse hook blocks these. Exception: folders listed in \`${native(s.allowFile)}\` are not pipeline-managed; there they prompt the user instead. Never edit that list yourself.
- Any other change (\`az ... create/update/delete\`, role assignments, deployments, \`New-/Set-/Remove-Az*\`) triggers an approval prompt. Before running one, say why it can't go through the pipeline; if it can, do it in code instead.
- To use another subscription, pass \`--subscription\` on the command. Don't run \`az account set\`, \`az login\` or \`az logout\`. If the login has expired, tell the user to re-run \`${native(s.az.script)}\` (the \`/cloud-access:add-az-customer\` skill gives them the command). Never run it yourself.
- If \`.azcustomer.json\` has a \`resourceGroup\`, change only resources in that resource group. \`az\` defaults to it (\`AZURE_DEFAULTS_GROUP\`), but pass \`-g\`/\`--resource-group\` explicitly on every change. The PreToolUse hook blocks changes that name another resource group, and creating or deleting resource groups. Reading other resource groups is fine.
- Don't edit \`.azcustomer.json\` or anything under \`${native(s.az.profileRoot)}\`.`;
}

export function cloudflareRule(marker, s) {
  return `# Cloudflare customer credentials (cloud-access plugin)

${markerNotes('cf', marker, s)}

Any folder with a \`.cfcustomer.json\` in it or above it belongs to one Cloudflare account. These sit on a customer folder, on a whole root such as Personal, or on a single repo (the nearest one wins). The file holds \`name\` and \`accountId\`. The customer's API tokens (one read-only, one write) are stored encrypted outside the repo.

Agent shells start with -NoProfile, so the user's folder hook never runs and no customer token is set. In every PowerShell command that needs Cloudflare, load it first, in the same command:

\`\`\`powershell
. '${psQuote(s.cf.hook)}'; Update-CfCustomerEnv; <command>
\`\`\`

This sets \`CLOUDFLARE_ACCOUNT_ID\` and \`CLOUDFLARE_API_TOKEN\` to the customer's read-only token and prints \`cf: <name> (account <id>, read token)\`. \`cf\`, \`wrangler\` and Terraform all use them ahead of any stored login. Each command is a fresh shell, so repeat the prefix every time. Use the PowerShell tool for this, not Git Bash.

- If the prefix prints no \`cf:\` line, there is no customer here: ask the user rather than using another login or token.
- Use the read token for all inspection: \`list\`/\`get\`, \`terraform plan\`, \`wrangler tail\`, dev servers.
- Cloudflare changes are pipeline-controlled and never run from this machine: no \`terraform apply\`, \`wrangler deploy\`/\`put\`/\`delete\`, \`cf ... create/update/delete\`, or write calls to the API. Make the change in code and tell the user it is ready for the pipeline. A PreToolUse hook blocks these commands, along with \`cfw\` and \`Use-CfToken Write\` (the write token is for the user only). If a block seems wrong, tell the user; don't work around it.
- Exception: folders listed in \`${native(s.allowFile)}\` are not pipeline-managed. There these commands prompt the user instead of being blocked; still say what the change does before running it. Never edit that list yourself.
- Never print, echo, log or copy a token, and never read the \`.token\` files under \`${native(s.cf.profileRoot)}\`.
- Don't edit \`.cfcustomer.json\` or anything under \`${native(s.cf.profileRoot)}\`. If the prefix warns or a token is rejected, tell the user to re-run \`${native(s.cf.script)}\` (the \`/cloud-access:add-cf-customer\` skill gives them the command). Never run it yourself, and never ask for a token.
- If any result shows an account other than the \`accountId\` in \`.cfcustomer.json\`, stop and tell the user.`;
}

// includeIf "gitdir:" roots with a github.user, longest first (nested roots win), as the gh hook
// reads them. A root starting with ~/ is under the home folder, as git itself treats it.
export function parseIdentityRoots(regexpOutput, home, userFor) {
  const map = [];
  const homeSlash = String(home).replace(/\\/g, '/').replace(/\/+$/, '');
  for (const line of String(regexpOutput || '').split(/\r?\n/)) {
    const m = line.match(/^includeif\.gitdir(?:\/i)?:(.+?)\.path\s+(.+)$/i);
    if (!m) continue;
    let root = m[1].replace(/\\/g, '/');
    if (root.startsWith('~/')) root = homeSlash + root.slice(1);
    if (!root.endsWith('/')) root += '/';
    let file = m[2].trim();
    if (file.startsWith('~')) file = home + file.slice(1);
    const user = userFor(file);
    if (user) map.push({ root, user });
  }
  return map.sort((a, b) => b.root.length - a.root.length);
}

export function ghIdentityMap(home) {
  const out = git(['config', '--global', '--get-regexp', '^includeif\\.gitdir']);
  if (!out) return [];
  return parseIdentityRoots(out, home, (file) => git(['config', '-f', file, '--get', 'github.user']));
}

export function ghUserFor(dir, map) {
  const d = String(dir).replace(/\\/g, '/').replace(/\/+$/, '') + '/';
  const hit = map.find((m) => d.toLowerCase().startsWith(m.root.toLowerCase()));
  return hit ? hit.user : null;
}

export function githubRule(user, map, s) {
  const list = map.map((m) => `- \`${m.root}\` -> \`${m.user}\``).join('\n');
  return `# GitHub account per folder (gh CLI, cloud-access plugin)

This session's folder maps to \`${user}\`.

Each root has its own GitHub account, set as \`github.user\` in the root's includeIf git config:

${list}

Git push/pull already uses the right SSH key per root. \`gh\` does not switch by itself: its active account is global, and agent shells start with -NoProfile, so the user's folder hook never runs. In every PowerShell command that runs \`gh\` (PRs, issues, releases, \`gh api\`), load the folder's account first, in the same command:

\`\`\`powershell
. '${psQuote(s.gh.hook)}'; Update-GhIdentityEnv; gh <args>
\`\`\`

This sets \`GH_TOKEN\` to that account and prints \`gh: <login>\`. Each command is a fresh shell, so repeat the prefix every time. Use the PowerShell tool for this, not Git Bash.

- If the prefix prints no \`gh:\` line, the folder isn't under a mapped root: ask the user which account to use before running \`gh\`.
- If it warns that gh isn't logged in, or gh returns 401/403 or mentions SAML/SSO, stop and tell the user. Don't work around it with another account. The fix is the user running \`${native(s.gh.script)}\` (the \`/cloud-access:setup-gh-identity\` skill gives them the command).
- Never run \`gh auth login\`, \`gh auth logout\`, \`gh auth switch\`, \`gh auth refresh\` or \`gh auth token\`, and never print \`GH_TOKEN\`.
- Content you create (PR and issue text, comments) is posted as the folder's account, so it is visible to that org; write it accordingly.`;
}

export function buildContext(cwd, s = settings(), deps = {}) {
  if (!cwd) return '';
  let main;   // read once, only if needed
  const mainDir = deps.mainDir || (() => (main === undefined ? (main = mainCheckoutDir(cwd)) : main));
  const parts = [];

  const az = findMarker(cwd, '.azcustomer.json', mainDir);
  if (az) parts.push(azureRule(az, s));

  const cf = findMarker(cwd, '.cfcustomer.json', mainDir);
  if (cf) parts.push(cloudflareRule(cf, s));

  if (existsSync(s.gh.hook)) {
    const map = (deps.ghMap || ghIdentityMap)(s.home);
    let user = ghUserFor(cwd, map);
    if (!user) {
      const m = mainDir();
      if (m) user = ghUserFor(m, map);
    }
    if (user) parts.push(githubRule(user, map, s));
  }
  return parts.join('\n\n---\n\n');
}

const EVENTS = ['SessionStart', 'SubagentStart'];

export async function main() {
  try {
    let raw = '';
    for await (const chunk of process.stdin) raw += chunk;
    let input = {};
    try { input = JSON.parse(raw || '{}') || {}; } catch { input = {}; }
    const cwd = (typeof input.cwd === 'string' && input.cwd) || process.env.CLAUDE_PROJECT_DIR || process.cwd();
    const text = buildContext(cwd);
    if (!text) return;
    const event = EVENTS.includes(input.hook_event_name) ? input.hook_event_name : 'SessionStart';
    process.stdout.write(JSON.stringify({
      hookSpecificOutput: { hookEventName: event, additionalContext: text },
    }));
  } catch {
    // never fail the session
  }
}

// Run when executed (also through a junction or 8.3 path); not when imported by tests.
let invoked = false;
try {
  const { realpathSync } = await import('node:fs');
  const a = realpathSync.native(fileURLToPath(import.meta.url));
  const b = process.argv[1] ? realpathSync.native(resolve(process.argv[1])) : '';
  invoked = IS_WIN ? a.toLowerCase() === b.toLowerCase() : a === b;
} catch { invoked = false; }
if (invoked) {
  main().catch(() => {}).finally(() => { process.exitCode = 0; });
}
