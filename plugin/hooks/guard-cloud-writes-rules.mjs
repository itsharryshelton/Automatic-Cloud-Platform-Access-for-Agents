// Rules for the cloud-access PreToolUse guard (guard-cloud-writes.mjs is the entry point).
//
// Cloud changes (Terraform, Cloudflare) are pipeline-controlled: agents don't apply them from
// this machine. Login/credential switching is the user's job. Other Azure changes need the
// user's approval.
//
//   deny  -> blocked outright, the model is told why
//   ask   -> the user gets an approval prompt
//   allow -> runs without a prompt (only allow-listed folders in allow mode)
//
// Every rule is checked and the strictest result wins, so chaining an allowed command with a
// blocked one doesn't get the blocked one through:
//   deny > ask (guard self-protection first) > allow
//
// Exception: folders listed in %USERPROFILE%\.claude\hooks\local-apply-allowed.txt are ones the
// user runs locally (not pipeline-managed). There, the LOCAL rules below become ask instead of
// deny, or allow for entries prefixed "allow:". Nothing else relaxes. The list lives outside the
// plugin folder because the plugin cache is replaced on every update.
//
// Pattern matching on command text is a guardrail, not a sandbox: a command hidden inside a
// script file or built at runtime won't be seen. The session context the plugin loads covers intent.

import { existsSync, realpathSync, readFileSync } from 'node:fs';
import { dirname, join, resolve, basename } from 'node:path';
import { userHome, profileRoot, findTrustedMarker, readJson, IS_WIN } from './cloud-access-lib.mjs';

// Fixed location (no environment override, so nothing can point the guard at another list).
export function allowListPath() {
  return join(userHome(), '.claude', 'hooks', 'local-apply-allowed.txt');
}

const SEG = String.raw`[^\n;|&]*?`;   // stay within one command segment
const LOCAL = true;                    // rule relaxes in allow-listed folders
const AZ = 'az';                       // Azure change: subject to a folder's resourceGroup limit
const CFASK = 'cf';                    // Cloudflare "ask" rule: silent in allow-mode folders

// Where a program name sits at the start of a command (also after &, |, ;, (, call wrappers).
const CMDPOS = String.raw`(?:^|[;&|({\r\n]\s*|\b(?:Start-Process|saps|start|iex|Invoke-Expression|Invoke-Command|exec|nohup|sudo|npx|bunx|xargs)\s+(?:-\S+\s+)*|\bcmd(?:\.exe)?\s+/[ck]\s+)`;
const CLAUDE = String.raw`${CMDPOS}['"]?(?:[^\s'"]*[\\/])?claude(?:-code)?(?:\.exe|\.cmd|\.ps1)?['"]?(?=\s)`;

const DENY = [
  // Terraform / OpenTofu / Terragrunt / Pulumi: state changes only via pipeline.
  [new RegExp(String.raw`\b(terraform|tofu|terragrunt)(\.exe)?\b${SEG}\s(apply|destroy|import|taint|untaint|force-unlock)\b`, 'i'),
    'Terraform apply/destroy/import/taint/force-unlock is pipeline-only. Prepare the change in code and let the pipeline apply it. terraform plan is fine.', LOCAL],
  [new RegExp(String.raw`\b(terraform|tofu|terragrunt)(\.exe)?\b${SEG}\sstate\s+(rm|mv|push|replace-provider)\b`, 'i'),
    'Terraform state changes are pipeline-only.', LOCAL],
  [new RegExp(String.raw`\bpulumi\b${SEG}\s(up|destroy|import|refresh)\b`, 'i'),
    'Pulumi changes are pipeline-only.', LOCAL],

  // Cloudflare write token / write helpers.
  [/(^|[\s;|&({])cfw(\s|$)/i, 'cfw (Cloudflare write token) is not for agents: Cloudflare changes are pipeline-only.', LOCAL],
  [/\bUse-CfToken\b[^\n;|&]*\bWrite\b/i, 'The Cloudflare write token is not for agents: Cloudflare changes are pipeline-only.', LOCAL],
  [/\bGet-CfCustomerToken\b/i, 'Reading Cloudflare tokens directly is not allowed. Use the hook prefix (Update-CfCustomerEnv) for the read token.'],
  [/cloudflare-profiles[\\/][^'"\s]*\.token\b/i, 'Cloudflare token files must not be read.'],

  // Wrangler changes (local-only --local operations are fine).
  [new RegExp(String.raw`\bwrangler\b(?!${SEG}--local\b)${SEG}\s(deploy|publish|delete|rollback|put|create|bulk|upload|apply)\b`, 'i'),
    'wrangler changes to Cloudflare are pipeline-only (deploy/put/delete/create/...). Local dev (wrangler dev, --local) is fine.', LOCAL],
  [/\bwrangler\b[^\n;|&]*\s(login|logout)\b/i, 'wrangler login/logout is the user\'s job.'],

  // cf CLI changes and auth.
  [/(^|[\s;|&({])cf(\.ps1|\.cmd)?\s+auth\s+(login|logout|create|delete|activate|deactivate)\b/i,
    'cf auth changes are the user\'s job.'],
  [new RegExp(String.raw`(^|[\s;|&({])cf(\.ps1|\.cmd)?\s+(?!(cli|docs|schema|auth)\b)${SEG}\b(create|update|delete|edit|put|patch|purge|deploy|import|upload|replace|enable|disable|rollback|bulk)\b(?!${SEG}--dry-run\b)`, 'i'),
    'Cloudflare changes via cf are pipeline-only. Read commands (list/get) are fine.', LOCAL],

  // Raw Cloudflare API writes.
  [/api\.cloudflare\.com[^\n]*(-X\s*|--request\s+|-Method\s+)['"]?(POST|PUT|PATCH|DELETE)\b|(-X\s*|--request\s+|-Method\s+)['"]?(POST|PUT|PATCH|DELETE)\b[^\n]*api\.cloudflare\.com/i,
    'Write calls to the Cloudflare API are pipeline-only.', LOCAL],

  // Credential / identity switching is the user's job (never relaxed).
  [/\baz(\.cmd)?\s+(login|logout)\b/i, 'az login/logout is the user\'s job: re-run new-az-customer.ps1.'],
  [/\baz(\.cmd)?\s+account\s+(set|clear)\b/i, 'Don\'t change the az default subscription: pass --subscription on the command instead.'],
  [/\b(Connect|Disconnect)-AzAccount\b/i, 'Az PowerShell sign-in changes are the user\'s job.'],
  [/\bgh(\.exe)?\s+auth\s+(login|logout|switch|refresh|token|setup-git)\b/i, 'gh auth changes are the user\'s job; use the gh-identity prefix.'],
];

// --- Read-only commands --------------------------------------------------------------------
// A single read-only command (optionally piped through filters) can't change the guard, so the
// self-protection asks skip it: `cat ~/.claude/settings.json` is fine, `cat x > ...` is not.

const RO_NAMES = String.raw`cat|type|more|less|head|tail|wc|stat|file|Get-Content|gc|rg|grep|findstr|Select-String|sls|ls|dir|Get-ChildItem|gci|Get-Item|gi|Test-Path|Get-FileHash|Resolve-Path`;
const RO_GIT = String.raw`git\s+(?:--no-pager\s+)?(?:diff|log|show|status|grep|blame|ls-files)`;
const RO_CMD = new RegExp(String.raw`^\s*(?:(?:${RO_NAMES})|${RO_GIT})(?=\s|$)|^\s*node\s+--check\s+[^\s-]\S*\s*$`, 'i');
const RO_FILTER = /^\s*(?:Select-String|sls|Select-Object|select|Where-Object|where|Sort-Object|Measure-Object|measure|Format-Table|ft|Format-List|fl|Out-String|ConvertFrom-Json|ConvertTo-Json|grep|rg|findstr|head|tail|wc|less|more|jq|cat)(?=\s|$)/i;

export function isReadOnlyCommand(command) {
  const c = String(command || '').trim();
  // No chaining, background/call operator, redirection, subexpressions or script blocks.
  if (!c || /[\r\n;`&>(){}]|\$\(|--output\b|--pre\b|-OutFile\b/i.test(c)) return false;
  const parts = c.split('|');
  return RO_CMD.test(parts[0]) && parts.slice(1).every((p) => RO_FILTER.test(p));
}

// --- Setup scripts -------------------------------------------------------------------------
// They sign in and take tokens, so only the user runs them (with ! or in their own terminal,
// which the guard doesn't see). Any segment that names one and isn't a plain read or git
// command counts as running it: & 'x', . x, .\x, pwsh -File / -Command, Start-Process, iex,
// cmd /c, quoted paths with spaces.

const SETUP_NAME = /(?:new-az-customer|new-cf-customer|setup-gh-identity)\.ps1(?![\w.])/i;
const SAFE_SEGMENT = new RegExp(String.raw`^\s*(?:(?:${RO_NAMES})|git\s+(?:--no-pager\s+)?(?:diff|log|show|status|grep|blame|ls-files|add|mv|rm|restore|checkout|stash|commit)|node\s+--check)(?=\s|$)`, 'i');

export function runsSetupScript(command) {
  if (!SETUP_NAME.test(command)) return false;
  return String(command).split(/\r?\n|;|&&|\|\||\|/).some((seg) =>
    SETUP_NAME.test(seg) && !(SAFE_SEGMENT.test(seg) && !/[&>(){}`]|\$\(/.test(seg)));
}

// --- Guard self-protection (always ask) ----------------------------------------------------

const GUARD_FILES = String.raw`local-apply-allowed\.txt|guard-cloud-writes[\w.-]*\.mjs|cloud-access-lib\.mjs|allowed-markers\.txt`;

const GUARD_COMMAND = [
  new RegExp(String.raw`${GUARD_FILES}|\bdisableAllHooks\b|\benabledPlugins\b|[\\/]hooks[\\/]+hooks\.json\b`, 'i'),
  // Claude settings, also relative (.claude\settings.local.json)
  /(?:^|[\s'"\\/=:(])\.claude[\\/]+settings(\.local)?\.json/i,
  // ~/.claude/plugins: cache, marketplaces, installed_plugins.json, known_marketplaces.json
  /(?:^|[\s'"\\/=:(])\.claude[\\/]+plugins(?:[\\/.]|\b)|\binstalled_plugins\.json\b|\bknown_marketplaces\.json\b/i,
  // claude plugin disable / uninstall / remove / rm / update, marketplace remove / rm / update,
  // and the /plugin forms passed to claude -p. Only with claude at command position, so a
  // commit message that mentions them doesn't count.
  new RegExp(String.raw`${CLAUDE}[^\n;|&]*?\bplugins?\s+(?:-\S+\s+)*(?:rm|remove|uninstall|disable|update)\b`, 'i'),
  new RegExp(String.raw`${CLAUDE}[^\n;|&]*?\bplugins?\s+(?:-\S+\s+)*marketplace\s+(?:-\S+\s+)*(?:remove|rm|update)\b`, 'i'),
  new RegExp(String.raw`${CLAUDE}[^\n;|&]*?['"\s]\/plugins?\s+(?:disable|uninstall|remove|rm|update|marketplace\s+(?:remove|rm|update))\b`, 'i'),
];

const MENTIONS_CLAUDE_DIR = /(?:^|[\s'"\\/=:(~])\.claude(?:[\\/'"\s;|&)]|$)/i;
const DELETE_PLUGINS = /\b(?:Remove-Item|ri|rm|rmdir|rd|del|erase|Move-Item|mi|mv|move|Rename-Item|rni|ren|rename)\b[^\n;|&]*\bplugins\b/i;
const MAKE_LINK = /\b(?:New-Item|ni)\b[^\n;|&]*-(?:ItemType|Type|it)\s+['"]?(?:Junction|SymbolicLink|HardLink)\b|\bmklink\b|\bln\s+-\w*s/i;

function guardAsk(command, cwd) {
  if (isReadOnlyCommand(command)) return null;
  if (GUARD_COMMAND.some((re) => re.test(command))) {
    return 'This touches the cloud-write guard or its configuration (allow-list, guard files, Claude settings, trusted-file lists, or the installed plugins).';
  }
  const claudeHere = MENTIONS_CLAUDE_DIR.test(command) || /[\\/]\.claude(?:[\\/]|$)/i.test(String(cwd || ''));
  if (claudeHere && DELETE_PLUGINS.test(command)) {
    return 'This removes or moves files under the Claude plugins folder, where the cloud-write guard is installed.';
  }
  if (MAKE_LINK.test(command) && MENTIONS_CLAUDE_DIR.test(command)) {
    return 'This creates a link to a .claude folder, which could be used to edit the guard\'s configuration under another path.';
  }
  return null;
}

// --- Azure / Cloudflare asks ----------------------------------------------------------------

const ASK = [
  [/\baz(\.cmd)?\s+(?!account\b)[^\n;|&]*?\s(create|delete|update|set|add|remove|start|stop|restart|deallocate|assign|purge|import|invoke|run-command|reset|regenerate|rotate|move|upgrade|scale|swap|enable|disable|apply|deploy|renew|revoke|grant|restore|failover)\b/i,
    'This az command changes Azure resources: confirm it should run from here rather than through the pipeline.', AZ],
  [/\baz(\.cmd)?\s+rest\b[^\n;|&]*--method\s+['"]?(put|post|patch|delete)\b/i,
    'This az rest call writes to Azure.', AZ],
  // (?!CustomerEnv) skips the az-customer hook's own Update-/Reset-AzCustomerEnv.
  [/\b(New|Set|Remove|Update|Start|Stop|Restart|Add|Register|Unregister|Enable|Disable|Grant|Revoke|Restore|Move|Reset|Invoke|Import|Publish)-Az(?!CustomerEnv\b)[A-Z]\w*/,
    'This Az PowerShell command changes Azure resources.', AZ],
  [/management\.azure\.com[^\n]*(-X\s*|--request\s+|-Method\s+)['"]?(PUT|POST|PATCH|DELETE)\b|(-X\s*|--request\s+|-Method\s+)['"]?(PUT|POST|PATCH|DELETE)\b[^\n]*management\.azure\.com/i,
    'This is a write call to the Azure management API.', AZ],
  [new RegExp(String.raw`\bwrangler\b${SEG}\sd1\s+execute\b(?!${SEG}--local\b)`, 'i'),
    'wrangler d1 execute against the remote database can change data.', CFASK],
];

// Nearest trusted .azcustomer.json for cwd (a linked worktree maps to its main checkout), parsed.
export function findAzMarker(cwd) {
  const m = findTrustedMarker(cwd, '.azcustomer.json', profileRoot('az'));
  return m ? readJson(m) : null;
}

// Resource groups a command names: -g / --resource-group / -ResourceGroupName, and /resourceGroups/<x> in ids, scopes and URLs.
export function resourceGroupRefs(command) {
  const refs = new Set();
  for (const m of command.matchAll(/(?:^|\s)(?:-g|--resource-group|-ResourceGroupName)(?:\s+|=|:)['"]?([^\s'"]+)/gi)) refs.add(m[1].toLowerCase());
  for (const m of command.matchAll(/\/resourceGroups\/([^\/\s'"?]+)/gi)) refs.add(m[1].toLowerCase());
  return [...refs];
}

const RG_LIFECYCLE = /\baz(\.cmd)?\s+group\s+(create|delete|update)\b|\b(New|Remove|Set|Update)-AzResourceGroup\b/i;

function azScoped(command, why, rg, mode = null) {
  if (RG_LIFECYCLE.test(command)) {
    return { decision: 'deny', why: `This folder is limited to resource group ${rg}: creating, changing or deleting resource groups isn't allowed here. Ask the user to run it if it's needed.` };
  }
  const refs = resourceGroupRefs(command);
  const other = refs.filter((r) => r !== rg.toLowerCase());
  if (other.length) {
    return { decision: 'deny', why: `This folder is limited to resource group ${rg}, but the command targets ${other.join(', ')}. Ask the user to run it if it's needed.` };
  }
  if (!refs.length) {
    return { decision: 'ask', why: `${why} This folder is limited to resource group ${rg}, but the command doesn't name a resource group - check it only touches ${rg}.` };
  }
  if (mode === 'allow') return { decision: 'allow', why: `Allowed: change in ${rg}, folder is allow-listed for local changes.` };
  return { decision: 'ask', why: `${why} (resource group ${rg})` };
}

// --- Allow-list ------------------------------------------------------------------------------

const norm = (p) => String(p || '').replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();

// Folders (and everything under them) where local Terraform/Cloudflare changes may run.
// A missing or unreadable file is an empty list.
export function loadAllowList(file = allowListPath()) {
  try {
    return readFileSyncUtf8(file).split(/\r?\n/)
      .map((l) => l.replace(/#.*$/, '').trim())
      .filter(Boolean)
      .map((l) => {
        const m = l.match(/^(allow|ask)\s*:\s*(.+)$/i);
        return m ? { path: norm(m[2].trim()), mode: m[1].toLowerCase() } : { path: norm(l), mode: 'ask' };
      });
  } catch { return []; }
}

function readFileSyncUtf8(file) { return readFileSync(file, 'utf8').replace(/^\uFEFF/, ''); }

export function localApplyMode(cwd, allow = loadAllowList()) {
  const c = norm(cwd);
  if (!c) return null;
  let best = null;
  for (const e of allow) {
    const entry = typeof e === 'string' ? { path: norm(e), mode: 'ask' } : { ...e, path: norm(e.path) };
    if ((c === entry.path || c.startsWith(entry.path + '/')) && (!best || entry.path.length > best.path.length)) best = entry;
  }
  return best ? best.mode : null;
}

export function isLocalApplyFolder(cwd, allow = loadAllowList()) {
  return localApplyMode(cwd, allow) !== null;
}

// --- Decisions -------------------------------------------------------------------------------

const RANK = { deny: 3, ask: 2, allow: 1 };
const ALLOWED = 'Allowed: folder is allow-listed for local changes (allow mode).';

export function decide(command, cwd = '', allow = undefined, markerFor = findAzMarker) {
  if (!command) return null;
  const mode = localApplyMode(cwd, allow);   // null | 'ask' | 'allow'
  const hits = [];                           // { decision, why, prio }: higher prio wins a tie
  const add = (decision, why, prio) => hits.push({ decision, why, prio });

  for (const [re, why, local] of DENY) {
    if (!re.test(command)) continue;
    if (!local) add('deny', `${why} If this really must run locally, ask the user to run it.`, 50);
    else if (mode === 'allow') add('allow', ALLOWED, 10);
    else if (mode === 'ask') add('ask', `${why} This folder is in local-apply-allowed.txt, so it can run locally with your approval.`, 20);
    else add('deny', `${why} If this really must run locally, ask the user to run it.`, 45);
  }

  if (runsSetupScript(command)) {
    add('deny', 'The cloud-access setup scripts sign in and handle tokens, so only the user runs them. Give the user the command to run with ! or in their own terminal (the /cloud-access:add-az-customer, add-cf-customer and setup-gh-identity skills build it).', 50);
  }

  const guard = guardAsk(command, cwd);
  if (guard) add('ask', guard, 40);

  let rg;   // looked up once, only when an Azure rule matches
  for (const [re, why, tag] of ASK) {
    if (!re.test(command)) continue;
    if (tag === AZ) {
      if (rg === undefined) { const m = markerFor(cwd); rg = typeof m?.resourceGroup === 'string' && m.resourceGroup ? m.resourceGroup : null; }
      if (rg) {
        const r = azScoped(command, why, rg, mode);
        add(r.decision, r.why, r.decision === 'deny' ? 48 : r.decision === 'ask' ? 30 : 10);
        continue;
      }
      if (mode === 'allow') { add('allow', ALLOWED, 10); continue; }
    }
    if (tag === CFASK && mode === 'allow') { add('allow', ALLOWED, 10); continue; }
    add('ask', why, 30);
  }

  if (!hits.length) return null;
  hits.sort((a, b) => RANK[b.decision] - RANK[a.decision] || b.prio - a.prio);
  return { decision: hits[0].decision, why: hits[0].why };
}

// --- File edits ------------------------------------------------------------------------------

const PROTECTED_FILE = [
  new RegExp(String.raw`(?:^|/)(?:${GUARD_FILES})$`, 'i'),
  /(?:^|\/)\.claude\/+settings(\.local)?\.json$/i,
  /(?:^|\/)\.(az|cf)customer\.json$/i,
  /(?:^|\/)\.claude\/+plugins(?:\/|$)/i,        // plugin cache, marketplaces, installed/known lists
  /\/hooks\/+hooks\.json$/i,                   // a plugin's hook registrations
];

// The path Windows will really write: no \\?\ prefix, no :stream / ::$DATA, no trailing dots or
// spaces on names, . and .. collapsed, junctions / 8.3 names resolved on the existing part.
export function normalizeEditPath(p) {
  let s = String(p || '').replace(/^[\\/]{2}[?.][\\/]/, '');
  const parts = s.split(/[\\/]+/).map((seg, i) => {
    if (i === 0 && /^[A-Za-z]:$/.test(seg)) return seg;
    const colon = seg.indexOf(':');
    if (colon > 0 && !(i === 0 && colon === 1)) seg = seg.slice(0, colon);
    if (IS_WIN) seg = seg.replace(/[. ]+$/, '') || seg;   // '.' and '..' stay
    return seg;
  });
  let r = resolve(parts.join('/') || '.');
  const rest = [];
  let dir = r;
  for (let i = 0; i < 64 && !existsSync(dir); i++) {
    const parent = dirname(dir);
    if (parent === dir) break;
    rest.unshift(basename(dir));
    dir = parent;
  }
  try { dir = realpathSync.native(dir); } catch { /* keep */ }
  return join(dir, ...rest);
}

export function decideFileEdit(filePath) {
  const raw = String(filePath || '').replace(/\\/g, '/');
  let normal = raw;
  try { normal = normalizeEditPath(filePath).replace(/\\/g, '/'); } catch { /* raw only */ }
  const allowFile = allowListPath().replace(/\\/g, '/').toLowerCase();
  const hit = [raw, normal].some((p) => PROTECTED_FILE.some((re) => re.test(p)) || p.toLowerCase() === allowFile);
  return hit
    ? { decision: 'ask', why: 'This edits the cloud-write guard or its configuration (allow-list, guard files, Claude settings, customer settings, trusted-file lists, or the installed plugins).' }
    : null;
}

// --- Hook input ------------------------------------------------------------------------------

const FILE_TOOLS = ['Write', 'Edit', 'MultiEdit', 'NotebookEdit'];
const SHELL_TOOLS = ['Bash', 'PowerShell', 'Monitor'];
const UNREADABLE = 'The guard couldn\'t read this tool call, so it was blocked (it fails closed). Try again; if it keeps happening, tell the user.';

// Raw hook stdin -> { decision, why } or null. Anything it can't make sense of is denied.
export function evaluate(raw) {
  let input;
  try { input = JSON.parse(raw); } catch { return { decision: 'deny', why: UNREADABLE }; }
  if (!input || typeof input !== 'object') return { decision: 'deny', why: UNREADABLE };
  const tool = input.tool_name;
  const ti = input.tool_input;
  if (typeof tool !== 'string' || !ti || typeof ti !== 'object') return { decision: 'deny', why: UNREADABLE };
  const cwd = typeof input.cwd === 'string' ? input.cwd : '';

  if (FILE_TOOLS.includes(tool)) {
    const p = ti.file_path ?? ti.notebook_path;
    if (typeof p !== 'string' || !p) return { decision: 'deny', why: UNREADABLE };
    return decideFileEdit(p);
  }
  if (SHELL_TOOLS.includes(tool)) {
    if (tool === 'Monitor' && ti.command === undefined && ti.ws) return null;   // WebSocket monitor: no command
    if (typeof ti.command !== 'string') return { decision: 'deny', why: UNREADABLE };
    return decide(ti.command, cwd);
  }
  return null;
}
