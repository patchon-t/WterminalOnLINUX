'use strict';
const pty = require('@lydell/node-pty');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const HIGH = 1 << 20, LOW = 1 << 18; // characters in flight before the shell is paused / resumed
const ptys = new Map();
let nextId = 1;

/** Split a command line the way a shell would, without running one. */
function splitArgs(s) {
  const out = [];
  let cur = '', open = false, quote = '';
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quote) {
      if (c === quote) quote = '';
      else if (c === '\\' && quote === '"' && '"\\$`'.includes(s[i + 1])) cur += s[++i];
      else cur += c;
    } else if (c === '"' || c === "'") { quote = c; open = true; }
    else if (c === '\\' && i + 1 < s.length) { cur += s[++i]; open = true; }
    else if (/\s/.test(c)) { if (open) out.push(cur); cur = ''; open = false; }
    else { cur += c; open = true; }
  }
  if (open) out.push(cur);
  return out;
}

const expand = (p) => p.replace(/^~(?=\/|$)/, os.homedir()).replace(/\$\{?(\w+)\}?/g, (m, n) => process.env[n] ?? m);

function cleanEnv(extra) {
  const env = { ...process.env };
  for (const k of Object.keys(env)) if (/^(ELECTRON_|CHROME_|APPIMAGE|APPDIR|ARGV0|OWD|WTERMINAL_|NODE_OPTIONS$)/.test(k)) delete env[k];
  if (process.env.APPDIR) {
    // The AppImage runtime points these into its own mount; children must not inherit that.
    for (const k of ['PATH', 'LD_LIBRARY_PATH', 'XDG_DATA_DIRS', 'GSETTINGS_SCHEMA_DIR', 'PYTHONPATH', 'PERLLIB', 'QT_PLUGIN_PATH']) {
      if (!env[k]) continue;
      env[k] = env[k].split(':').filter((d) => d && !d.startsWith(process.env.APPDIR)).join(':');
      if (!env[k]) delete env[k];
    }
  }
  // Without a locale, shells treat Thai and every other non-ASCII input as Meta keys.
  if (!env.LC_ALL && !env.LC_CTYPE && !env.LANG) env.LANG = 'C.UTF-8';
  const { version } = require('../../package.json');
  return { ...env, TERM: 'xterm-256color', COLORTERM: 'truecolor', TERM_PROGRAM: 'WTerminal', TERM_PROGRAM_VERSION: version, ...extra };
}

function spawn(owner, o) {
  let args = o.argv?.length ? o.argv.map(String) : splitArgs(String(o.commandline || '')).map(expand);
  if (!args.length) args = [process.env.SHELL || '/bin/sh'];
  let cwd = path.resolve(os.homedir(), expand(String(o.cwd || '~')));
  try { if (!fs.statSync(cwd).isDirectory()) throw 0; } catch { cwd = os.homedir(); }
  const env = cleanEnv(o.env && typeof o.env === 'object' ? o.env : {});
  // Resolve the program first: a missing one would otherwise fail silently inside the fork.
  const exe = args[0].includes('/') ? [path.resolve(cwd, args[0])] : (env.PATH || '').split(':').map((d) => path.join(d, args[0]));
  const isExe = (f) => { try { fs.accessSync(f, fs.constants.X_OK); return fs.statSync(f).isFile(); } catch { return false; } };
  if (!exe.some(isExe)) throw new Error(`${args[0]}: command not found`);

  const proc = pty.spawn(args[0], args.slice(1), { name: 'xterm-256color', cols: o.cols || 80, rows: o.rows || 24, cwd, env });
  const id = nextId++;
  const p = { id, proc, owner, queue: '', timer: null, inflight: 0, paused: false, exit: null };
  ptys.set(id, p);
  proc.onData((d) => {
    p.queue += d;
    // A few milliseconds of batching turns thousands of small IPC messages into a handful.
    p.timer ??= setTimeout(() => flush(p), 3);
    if (!p.paused && p.queue.length + p.inflight > HIGH) { p.paused = true; proc.pause(); }
  });
  proc.onExit(({ exitCode, signal }) => { p.exit = { exitCode, signal }; flush(p); });
  return { id, pid: proc.pid, title: path.basename(args[0]) };
}

function flush(p) {
  clearTimeout(p.timer);
  p.timer = null;
  if (!p.owner || p.owner.isDestroyed()) return;
  if (p.queue) {
    p.inflight += p.queue.length;
    p.owner.send('pty:data', p.id, p.queue);
    p.queue = '';
  }
  if (p.exit) { p.owner.send('pty:exit', p.id, p.exit); ptys.delete(p.id); }
}

const own = (wc, id) => { const p = ptys.get(id); return p && p.owner === wc ? p : null; };

module.exports = {
  splitArgs,
  spawn,
  write: (wc, id, data) => own(wc, id)?.proc.write(data),
  resize(wc, id, c, r) { try { if (c > 0 && r > 0) own(wc, id)?.proc.resize(c, r); } catch {} },
  ack(wc, id, n) {
    const p = own(wc, id);
    if (!p) return;
    p.inflight = Math.max(0, p.inflight - n);
    if (p.paused && p.inflight < LOW) { p.paused = false; p.proc.resume(); }
  },
  kill(wc, id) { const p = own(wc, id); if (p) { ptys.delete(id); clearTimeout(p.timer); try { p.proc.kill(); } catch {} } },
  cwd(wc, id) { const p = own(wc, id); try { return p ? fs.readlinkSync(`/proc/${p.proc.pid}/cwd`) : ''; } catch { return ''; } },
  detach(wc, ids) { for (const id of ids) { const p = own(wc, id); if (p) { flush(p); p.owner = null; p.inflight = 0; } } },
  attach(wc, id) {
    const p = ptys.get(id);
    if (!p || p.owner) return false;
    p.owner = wc;
    if (p.paused) { p.paused = false; p.proc.resume(); }
    setImmediate(() => flush(p));
    return true;
  },
  killOwned(wc) { for (const p of [...ptys.values()]) if (p.owner === wc) { ptys.delete(p.id); clearTimeout(p.timer); try { p.proc.kill(); } catch {} } },
  killOrphans() { for (const p of [...ptys.values()]) if (!p.owner) { ptys.delete(p.id); try { p.proc.kill(); } catch {} } },
};
