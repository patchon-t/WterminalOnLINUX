'use strict';
// Built-in defaults. Names follow Windows Terminal's settings.json wherever the
// setting exists there, so schemes, profiles and key bindings can be copied over.
const schemes = require('./schemes.json');

const GLOBALS = {
  defaultProfile: '',
  // Startup
  firstWindowPreference: 'defaultProfile', // defaultProfile | persistedLayout | persistedLayoutAndContent
  windowingBehavior: 'useNew', // useNew | useExisting
  startOnUserLogin: false,
  launchMode: 'default', // default | maximized | fullscreen | focus | maximizedFocus
  centerOnLaunch: false,
  initialCols: 120,
  initialRows: 30,
  // Interaction
  copyOnSelect: false,
  copyFormatting: 'none', // none | html
  trimPaste: true,
  'warning.largePaste': true,
  'warning.multiLinePaste': 'automatic', // automatic | always | never
  'warning.confirmOnClose': 'automatic', // automatic | always | never
  wordDelimiters: ' /\\()"\'-.,:;<>~!@#$%^&*|+=[]{}~?\u2502',
  showTerminalSizeOnResize: true,
  tabSwitcherMode: 'inOrder', // mru | inOrder | disabled
  focusFollowMouse: false,
  scrollToZoom: true,
  scrollToChangeOpacity: true,
  detectURLs: true,
  searchWebDefaultQueryUrl: 'https://www.bing.com/search?q=%22%s%22',
  // Personalization
  theme: 'dark', // dark | light | system
  useMica: false,
  useAcrylicInTabRow: false,
  enableUnfocusedAcrylic: true,
  alwaysShowTabs: true,
  showTabsFullscreen: false,
  newTabPosition: 'afterLastTab', // afterLastTab | afterCurrentTab
  tabWidthMode: 'equal', // equal | titleLength | compact
  alwaysOnTop: false,
  showTerminalTitleInTitlebar: true,
  // Personalization that Windows keeps in the OS (or does not have)
  uiScale: 100, // percent
  scaleTerminalWithUi: false,
  uiFontFace: '',
  accentColor: '',
  cornerRadius: 8,
  disableAnimations: false,
  animationSpeed: 100, // percent
  windowAnimations: true,
  smoothScrolling: true,
  acrylicSource: 'auto', // auto | compositor | wallpaper
  blurRadius: 40,
  wallpaperPath: '',
  // Rendering
  useGpu: true,
};

const PROFILE = {
  hidden: false,
  commandline: '',
  startingDirectory: '~',
  icon: '',
  tabTitle: '',
  tabColor: '',
  colorScheme: 'Campbell',
  foreground: '',
  background: '',
  selectionBackground: '',
  cursorColor: '',
  fontFace: 'Cascadia Mono',
  fontSize: 12, // points, as on Windows
  fontWeight: 'normal',
  lineHeight: 1.2,
  letterSpacing: 0,
  fontLigatures: false,
  builtinGlyphs: true,
  intenseTextStyle: 'bright', // none | bright | bold | all
  adjustIndistinguishableColors: 'never', // never | always
  retroTerminalEffect: false,
  cursorShape: 'bar', // bar | underscore | filledBox
  cursorBlink: true,
  backgroundImage: '', // path or "desktopWallpaper"
  backgroundImageStretchMode: 'uniformToFill', // none | fill | uniform | uniformToFill
  backgroundImageAlignment: 'center',
  backgroundImageOpacity: 100,
  opacity: 100,
  useAcrylic: false,
  padding: '8',
  scrollbarState: 'visible', // visible | always | hidden
  suppressApplicationTitle: false,
  historySize: 9001,
  snapOnInput: true,
  closeOnExit: 'automatic', // automatic | graceful | always | never
  bellStyle: ['audible', 'window'],
  rightClickContextMenu: false,
};

const a = (id, name, action, args) => ({ id: 'Terminal.' + id, name, command: { action, ...args } });
const range = (n, f) => Array.from({ length: n }, (_, i) => f(i));
const cap = (s) => s[0].toUpperCase() + s.slice(1);
const dirs = ['down', 'left', 'right', 'up'];

const ACTIONS = [
  a('OpenNewTab', 'New tab', 'newTab'),
  a('OpenNewWindow', 'New window', 'newWindow'),
  ...range(9, (i) => a('OpenNewTabProfile' + i, `New tab, profile index: ${i}`, 'newTab', { index: i })),
  a('OpenNewTabDropdown', 'Open new tab dropdown', 'openNewTabDropdown'),
  a('DuplicateTab', 'Duplicate tab', 'duplicateTab'),
  a('CloseTab', 'Close tab', 'closeTab'),
  a('CloseOtherTabs', 'Close all other tabs', 'closeOtherTabs'),
  a('CloseTabsAfter', 'Close all tabs after the current tab', 'closeTabsAfter'),
  a('RestoreLastClosed', 'Restore the last closed tab', 'restoreLastClosed'),
  a('NextTab', 'Next tab', 'nextTab'),
  a('PrevTab', 'Previous tab', 'prevTab'),
  ...range(8, (i) => a('SwitchToTab' + i, `Switch to tab, index: ${i}`, 'switchToTab', { index: i })),
  a('SwitchToLastTab', 'Switch to the last tab', 'switchToTab', { index: -1 }),
  a('MoveTabForward', 'Move tab forward', 'moveTab', { direction: 'forward' }),
  a('MoveTabBackward', 'Move tab backward', 'moveTab', { direction: 'backward' }),
  a('MoveTabToNewWindow', 'Move tab to new window', 'moveTab', { window: 'new' }),
  a('OpenTabRenamer', 'Rename tab', 'openTabRenamer'),
  a('OpenTabColorPicker', 'Set the tab color...', 'openTabColorPicker'),
  a('DuplicatePaneAuto', 'Split pane, duplicate, automatic direction', 'splitPane', { split: 'auto', splitMode: 'duplicate' }),
  a('DuplicatePaneDown', 'Split pane down', 'splitPane', { split: 'down', splitMode: 'duplicate' }),
  a('DuplicatePaneRight', 'Split pane right', 'splitPane', { split: 'right', splitMode: 'duplicate' }),
  a('SplitPaneUp', 'Split pane up', 'splitPane', { split: 'up' }),
  a('SplitPaneLeft', 'Split pane left', 'splitPane', { split: 'left' }),
  a('ClosePane', 'Close pane', 'closePane'),
  a('CloseOtherPanes', 'Close all other panes', 'closeOtherPanes'),
  ...dirs.map((d) => a('ResizePane' + cap(d), `Resize pane ${d}`, 'resizePane', { direction: d })),
  ...dirs.map((d) => a('MoveFocus' + cap(d), `Move focus ${d}`, 'moveFocus', { direction: d })),
  a('MoveFocusNextInOrder', 'Move focus to the next pane', 'moveFocus', { direction: 'nextInOrder' }),
  a('MoveFocusPrevious', 'Move focus to the previous pane', 'moveFocus', { direction: 'previousInOrder' }),
  a('TogglePaneZoom', 'Toggle pane zoom', 'togglePaneZoom'),
  a('ToggleSplitOrientation', 'Toggle pane split orientation', 'toggleSplitOrientation'),
  a('ToggleBroadcastInput', 'Toggle broadcast input to all panes', 'toggleBroadcastInput'),
  a('RestartConnection', 'Restart connection', 'restartConnection'),
  a('CopyToClipboard', 'Copy text', 'copy'),
  a('PasteFromClipboard', 'Paste', 'paste'),
  a('SelectAll', 'Select all text', 'selectAll'),
  a('FindText', 'Find', 'find'),
  a('SearchWeb', 'Search the web for selected text', 'searchWeb'),
  a('ShowContextMenu', 'Show context menu', 'showContextMenu'),
  a('ScrollUp', 'Scroll up', 'scroll', { lines: -1 }),
  a('ScrollDown', 'Scroll down', 'scroll', { lines: 1 }),
  a('ScrollUpPage', 'Scroll up one page', 'scroll', { pages: -1 }),
  a('ScrollDownPage', 'Scroll down one page', 'scroll', { pages: 1 }),
  a('ScrollToTop', 'Scroll to the top of history', 'scroll', { to: 'top' }),
  a('ScrollToBottom', 'Scroll to the bottom of history', 'scroll', { to: 'bottom' }),
  a('ClearBuffer', 'Clear buffer', 'clearBuffer'),
  a('ExportBuffer', 'Export text', 'exportBuffer'),
  a('IncreaseFontSize', 'Increase font size', 'adjustFontSize', { delta: 1 }),
  a('DecreaseFontSize', 'Decrease font size', 'adjustFontSize', { delta: -1 }),
  a('ResetFontSize', 'Reset font size', 'resetFontSize'),
  a('IncreaseUiScale', 'Increase interface scale', 'adjustUiScale', { delta: 10 }),
  a('DecreaseUiScale', 'Decrease interface scale', 'adjustUiScale', { delta: -10 }),
  ...[0, 25, 50, 75, 100].map((o) => a('SetOpacity' + o, `Set background opacity to ${o}%`, 'adjustOpacity', { opacity: o })),
  a('ToggleShaderEffects', 'Toggle retro terminal effects', 'toggleRetroEffect'),
  a('ToggleFullscreen', 'Toggle fullscreen', 'toggleFullscreen'),
  a('ToggleFocusMode', 'Toggle focus mode', 'toggleFocusMode'),
  a('ToggleAlwaysOnTop', 'Toggle always on top', 'toggleAlwaysOnTop'),
  a('ToggleCommandPalette', 'Toggle command palette', 'commandPalette'),
  a('OpenSettingsUI', 'Open settings', 'openSettings', { target: 'settingsUI' }),
  a('OpenSettingsFile', 'Open settings file (JSON)', 'openSettings', { target: 'settingsFile' }),
  a('OpenAboutDialog', 'Open about dialog', 'openAbout'),
  a('CloseWindow', 'Close window', 'closeWindow'),
  a('Quit', 'Quit the terminal', 'quit'),
];

const k = (keys, id) => ({ keys, id: 'Terminal.' + id });
const KEYBINDINGS = [
  k('alt+f4', 'CloseWindow'),
  k('alt+enter', 'ToggleFullscreen'),
  k('f11', 'ToggleFullscreen'),
  k('ctrl+shift+space', 'OpenNewTabDropdown'),
  k('ctrl+,', 'OpenSettingsUI'),
  k('ctrl+shift+,', 'OpenSettingsFile'),
  k('ctrl+shift+f', 'FindText'),
  k('ctrl+shift+p', 'ToggleCommandPalette'),
  k('ctrl+shift+t', 'OpenNewTab'),
  k('ctrl+shift+n', 'OpenNewWindow'),
  ...range(9, (i) => k(`ctrl+shift+${i + 1}`, 'OpenNewTabProfile' + i)),
  k('ctrl+shift+d', 'DuplicateTab'),
  k('ctrl+tab', 'NextTab'),
  k('ctrl+shift+tab', 'PrevTab'),
  ...range(8, (i) => k(`ctrl+alt+${i + 1}`, 'SwitchToTab' + i)),
  k('ctrl+alt+9', 'SwitchToLastTab'),
  k('ctrl+shift+w', 'ClosePane'),
  k('alt+shift+-', 'DuplicatePaneDown'),
  k('alt+shift+=', 'DuplicatePaneRight'),
  k('alt+shift+d', 'DuplicatePaneAuto'),
  ...dirs.map((d) => k('alt+shift+' + d, 'ResizePane' + cap(d))),
  ...dirs.map((d) => k('alt+' + d, 'MoveFocus' + cap(d))),
  k('ctrl+alt+left', 'MoveFocusPrevious'),
  k('ctrl+c', 'CopyToClipboard'),
  k('ctrl+shift+c', 'CopyToClipboard'),
  k('ctrl+insert', 'CopyToClipboard'),
  k('enter', 'CopyToClipboard'),
  k('ctrl+v', 'PasteFromClipboard'),
  k('ctrl+shift+v', 'PasteFromClipboard'),
  k('shift+insert', 'PasteFromClipboard'),
  k('ctrl+shift+a', 'SelectAll'),
  k('menu', 'ShowContextMenu'),
  k('ctrl+shift+down', 'ScrollDown'),
  k('ctrl+shift+up', 'ScrollUp'),
  k('ctrl+shift+pagedown', 'ScrollDownPage'),
  k('ctrl+shift+pageup', 'ScrollUpPage'),
  k('ctrl+shift+home', 'ScrollToTop'),
  k('ctrl+shift+end', 'ScrollToBottom'),
  k('ctrl+shift+k', 'ClearBuffer'),
  k('ctrl+=', 'IncreaseFontSize'),
  k('ctrl+shift+=', 'IncreaseFontSize'),
  k('ctrl+-', 'DecreaseFontSize'),
  k('ctrl+0', 'ResetFontSize'),
  k('ctrl+alt+=', 'IncreaseUiScale'),
  k('ctrl+alt+-', 'DecreaseUiScale'),
];

// ---- resolution ---------------------------------------------------------
const isObj = (x) => x && typeof x === 'object' && !Array.isArray(x);
// Only accept values of the same type as the default, so that a hand-edited file
// with a bad value degrades to the default instead of breaking the window.
function overlay(base, extra) {
  const out = { ...base };
  if (!isObj(extra)) return out;
  for (const [key, v] of Object.entries(extra)) {
    if (v === undefined || v === null) continue;
    if (key in base && (typeof v !== typeof base[key] || Array.isArray(v) !== Array.isArray(base[key]))) continue;
    out[key] = v;
  }
  return out;
}

/** Normalise Windows Terminal spellings that differ from ours. */
function normalizeProfile(p) {
  if (!isObj(p)) return {};
  const o = { ...p };
  if (isObj(o.font)) {
    if (o.font.face && !o.fontFace) o.fontFace = String(o.font.face).split(',')[0].trim();
    if (o.font.size && !o.fontSize) o.fontSize = o.font.size;
    if (o.font.weight && !o.fontWeight) o.fontWeight = o.font.weight;
    delete o.font;
  }
  if (typeof o.fontWeight === 'number') o.fontWeight = String(o.fontWeight);
  if (typeof o.padding === 'number') o.padding = String(o.padding);
  if (typeof o.bellStyle === 'string') o.bellStyle = o.bellStyle === 'all' ? ['audible', 'window', 'taskbar'] : o.bellStyle === 'none' ? [] : [o.bellStyle];
  if (isObj(o.colorScheme)) o.colorScheme = o.colorScheme.dark;
  return o;
}

function normalizeKeys(keys) {
  const s = String(Array.isArray(keys) ? keys[0] : keys).toLowerCase().trim();
  const parts = s.endsWith('+') && s.length > 1 ? [...s.slice(0, -1).split('+').filter(Boolean), 'plus'] : s.split('+');
  const alias = { plus: '=', minus: '-', comma: ',', period: '.', pgup: 'pageup', pgdn: 'pagedown', esc: 'escape', del: 'delete', app: 'menu', win: 'super' };
  const mods = [], rest = [];
  for (let p of parts) {
    p = alias[p] ?? p;
    (['ctrl', 'alt', 'shift', 'super'].includes(p) ? mods : rest).push(p);
  }
  return [...['ctrl', 'alt', 'shift', 'super'].filter((m) => mods.includes(m)), ...rest].join('+');
}

function resolve(user) {
  user = isObj(user) ? user : {};
  const { profiles, schemes: us, actions: ua, keybindings: uk, ...globals } = user;
  const g = overlay(GLOBALS, globals);
  g.uiScale = Math.min(300, Math.max(50, g.uiScale));
  g.animationSpeed = Math.min(400, Math.max(10, g.animationSpeed));

  const baseRaw = normalizeProfile(isObj(profiles) ? profiles.defaults : {});
  const base = overlay(PROFILE, baseRaw);
  const list = (Array.isArray(profiles) ? profiles : profiles?.list) || [];
  const resolved = list.filter(isObj).map((p, i) => {
    const n = normalizeProfile(p);
    return { ...overlay(base, n), name: String(n.name || 'Profile ' + (i + 1)), guid: String(n.guid || n.name || 'p' + i) };
  });

  const byName = new Map(schemes.map((s) => [s.name, s]));
  for (const s of Array.isArray(us) ? us : []) if (s?.name) byName.set(s.name, { ...schemes[2], ...s });

  const actions = new Map(ACTIONS.map((x) => [x.id, x]));
  const keys = new Map(KEYBINDINGS.map((x) => [x.keys, x.id]));
  const bind = (ks, id) => {
    if (!ks) return;
    if (!id || id === 'unbound') keys.delete(normalizeKeys(ks));
    else keys.set(normalizeKeys(ks), id);
  };
  (Array.isArray(ua) ? ua : []).forEach((x, i) => {
    if (!isObj(x)) return;
    const command = typeof x.command === 'string' ? { action: x.command } : x.command;
    if (command?.action && command.action !== 'unbound') {
      const id = x.id || 'User.' + i;
      actions.set(id, { id, name: typeof x.name === 'string' ? x.name : command.action, command });
      bind(x.keys, id);
    } else bind(x.keys, null);
  });
  for (const x of Array.isArray(uk) ? uk : []) if (isObj(x)) bind(x.keys, x.id);

  const profile = resolved.find((p) => p.guid === g.defaultProfile || p.name === g.defaultProfile) || resolved.find((p) => !p.hidden) || resolved[0];
  return {
    ...g,
    defaultProfile: profile?.guid || '',
    profiles: resolved,
    profileDefaults: { ...base, name: 'Defaults', guid: '' },
    schemes: [...byName.values()],
    builtinSchemes: schemes.map((s) => s.name),
    actions: [...actions.values()],
    keys,
  };
}

/** Parse JSON with // and block comments and trailing commas, as Windows Terminal accepts. */
function parseJsonc(text) {
  let out = '', i = 0;
  text = text.replace(/^\uFEFF/, '');
  while (i < text.length) {
    const c = text[i];
    if (c === '"') {
      const start = i++;
      while (i < text.length && text[i] !== '"') i += text[i] === '\\' ? 2 : 1;
      out += text.slice(start, ++i);
    } else if (c === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i++;
    } else if (c === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2);
      i = end < 0 ? text.length : end + 2;
    } else if (c === ',') {
      const rest = /^(?:\s|\/\/[^\n]*(?:\n|$)|\/\*[\s\S]*?\*\/)*[\]}]/.exec(text.slice(i + 1));
      if (!rest) out += c;
      i++;
    } else { out += c; i++; }
  }
  return JSON.parse(out);
}

module.exports = { GLOBALS, PROFILE, ACTIONS, KEYBINDINGS, resolve, parseJsonc, normalizeKeys, normalizeProfile };
