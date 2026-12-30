import { PROFILE, resolve, normalizeProfile, normalizeKeys, parseJsonc } from '../shared/defaults.js';
import { h, icon, animate, EASE_OUT, EASE_POINT, isHex, luminance } from './dom.js';
import { toggle, checkbox, combo, slider, textbox, numberbox, colorButton, showDialog, toast, openFlyout, closeFlyouts } from './controls.js';
import { profileIcon, SHELL_ICONS } from './icons-profile.js';
import { schemeOf, fontStack } from './pane.js';
import { prettyKeys } from './palette.js';
import { eventKeys } from './keys.js';

const wt = window.wt;
const clone = (x) => JSON.parse(JSON.stringify(x));
const ANSI = ['black', 'red', 'green', 'yellow', 'blue', 'purple', 'cyan', 'white'];
const BRIGHT = ANSI.map((c) => 'bright' + c[0].toUpperCase() + c.slice(1));
const ACCENTS = ['#FFB900', '#FF8C00', '#F7630C', '#CA5010', '#E74856', '#E81123', '#EA005E', '#C30052', '#E3008C', '#C239B3', '#881798', '#744DA9', '#8764B8', '#6B69D6', '#0078D4', '#0063B1', '#0099BC', '#00B7C3', '#00B294', '#018574', '#10893E', '#107C10', '#498205', '#567C73', '#7A7574', '#5D5A58', '#4A5459'];
let fontList = null;

export class SettingsPage {
  constructor(app, tab) {
    this.app = app;
    this.tab = tab;
    this.base = clone(app.user);
    this.draft = clone(app.user);
    this.path = ['startup'];
    this.nav = h('nav.nav', { 'aria-label': 'Settings' });
    this.title = h('div.crumbs');
    this.page = h('div.page');
    this.scroller = h('div.page-scroll', this.page);
    this.saveBtn = h('button.btn.accent', { onclick: () => this.save() }, 'Save');
    this.discardBtn = h('button.btn', { onclick: () => this.discard() }, 'Discard changes');
    this.note = h('span.unsaved', icon('info_20'), 'You have unsaved changes. The window shows a preview.');
    this.menuBtn = h('button.icon-btn.nav-toggle', { title: 'Navigation', onclick: () => this.el.classList.toggle('nav-open') }, icon('navigation_20'));
    this.el = h('div.settings', this.nav, h('div.settings-main', h('header', this.menuBtn, this.title), this.scroller, h('footer', this.note, this.discardBtn, this.saveBtn)));
    this.el.addEventListener('keydown', (e) => { if (e.ctrlKey && e.code === 'KeyS') { e.preventDefault(); this.save(); } });
    this.renderNav();
    this.renderPage();
    this.updateFooter();
    if (!fontList) wt.sys.fonts().then((f) => { fontList = f; this.renderPage(); });
  }

  // ---- draft ---------------------------------------------------------------------
  get S() { return resolve(this.draft); }
  get dirty() { return JSON.stringify(this.draft) !== JSON.stringify(this.base); }
  changed() {
    this.updateFooter();
    this.app.preview = this.draft;
    if (this.pending) return;
    this.pending = requestAnimationFrame(() => { this.pending = 0; if (this.app.preview) this.app.applySettings(this.draft); this.paintPreview(); });
  }
  updateFooter() {
    const d = this.dirty;
    this.saveBtn.disabled = this.discardBtn.disabled = !d;
    this.note.classList.toggle('show', d);
  }
  setGlobal(key, value, silent) {
    for (const o of silent ? [this.draft, this.base] : [this.draft]) o[key] = value;
    if (silent) this.renderPage(); else this.changed();
  }
  profileNode(id) {
    const d = this.draft;
    if (!d.profiles || Array.isArray(d.profiles)) d.profiles = { defaults: {}, list: Array.isArray(d.profiles) ? d.profiles : [] };
    d.profiles.defaults ??= {};
    d.profiles.list ??= [];
    return id === 'defaults' ? d.profiles.defaults : d.profiles.list.find((p) => (p.guid || p.name) === id);
  }
  setProfile(id, key, value) {
    const node = this.profileNode(id);
    if (!node) return;
    // Flatten Windows Terminal's nested "font" object once one of its values is edited.
    if (node.font && key.startsWith('font')) { const n = normalizeProfile(node); delete node.font; Object.assign(node, n); }
    if (value === undefined) delete node[key]; else node[key] = value;
    this.changed();
  }
  async save() {
    if (!this.dirty) return true;
    const next = clone(this.draft);
    if (!(await this.app.save(next))) return false;
    this.base = clone(next);
    this.updateFooter();
    this.renderNav();
    return true;
  }
  discard() {
    this.draft = clone(this.base);
    this.app.preview = null;
    this.app.applySettings();
    this.renderNav();
    if (this.path[0] === 'profile' && !this.profileNode(this.path[1])) this.path = ['startup'];
    this.renderPage();
    this.updateFooter();
  }
  externalChange(user) {
    if (JSON.stringify(user) === JSON.stringify(this.draft)) { this.base = clone(user); this.updateFooter(); return; }
    if (this.dirty) { this.base = clone(user); this.changed(); return; }
    this.base = clone(user);
    this.draft = clone(user);
    this.renderNav();
    this.renderPage();
  }

  // ---- navigation -------------------------------------------------------------------
  enter() { animate(this.el, [{ opacity: 0 }, { opacity: 1 }], 167, 'linear'); this.slideIn(); }
  slideIn() { animate(this.page, [{ transform: 'translateY(40px)', opacity: 0 }, { transform: 'none', opacity: 1 }], 300, 'cubic-bezier(0.1, 0.9, 0.2, 1)'); }
  go(...path) {
    this.path = path;
    this.el.classList.remove('nav-open');
    this.selectNav();
    this.renderPage();
    this.scroller.scrollTop = 0;
    this.slideIn();
  }
  renderNav() {
    const item = (path, glyph, label) => h('button.nav-item', { 'data-path': path.join('/'), onclick: () => this.go(...path) }, typeof glyph === 'string' ? icon(glyph) : glyph, h('span', label));
    const search = h('input.textbox.nav-search', { type: 'text', placeholder: 'Find a setting', spellcheck: 'false', 'aria-label': 'Find a setting' });
    const showResults = () => {
      const q = search.value.trim().toLowerCase();
      if (!q) { closeFlyouts(); return; }
      const words = q.split(/\s+/);
      const hits = this.index().filter((x) => words.every((w) => x.text.includes(w))).slice(0, 12);
      const el = h('div.menu.search-results', { style: { width: search.offsetWidth + 80 + 'px' } }, h('div.menu-body', hits.length ? hits.map((x) => h('button.menu-item.tall', { tabindex: '-1', onclick: () => { search.value = ''; closeFlyouts(); this.go(...x.path); this.reveal(x.label); } }, h('span.menu-label', x.label, h('small', x.where)))) : h('div.palette-empty', 'No results')));
      openFlyout(el, search, {});
      search.focus();
    };
    search.addEventListener('input', showResults);
    search.addEventListener('keydown', (e) => {
      const first = document.querySelector('.search-results .menu-item');
      if ((e.key === 'Enter') && first) first.click();
      else if (e.key === 'Escape') { search.value = ''; closeFlyouts(); }
    });
    this.nav.replaceChildren(
      h('div.nav-search-box', search, icon('search_16')),
      h('div.nav-scroll', h('span.nav-pill'),
        item(['startup'], 'rocket_20', 'Startup'), item(['interaction'], 'cursor_click_20', 'Interaction'), item(['personalization'], 'paint_brush_20', 'Personalization'),
        item(['schemes'], 'color_20', 'Color schemes'), item(['rendering'], 'top_speed_20', 'Rendering'), item(['shortcuts'], 'keyboard_20', 'Shortcuts'),
        h('div.nav-header', 'Profiles'), item(['profile', 'defaults'], 'layer_20', 'Defaults'),
        (this.draft.profiles?.list || []).map((p) => item(['profile', p.guid || p.name], profileIcon(p.icon, this.app.sys.home), p.name || 'Profile')),
        item(['new-profile'], 'add_20', 'Add a new profile')),
      h('button.nav-item.nav-foot', { onclick: () => wt.settings.openFile() }, icon('code_20'), h('span', 'Open JSON file')));
    this.selectNav(true);
  }
  selectNav(quiet) {
    const key = this.path.slice(0, 2).join('/'), pill = this.nav.querySelector('.nav-pill');
    let row;
    for (const b of this.nav.querySelectorAll('.nav-item')) { const on = b.dataset.path === key; b.setAttribute('aria-current', on ? 'page' : 'false'); if (on) row = b; }
    if (!row) { pill.style.opacity = 0; return; }
    const place = () => {
      const from = parseFloat(pill.style.top), to = row.offsetTop + row.offsetHeight / 2 - 8;
      pill.style.opacity = 1;
      pill.style.top = to + 'px';
      if (quiet || !Number.isFinite(from) || from === to) return;
      // The WinUI indicator stretches towards the target and then lets go of its old end.
      const lo = Math.min(from, to), span = Math.abs(to - from) + 16;
      animate(pill, [{ top: from + 'px', height: '16px' }, { top: lo + 'px', height: span + 'px', offset: 0.33 }, { top: to + 'px', height: '16px' }], 400, EASE_POINT);
    };
    row.offsetTop || !quiet ? place() : requestAnimationFrame(place);
  }
  index() {
    const S = this.S, out = [];
    const add = (path, where, items) => { for (const i of items) if (i.label) out.push({ path, where, label: i.label, text: `${i.label} ${i.help || ''} ${where}`.toLowerCase() }); };
    add(['startup'], 'Startup', this.startup(S));
    add(['interaction'], 'Interaction', this.interaction(S));
    add(['personalization'], 'Personalization', this.personalization(S));
    add(['rendering'], 'Rendering', this.rendering(S));
    add(['profile', 'defaults'], 'Profile defaults', this.profileGeneral(S, 'defaults'));
    add(['profile', 'defaults', 'appearance'], 'Profile defaults > Appearance', this.profileAppearance(S, 'defaults'));
    add(['profile', 'defaults', 'advanced'], 'Profile defaults > Advanced', this.profileAdvanced(S, 'defaults'));
    for (const s of S.schemes) out.push({ path: ['schemes', s.name], where: 'Color schemes', label: s.name, text: (s.name + ' color scheme').toLowerCase() });
    for (const a of S.actions) out.push({ path: ['shortcuts'], where: 'Shortcuts', label: a.name, text: (a.name + ' shortcut').toLowerCase() });
    return out;
  }
  reveal(label) {
    const row = [...this.page.querySelectorAll('.card, .binding')].find((c) => c.dataset.label === label);
    if (!row) return;
    row.scrollIntoView({ block: 'center' });
    animate(row, [{ boxShadow: '0 0 0 2px var(--accent)' }, { boxShadow: '0 0 0 2px var(--accent)', offset: 0.7 }, { boxShadow: '0 0 0 2px transparent' }], 1500, 'linear');
  }

  // ---- page building ---------------------------------------------------------------------
  crumbs(parts) {
    this.title.replaceChildren(...parts.flatMap(([label, path], i) => [i && icon('chevron_right_16'), path ? h('button.crumb', { onclick: () => this.go(...path) }, label) : h('h1.crumb', label)].filter(Boolean)));
  }
  renderPage() {
    const [name, arg, sub] = this.path, S = this.S;
    this.preview = null;
    const pages = { startup: ['Startup', () => this.startup(S)], interaction: ['Interaction', () => this.interaction(S)], personalization: ['Personalization', () => this.personalization(S)], rendering: ['Rendering', () => this.rendering(S)] };
    if (pages[name]) { this.crumbs([[pages[name][0]]]); this.fill(pages[name][1]()); } else if (name === 'schemes') this.schemesPage(S, arg);
    else if (name === 'shortcuts') this.shortcutsPage(S);
    else if (name === 'new-profile') this.newProfilePage(S);
    else if (name === 'profile') {
      if (!this.profileNode(arg)) return this.go('startup');
      const label = arg === 'defaults' ? 'Defaults' : this.profileNode(arg).name;
      if (sub === 'appearance') { this.crumbs([[label, ['profile', arg]], ['Appearance']]); this.fill(this.profileAppearance(S, arg)); } else if (sub === 'advanced') { this.crumbs([[label, ['profile', arg]], ['Advanced']]); this.fill(this.profileAdvanced(S, arg)); } else { this.crumbs([[label]]); this.fill(this.profileGeneral(S, arg)); }
    }
  }
  fill(items) {
    this.page.replaceChildren(...items.filter(Boolean).map((i) => {
      if (i instanceof Node) return i;
      if (i.section) return h('h3.section', i.section);
      if (i.node) return i.node();
      return this.card(i);
    }));
    this.paintPreview();
  }
  card({ label, help, control, reset, link, wide, onclick }) {
    const right = link ? icon('chevron_right_12') : control();
    return h(link ? 'button.card' : 'div.card', { 'data-label': label, class: `${wide ? 'wide' : ''} ${link ? 'link' : ''}`, onclick: link || onclick },
      h('div.card-text', h('div.card-label', label, reset), help && h('div.card-help', help)), h('div.card-control', right));
  }

  /** One control for a setting. get/set hide whether it is a global or a profile value. */
  control(kind, value, set, o, label) {
    switch (kind) {
      case 'toggle': return toggle(value, set, label);
      case 'combo': return combo(value, typeof o.options === 'function' ? o.options() : o.options, set, label);
      case 'slider': return slider(value, { ...o, label }, set, o.live === false ? undefined : set);
      case 'number': return numberbox(value, { ...o, label }, set);
      case 'color': return colorButton(value, set, { ...o, label });
      case 'text': return textbox(value, set, { ...o, label });
      case 'checks': return h('div.checks', o.options.map(([v, l]) => checkbox(value.includes(v), l, (on) => { value = on ? [...value, v] : value.filter((x) => x !== v); set(value); })));
      default: throw new Error(kind);
    }
  }
  g(S, key, label, kind, o = {}) { return { label, help: o.help, wide: o.wide, control: () => this.control(kind, S[key], (v) => { this.setGlobal(key, v); o.after?.(); }, o, label) }; }
  p(S, id, key, label, kind, o = {}) {
    const node = normalizeProfile(this.profileNode(id)), base = S.profileDefaults;
    const inherited = id === 'defaults' ? PROFILE[key] : base[key], own = node[key] !== undefined;
    const value = own && typeof node[key] === typeof PROFILE[key] ? node[key] : inherited;
    const def = { label, help: o.help, wide: o.wide };
    def.control = () => this.control(kind, value, (v) => {
      this.setProfile(id, key, v);
      if (!own && id !== 'defaults') this.markOwn(label, id, key);
    }, o, label);
    if (own && id !== 'defaults') def.reset = this.resetButton(id, key);
    return def;
  }
  resetButton(id, key) { return h('button.icon-btn.reset', { title: 'Reset to inherited value', onclick: () => { this.setProfile(id, key, undefined); this.renderPage(); } }, icon('arrow_reset_20')); }
  markOwn(label, id, key) {
    const c = [...this.page.querySelectorAll('.card')].find((x) => x.dataset.label === label)?.querySelector('.card-label');
    if (c && !c.querySelector('.reset')) c.append(this.resetButton(id, key));
  }

  // ---- pages ----------------------------------------------------------------------------------
  startup(S) {
    const g = (...a) => this.g(S, ...a);
    return [
      { section: 'Launch behavior' },
      g('defaultProfile', 'Default profile', 'combo', { help: 'Profile that opens when clicking the "+" icon or by typing the new tab key binding.', options: S.profiles.map((p) => ({ value: p.guid, label: p.name, el: () => h('span.with-icon', profileIcon(p.icon, this.app.sys.home), p.name) })) }),
      g('firstWindowPreference', 'When Terminal starts', 'combo', { options: [['defaultProfile', 'Open a tab with the default profile'], ['persistedLayout', 'Restore window layout'], ['persistedLayoutAndContent', 'Restore window layout and content']] }),
      g('windowingBehavior', 'New instance behavior', 'combo', { help: 'Controls how new terminal instances attach to existing windows.', options: [['useNew', 'Create a new window'], ['useExisting', 'Attach to the most recently used window']] }),
      g('startOnUserLogin', 'Launch at login', 'toggle'),
      { section: 'Launch parameters' },
      g('launchMode', 'Launch mode', 'combo', { help: 'Default, maximized, full screen, or focus mode, which hides the tabs and title bar.', options: [['default', 'Default'], ['maximized', 'Maximized'], ['fullscreen', 'Full screen'], ['focus', 'Focus'], ['maximizedFocus', 'Maximized focus']] }),
      g('initialCols', 'Launch columns', 'number', { min: 20, max: 999, help: 'Width of the window, in characters.' }),
      g('initialRows', 'Launch rows', 'number', { min: 5, max: 999, help: 'Height of the window, in characters.' }),
      g('centerOnLaunch', 'Center on launch', 'toggle'),
    ];
  }
  interaction(S) {
    const g = (...a) => this.g(S, ...a);
    return [
      { section: 'Clipboard' },
      g('copyOnSelect', 'Automatically copy selection to clipboard', 'toggle'),
      g('copyFormatting', 'Text formats to copy to the clipboard', 'combo', { options: [['none', 'Plain text only'], ['html', 'HTML']] }),
      g('trimPaste', 'Remove trailing white-space when pasting', 'toggle'),
      g('warning.largePaste', 'Warn when pasting more than 5 KiB', 'toggle'),
      g('warning.multiLinePaste', 'Warn when pasting newlines', 'combo', { options: [['automatic', 'When "bracketed paste" is off'], ['always', 'Always'], ['never', 'Never']] }),
      { section: 'Text selection' },
      g('wordDelimiters', 'Word delimiters', 'text', { help: 'These symbols will be used when you double-click text in the terminal.' }),
      { section: 'Window and tabs' },
      g('tabSwitcherMode', 'Tab switcher style', 'combo', { help: 'Selects which interface will be used when you switch tabs using the keyboard.', options: [['mru', 'Separate window, in most recently used order'], ['inOrder', 'Separate window, in tab strip order'], ['disabled', 'Traditional navigation, no separate window']] }),
      g('showTerminalSizeOnResize', 'Show terminal size when resizing', 'toggle'),
      g('warning.confirmOnClose', 'Show a confirmation dialog before closing tabs or windows', 'combo', { options: [['automatic', 'Multiple tabs or panes'], ['always', 'Always'], ['never', 'Never']] }),
      { section: 'Mouse and scrolling' },
      g('focusFollowMouse', 'Automatically focus pane on mouse hover', 'toggle'),
      g('scrollToZoom', 'Adjust terminal font size by scrolling while holding the Ctrl key', 'toggle'),
      g('scrollToChangeOpacity', 'Adjust terminal opacity by scrolling while holding the Ctrl and Shift keys', 'toggle'),
      { section: 'URLs' },
      g('detectURLs', 'Automatically detect URLs and make them clickable', 'toggle', { help: 'Hold Ctrl and click to open a link.' }),
      g('searchWebDefaultQueryUrl', 'Default URL to use for the "Search web" shortcut', 'text', { wide: true, help: 'The placeholder "%s" will be replaced with the search query.' }),
    ];
  }
  personalization(S) {
    const g = (...a) => this.g(S, ...a), sys = this.app.sys;
    return [
      { section: 'Visual style' },
      g('theme', 'Application theme', 'combo', { options: [['dark', 'Dark'], ['light', 'Light'], ['system', 'Use system theme']] }),
      g('accentColor', 'Accent color', 'color', { empty: 'Default', fallback: '#0078D4', presets: ACCENTS }),
      g('cornerRadius', 'Window corner radius', 'slider', { min: 0, max: 24, suffix: ' px', help: 'Windows 11 uses 8 px.' }),
      g('uiFontFace', 'Interface font', 'combo', { help: 'Selawik is Microsoft\'s open replacement for Segoe UI.', options: () => [['', 'Default (Segoe UI / Selawik)'], ...(fontList?.all || []).map((f) => [f, f])] }),
      { section: 'Scale' },
      g('uiScale', 'Interface scale', 'slider', { min: 50, max: 300, step: 5, suffix: '%', live: false, help: 'Size of tabs, menus and settings. Shortcuts: Ctrl+Alt+Plus and Ctrl+Alt+Minus.' }),
      g('scaleTerminalWithUi', 'Scale terminal text with the interface', 'toggle', { help: 'When off, terminal text keeps the font size of its profile.' }),
      { section: 'Blur and transparency' },
      g('useMica', 'Use Mica material', 'toggle', { help: 'Tints the window with a heavily blurred copy of the desktop wallpaper. Replaces acrylic.' }),
      g('useAcrylicInTabRow', 'Use acrylic material in the tab row', 'toggle'),
      g('enableUnfocusedAcrylic', 'Allow acrylic material in unfocused windows', 'toggle'),
      g('acrylicSource', 'Acrylic source', 'combo', { help: sys.compositorBlur ? 'KWin can blur the windows behind this one. The wallpaper source also works, but shows only the desktop picture.' : 'This desktop has no blur that applications can ask for, so acrylic uses the desktop wallpaper.', options: [['auto', 'Automatic'], ['compositor', 'Windows behind (KDE Plasma)'], ['wallpaper', 'Desktop wallpaper']] }),
      g('blurRadius', 'Blur strength', 'slider', { min: 0, max: 100, suffix: ' px', help: sys.compositorBlur ? 'Applies to menus, Mica and the wallpaper source. For blur by KWin, set the strength in System Settings > Desktop Effects > Blur.' : 'Applies to the window backdrop and to menus.' }),
      g('wallpaperPath', 'Wallpaper picture', 'text', { wide: true, placeholder: 'Detected automatically', browse: { images: true }, help: 'Set this if the desktop wallpaper is not found.' }),
      { section: 'Animations' },
      { label: 'Animations', help: 'Windows, tabs, panes, menus and settings.', control: () => toggle(!S.disableAnimations, (v) => this.setGlobal('disableAnimations', !v), 'Animations') },
      g('animationSpeed', 'Animation speed', 'slider', { min: 25, max: 300, step: 5, suffix: '%', help: '100% matches the timing of Windows 11.' }),
      g('windowAnimations', 'Animate opening, minimizing and closing the window', 'toggle'),
      g('smoothScrolling', 'Smooth scrolling', 'toggle'),
      { section: 'Tabs' },
      g('alwaysShowTabs', 'Always show tabs', 'toggle'),
      g('showTabsFullscreen', 'Show tabs in full screen', 'toggle'),
      g('newTabPosition', 'Position of newly created tabs', 'combo', { options: [['afterLastTab', 'After the last tab'], ['afterCurrentTab', 'After the current tab']] }),
      g('tabWidthMode', 'Tab width mode', 'combo', { help: 'Compact shrinks inactive tabs to the size of the icon.', options: [['equal', 'Equal'], ['titleLength', 'Title length'], ['compact', 'Compact']] }),
      g('showTerminalTitleInTitlebar', 'Use active terminal title as application title', 'toggle'),
      { section: 'Window' },
      g('alwaysOnTop', 'Always on top', 'toggle'),
    ];
  }
  rendering(S) {
    return [this.g(S, 'useGpu', 'Use GPU rendering', 'toggle', { help: 'Turn this off if the terminal shows glitches with your graphics driver.' })];
  }

  profileGeneral(S, id) {
    const p = (...a) => this.p(S, id, ...a), def = id === 'defaults';
    const rename = () => { this.renderNav(); };
    return [
      def && h('p.lead', 'Settings here apply to all profiles unless a profile overrides them.'),
      !def && { label: 'Name', help: 'The name of the profile that appears in the dropdown.', control: () => textbox(this.profileNode(id).name, (v) => { if (v.trim()) { this.setProfile(id, 'name', v.trim()); rename(); } }, { label: 'Name' }) },
      !def && p('commandline', 'Command line', 'text', { wide: true, placeholder: '/bin/bash', browse: {}, help: 'Executable used in the profile, with its arguments.' }),
      p('startingDirectory', 'Starting directory', 'text', { wide: true, browse: { directory: true }, help: 'The directory the profile starts in when it is loaded.' }),
      !def && p('icon', 'Icon', 'text', { browse: { images: true }, wide: true, help: `Emoji, image path, or one of: ${Object.keys(SHELL_ICONS).join(', ')}.` }),
      p('tabTitle', 'Tab title', 'text', { help: 'Replaces the profile name as the title to pass to the shell on startup.' }),
      p('tabColor', 'Tab color', 'color', { empty: 'None', fallback: '#0078D4' }),
      !def && p('hidden', 'Hide profile from dropdown', 'toggle'),
      { section: 'Additional settings' },
      { label: 'Appearance', help: 'Font, colors, cursor, background, opacity and acrylic', link: () => this.go('profile', id, 'appearance') },
      { label: 'Advanced', help: 'History, bell, scrolling and what happens when the shell exits', link: () => this.go('profile', id, 'advanced') },
      !def && { label: 'Duplicate this profile', control: () => h('button.btn', { onclick: () => this.addProfile(this.profileNode(id)) }, icon('copy_20'), 'Duplicate') },
      !def && S.profiles.length > 1 && { label: 'Delete this profile', control: () => h('button.btn.danger', { onclick: (e) => this.confirmDelete(e.currentTarget, 'Yes, delete profile', () => {
        this.draft.profiles.list = this.draft.profiles.list.filter((x) => (x.guid || x.name) !== id);
        this.changed(); this.renderNav(); this.go('profile', 'defaults');
      }) }, icon('delete_20'), 'Delete') },
    ];
  }
  confirmDelete(anchor, label, fn) { openFlyout(h('div.picker-flyout', h('div', h('p', 'Are you sure?'), h('button.btn.danger', { onclick: () => { closeFlyouts(); fn(); } }, label))), anchor, { align: 'end' }); }

  profileAppearance(S, id) {
    const p = (...a) => this.p(S, id, ...a);
    const fonts = () => {
      const bundled = ['Cascadia Mono', 'Cascadia Code', 'Cascadia Mono NF', 'Cascadia Code NF'];
      const list = [...bundled, ...(fontList?.mono || []).filter((f) => !bundled.includes(f))];
      const cur = (id === 'defaults' ? S.profileDefaults : S.profiles.find((x) => x.guid === id))?.fontFace;
      if (cur && !list.includes(cur)) list.push(cur);
      return list.map((f) => ({ value: f, label: f, el: () => h('span', { style: { fontFamily: `"${f}"` } }, f) }));
    };
    return [
      { node: () => (this.preview = h('div.preview')) },
      { section: 'Text' },
      p('colorScheme', 'Color scheme', 'combo', { options: S.schemes.map((s) => ({ value: s.name, label: s.name, el: () => this.schemeChip(s) })) }),
      p('fontFace', 'Font family', 'combo', { options: fonts }),
      p('fontSize', 'Font size', 'number', { min: 4, max: 72, step: 1, help: 'In points.' }),
      p('lineHeight', 'Line height', 'number', { min: 1.2, max: 3, step: 0.1, help: 'As a multiple of the font size.' }),
      p('letterSpacing', 'Letter spacing', 'number', { min: -2, max: 20, step: 1, help: 'Extra pixels between characters.' }),
      p('fontWeight', 'Font weight', 'combo', { options: [['200', 'Extra-Light'], ['300', 'Light'], ['350', 'Semi-Light'], ['normal', 'Normal'], ['500', 'Medium'], ['600', 'Semi-Bold'], ['bold', 'Bold']] }),
      p('fontLigatures', 'Font ligatures', 'toggle', { help: 'Needs a font with ligatures, such as Cascadia Code.' }),
      p('builtinGlyphs', 'Builtin glyphs', 'toggle', { help: 'Draws box and block characters pixel-perfect instead of using the font.' }),
      p('foreground', 'Foreground', 'color', { empty: 'From color scheme' }),
      p('background', 'Background', 'color', { empty: 'From color scheme' }),
      p('selectionBackground', 'Selection background', 'color', { empty: 'From color scheme' }),
      p('intenseTextStyle', 'Intense text style', 'combo', { options: [['none', 'None'], ['bold', 'Bold font'], ['bright', 'Bright colors'], ['all', 'Bold font with bright colors']] }),
      p('adjustIndistinguishableColors', 'Automatically adjust lightness of indistinguishable text', 'combo', { options: [['never', 'Never'], ['always', 'Always']] }),
      p('retroTerminalEffect', 'Retro terminal effects', 'toggle', { help: 'Glowing text and scan lines.' }),
      { section: 'Cursor' },
      p('cursorShape', 'Cursor shape', 'combo', { options: [['bar', 'Bar ( \u2503 )'], ['underscore', 'Underscore ( \u2581 )'], ['filledBox', 'Filled box ( \u2588 )']] }),
      p('cursorBlink', 'Blink by default', 'toggle'),
      p('cursorColor', 'Cursor color', 'color', { empty: 'From color scheme' }),
      { section: 'Background image' },
      p('backgroundImage', 'Background image path', 'text', { wide: true, browse: { images: true }, help: 'Enter "desktopWallpaper" to use the desktop wallpaper.' }),
      p('backgroundImageStretchMode', 'Background image stretch mode', 'combo', { options: [['none', 'None'], ['fill', 'Fill'], ['uniform', 'Uniform'], ['uniformToFill', 'Uniform to fill']] }),
      p('backgroundImageAlignment', 'Background image alignment', 'combo', { options: [['center', 'Center'], ['top', 'Top'], ['bottom', 'Bottom'], ['left', 'Left'], ['right', 'Right'], ['topLeft', 'Top left'], ['topRight', 'Top right'], ['bottomLeft', 'Bottom left'], ['bottomRight', 'Bottom right']] }),
      p('backgroundImageOpacity', 'Background image opacity', 'slider', { min: 0, max: 100, suffix: '%' }),
      { section: 'Transparency' },
      p('opacity', 'Background opacity', 'slider', { min: 0, max: 100, suffix: '%' }),
      p('useAcrylic', 'Enable acrylic material', 'toggle', { help: 'Blurs what is behind the window. Takes effect when the opacity is below 100%.' }),
      { section: 'Window' },
      p('padding', 'Padding', 'text', { help: 'In pixels: one value, or left, top, right, bottom.' }),
      p('scrollbarState', 'Scrollbar visibility', 'combo', { options: [['visible', 'Visible'], ['always', 'Always'], ['hidden', 'Hidden']] }),
    ];
  }
  profileAdvanced(S, id) {
    const p = (...a) => this.p(S, id, ...a);
    return [
      p('suppressApplicationTitle', 'Suppress title changes', 'toggle', { help: 'Ignore requests by programs to change the title.' }),
      p('snapOnInput', 'Scroll to input when typing', 'toggle'),
      p('historySize', 'History size', 'number', { min: 0, max: 100000, step: 1000, help: 'The number of lines above the ones displayed in the window you can scroll back to.' }),
      p('closeOnExit', 'Profile termination behavior', 'combo', { options: [['automatic', 'Automatic'], ['graceful', 'Close only when process exits successfully'], ['always', 'Close when process exits, fails, or crashes'], ['never', 'Never close automatically']] }),
      p('bellStyle', 'Bell notification style', 'checks', { options: [['audible', 'Audible'], ['window', 'Flash window'], ['taskbar', 'Flash taskbar'], ['notification', 'Desktop notification']] }),
      p('rightClickContextMenu', 'Display a menu on right-click', 'toggle', { help: 'When off, right-click copies the selection, or pastes when nothing is selected.' }),
    ];
  }

  schemeChip(s) { return h('span.scheme-chip', h('span.scheme-dots', { style: { background: s.background } }, [...ANSI.slice(1, 7)].map((c) => h('i', { style: { background: s[c] } }))), s.name); }
  paintPreview() {
    if (!this.preview?.isConnected) return;
    const S = this.S, id = this.path[1], p = id === 'defaults' ? S.profileDefaults : S.profiles.find((x) => x.guid === id);
    if (!p) return;
    const c = schemeOf(S, p), s = (color, t, bold) => h('span', { style: { color: c[color], fontWeight: bold ? 'bold' : '' } }, t);
    const cur = h('span.preview-cursor', { class: `${p.cursorShape} ${p.cursorBlink ? 'blink' : ''}`, style: { '--c': c.cursorColor } });
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(c.background.slice(i, i + 2), 16));
    this.preview.replaceChildren(h('div.preview-text', { style: { fontFamily: fontStack(p.fontFace), fontSize: ((p.fontSize * 4) / 3) / (S.scaleTerminalWithUi ? 1 : S.uiScale / 100) + 'px', lineHeight: String(p.lineHeight), fontWeight: p.fontWeight, letterSpacing: p.letterSpacing + 'px', color: c.foreground, background: `rgba(${r}, ${g}, ${b}, ${p.opacity / 100})`, fontVariantLigatures: p.fontLigatures ? 'normal' : 'none' } },
      h('div', s('brightGreen', 'user@linux', true), ':', s('brightBlue', '~/projects', true), '$ ls --color'),
      h('div', s('brightBlue', 'src', true), '  ', s('brightGreen', 'build.sh', true), '  ', s('brightRed', 'backup.tar.gz', true), '  README.md'),
      h('div', ANSI.map((x) => s(x, '\u25a0 ')), BRIGHT.map((x) => s(x, '\u25a0 '))),
      h('div', s('brightGreen', 'user@linux', true), ':', s('brightBlue', '~/projects', true), '$ a != b => ', cur)));
    this.preview.dataset.acrylic = String(p.useAcrylic);
  }

  // ---- profiles -------------------------------------------------------------------------------
  addProfile(from) {
    this.profileNode('defaults');
    const p = from ? { ...clone(from), name: `${from.name} (Copy)` } : { name: 'New profile', commandline: '' };
    p.guid = `{${crypto.randomUUID()}}`;
    this.draft.profiles.list.push(p);
    this.changed();
    this.renderNav();
    this.go('profile', p.guid);
  }
  newProfilePage(S) {
    this.crumbs([['Add a new profile']]);
    let pick = S.profiles[0].guid;
    this.fill([
      { label: 'New empty profile', control: () => h('button.btn.accent', { onclick: () => this.addProfile() }, icon('add_16'), 'New empty profile') },
      { label: 'Duplicate a profile', control: () => h('div.row', combo(pick, S.profiles.map((p) => ({ value: p.guid, label: p.name, el: () => h('span.with-icon', profileIcon(p.icon, this.app.sys.home), p.name) })), (v) => { pick = v; }, 'Profile'), h('button.btn', { onclick: () => this.addProfile(this.profileNode(pick)) }, icon('copy_20'), 'Duplicate')) },
    ]);
  }

  // ---- color schemes -----------------------------------------------------------------------------
  schemesPage(S, name) {
    const user = () => (this.draft.schemes ??= []);
    const add = (s) => {
      let n = s.name, i = 1;
      while (this.S.schemes.some((x) => x.name === n)) n = `${s.name} ${++i}`;
      user().push({ ...s, name: n });
      this.changed();
      this.go('schemes', n);
    };
    const s = S.schemes.find((x) => x.name === name);
    if (!s) {
      this.crumbs([['Color schemes']]);
      const def = S.profileDefaults.colorScheme;
      this.fill([
        h('div.row.toolbar', h('button.btn.accent', { onclick: () => add({ ...S.schemes.find((x) => x.name === 'Campbell'), name: 'New scheme' }) }, icon('add_16'), 'Add new'),
          h('button.btn', { title: 'Reads a Windows Terminal color scheme (JSON) from the clipboard', onclick: async () => {
            try {
              const j = parseJsonc(await wt.sys.readClipboard());
              if (![...ANSI, ...BRIGHT, 'foreground', 'background'].every((k) => isHex(j[k]))) throw 0;
              const keep = { name: String(j.name || 'Imported') };
              for (const k of ['foreground', 'background', 'cursorColor', 'selectionBackground', ...ANSI, ...BRIGHT]) keep[k] = isHex(j[k]) ? j[k] : j.foreground;
              add(keep);
            } catch { toast('The clipboard does not contain a Windows Terminal color scheme.'); }
          } }, icon('clipboard_paste_20'), 'Import from clipboard')),
        h('div.scheme-grid', S.schemes.map((x) => h('button.scheme-card', { 'data-label': x.name, onclick: () => this.go('schemes', x.name) },
          h('div.scheme-sample', { style: { background: x.background, color: x.foreground, fontFamily: fontStack('Cascadia Mono') } }, h('span', { style: { color: x.brightGreen } }, '~'), ' ls -la', h('div.scheme-bars', [...ANSI, ...BRIGHT].map((c) => h('i', { style: { background: x[c] } })))),
          h('span.scheme-name', x.name, x.name === def && h('em', 'default'))))),
      ]);
      return;
    }
    const mine = user().find((x) => x.name === name), builtin = !mine;
    this.crumbs([['Color schemes', ['schemes']], [name]]);
    const edit = (key) => (builtin ? h('span.color-cell', { title: s[key], style: { background: s[key] } }) : (() => {
      const cell = colorButton(s[key], (c) => { mine[key] = c; sample(); this.changed(); }, { label: key });
      cell.classList.add('cell');
      return cell;
    })());
    const box = h('div.preview');
    const sample = () => {
      const c = { ...s, ...mine };
      box.replaceChildren(h('div.preview-text', { style: { background: c.background, color: c.foreground, fontFamily: fontStack('Cascadia Mono'), fontSize: '15px' } },
        [...ANSI].map((x, i) => h('div', h('span', { style: { color: c[x] } }, x.padEnd(9)), h('span', { style: { color: c[BRIGHT[i]] } }, BRIGHT[i].padEnd(14)), h('span', { style: { background: c[x] } }, ' abc '), ' ', h('span', { style: { background: c[BRIGHT[i]], color: luminance(c[BRIGHT[i]]) > 0.4 ? '#000' : '#fff' } }, ' abc ')))));
    };
    sample();
    this.fill([
      box,
      builtin && h('div.info-bar', icon('info_20'), 'This color scheme is part of the built-in settings. Make a copy to edit it.'),
      { label: 'Set color scheme as default', help: 'Used by all profiles that do not set their own.', control: () => h('button.btn', { disabled: S.profileDefaults.colorScheme === name, onclick: (e) => { this.setProfile('defaults', 'colorScheme', name); e.currentTarget.disabled = true; } }, 'Set as default') },
      { label: 'Duplicate color scheme', control: () => h('button.btn', { onclick: () => add({ ...s, name: `${name} (Copy)` }) }, icon('copy_20'), 'Make a copy') },
      !builtin && { label: 'Name', control: () => textbox(name, (v) => {
        v = v.trim();
        if (!v || v === name) return;
        if (S.schemes.some((x) => x.name === v)) { toast('This name is already in use.'); this.renderPage(); return; }
        mine.name = v;
        for (const p of [this.profileNode('defaults'), ...this.draft.profiles.list]) if (p.colorScheme === name) p.colorScheme = v;
        this.path = ['schemes', v];
        this.changed(); this.renderPage();
      }, { label: 'Name' }) },
      { section: 'Terminal colors' },
      h('div.color-table', ANSI.map((c, i) => [h('span', c[0].toUpperCase() + c.slice(1)), edit(c), edit(BRIGHT[i])])),
      { section: 'System colors' },
      h('div.color-table.two', [['foreground', 'Foreground'], ['background', 'Background'], ['cursorColor', 'Cursor color'], ['selectionBackground', 'Selection background']].map(([k, l]) => [h('span', l), edit(k)])),
      !builtin && { label: 'Delete color scheme', control: () => h('button.btn.danger', { onclick: (e) => this.confirmDelete(e.currentTarget, 'Yes, delete color scheme', () => {
        this.draft.schemes = this.draft.schemes.filter((x) => x !== mine);
        for (const p of [this.profileNode('defaults'), ...this.draft.profiles.list]) if (p.colorScheme === name) delete p.colorScheme;
        this.changed(); this.go('schemes');
      }) }, icon('delete_20'), 'Delete') },
    ]);
  }

  // ---- shortcuts --------------------------------------------------------------------------------------
  bind(keys, id) {
    const list = (this.draft.keybindings ??= []);
    this.draft.keybindings = [...list.filter((k) => normalizeKeys(k.keys) !== keys), { keys, id }];
    this.changed();
  }
  capture() {
    return new Promise((done) => {
      const chip = h('span.capture-keys', 'Press a key combination');
      const box = h('div.dialog.key-capture', h('div.dialog-body', h('h2', 'Set shortcut'), h('div.dialog-text', chip)), h('div.dialog-buttons', h('button.btn', { onclick: () => finish(null) }, 'Cancel')));
      const smoke = h('div.smoke', box);
      const finish = (v) => { removeEventListener('keydown', key, true); animate(smoke, [{ opacity: 1 }, { opacity: 0 }], 83, 'linear', { fill: 'forwards' }).then(() => smoke.remove()); done(v); };
      const key = (e) => {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (e.key === 'Escape' && !e.ctrlKey && !e.altKey && !e.shiftKey) return finish(null);
        const k = eventKeys(e);
        if (k) finish(k);
      };
      addEventListener('keydown', key, true);
      document.body.append(smoke);
      animate(box, [{ transform: 'scale(1.05)', opacity: 0 }, { transform: 'none', opacity: 1 }], 250, EASE_OUT);
    });
  }
  shortcutsPage(S) {
    this.crumbs([['Shortcuts']]);
    const byId = new Map(S.actions.map((a) => [a.id, []]));
    for (const [k, id] of S.keys) byId.get(id)?.push(k);
    const assign = async (action, old) => {
      const k = await this.capture();
      if (!k || k === old) return;
      const taken = S.keys.get(k);
      if (taken && taken !== action.id) {
        const other = S.actions.find((a) => a.id === taken);
        const ok = await showDialog({ title: 'Shortcut already in use', primary: 'Yes', close: 'No', body: `${prettyKeys(k)} is already used by "${other?.name || taken}". Would you like to overwrite it?` });
        if (!ok) return;
      }
      if (old) this.bind(old, null);
      this.bind(k, action.id);
      this.renderPage();
    };
    const rows = S.actions.map((a) => h('div.binding', { 'data-label': a.name }, h('span.binding-name', a.name),
      byId.get(a.id).map((k) => h('span.key-group', h('button.key-chord', { title: 'Change this shortcut', onclick: () => assign(a, k) }, prettyKeys(k)), h('button.icon-btn', { title: 'Remove this shortcut', onclick: () => { this.bind(k, null); this.renderPage(); } }, icon('dismiss_12')))),
      h('button.icon-btn', { title: 'Add a shortcut', onclick: () => assign(a) }, icon('add_16'))));
    const filter = h('input.textbox', { type: 'text', placeholder: 'Filter', spellcheck: 'false', 'aria-label': 'Filter shortcuts', oninput: () => { this.filterText = filter.value; apply(); } });
    const apply = () => { const q = filter.value.toLowerCase(); rows.forEach((r) => { r.hidden = !r.textContent.toLowerCase().includes(q); }); };
    filter.value = this.filterText || '';
    apply();
    const top = this.scroller.scrollTop;
    this.fill([
      h('div.row.toolbar', filter, h('button.btn', { disabled: !this.draft.keybindings?.length, onclick: () => { this.draft.keybindings = []; this.changed(); this.renderPage(); } }, icon('arrow_reset_20'), 'Reset all')),
      h('div.bindings', rows),
    ]);
    this.scroller.scrollTop = top;
  }
}
