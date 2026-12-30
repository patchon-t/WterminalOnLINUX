'use strict';
// Everything that talks to the Linux desktop: compositor blur, wallpaper, fonts, autostart.
const { execFile, execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { fileURLToPath } = require('node:url');

const desktop = (process.env.XDG_CURRENT_DESKTOP || process.env.DESKTOP_SESSION || '').toLowerCase();
const isKde = desktop.includes('kde') || desktop.includes('plasma');
const ATOM = '_KDE_NET_WM_BLUR_BEHIND_REGION';

function has(cmd) {
  return (process.env.PATH || '').split(':').some((d) => { try { fs.accessSync(path.join(d, cmd), fs.constants.X_OK); return true; } catch { return false; } });
}

/** True when the compositor will honour the blur-behind request (KWin through X11/XWayland). */
const canCompositorBlur = (isX11) => isX11 && has('xprop') && (isKde || process.env.WTERMINAL_FORCE_COMPOSITOR_BLUR === '1');

/**
 * Rectangles covering a w x h window with rounded corners, in device pixels.
 * xprop silently drops everything after 64 numbers, so at most 16 rectangles.
 */
function roundedRegion(w, h, r) {
  if (r <= 0) return [0, 0, w, h];
  const out = [0, r, w, h - 2 * r];
  const step = Math.ceil(r / 7);
  for (let y = 0; y < r; y += step) {
    const tall = Math.min(step, r - y);
    const inset = Math.ceil(r - Math.sqrt(r * r - (r - y - 0.5) ** 2));
    out.push(inset, y, w - 2 * inset, tall, inset, h - tall - y, w - 2 * inset, tall);
  }
  return out;
}

const blurJobs = new Map();
/** region: null clears the property. Calls are coalesced per window while xprop runs. */
function setBlur(xid, region) {
  const job = blurJobs.get(xid) || { running: false, next: undefined, last: undefined };
  blurJobs.set(xid, job);
  const key = region ? region.join(',') : '';
  if (job.last === key && !job.running) return;
  job.next = key;
  if (job.running) return;
  const run = () => {
    const value = job.next;
    job.next = undefined;
    job.running = true;
    const args = ['-id', String(xid), ...(value ? ['-f', ATOM, '32c', '-set', ATOM, value] : ['-remove', ATOM])];
    execFile('xprop', args, { timeout: 3000 }, () => {
      job.running = false;
      job.last = value;
      if (job.next !== undefined && job.next !== value) run();
    });
  };
  run();
}
const forgetBlur = (xid) => blurJobs.delete(xid);

// ---- wallpaper ----------------------------------------------------------
const IMG = /\.(jpe?g|png|webp|avif|gif|bmp|svg)$/i;
const run = (cmd, args) => { try { return execFileSync(cmd, args, { encoding: 'utf8', timeout: 1500, stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return ''; } };
const toPath = (s) => { s = s.replace(/^'|'$/g, ''); try { return s.startsWith('file:') ? fileURLToPath(s) : s; } catch { return ''; } };

function resolveImage(p, dark) {
  if (!p) return '';
  let st;
  try { st = fs.statSync(p); } catch { return ''; }
  if (st.isFile()) return IMG.test(p) ? p : '';
  // A Plasma wallpaper package: contents/images[_dark]/<W>x<H>.<ext>
  for (const sub of dark ? ['images_dark', 'images'] : ['images']) {
    const d = path.join(p, 'contents', sub);
    try {
      const files = fs.readdirSync(d).filter((f) => IMG.test(f)).sort((x, y) => parseInt(y) - parseInt(x));
      if (files.length) return path.join(d, files[0]);
    } catch {}
  }
  return '';
}

function wallpaper(dark) {
  const cfg = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
  if (isKde) {
    try {
      const text = fs.readFileSync(path.join(cfg, 'plasma-org.kde.plasma.desktop-appletsrc'), 'utf8');
      for (const m of text.matchAll(/^Image=(.+)$/gm)) {
        const p = resolveImage(toPath(m[1].trim()), dark);
        if (p) return p;
      }
    } catch {}
    for (const n of ['Next', 'Breeze']) { const p = resolveImage('/usr/share/wallpapers/' + n, dark); if (p) return p; }
  }
  if (has('gsettings')) {
    const schema = desktop.includes('cinnamon') ? 'org.cinnamon.desktop.background' : desktop.includes('mate') ? 'org.mate.background' : 'org.gnome.desktop.background';
    for (const key of schema.includes('mate') ? ['picture-filename'] : dark ? ['picture-uri-dark', 'picture-uri'] : ['picture-uri']) {
      const p = resolveImage(toPath(run('gsettings', ['get', schema, key])), dark);
      if (p) return p;
    }
  }
  if (has('xfconf-query')) {
    const prop = run('xfconf-query', ['-c', 'xfce4-desktop', '-l']).split('\n').find((l) => l.endsWith('/last-image'));
    const p = prop && resolveImage(run('xfconf-query', ['-c', 'xfce4-desktop', '-p', prop]), dark);
    if (p) return p;
  }
  try { // feh (i3, openbox, ...)
    const m = /'([^']+)'\s*$/m.exec(fs.readFileSync(path.join(os.homedir(), '.fehbg'), 'utf8'));
    if (m) return resolveImage(m[1], dark);
  } catch {}
  return '';
}

let fontCache;
function fonts() {
  fontCache ??= new Promise((done) => {
    execFile('fc-list', ['--format', '%{spacing}\t%{family[0]}\n'], { maxBuffer: 1 << 24 }, (e, out) => {
      const all = new Set(), mono = new Set();
      for (const line of (out || '').split('\n')) {
        const [sp, fam] = line.split('\t');
        if (!fam) continue;
        all.add(fam);
        if (Number(sp) >= 90 || /\bmono\b/i.test(fam)) mono.add(fam);
      }
      done({ all: [...all].sort(), mono: [...mono].sort() });
    });
  });
  return fontCache;
}

function setAutostart(on) {
  const d = path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'autostart');
  const f = path.join(d, 'wterminal.desktop');
  if (!on) { fs.rmSync(f, { force: true }); return; }
  const exe = process.env.APPIMAGE || process.execPath;
  fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(f, `[Desktop Entry]\nType=Application\nName=WTerminal\nExec="${exe}" --ozone-platform=x11\nIcon=wterminal\nX-GNOME-Autostart-enabled=true\n`);
}

module.exports = { desktop, isKde, canCompositorBlur, roundedRegion, setBlur, forgetBlur, wallpaper, fonts, setAutostart, resolveImage };
