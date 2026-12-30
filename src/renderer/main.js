import { resolve } from '../shared/defaults.js';
import { h, icon, animate, flip, motion, EASE_OUT, EASE_EXIT, isHex, luminance, mix, hexToRgb } from './dom.js';
import { openMenu, showDialog, dialogOpen, toast, closeFlyouts, hasFlyout, setFocusRestorer, openFlyout, colorPicker } from './controls.js';
import { Pane, loadFont, matchOver } from './pane.js';
import { splitPane, removePane, leaves, neighbour, resizePane, serializeTree, buildTree } from './panes.js';
import { Backdrop } from './backdrop.js';
import { openPalette, closePalette, paletteOpen, setPaletteFocus, tabSwitcher, prettyKeys } from './palette.js';
import { eventKeys } from './keys.js';
import { profileIcon } from './icons-profile.js';
import { SettingsPage } from './settings-ui.js';

const wt = window.wt;
const TAB_COLORS = ['#C30052', '#E81123', '#CA5010', '#FFB900', '#73AA24', '#107C10', '#00B294', '#0078D4', '#4A5459', '#0063B1', '#744DA9', '#881798', '#C239B3', '#E3008C', '#7E735F', '#767676'];
const capGlyph = (d) => { const s = h('span.cap'); s.innerHTML = `<svg viewBox="0 0 10 10" width="10" height="10" fill="none" stroke="currentColor">${d}</svg>`; return s; };
const CAPS = {
  min: '<path d="M0 5h10"/>',
  max: '<rect x=".5" y=".5" width="9" height="9" rx="1.2"/>',
  restore: '<rect x=".5" y="2.5" width="7" height="7" rx="1.2"/><path d="M2.6 2.4V1.9C2.6 1.1 3.200.5 4 .5h3.600C8.700.5 9.500 1.300 9.500 2.400V6c0 .800-.600 1.400-1.400 1.400h-.500"/>',
  close: '<path d="M.3.3l9.400 9.400M9.700.3L.3 9.700"/>',
};

class App {
  async start() {
    const boot = await wt.init();
    this.sys = boot.sys;
    this.init = boot.init;
    this.winState = boot.state;
    this.bounds = boot.bounds;
    this.tabs = [];
    this.mru = [];
    this.closed = [];
    this.zoom = 1;
    this.resizedAt = 0;
    this.media = matchMedia('(prefers-color-scheme: dark)');
    this.media.addEventListener('change', () => this.applySettings());
    this.build();
    this.load(boot.settings);
    this.wire();
    if (boot.settings.error) this.settingsError(boot.settings.error);

    await loadFont(this.defaultProfile());
    if (this.init.layout?.tabs?.length) await this.restore(this.init.layout);
    if (!this.tabs.length) await this.newTab(this.init.tab || {}, { quiet: true });
    await this.show();
  }

  build() {
    this.strip = h('div.tab-strip', { role: 'tablist' });
    this.newBtn = h('button.new-tab', { title: 'New tab (Ctrl+Shift+T)\nAlt+Click to split the current window', onclick: (e) => (e.altKey ? this.split('auto', this.defaultProfile()) : this.newTab()) }, icon('add_16'));
    this.dropBtn = h('button.new-drop', { title: 'New tab dropdown', 'aria-haspopup': 'menu', onclick: () => this.dropdown() }, icon('chevron_down_12'));
    this.maxBtn = h('button.caption', { title: 'Maximize', onclick: () => wt.win.toggleMaximize() }, capGlyph(CAPS.max));
    this.titleText = h('div.window-title');
    this.titlebar = h('div.titlebar', h('div.titlebar-bg'), this.strip, h('div.new-split', this.newBtn, this.dropBtn), h('div.drag', this.titleText),
      h('div.captions', h('button.caption', { title: 'Minimize', onclick: () => this.minimize() }, capGlyph(CAPS.min)), this.maxBtn,
        h('button.caption.close', { title: 'Close', onclick: () => this.requestClose() }, capGlyph(CAPS.close))));
    this.views = h('div.views');
    this.backdrop = new Backdrop(this);
    this.frame = h('div.window', this.backdrop.el, this.titlebar, this.views, h('div.window-border'));
    document.body.append(this.frame);
    this.strip.addEventListener('wheel', (e) => { this.strip.scrollLeft += e.deltaY || e.deltaX; }, { passive: true });
    setFocusRestorer(() => this.focusActive());
    setPaletteFocus(() => this.focusActive());
  }

  wire() {
    wt.settings.onChange((p) => { if (p.error) this.settingsError(p.error); this.load(p); for (const t of this.tabs) t.settings?.externalChange(p.user); });
    wt.win.onState((s) => {
      const was = this.winState;
      this.winState = s;
      if (was.focused !== s.focused && !this.S.enableUnfocusedAcrylic) this.panes().forEach((p) => p.opened && p.applyStyle());
      if (this.away && s.minimized) this.away = 'gone';
      else if (this.away === 'gone') this.comeBack();
      this.applyWindowState();
      if (s.focused && !was.focused) this.focusActive();
    });
    wt.win.onBounds((b) => {
      const screen = this.bounds.screen;
      if (b.width !== this.bounds.width || b.height !== this.bounds.height) this.resizedAt = performance.now();
      this.bounds = b;
      if (screen.width !== b.screen.width || screen.height !== b.screen.height) this.updateBackdrop();
      this.backdrop.place();
    });
    wt.win.onCloseRequest(() => { wt.win.closeAck(); this.requestClose(); });
    wt.win.onOpenTab((t) => this.newTab(t));
    wt.win.onQuake(() => this.quake());
    addEventListener('keydown', (e) => this.onKey(e), true);
    // Mouse navigation buttons and middle-click paste must not reach Chromium.
    addEventListener('auxclick', (e) => { if (e.button === 1) e.preventDefault(); });
    addEventListener('dragover', (e) => e.preventDefault());
    addEventListener('drop', (e) => e.preventDefault());
  }

  // ---- settings ---------------------------------------------------------------
  load({ user }) { this.user = user; this.applySettings(user); }
  /** Apply a (possibly unsaved) settings object. */
  applySettings(user = this.preview || this.user) {
    const S = (this.S = resolve(user));
    const root = document.documentElement, st = root.style;
    this.dark = S.theme === 'dark' || (S.theme !== 'light' && this.media.matches);
    root.dataset.theme = this.dark ? 'dark' : 'light';
    motion.enabled = !S.disableAnimations;
    motion.speed = S.animationSpeed / 100;
    st.setProperty('--motion', motion.enabled ? String(1 / motion.speed) : '0');
    const accent = isHex(S.accentColor) ? S.accentColor : '#0078D4';
    st.setProperty('--accent-raw', accent);
    st.setProperty('--accent', isHex(S.accentColor) ? (this.dark ? mix(accent, '#FFFFFF', luminance(accent) < 0.3 ? 0.45 : 0) : mix(accent, '#000000', luminance(accent) > 0.4 ? 0.4 : 0)) : this.dark ? '#4CC2FF' : '#005FB8');
    st.setProperty('--on-accent', this.dark ? '#000000' : '#FFFFFF');
    st.setProperty('--radius', S.cornerRadius + 'px');
    st.setProperty('--flyout-blur', Math.min(60, S.blurRadius) + 'px');
    st.setProperty('--ui-font', `${S.uiFontFace ? `"${S.uiFontFace.replace(/["\\]/g, '')}", ` : ''}"WT UI", "Leelawadee UI", "Noto Sans Thai", "Noto Sans", sans-serif`);
    if (this.zoom !== S.uiScale / 100) { this.zoom = S.uiScale / 100; wt.zoom(this.zoom); }
    this.strip.dataset.width = S.tabWidthMode;
    this.titlebar.classList.toggle('acrylic', S.useAcrylicInTabRow || S.useMica);
    for (const t of this.tabs) {
      for (const p of leaves(t.root)) p.refresh(S.profiles.find((x) => x.guid === p.profile.guid));
      this.renderTab(t);
    }
    this.applyWindowState();
    this.updateBackdrop();
    this.syncChrome();
  }
  settingsError(msg) {
    showDialog({ title: 'Failed to load settings', close: 'OK', primary: 'Open settings file', defaultButton: 'close', body: [h('p', 'Settings could not be loaded from file. Check for syntax errors, including trailing commas. The last valid settings stay in use.'), h('pre.paste-preview', msg)] })
      .then((r) => { if (r) wt.settings.openFile(); });
  }
  async save(user) {
    this.preview = null;
    const r = await wt.settings.save(user);
    if (r?.error) toast('Settings could not be saved: ' + r.error);
    return !r?.error;
  }
  defaultProfile() { return this.S.profiles.find((p) => p.guid === this.S.defaultProfile) || this.S.profiles[0]; }
  findProfile(x) { return this.S.profiles.find((p) => p.guid === x || p.name.toLowerCase() === String(x).toLowerCase()); }

  // ---- window -------------------------------------------------------------------
  applyWindowState() {
    const { maximized, fullscreen, focused } = this.winState, d = document.documentElement.dataset;
    d.maximized = String(maximized || fullscreen);
    d.focused = String(focused);
    d.focusMode = String(!!this.focusMode || (fullscreen && !this.S.showTabsFullscreen));
    this.maxBtn.replaceChildren(capGlyph(maximized ? CAPS.restore : CAPS.max));
    this.maxBtn.title = maximized ? 'Restore' : 'Maximize';
  }
  updateBackdrop() {
    const t = this.active, S = this.S;
    const acrylic = (t?.root && leaves(t.root).some((p) => p.p.useAcrylic && p.p.opacity < 100)) || S.useAcrylicInTabRow;
    this.backdrop.update({ mica: S.useMica, acrylic });
    this.paintActiveTab();
  }
  syncChrome() {
    this.frame.classList.toggle('no-tabs', !this.S.alwaysShowTabs && this.tabs.length < 2);
    const title = this.active?.title || 'WTerminal';
    wt.win.title(this.S.showTerminalTitleInTitlebar ? title : 'WTerminal');
    this.titleText.textContent = !this.S.alwaysShowTabs && this.tabs.length < 2 ? title : '';
  }

  /** Size the window for the configured columns and rows, show it, and play the opening animation. */
  async show() {
    const S = this.S, pane = this.active?.pane, c = pane?.cell();
    let width = 1000, height = 640;
    if (c) {
      const pad = pane.chrome();
      width = Math.ceil((S.initialCols * c.w + pad.x + 1) * this.zoom);
      height = Math.ceil((S.initialRows * c.h + pad.y + this.titlebar.offsetHeight + 1) * this.zoom);
    }
    this.frame.style.opacity = '0';
    const r = await wt.win.ready({ width, height });
    this.focusMode = r.focusMode;
    this.applyWindowState();
    await new Promise((ok) => setTimeout(ok, 30));
    this.frame.style.opacity = '';
    this.fitAll();
    this.focusActive();
    if (this.init.quake) this.slideQuake(true); else this.windowMotion('open');
    document.documentElement.dataset.ready = 'true';
  }
  fitAll() { this.panes().forEach((p) => p.opened && p.fit()); }

  /** Windows 11 scales and fades windows; the compositor cannot, so the page does. */
  async windowMotion(kind) {
    if (!this.S.windowAnimations || !motion.enabled) return;
    const small = kind === 'minimize' ? 'translateY(120px) scale(0.7)' : 'scale(0.92)';
    const hidden = { opacity: 0, transform: small }, shown = { opacity: 1, transform: 'none' };
    if (kind === 'open') { await animate(this.frame, [hidden, shown], 250, EASE_OUT); return; }
    wt.win.backdrop({ compositor: false }); // the blurred area would not shrink with the page
    this.frame.style.opacity = '0';
    await animate(this.frame, [shown, hidden], 167, EASE_EXIT);
  }
  async minimize() {
    if (this.away) return;
    this.away = 'leaving';
    await this.windowMotion('minimize');
    wt.win.minimize();
    // Some window managers refuse to minimize: never leave an invisible window behind.
    setTimeout(() => { if (this.away === 'leaving') this.comeBack(); }, 700);
  }
  comeBack() {
    this.away = null;
    this.frame.style.opacity = '';
    this.windowMotion('open');
    this.updateBackdrop();
  }
  slideQuake(down) {
    const f = [{ transform: 'translateY(-100%)' }, { transform: 'none' }];
    if (!down) wt.win.backdrop({ compositor: false });
    return animate(this.frame, down ? f : f.reverse(), 200, down ? EASE_OUT : EASE_EXIT, down ? {} : { fill: 'forwards' });
  }
  async quake() {
    if (this.quakeHidden) {
      this.quakeHidden = false;
      wt.win.hide(false);
      this.frame.getAnimations().forEach((x) => x.cancel());
      await this.slideQuake(true);
      this.updateBackdrop();
      this.focusActive();
    } else if (!this.winState.focused) wt.win.hide(false);
    else { this.quakeHidden = true; await this.slideQuake(false); wt.win.hide(true); }
  }
  async requestClose() {
    if (this.closing || dialogOpen()) return;
    const mode = this.S['warning.confirmOnClose'], tabs = this.tabs.filter((t) => t.kind === 'term');
    const dirty = this.tabs.some((t) => t.settings?.dirty);
    if (mode === 'always' || (mode === 'automatic' && tabs.length > 1) || dirty) {
      const ok = await showDialog({ title: dirty ? 'You have unsaved settings. Close anyway?' : 'Do you want to close all tabs?', primary: dirty ? 'Close' : 'Close all', body: [] });
      if (!ok) return;
    }
    this.closing = true;
    if (!this.init.quake && this.S.firstWindowPreference !== 'defaultProfile') {
      wt.state.write({ tabs: await Promise.all(tabs.map((t) => this.serializeTab(t, { content: this.S.firstWindowPreference === 'persistedLayoutAndContent' }))), active: tabs.indexOf(this.active) });
    }
    await this.windowMotion('close');
    wt.win.destroy();
  }

  // ---- tabs -----------------------------------------------------------------------
  panes() { return this.tabs.flatMap((t) => leaves(t.root)); }

  makePane(o) {
    const profile = (o.profile && typeof o.profile === 'object' ? o.profile : this.findProfile(o.profile)) || this.defaultProfile();
    return new Pane(this, { ...o, profile });
  }

  async newTab(o = {}, { quiet, at, focus = true } = {}) {
    const root = o.root ? buildTree(this, o.root, (x) => this.makePane(x)) : this.makePane(o);
    const all = leaves(root), tab = { kind: 'term', root, pane: all[0], title: '', custom: o.title || '', color: o.color || '', bell: false };
    all.forEach((p) => { p.tab = tab; });
    await Promise.all([...new Set(all.map((p) => p.profile))].map(loadFont));
    this.addTab(tab, { at, quiet, focus });
    all.forEach((p) => p.open());
    // Start the shells at the size that the window is about to get, so that the first prompt does not reflow.
    if (quiet && !o.root && all[0].cell()) all[0].term.resize(this.S.initialCols, this.S.initialRows);
    await Promise.all(all.map((p) => p.start()));
    if (focus) this.focusActive();
    return tab;
  }

  addTab(tab, { at, quiet, focus = true } = {}) {
    tab.view = h('div.view', tab.root?.el || tab.content);
    tab.iconBox = h('span.tab-icon');
    tab.label = h('span.tab-label');
    tab.el = h('div.tab', { role: 'tab' }, h('div.tab-bg'), h('div.tab-hover'), h('div.tab-body', tab.iconBox, tab.label, h('button.tab-close', { title: 'Close tab', tabindex: '-1', onclick: (e) => { e.stopPropagation(); this.closeTab(tab); } }, icon('dismiss_12'))));
    tab.el.addEventListener('pointerdown', (e) => this.tabDown(tab, e));
    tab.el.addEventListener('auxclick', (e) => { if (e.button === 1) this.closeTab(tab); });
    tab.el.addEventListener('contextmenu', (e) => { e.preventDefault(); this.tabMenu(tab, { x: e.clientX, y: e.clientY }); });
    tab.el.addEventListener('dblclick', (e) => { if (!e.target.closest('.tab-close')) this.renameTab(tab); });
    const i = at ?? (this.S.newTabPosition === 'afterCurrentTab' && this.active ? this.tabs.indexOf(this.active) + 1 : this.tabs.length);
    this.tabs.splice(i, 0, tab);
    this.strip.insertBefore(tab.el, this.tabs[i + 1]?.el || null);
    this.views.append(tab.view);
    this.renderTab(tab);
    if (!quiet) {
      const w = tab.el.offsetWidth;
      animate(tab.el, [{ minWidth: '0', maxWidth: '0', opacity: 0 }, { minWidth: '0', maxWidth: w + 'px', opacity: 1 }], 200, EASE_OUT);
    }
    if (focus || !this.active) this.activate(tab, { quiet });
    this.syncChrome();
  }

  activate(tab, { quiet } = {}) {
    if (!tab || tab === this.active) { this.focusActive(); return; }
    this.active = tab;
    tab.bell = false;
    this.mru = [tab, ...this.mru.filter((t) => t !== tab)];
    for (const t of this.tabs) {
      t.el.setAttribute('aria-selected', String(t === tab));
      t.view.classList.toggle('active', t === tab);
    }
    leaves(tab.root).forEach((p) => p.opened && p.fit());
    this.renderTab(tab);
    tab.el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    if (!quiet && tab.kind === 'settings') tab.settings.enter();
    this.updateBackdrop();
    this.syncChrome();
    this.focusActive();
  }

  renderTab(tab) {
    if (!tab.el) return;
    const p = tab.pane;
    tab.title = tab.custom || (tab.kind === 'settings' ? 'Settings' : p.title);
    tab.icon = p?.p.icon;
    if (tab.label.textContent !== tab.title) tab.label.textContent = tab.title;
    tab.el.title = tab.title;
    const pr = tab.kind === 'term' && leaves(tab.root).map((x) => x.progress).find(Boolean);
    const key = JSON.stringify([tab.kind, tab.icon, pr, tab.bell, tab.zoomed, this.broadcast === tab]);
    if (tab.iconKey !== key) {
      tab.iconKey = key;
      const ring = pr && h('span.ring', { class: ['', '', 'error', 'busy', 'paused'][pr.state], style: { '--p': String(pr.value) } });
      tab.iconBox.replaceChildren(...[tab.bell && icon('warning_20', 'bell'), tab.zoomed && icon('full_screen_maximize_20'), this.broadcast === tab && icon('tab_desktop_multiple_20'),
        ring || (tab.kind === 'settings' ? icon('settings_20') : profileIcon(tab.icon, this.sys.home))].filter(Boolean));
    }
    this.paintTab(tab);
  }

  paintTab(tab) {
    const color = tab.color || (tab.pane?.p.tabColor && isHex(tab.pane.p.tabColor) ? tab.pane.p.tabColor : '');
    const st = tab.el.style;
    st.setProperty('--tab-tint', color ? `rgba(${hexToRgb(color).join(', ')}, 0.3)` : 'transparent');
    st.setProperty('--tab-tint-hover', color ? `rgba(${hexToRgb(color).join(', ')}, 0.5)` : 'var(--subtle)');
    let bg, onLight;
    if (color) { bg = color; onLight = luminance(color) > 0.35; }
    else if (tab.kind === 'settings') { bg = 'var(--settings-bg)'; onLight = !this.dark; }
    else {
      const { background } = tab.pane.scheme;
      const row = getComputedStyle(this.titlebar), alpha = this.titlebar.classList.contains('acrylic') ? parseFloat(row.getPropertyValue('--row-alpha')) : 1;
      bg = matchOver(background, tab.pane.p.opacity / 100, row.getPropertyValue('--row').trim(), alpha);
      onLight = luminance(background) > 0.35;
    }
    st.setProperty('--tab-active', bg);
    st.setProperty('--tab-fg', onLight ? '#000000E4' : '#FFFFFF');
  }
  paintActiveTab() { if (this.active?.el) this.paintTab(this.active); }

  async closeTab(tab, { force } = {}) {
    if (!tab || tab.closing) return;
    if (tab.settings?.dirty && !force) {
      const r = await showDialog({ title: 'You have unsaved changes', primary: 'Save', secondary: 'Discard changes', body: 'Do you want to save your settings before closing this tab?' });
      if (!r) return;
      if (r === 'primary') { if (!(await tab.settings.save())) return; } else tab.settings.discard();
    }
    const all = leaves(tab.root);
    if (!force && all.length > 1 && this.S['warning.confirmOnClose'] !== 'never' || (!force && tab.kind === 'term' && this.S['warning.confirmOnClose'] === 'always')) {
      if (!(await showDialog({ title: all.length > 1 ? 'Do you want to close all panes in this tab?' : 'Do you want to close this tab?', primary: 'Close', body: [] }))) return;
    }
    if (tab.closing) return;
    if (this.tabs.length === 1) { this.closing = true; await this.windowMotion('close'); wt.win.destroy(); return; }
    if (tab.kind === 'term') { this.closed.push(await this.serializeTab(tab, {})); this.closed = this.closed.slice(-20); }
    this.dropTab(tab);
    all.forEach((p) => p.dispose());
  }

  /** Remove the tab from the window; the caller decides what happens to its panes. */
  dropTab(tab) {
    tab.closing = true;
    const i = this.tabs.indexOf(tab);
    if (i < 0) return;
    this.tabs.splice(i, 1);
    this.mru = this.mru.filter((t) => t !== tab);
    if (this.broadcast === tab) this.broadcast = null;
    if (this.active === tab) { this.active = null; this.activate(this.S.tabSwitcherMode === 'mru' ? this.mru[0] : this.tabs[Math.min(i, this.tabs.length - 1)]); }
    tab.view.remove();
    const w = tab.el.offsetWidth;
    tab.el.classList.add('leaving');
    animate(tab.el, [{ minWidth: '0', maxWidth: w + 'px', opacity: 1 }, { minWidth: '0', maxWidth: '0', opacity: 0 }], 167, EASE_OUT, { fill: 'forwards' }).then(() => tab.el.remove());
    this.syncChrome();
  }

  async serializeTab(tab, opts) { return { root: await serializeTree(tab.root, opts), title: tab.custom, color: tab.color }; }
  async restore(layout) {
    for (const t of layout.tabs) { try { await this.newTab(t, { quiet: true, focus: false }); } catch (e) { console.error(e); } }
    this.activate(this.tabs[layout.active] || this.tabs[0], { quiet: true });
  }

  async tearOut(tab, at) {
    if (tab.kind !== 'term' || this.tabs.length < 2) return;
    const all = leaves(tab.root), layout = await this.serializeTab(tab, { live: true });
    this.dropTab(tab);
    all.forEach((p) => p.dispose({ keepPty: true }));
    wt.win.create({ layout: { tabs: [layout], active: 0 }, at });
  }

  tabDown(tab, e) {
    if (e.button !== 0 || e.target.closest('.tab-close, input')) return;
    this.activate(tab);
    const startX = e.clientX, startY = e.clientY, el = tab.el;
    let dragging = false, grab = 0;
    const move = (ev) => {
      if (!dragging) {
        if (Math.abs(ev.clientX - startX) < 6 && Math.abs(ev.clientY - startY) < 12) return;
        dragging = true;
        grab = startX - el.getBoundingClientRect().left;
        el.setPointerCapture(e.pointerId);
        el.classList.add('dragging');
      }
      const place = () => { el.style.transform = ''; const r = el.getBoundingClientRect(); const s = this.strip.getBoundingClientRect(); el.style.transform = `translateX(${Math.max(s.left - r.left, Math.min(ev.clientX - grab - r.left, s.right - r.width - r.left))}px)`; };
      place();
      const r = el.getBoundingClientRect(), mid = r.left + r.width / 2, i = this.tabs.indexOf(tab);
      const left = this.tabs[i - 1], right = this.tabs[i + 1];
      const c = (t) => t.el.offsetLeft - this.strip.scrollLeft + this.strip.offsetLeft + t.el.offsetWidth / 2;
      const to = left && mid < c(left) ? i - 1 : right && mid > c(right) ? i + 1 : i;
      if (to !== i) { this.reorder(tab, to, 167); place(); }
    };
    const up = (ev) => {
      el.removeEventListener('pointermove', move);
      removeEventListener('pointermove', move);
      removeEventListener('pointerup', up);
      removeEventListener('pointercancel', up);
      if (!dragging) return;
      const from = el.style.transform;
      el.classList.remove('dragging');
      el.style.transform = '';
      animate(el, [{ transform: from }, { transform: 'none' }], 167);
      if (ev.type === 'pointerup' && (ev.clientY > this.titlebar.offsetHeight + 60 || ev.clientY < -40 || ev.clientX < -40 || ev.clientX > innerWidth + 40)) this.tearOut(tab, { x: Math.round(ev.screenX), y: Math.round(ev.screenY) });
    };
    addEventListener('pointermove', move);
    addEventListener('pointerup', up);
    addEventListener('pointercancel', up);
  }
  reorder(tab, to, ms = 200) {
    const i = this.tabs.indexOf(tab);
    to = Math.max(0, Math.min(this.tabs.length - 1, to));
    if (i === to) return;
    this.tabs.splice(i, 1);
    this.tabs.splice(to, 0, tab);
    const dragging = tab.el.classList.contains('dragging');
    flip(this.tabs.filter((t) => t !== tab || !dragging).map((t) => t.el), () => {
      // Move the neighbours, not the dragged element: moving that would drop its pointer capture.
      if (to > i) for (const t of this.tabs.slice(i, to)) this.strip.insertBefore(t.el, tab.el);
      else for (const t of this.tabs.slice(to + 1, i + 1).reverse()) tab.el.after(t.el);
    }, ms);
  }

  renameTab(tab) {
    if (tab.kind !== 'term') return;
    const input = h('input.textbox.tab-rename', { type: 'text', 'aria-label': 'Tab title' });
    input.value = tab.title;
    const done = (ok) => { if (!input.isConnected) return; if (ok) tab.custom = input.value.trim(); input.replaceWith(tab.label); this.renderTab(tab); this.focusActive(); };
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') done(true); else if (e.key === 'Escape') done(false); e.stopPropagation(); });
    input.addEventListener('blur', () => done(true));
    tab.label.replaceWith(input);
    input.focus();
    input.select();
  }
  tabColor(tab) {
    const set = (c) => { tab.color = c; this.renderTab(tab); };
    openFlyout(h('div.picker-flyout', h('div', colorPicker(tab.color || '#0078D4', set, TAB_COLORS), h('button.btn.wide', { onclick: () => { set(''); closeFlyouts(); } }, 'Reset'))), tab.el);
  }
  tabMenu(tab, at) {
    const term = tab.kind === 'term', i = this.tabs.indexOf(tab);
    openMenu([
      term && { label: 'Change tab color', icon: 'color_20', action: () => setTimeout(() => this.tabColor(tab)) },
      term && { label: 'Rename tab', icon: 'rename_20', action: () => setTimeout(() => this.renameTab(tab)) },
      term && { label: 'Duplicate tab', icon: 'copy_20', action: () => this.duplicateTab(tab) },
      term && { label: 'Split tab', icon: 'split_vertical_20', action: () => { this.activate(tab); this.split('auto', null, true); } },
      term && { label: 'Move tab to new window', icon: 'window_new_20', disabled: this.tabs.length < 2, action: () => this.tearOut(tab) },
      term && { label: 'Export text', icon: 'arrow_export_20', action: () => this.exportText(tab.pane) },
      term && { label: 'Find', icon: 'search_16', action: () => { this.activate(tab); tab.pane.find(); } },
      term && '-',
      { label: 'Close', items: [
        { label: 'Close tabs to the right', disabled: i === this.tabs.length - 1, action: () => this.closeMany(this.tabs.slice(i + 1)) },
        { label: 'Close other tabs', disabled: this.tabs.length < 2, action: () => this.closeMany(this.tabs.filter((t) => t !== tab)) },
      ] },
      { label: 'Close tab', icon: 'dismiss_16', keys: this.keysFor('Terminal.ClosePane'), action: () => this.closeTab(tab) },
    ], at);
  }
  async closeMany(tabs) { for (const t of tabs) await this.closeTab(t); }
  async duplicateTab(tab = this.active) {
    if (tab?.kind !== 'term') return;
    const p = tab.pane, cwd = p.pty && (await wt.pty.cwd(p.pty));
    this.newTab({ profile: p.profile, cwd, overrides: { ...p.overrides }, color: tab.color, title: tab.custom });
  }
  exportText(p) { p.term.selectAll(); const text = p.term.getSelection(); p.term.clearSelection(); wt.sys.saveText(text.trimEnd() + '\n'); }

  // ---- panes -------------------------------------------------------------------------
  get pane() { return this.active?.kind === 'term' ? this.active.pane : null; }
  focusPane(p) {
    const t = p.tab;
    if (!t || p.leaving) return;
    if (t.pane !== p) { t.pane = p; this.renderTab(t); this.syncChrome(); }
    this.markPanes(t);
    if (this.S.focusFollowMouse && !hasFlyout() && !dialogOpen()) p.focus();
  }
  markPanes(t) {
    const all = leaves(t.root);
    for (const p of all) {
      p.el.classList.toggle('focused', p === t.pane && all.length > 1);
      p.el.classList.toggle('many', all.length > 1);
      p.el.classList.toggle('zoomed', !!t.zoomed && p === t.pane);
      if (p !== t.pane) p.term.element?.classList.remove('column-select'); // xterm misses the Alt key-up
      p.el.classList.toggle('broadcast', this.broadcast === t && all.length > 1);
    }
  }
  focusActive() {
    const t = this.active;
    if (!t || dialogOpen() || paletteOpen() || hasFlyout()) return;
    if (t.kind !== 'term') return;
    this.markPanes(t);
    if (document.activeElement?.closest?.('.search-box, .tab-rename')) return;
    t.pane.focus();
  }
  async split(side, profile, duplicate) {
    const tab = this.active, from = this.pane;
    if (!from) return;
    if (tab.zoomed) this.zoomPane();
    const o = profile ? { profile } : { profile: duplicate ? from.profile : this.defaultProfile() };
    if (duplicate) { o.overrides = { ...from.overrides }; if (from.pty) o.cwd = await wt.pty.cwd(from.pty); }
    if (from.el.offsetWidth < 120 || from.el.offsetHeight < 60) return;
    const p = this.makePane(o);
    p.tab = tab;
    await loadFont(p.p);
    const motionDone = splitPane(this, tab, from, side, p);
    tab.pane = p;
    this.renderTab(tab);
    this.updateBackdrop();
    this.focusActive();
    await motionDone;
    p.fit();
    await p.start();
  }
  async closePane(p, { force } = {}) {
    const tab = p?.tab;
    if (!tab || p.leaving || !this.tabs.includes(tab)) return;
    if (tab.root === p) return this.closeTab(tab, { force });
    if (tab.zoomed) this.zoomPane(tab);
    if (tab.pane === p) tab.pane = neighbour(tab, p, 'previousInOrder');
    this.focusActive();
    await removePane(this, tab, p, () => p.dispose());
    this.renderTab(tab);
    this.markPanes(tab);
    this.updateBackdrop();
    this.focusActive();
  }
  zoomPane(tab = this.active) {
    if (tab?.kind !== 'term' || (tab.root === tab.pane && !tab.zoomed)) return;
    tab.zoomed = !tab.zoomed;
    this.markPanes(tab);
    this.renderTab(tab);
  }
  broadcastTargets(p) { return this.broadcast && this.broadcast === p.tab ? leaves(p.tab.root) : [p]; }
  paneChanged(p) { if (p.tab) { this.renderTab(p.tab); if (p.tab === this.active) this.syncChrome(); } }
  paneBell(p) { if (p.tab !== this.active) { p.tab.bell = true; this.renderTab(p.tab); } }
  adjustOpacity(p, v) { p.overrides.opacity = v; p.applyStyle(); this.updateBackdrop(); }
  paneMenu(p, at) {
    const has = p.term.hasSelection();
    openMenu([
      { label: 'Copy', icon: 'copy_20', disabled: !has, keys: this.keysFor('Terminal.CopyToClipboard'), action: () => p.copy() },
      { label: 'Paste', icon: 'clipboard_paste_20', keys: this.keysFor('Terminal.PasteFromClipboard'), action: () => p.paste() },
      has && { label: 'Web search', icon: 'globe_search_20', action: () => this.run({ action: 'searchWeb' }) },
      '-',
      { label: 'Split pane', icon: 'split_vertical_20', items: [
        { label: 'Split pane right', icon: 'layout_column_two_20', action: () => this.split('right', null, true) },
        { label: 'Split pane down', icon: 'layout_row_two_20', action: () => this.split('down', null, true) },
        '-', ...this.S.profiles.filter((x) => !x.hidden).map((x) => ({ label: x.name, iconEl: profileIcon(x.icon, this.sys.home), action: () => this.split('auto', x) })),
      ] },
      { label: 'Duplicate tab', icon: 'copy_20', action: () => this.duplicateTab() },
      '-',
      { label: 'Find...', icon: 'search_16', action: () => setTimeout(() => p.find()) },
      { label: 'Clear buffer', icon: 'delete_20', action: () => p.term.clear() },
      { label: 'Close pane', icon: 'dismiss_16', action: () => this.closePane(p) },
    ], at);
  }

  // ---- menus and palette ------------------------------------------------------------------
  keysFor(id) { for (const [k, v] of this.S.keys) if (v === id) return prettyKeys(k); return ''; }
  dropdown(keyboard) {
    const list = this.S.profiles.filter((p) => !p.hidden);
    openMenu([
      ...list.map((p) => ({ label: p.name, iconEl: profileIcon(p.icon, this.sys.home), keys: this.keysFor('Terminal.OpenNewTabProfile' + this.S.profiles.indexOf(p)), action: () => (this.altDown ? this.split('auto', p) : this.newTab({ profile: p })) })),
      '-',
      { label: 'Settings', icon: 'settings_20', keys: this.keysFor('Terminal.OpenSettingsUI'), action: () => this.openSettings() },
      { label: 'Command palette', icon: 'apps_list_20', keys: this.keysFor('Terminal.ToggleCommandPalette'), action: () => this.palette() },
      { label: 'About', icon: 'info_20', action: () => this.about() },
    ], this.dropBtn, { keyboard });
  }
  palette() {
    if (paletteOpen()) { closePalette(); return; }
    const keys = new Map();
    for (const [k, id] of this.S.keys) keys.set(id, [...(keys.get(id) || []), k]);
    const profiles = this.S.profiles.filter((p) => !p.hidden), pic = (p) => () => profileIcon(p.icon, this.sys.home);
    openPalette([
      ...this.S.actions.filter((a) => !/^Terminal\.OpenNewTabProfile/.test(a.id)).map((a) => ({ name: a.name, keys: keys.get(a.id), run: () => this.run(a.command) })),
      { name: 'New tab...', items: profiles.map((p) => ({ name: p.name, iconEl: pic(p), run: () => this.newTab({ profile: p }) })) },
      { name: 'Split pane...', items: profiles.map((p) => ({ name: p.name, iconEl: pic(p), run: () => this.split('auto', p) })) },
      { name: 'Select color scheme...', items: this.S.schemes.map((s) => ({ name: s.name, iconEl: () => h('span.icon.dots', { style: { background: `linear-gradient(135deg, ${s.background} 50%, ${s.blue} 50%)` } }), run: () => { if (this.pane) { this.pane.overrides.colorScheme = s.name; this.pane.refresh(); this.renderTab(this.active); } } })) },
    ].sort((a, b) => a.name.localeCompare(b.name)));
  }
  about() {
    const s = this.sys;
    showDialog({ title: 'WTerminal', close: 'OK', body: [
      h('p', `Version ${s.version}`), h('p', `Electron ${s.electron} · Chromium ${s.chrome}`),
      h('p', `Blur: ${s.compositorBlur ? 'KWin compositor' : 'desktop wallpaper'} · ${s.desktop || 'unknown desktop'} (${s.x11 ? 'X11/XWayland' : 'Wayland'})`),
      h('p.dim', 'An independent project that recreates the look of Windows Terminal. Not affiliated with Microsoft.')] });
  }
  openSettings(page) {
    let tab = this.tabs.find((t) => t.kind === 'settings');
    if (!tab) {
      tab = { kind: 'settings', root: null, title: 'Settings', color: '', custom: '' };
      tab.settings = new SettingsPage(this, tab);
      tab.content = tab.settings.el;
      this.addTab(tab);
    } else this.activate(tab);
    if (page) tab.settings.go(page);
  }

  // ---- actions --------------------------------------------------------------------------------
  /** Returns false when the key should go to the program in the terminal instead. */
  run(cmd, key) {
    const p = this.pane, tab = this.active, n = this.tabs.length, i = this.tabs.indexOf(tab);
    const go = (d) => { if (n > 1) this.activate(this.tabs[(i + d + n) % n]); };
    const tabSwitch = (d) => {
      if (n < 2) return;
      const mode = this.S.tabSwitcherMode;
      if (mode === 'disabled' || !key?.ctrlKey || key.key !== 'Tab') return go(d);
      const list = mode === 'mru' ? this.mru : this.tabs, at = list.indexOf(tab);
      tabSwitcher([...list], (at + d + n) % n, (t) => this.activate(t), this.sys.home);
    };
    switch (cmd.action) {
      case 'newTab': {
        const prof = cmd.index != null ? this.S.profiles.filter((x) => !x.hidden)[cmd.index] : cmd.profile ? this.findProfile(cmd.profile) : this.defaultProfile();
        if (prof) this.newTab({ profile: prof, cwd: cmd.startingDirectory, title: cmd.tabTitle, color: cmd.tabColor });
        break;
      }
      case 'newWindow': wt.win.create({}); break;
      case 'openNewTabDropdown': this.dropdown(true); break;
      case 'duplicateTab': this.duplicateTab(); break;
      case 'closeTab': this.closeTab(tab); break;
      case 'closeOtherTabs': this.closeMany(this.tabs.filter((t) => t !== tab)); break;
      case 'closeTabsAfter': this.closeMany(this.tabs.slice(i + 1)); break;
      case 'restoreLastClosed': { const t = this.closed.pop(); if (t) this.newTab(t); break; }
      case 'nextTab': tabSwitch(1); break;
      case 'prevTab': tabSwitch(-1); break;
      case 'switchToTab': { const t = cmd.index < 0 ? this.tabs.at(-1) : this.tabs[cmd.index]; if (t) this.activate(t); break; }
      case 'moveTab': if (cmd.window) this.tearOut(tab); else this.reorder(tab, i + (cmd.direction === 'backward' ? -1 : 1)); break;
      case 'openTabRenamer': this.renameTab(tab); break;
      case 'openTabColorPicker': if (p) this.tabColor(tab); break;
      case 'splitPane': this.split(cmd.split || 'auto', cmd.profile && this.findProfile(cmd.profile), cmd.splitMode === 'duplicate'); break;
      case 'closePane': if (p) this.closePane(p); else this.closeTab(tab); break;
      case 'closeOtherPanes': if (p) leaves(tab.root).filter((x) => x !== p).reduce((q, x) => q.then(() => this.closePane(x)), Promise.resolve()); break;
      case 'resizePane': if (!p || !resizePane(p, cmd.direction)) return false; break;
      case 'moveFocus': {
        if (!p || tab.root === p) return false;
        const to = neighbour(tab, p, cmd.direction);
        if (!to) return false;
        if (tab.zoomed) this.zoomPane();
        this.focusPane(to); to.focus();
        break;
      }
      case 'togglePaneZoom': this.zoomPane(); break;
      case 'toggleSplitOrientation': if (p?.parent) { p.parent.dir = p.parent.dir === 'row' ? 'col' : 'row'; p.parent.layout(); } break;
      case 'toggleBroadcastInput': if (p) { this.broadcast = this.broadcast === tab ? null : tab; this.tabs.forEach((t) => { this.renderTab(t); if (t.root) this.markPanes(t); }); } break;
      case 'restartConnection': p?.restart(); break;
      case 'copy': if (!p || !p.copy()) return !!key?.shiftKey && p; break;
      case 'paste': if (!p) return false; p.paste(key && key.ctrlKey && !key.shiftKey ? '\x16' : null); break;
      case 'selectAll': p?.term.selectAll(); break;
      case 'find': p?.find(); break;
      case 'searchWeb': { const q = p?.term.getSelection().trim(); if (q) wt.sys.openExternal(this.S.searchWebDefaultQueryUrl.replace('%s', encodeURIComponent(q))); break; }
      case 'showContextMenu': if (p) { const r = p.el.getBoundingClientRect(); this.paneMenu(p, { x: r.left + 40, y: r.top + 40 }); } break;
      case 'scroll': if (!p) return false; if (cmd.lines) p.term.scrollLines(cmd.lines); else if (cmd.pages) p.term.scrollPages(cmd.pages); else if (cmd.to === 'top') p.term.scrollToTop(); else p.term.scrollToBottom(); break;
      case 'clearBuffer': p?.term.clear(); break;
      case 'exportBuffer': if (p) this.exportText(p); break;
      case 'adjustFontSize': p?.adjustFont(cmd.delta); break;
      case 'resetFontSize': p?.adjustFont(0); break;
      case 'adjustUiScale': this.setScale(this.S.uiScale + cmd.delta); break;
      case 'adjustOpacity': if (p) this.adjustOpacity(p, cmd.opacity); break;
      case 'toggleRetroEffect': if (p) { p.overrides.retroTerminalEffect = !p.p.retroTerminalEffect; p.applyStyle(); } break;
      case 'sendInput': if (p) p.input(String(cmd.input ?? '')); break;
      case 'toggleFullscreen': wt.win.fullscreen(); break;
      case 'toggleFocusMode': this.focusMode = !this.focusMode; this.applyWindowState(); break;
      case 'toggleAlwaysOnTop': wt.win.alwaysOnTop(!this.winState.alwaysOnTop); break;
      case 'commandPalette': this.palette(); break;
      case 'openSettings': if (cmd.target === 'settingsFile') wt.settings.openFile(); else this.openSettings(); break;
      case 'openAbout': this.about(); break;
      case 'closeWindow': this.requestClose(); break;
      case 'quit': wt.win.quit(); break;
      default: toast(`Unknown action: ${cmd.action}`);
    }
    return true;
  }
  setScale(v) {
    v = Math.min(300, Math.max(50, v));
    const open = this.tabs.find((t) => t.settings)?.settings;
    if (open) open.setGlobal('uiScale', v, true);
    this.save({ ...this.user, uiScale: v });
    toast(`Interface scale: ${v}%`);
  }

  onKey(e) {
    this.altDown = e.altKey;
    if (dialogOpen() || hasFlyout() || document.querySelector('.key-capture')) return;
    const combo = eventKeys(e);
    if (!combo) return;
    const id = this.S.keys.get(combo);
    if (paletteOpen()) { if (id === 'Terminal.ToggleCommandPalette') { closePalette(); e.preventDefault(); } return; }
    if (!id) return;
    // While typing in a text field only window-level shortcuts apply.
    const field = e.target.closest?.('input, textarea');
    if (field && !field.classList.contains('xterm-helper-textarea') && !/Tab|Settings|Palette|Window|Fullscreen|UiScale|Quit/.test(id)) return;
    if (!this.pane && ['Terminal.CopyToClipboard', 'Terminal.PasteFromClipboard'].includes(id)) return;
    if (e.isComposing) return;
    const a = this.S.actions.find((x) => x.id === id);
    if (!a || this.run(a.command, e) === false) return;
    e.preventDefault();
    e.stopImmediatePropagation();
  }
}

const app = new App();
app.start().catch((e) => { console.error(e); document.body.append(h('pre.fatal', String(e.stack || e))); wt.win.ready({ width: 900, height: 500 }); });
