// Shared helpers for the cloud-access hooks: home and profile folders, customer settings files
// (.azcustomer.json / .cfcustomer.json), the scripts' trusted-file lists, and linked worktrees.
// No child processes: everything is read from disk, so a planted git.exe in a repo can't run.

import { readFileSync, existsSync, statSync, realpathSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join, resolve, basename, sep } from 'node:path';
import { homedir } from 'node:os';

export const IS_WIN = process.platform === 'win32';

export function userHome(env = process.env) {
  return env.USERPROFILE || env.HOME || homedir();
}

// Profile folders the setup scripts use (AZ_PROFILE_ROOT / CF_PROFILE_ROOT move them, as in the scripts).
export function profileRoot(kind, env = process.env) {
  if (kind === 'az') return env.AZ_PROFILE_ROOT || join(userHome(env), '.azure-profiles');
  return env.CF_PROFILE_ROOT || join(userHome(env), '.cloudflare-profiles');
}

// Native-looking path for text and comparisons.
export const native = (p) => (IS_WIN ? String(p).replace(/\//g, '\\') : String(p));

// Comparable form of a path: real path when it exists, case-folded on Windows.
export function pathKey(p) {
  let r = resolve(String(p));
  try { r = realpathSync.native(r); } catch { /* keep resolved */ }
  r = native(r).replace(/[\\/]+$/, '');
  return IS_WIN ? r.toLowerCase() : r;
}

export const samePath = (a, b) => pathKey(a) === pathKey(b);

export function isUnder(dir, root) {
  const d = pathKey(dir) + sep;
  const r = pathKey(root) + sep;
  return d.startsWith(r);
}

export function readJson(file) {
  try { return JSON.parse(readFileSync(file, 'utf8').replace(/^﻿/, '')); } catch { return null; }
}

// Main checkout folder for a linked worktree that lives outside it, or null. Mirrors the
// PowerShell hooks' Get-GitMainCheckoutDir, but reads the files instead of running git:
//   <worktree>/.git              "gitdir: <main>/.git/worktrees/<name>"
//   <that dir>/commondir         "../.."  -> <main>/.git
//   <that dir>/gitdir            "<worktree>/.git"   (checked, so a stray .git file can't
//                                                      claim to belong to someone else's repo)
export function mainCheckoutDir(dir) {
  try {
    let d = resolve(String(dir));
    for (let i = 0; i < 64; i++) {
      const dotgit = join(d, '.git');
      let st = null;
      try { st = statSync(dotgit); } catch { st = null; }
      if (st) {
        if (!st.isFile()) return null;   // a normal checkout, not a linked worktree
        const m = readFileSync(dotgit, 'utf8').match(/^gitdir:\s*(.+?)\s*$/m);
        if (!m) return null;
        const adminDir = resolve(d, m[1]);
        const back = readFileSync(join(adminDir, 'gitdir'), 'utf8').trim();
        if (!samePath(resolve(adminDir, back), dotgit)) return null;
        const common = resolve(adminDir, readFileSync(join(adminDir, 'commondir'), 'utf8').trim());
        if (!samePath(dirname(adminDir), join(common, 'worktrees'))) return null;
        if (basename(common).toLowerCase() !== '.git') return null;
        const main = dirname(common);
        if (isUnder(dir, main)) return null;   // inside the main checkout: nothing to map
        return main;
      }
      const parent = dirname(d);
      if (parent === d) break;
      d = parent;
    }
  } catch { /* not a worktree we can read */ }
  return null;
}

// Every settings file named `name` from dir upwards, nearest first.
export function markersUp(dir, name) {
  const found = [];
  let d = resolve(String(dir));
  for (let i = 0; i < 64; i++) {
    const candidate = join(d, name);
    if (existsSync(candidate)) found.push(candidate);
    const parent = dirname(d);
    if (parent === d) break;
    d = parent;
  }
  return found;
}

// True when a setup script wrote this file: "<SHA256>\t<path>" in <profile root>\allowed-markers.txt.
export function isTrusted(marker, root) {
  try {
    const list = readFileSync(join(root, 'allowed-markers.txt'), 'utf8').replace(/^﻿/, '');
    const hash = createHash('sha256').update(readFileSync(marker)).digest('hex').toUpperCase();
    const want = `${hash}\t${native(marker)}`.toLowerCase();
    return list.split(/\r?\n/).some((l) => l.trim().toLowerCase() === want);
  } catch { return false; }
}

// Nearest settings file, trusted or not (what the PowerShell hook evaluates), from dir, else
// from the main checkout of a linked worktree.
export function findMarker(dir, name, mainDir = () => mainCheckoutDir(dir)) {
  const near = markersUp(dir, name)[0];
  if (near) return near;
  const main = mainDir();
  return main ? (markersUp(main, name)[0] || null) : null;
}

// Nearest trusted settings file, skipping untrusted ones (so a file dropped into a repo can't
// hide the customer's limits above it), from dir, else from the main checkout.
export function findTrustedMarker(dir, name, root, mainDir = () => mainCheckoutDir(dir)) {
  const pick = (from) => markersUp(from, name).find((m) => isTrusted(m, root)) || null;
  const near = pick(dir);
  if (near) return near;
  const main = mainDir();
  return main ? pick(main) : null;
}
