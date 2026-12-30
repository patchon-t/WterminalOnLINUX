'use strict';
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { randomUUID } = require('node:crypto');
const { resolve, parseJsonc } = require('../shared/defaults');

const dir = process.env.WTERMINAL_CONFIG_DIR || path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'wterminal');
const file = path.join(dir, 'settings.json');
const stateFile = path.join(dir, 'state.json');

let user = null;
let error = null;
let lastText = '';

const NAMES = { bash: 'Bash', zsh: 'Zsh', fish: 'Fish', pwsh: 'PowerShell', nu: 'Nushell', dash: 'Dash', ksh: 'KornShell', elvish: 'Elvish', xonsh: 'Xonsh' };

function detectShells() {
  const found = new Map();
  const add = (p) => {
    const base = path.basename(p || '');
    if (!NAMES[base] || found.has(base)) return;
    try { fs.accessSync(p, fs.constants.X_OK); found.set(base, p); } catch {}
  };
  add(process.env.SHELL);
  try { fs.readFileSync('/etc/shells', 'utf8').split('\n').filter((l) => l.startsWith('/')).forEach((l) => add(l.trim())); } catch {}
  for (const d of (process.env.PATH || '').split(':')) for (const n of ['pwsh', 'nu', 'fish', 'elvish', 'xonsh']) add(path.join(d, n));
  if (!found.size) found.set('sh', '/bin/sh');
  if (found.size > 1) found.delete('dash');
  return [...found].map(([n, p]) => ({
    guid: `{${randomUUID()}}`,
    name: NAMES[n] || 'Shell',
    commandline: p,
    icon: n,
    ...(n === 'pwsh' ? { colorScheme: 'Campbell Powershell' } : {}),
  }));
}

function firstRun() {
  const list = detectShells();
  return {
    defaultProfile: list[0].guid,
    theme: 'dark',
    useAcrylicInTabRow: true,
    profiles: { defaults: { useAcrylic: true, opacity: 75 }, list },
    schemes: [],
    actions: [],
    keybindings: [],
  };
}

function writeAtomic(target, text) {
  fs.mkdirSync(dir, { recursive: true });
  // Follow a symlink (dotfile managers) instead of replacing it with a file.
  let real = target;
  try { real = fs.realpathSync(target); } catch {}
  const tmp = `${real}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, text);
  fs.renameSync(tmp, real);
}

function read() {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) {
    if (e.code !== 'ENOENT') { error = String(e.message); user ??= firstRun(); return; }
    save(firstRun());
    return;
  }
  if (text === lastText) return;
  lastText = text;
  try {
    const parsed = parseJsonc(text);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('settings.json must contain an object');
    user = parsed;
    error = null;
  } catch (e) {
    // Keep the last good settings (or defaults) and tell the user; never overwrite their file.
    error = String(e.message);
    user ??= firstRun();
  }
  if (!resolve(user).profiles.length) {
    const defaults = user.profiles && !Array.isArray(user.profiles) ? user.profiles.defaults : undefined;
    user = { ...user, profiles: { defaults: defaults || {}, list: detectShells() } };
  }
}

function save(next) {
  const text = JSON.stringify(next, null, 4) + '\n';
  // Never destroy a file that the user broke by hand: keep a copy of it.
  if (error) try { fs.copyFileSync(file, file + '.broken'); } catch {}
  writeAtomic(file, text);
  user = next;
  lastText = text;
  error = null;
}

function watch(cb) {
  let timer;
  fs.mkdirSync(dir, { recursive: true });
  fs.watch(dir, (_e, name) => {
    if (name && name !== 'settings.json') return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      const before = lastText;
      read();
      if (lastText !== before) cb();
    }, 120);
  });
}

function readState() { try { return JSON.parse(fs.readFileSync(stateFile, 'utf8')); } catch { return {}; } }
function writeState(patch) { try { writeAtomic(stateFile, JSON.stringify({ ...readState(), ...patch })); } catch (e) { console.error('state:', e.message); } }

module.exports = {
  dir, file, read, save, watch, readState, writeState, detectShells,
  get user() { return user; },
  get error() { return error; },
  payload: () => ({ user, error, file }),
  resolved: () => resolve(user),
};
