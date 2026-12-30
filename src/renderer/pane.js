import { Terminal } from '@xterm/xterm';
import { WebglAddon } from '@xterm/addon-webgl';
import { SearchAddon } from '@xterm/addon-search';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { Unicode11Addon } from '@xterm/addon-unicode11';
import { LigaturesAddon } from '@xterm/addon-ligatures';
import { SerializeAddon } from '@xterm/addon-serialize';
import { h, icon, animate, motion, rgba, hexToRgb, luminance, isHex } from './dom.js';
import { showDialog, toast } from './controls.js';

const wt = window.wt;
const panesByPty = new Map();
wt.pty.onData((id, data) => panesByPty.get(id)?.receive(data));
wt.pty.onExit((id, info) => panesByPty.get(id)?.exited(info));

const LIGATURES = ['<--', '<---', '<<-', '<-', '->', '->>', '-->', '--->', '<->', '<-->', '<!--', '==', '===', '!=', '!==', '=>', '==>', '<=>', '<=', '>=', '||', '&&', '::', ':::', '..', '...', '++', '+++', '//', '///', '/*', '*/', '/>', '</', '</>', '|>', '<|', '>>', '<<', '>>=', '=<<', '**', '##', '###', '~>', '<~', '~~', '?.', '??', ':=', '=~', '!~', '*='];
const FALLBACK_FONTS = '"Cascadia Mono NF", "Noto Sans Mono", "Noto Sans Mono CJK JP", "Noto Sans Thai", "Loma", monospace';
export const fontStack = (face) => `"${String(face).replace(/["\\]/g, '')}", ${FALLBACK_FONTS}`;

export function schemeOf(S, p) {
  const s = S.schemes.find((x) => x.name === p.colorScheme) || S.schemes.find((x) => x.name === 'Campbell');
  return {
    ...s,
    ...(isHex(p.foreground) && { foreground: p.foreground }),
    ...(isHex(p.background) && { background: p.background }),
    ...(isHex(p.selectionBackground) && { selectionBackground: p.selectionBackground }),
    ...(isHex(p.cursorColor) && { cursorColor: p.cursorColor }),
  };
}

function padding(p) {
  const v = String(p).split(/[\s,]+/).map(Number).filter((n) => n >= 0 && n < 500);
  // XAML order: left, top, right, bottom
  return v.length === 4 ? v : v.length === 2 ? [v[0], v[1], v[0], v[1]] : Array(4).fill(v[0] ?? 8);
}

let audio;
function beep() {
  try {
    audio ??= new AudioContext();
    const o = audio.createOscillator(), g = audio.createGain(), t = audio.currentTime;
    o.frequency.setValueAtTime(587, t);
    o.frequency.setValueAtTime(440, t + 0.09);
    g.gain.setValueAtTime(0.12, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.35);
    o.connect(g).connect(audio.destination);
    o.start(t); o.stop(t + 0.36);
  } catch {}
}

export class Pane {
  /** o: {profile, cwd, argv, title, ptyId, buffer} */
  constructor(app, o) {
    this.app = app;
    this.spawnOptions = o;
    this.profile = o.profile;
    this.overrides = o.overrides || {}; // per-pane changes made at run time: opacity, colorScheme, retro
    this.zoom = 0; // font size delta, in points
    this.title = o.title || this.profile.tabTitle || this.profile.name;
    this.progress = null;
    this.search = null;
    this.bg = h('div.pane-bg');
    this.image = h('div.pane-image');
    this.host = h('div.term-host');
    this.overlay = h('div.size-overlay');
    this.el = h('div.pane', this.bg, this.image, this.host, h('div.retro'), h('div.bell-flash'), this.overlay);
    this.el.addEventListener('pointerdown', () => app.focusPane(this), true);
    this.el.addEventListener('pointerenter', () => { if (app.S.focusFollowMouse) app.focusPane(this); });
    this.build();
  }

  get p() { return { ...this.profile, ...this.overrides }; }
  get scheme() { return schemeOf(this.app.S, this.p); }

  options() {
    const S = this.app.S, p = this.p, c = this.scheme;
    const px = ((p.fontSize + this.zoom) * 96) / 72 / (S.scaleTerminalWithUi ? 1 : S.uiScale / 100);
    const bright = p.intenseTextStyle === 'bright' || p.intenseTextStyle === 'all';
    const light = luminance(c.background) > 0.4 ? '#000000' : '#FFFFFF';
    return {
      fontFamily: fontStack(p.fontFace),
      fontSize: Math.max(4, px),
      fontWeight: p.fontWeight,
      fontWeightBold: p.intenseTextStyle === 'bold' || p.intenseTextStyle === 'all' ? 'bold' : p.fontWeight,
      drawBoldTextInBrightColors: bright,
      lineHeight: Math.max(1, p.lineHeight / 1.2), // 1.2 is the font's natural line height
      letterSpacing: p.letterSpacing,
      cursorStyle: { bar: 'bar', underscore: 'underline', filledBox: 'block' }[p.cursorShape] || 'bar',
      cursorInactiveStyle: 'outline',
      cursorBlink: p.cursorBlink,
      cursorWidth: 1,
      customGlyphs: p.builtinGlyphs,
      scrollback: Math.min(100000, Math.max(0, p.historySize)),
      scrollOnUserInput: p.snapOnInput,
      smoothScrollDuration: S.smoothScrolling && motion.enabled ? 100 / motion.speed : 0,
      minimumContrastRatio: p.adjustIndistinguishableColors === 'always' ? 4.5 : 1,
      wordSeparator: S.wordDelimiters,
      theme: {
        foreground: c.foreground, background: c.background + '00', cursor: c.cursorColor, cursorAccent: c.background,
        selectionBackground: rgba(c.selectionBackground, 0.45), selectionInactiveBackground: rgba(c.selectionBackground, 0.3),
        scrollbarSliderBackground: rgba(light, 0.35), scrollbarSliderHoverBackground: rgba(light, 0.55), scrollbarSliderActiveBackground: rgba(light, 0.7),
        black: c.black, red: c.red, green: c.green, yellow: c.yellow, blue: c.blue, magenta: c.purple, cyan: c.cyan, white: c.white,
        brightBlack: c.brightBlack, brightRed: c.brightRed, brightGreen: c.brightGreen, brightYellow: c.brightYellow,
        brightBlue: c.brightBlue, brightMagenta: c.brightPurple, brightCyan: c.brightCyan, brightWhite: c.brightWhite,
      },
    };
  }

  build() {
    const t = (this.term = new Terminal({
      allowProposedApi: true, allowTransparency: true, cols: 80, rows: 24, ...this.options(),
      linkHandler: { activate: (_e, url) => this.openLink(_e, url), allowNonHttpProtocols: false },
    }));
    t.loadAddon(new Unicode11Addon());
    t.unicode.activeVersion = '11';
    t.loadAddon((this.searchAddon = new SearchAddon()));
    t.loadAddon((this.serializer = new SerializeAddon()));
    t.onData((d) => this.input(d));
    t.onBinary((d) => this.input(d));
    t.onResize(({ cols, rows }) => { if (this.pty) wt.pty.resize(this.pty, cols, rows); });
    t.onTitleChange((v) => { if (!this.p.suppressApplicationTitle && v) { this.title = v; this.app.paneChanged(this); } });
    t.onBell(() => this.bell());
    t.onSelectionChange(() => { if (this.app.S.copyOnSelect && t.hasSelection()) this.copy(true); });
    // OSC 9;4 is the taskbar progress protocol: 0 clear, 1 value, 2 error, 3 busy, 4 paused
    t.parser.registerOscHandler(9, (d) => {
      const [kind, st, val] = d.split(';');
      if (kind !== '4') return false;
      this.progress = Number(st) ? { state: Number(st), value: Math.min(100, Number(val) || 0) } : null;
      this.app.paneChanged(this);
      return true;
    });
    t.parser.registerOscHandler(52, (d) => {
      const data = d.slice(d.indexOf(';') + 1);
      if (data === '?' || !document.hasFocus()) return true; // never let programs read the clipboard
      try { wt.sys.writeClipboard(new TextDecoder().decode(Uint8Array.from(atob(data), (c) => c.charCodeAt(0)))); } catch {}
      return true;
    });

    this.host.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      if (t.modes.mouseTrackingMode !== 'none' && !e.shiftKey) return;
      if (this.p.rightClickContextMenu) this.app.paneMenu(this, { x: e.clientX, y: e.clientY });
      else if (t.hasSelection()) { this.copy(); t.clearSelection(); } else this.paste();
    });
    this.host.addEventListener('wheel', (e) => {
      if (!e.ctrlKey) return;
      const S = this.app.S, up = (e.deltaY || e.deltaX) < 0;
      if (e.shiftKey ? !S.scrollToChangeOpacity : !S.scrollToZoom) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.shiftKey) this.app.adjustOpacity(this, Math.min(100, Math.max(0, this.p.opacity + (up ? 5 : -5))));
      else this.adjustFont(up ? 1 : -1);
    }, { capture: true, passive: false });
    this.host.addEventListener('dragover', (e) => { if (e.dataTransfer.types.includes('Files')) e.preventDefault(); });
    this.host.addEventListener('drop', (e) => {
      e.preventDefault();
      const paths = [...e.dataTransfer.files].map((f) => wt.pathForFile(f)).filter(Boolean);
      if (paths.length) t.paste(paths.map((f) => (/^[\w@%+=:,./-]+$/.test(f) ? f : `'${f.replace(/'/g, "'\\''")}'`)).join(' '));
      t.focus();
    });
  }

  /** Attach to the page. The element must already be in the document. */
  open() {
    if (this.opened) return;
    this.opened = true;
    this.term.open(this.host);
    this.updateAddons();
    this.applyStyle();
    this.fit();
    new ResizeObserver(() => this.scheduleFit()).observe(this.host);
  }

  updateAddons() {
    const S = this.app.S, p = this.p;
    const want = (key, on, make) => {
      if (on && !this[key]) { try { const x = make(); this.term.loadAddon(x); this[key] = x; } catch (e) { console.warn(key, e.message); } }
      else if (!on && this[key]) { this[key].dispose(); this[key] = null; }
    };
    // Ligatures must be registered before the renderer builds its atlas.
    if (!!this.ligatures !== p.fontLigatures) want('webgl', false);
    want('ligatures', p.fontLigatures, () => new LigaturesAddon({ fallbackLigatures: LIGATURES }));
    want('webgl', S.useGpu, () => {
      const g = new WebglAddon();
      g.onContextLoss(() => { g.dispose(); this.webgl = null; }); // falls back to the DOM renderer
      return g;
    });
    want('links', S.detectURLs, () => new WebLinksAddon((e, url) => this.openLink(e, url)));
  }

  openLink(e, url) {
    if (e.ctrlKey) wt.sys.openExternal(url);
    else toast('Hold Ctrl and click to follow the link');
  }

  applyStyle() {
    const S = this.app.S, p = this.p, c = this.scheme;
    const [l, top, , b] = padding(p.padding);
    this.host.style.padding = `${top}px 0 ${b}px ${l}px`;
    this.el.dataset.scrollbar = p.scrollbarState;
    this.el.classList.toggle('retro-on', p.retroTerminalEffect);
    this.el.style.setProperty('--fg', c.foreground);
    this.el.style.setProperty('--term-bg', c.background);
    const solid = p.useAcrylic && !S.enableUnfocusedAcrylic && !this.app.winState.focused;
    this.bg.style.background = rgba(c.background, solid ? 1 : p.opacity / 100);

    const img = p.backgroundImage;
    this.image.style.display = img ? '' : 'none';
    if (img) {
      const set = (url) => { this.image.style.backgroundImage = url ? `url("${url.replace(/["\\\n]/g, encodeURIComponent)}")` : 'none'; };
      if (img === 'desktopWallpaper') wt.sys.wallpaper(S.wallpaperPath, this.app.dark).then(set);
      else set(/^(file|data):/.test(img) ? img : 'file://' + img.replace(/^~(?=\/)/, this.app.sys.home).split('/').map(encodeURIComponent).join('/'));
      this.image.style.backgroundSize = { none: 'auto', fill: '100% 100%', uniform: 'contain', uniformToFill: 'cover' }[p.backgroundImageStretchMode] || 'cover';
      this.image.style.backgroundPosition = { topLeft: 'left top', top: 'top', topRight: 'right top', left: 'left', right: 'right', bottomLeft: 'left bottom', bottom: 'bottom', bottomRight: 'right bottom' }[p.backgroundImageAlignment] || 'center';
      this.image.style.opacity = p.backgroundImageOpacity / 100;
    }
  }

  /** Re-read everything after the settings changed. */
  async refresh(profile) {
    if (profile) this.profile = profile;
    await loadFont(this.p);
    if (this.disposed) return;
    Object.assign(this.term.options, this.options());
    if (!this.opened) return;
    this.updateAddons();
    this.applyStyle();
    this.fit();
  }

  cell() {
    const d = this.term._core?._renderService?.dimensions?.css?.cell;
    return d?.width ? { w: d.width, h: d.height } : null;
  }

  /** Pixels around the character grid. */
  chrome() {
    const [l, t, r, b] = padding(this.p.padding);
    return { x: l + (this.p.scrollbarState === 'hidden' ? r : Math.max(r, 14)), y: t + b };
  }

  scheduleFit() {
    if (this.fitting || this.app.animatingPanes) return;
    this.fitting = requestAnimationFrame(() => { this.fitting = 0; this.fit(true); });
  }

  fit(show) {
    const c = !this.disposed && this.cell();
    if (!c || !this.host.clientWidth) return;
    const pad = this.chrome();
    const cols = Math.max(2, Math.floor((this.host.clientWidth - pad.x) / c.w)), rows = Math.max(1, Math.floor((this.host.clientHeight - pad.y) / c.h));
    if (cols === this.term.cols && rows === this.term.rows) return;
    this.term.resize(cols, rows);
    if (show && this.pty && this.app.S.showTerminalSizeOnResize && performance.now() - this.app.resizedAt < 300) {
      this.overlay.textContent = `${cols} \u00d7 ${rows}`;
      this.overlay.classList.add('show');
      clearTimeout(this.overlayTimer);
      this.overlayTimer = setTimeout(() => this.overlay.classList.remove('show'), 500);
    }
  }

  async start() {
    const o = this.spawnOptions, t = this.term;
    if (o.buffer) await new Promise((r) => t.write(o.buffer, r));
    if (o.ptyId) {
      this.pty = o.ptyId;
      panesByPty.set(this.pty, this);
      o.ptyId = o.buffer = null;
      if (await wt.pty.attach(this.pty)) { wt.pty.resize(this.pty, t.cols, t.rows); this.flushEarly(); return; }
      this.pty = null;
    }
    o.buffer = null;
    const p = this.profile;
    const r = await wt.pty.spawn({ argv: o.argv, commandline: p.commandline, cwd: o.cwd || p.startingDirectory, cols: t.cols, rows: t.rows, env: p.environment });
    if (r.error) {
      this.dead = true;
      t.write(`\x1b[31m[error launching \`${o.argv?.join(' ') || p.commandline}\`]\x1b[0m\r\n${r.error}\r\n`);
      this.app.paneChanged(this);
      return;
    }
    if (this.disposed) { wt.pty.kill(r.id); return; }
    this.pty = r.id;
    this.dead = false;
    panesByPty.set(r.id, this);
    wt.pty.resize(r.id, t.cols, t.rows);
    this.flushEarly();
  }
  flushEarly() { if (this.early) wt.pty.write(this.pty, this.early); this.early = ''; }

  receive(data) { const id = this.pty; this.term.write(data, () => wt.pty.ack(id, data.length)); }

  exited({ exitCode }) {
    panesByPty.delete(this.pty);
    this.pty = null;
    this.dead = true;
    this.progress = null;
    const mode = this.p.closeOnExit;
    if (mode === 'always' || (mode !== 'never' && exitCode === 0)) { this.app.closePane(this, { force: true }); return; }
    this.term.write(`\r\n\x1b[0m[process exited with code ${exitCode} (0x${(exitCode >>> 0).toString(16).padStart(8, '0')})]\r\nYou can now close this terminal with Ctrl+D, or press Enter to restart.\r\n`);
    this.app.paneChanged(this);
  }

  restart() {
    if (this.pty) { panesByPty.delete(this.pty); wt.pty.kill(this.pty); this.pty = null; }
    this.term.reset();
    this.start();
  }

  input(d) {
    if (this.dead) {
      if (d === '\r') this.restart();
      else if (d === '\x04') this.app.closePane(this, { force: true });
      return;
    }
    for (const q of this.app.broadcastTargets(this)) {
      if (q.pty) wt.pty.write(q.pty, d);
      else if (!q.dead) q.early = (q.early || '') + d; // typed before the shell was up
    }
  }

  bell() {
    const b = this.p.bellStyle, now = performance.now();
    if (now - (this.lastBell || 0) < 150) return;
    this.lastBell = now;
    if (b.includes('audible')) beep();
    if (b.includes('window')) animate(this.el.querySelector('.bell-flash'), [{ opacity: 0.25 }, { opacity: 0 }], 200, 'linear');
    if (b.includes('taskbar')) wt.win.flash();
    if (b.includes('notification') && !document.hasFocus()) new Notification(this.title, { body: 'The terminal needs your attention' });
    this.app.paneBell(this);
  }

  copy(quiet) {
    const t = this.term;
    if (!t.hasSelection()) return false;
    const html = this.app.S.copyFormatting === 'html' ? this.serializer.serializeAsHTML({ onlySelection: true }) : '';
    wt.sys.writeClipboard(t.getSelection().replace(/[ \t]+$/gm, ''), html);
    if (!quiet) t.clearSelection();
    return true;
  }

  async paste(fallbackKey) {
    const S = this.app.S, t = this.term;
    let text = await wt.sys.readClipboard();
    if (S.trimPaste && !/[\r\n]\s*\S/.test(text)) text = text.trimEnd();
    if (!text) { if (fallbackKey) this.input(fallbackKey); return; }
    const multi = S['warning.multiLinePaste'];
    const warnLines = /[\r\n]/.test(text) && (multi === 'always' || (multi === 'automatic' && !t.modes.bracketedPasteMode));
    const warnSize = S['warning.largePaste'] && text.length > 5120;
    if (warnLines || warnSize) {
      const ok = await showDialog({
        title: 'Warning', primary: 'Paste anyway',
        body: [h('p', warnLines
          ? 'You are about to paste text that contains multiple lines. If you paste this text into your shell, it may result in the unexpected execution of commands. Do you wish to continue?'
          : `You are about to paste text that is longer than 5 KiB. Do you wish to continue?`), h('pre.paste-preview', text.slice(0, 5000))],
      });
      if (!ok) return;
    }
    t.paste(text);
  }

  adjustFont(delta) { this.zoom = delta === 0 ? 0 : Math.max(4 - this.p.fontSize, Math.min(72 - this.p.fontSize, this.zoom + delta)); this.refresh(); }
  focus() { if (this.opened) this.term.focus(); }

  // ---- search ---------------------------------------------------------------
  find() {
    if (this.search) { this.search.input.select(); this.search.input.focus(); return; }
    const opt = { caseSensitive: false, regex: false };
    const count = h('span.search-count');
    const accent = getComputedStyle(document.documentElement).getPropertyValue('--accent-raw').trim() || '#0078D4';
    const deco = { matchBackground: '#7A5C00', matchOverviewRuler: '#F9F1A5', activeMatchBackground: accent, activeMatchColorOverviewRuler: accent };
    const go = (back, incremental) => {
      if (!input.value) { this.searchAddon.clearDecorations(); count.textContent = ''; return; }
      this.searchAddon[back ? 'findPrevious' : 'findNext'](input.value, { ...opt, incremental, decorations: deco });
    };
    const input = h('input.textbox', { type: 'text', placeholder: 'Find', spellcheck: 'false', 'aria-label': 'Find', oninput: () => go(true) });
    const tog = (key, glyph, title) => { const b = h('button.icon-btn', { title, 'aria-pressed': 'false', onclick: () => { opt[key] = !opt[key]; b.setAttribute('aria-pressed', String(opt[key])); go(true); } }, glyph); return b; };
    const el = h('div.search-box', { role: 'search' }, input, count,
      h('button.icon-btn', { title: 'Find previous', onclick: () => go(true) }, icon('arrow_up_16')),
      h('button.icon-btn', { title: 'Find next', onclick: () => go(false) }, icon('arrow_down_16')),
      tog('caseSensitive', icon('text_case_title_16'), 'Match case'), tog('regex', h('span', '.*'), 'Use regular expression'),
      h('button.icon-btn', { title: 'Close search box', onclick: () => this.closeSearch() }, icon('dismiss_16')));
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') this.closeSearch();
      else if (e.key === 'Enter' && e.target === input) go(!e.shiftKey);
      else return;
      e.preventDefault();
      e.stopPropagation();
    });
    const sub = this.searchAddon.onDidChangeResults(({ resultIndex, resultCount }) => { count.textContent = input.value ? (resultCount ? `${resultIndex + 1}/${resultCount}` : 'No results') : ''; });
    this.search = { el, input, sub };
    this.el.append(el);
    const sel = this.term.getSelection();
    if (sel && !sel.includes('\n')) input.value = sel;
    input.focus();
    input.select();
    if (input.value) go(true);
    animate(el, [{ transform: 'translateY(-100%)' }, { transform: 'none' }], 200);
  }
  closeSearch() {
    const s = this.search;
    if (!s) return;
    this.search = null;
    s.sub.dispose();
    this.searchAddon.clearDecorations();
    animate(s.el, [{ transform: 'none' }, { transform: 'translateY(-110%)' }], 167, 'ease-in', { fill: 'forwards' }).then(() => s.el.remove());
    this.focus();
  }

  // ---- hand-over and end of life -----------------------------------------------
  async serialize({ live, content } = {}) {
    const o = { type: 'pane', profile: this.profile.guid, title: this.title, overrides: this.overrides, argv: this.spawnOptions.argv };
    if (this.pty) o.cwd = await wt.pty.cwd(this.pty);
    if (live && this.pty) { o.ptyId = this.pty; await wt.pty.detach([this.pty]); }
    if (live || content) {
      await new Promise((r) => this.term.write('', r));
      o.buffer = this.serializer.serialize({ scrollback: content ? 1000 : undefined, excludeModes: !live, excludeAltBuffer: !live });
    }
    return o;
  }

  dispose({ keepPty } = {}) {
    if (this.disposed) return;
    this.disposed = true;
    if (this.pty) { panesByPty.delete(this.pty); if (!keepPty) wt.pty.kill(this.pty); }
    try { this.term.dispose(); } catch (e) { console.warn(e); }
    this.el.remove();
  }
}

/** The glyph atlas is measured once, so the font has to be there first. */
export async function loadFont(p) {
  const f = `16px "${String(p.fontFace).replace(/["\\]/g, '')}"`;
  await Promise.race([Promise.all([document.fonts.load(f), document.fonts.load('bold ' + f), document.fonts.load('16px "Cascadia Mono NF"', '\ue0b0')]).catch(() => {}), new Promise((r) => setTimeout(r, 1500))]);
}

/** Tab color that looks like the pane behind it although the tab row is painted underneath. */
export function matchOver(bg, opacity, row, rowAlpha) {
  if (rowAlpha >= 1 || opacity >= 1) return rgba(bg, opacity >= 1 ? 1 : opacity);
  const a = 1 - (1 - opacity) / (1 - rowAlpha);
  if (a <= 0.02) return rgba(bg, opacity);
  const x = hexToRgb(bg), y = hexToRgb(row);
  return `rgba(${x.map((v, i) => Math.round(Math.min(255, Math.max(0, (v * opacity - (1 - a) * y[i] * rowAlpha) / a)))).join(', ')}, ${a.toFixed(3)})`;
}
