'use strict';
const { app, BrowserWindow, ipcMain, dialog, shell, clipboard, screen, nativeTheme, Menu } = require('electron');
const fs = require('node:fs');
const { spawn } = require('node:child_process');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const settings = require('./settings');
const desktop = require('./desktop');
const pty = require('./pty');
const { parseCli, HELP } = require('./cli');

const cli = parseCli(process.argv.slice(app.isPackaged ? 1 : 2), process.cwd());
if (cli.help) { console.log(HELP); app.exit(0); }
if (cli.version) { console.log(app.getVersion()); app.exit(0); }

// Blur-behind and window positions are only available through X11, so prefer XWayland.
// Our launcher passes the flag; this covers every other way of starting the program.
// (Read argv: Chromium adds its own guess to app.commandLine.)
const platform = process.argv.find((a) => a.startsWith('--ozone-platform='))?.split('=')[1];
const isWayland = process.env.XDG_SESSION_TYPE === 'wayland' || !!process.env.WAYLAND_DISPLAY;
let relaunching = false;
if (isWayland && process.env.DISPLAY && !platform) {
  relaunching = true;
  // app.relaunch() would sort switches before values and so break "-d /path"; start it directly.
  // An AppImage is unmounted when this process ends, so start the image itself, not the binary in it.
  spawn(process.env.APPIMAGE || process.execPath, ['--ozone-platform=x11', ...process.argv.slice(1)], { detached: true, stdio: 'inherit' }).unref();
  app.exit(0);
}
const isX11 = platform ? platform === 'x11' : !isWayland;

if (process.env.WTERMINAL_CONFIG_DIR) app.setPath('userData', path.join(process.env.WTERMINAL_CONFIG_DIR, 'chromium'));
if (!relaunching && !app.requestSingleInstanceLock({ cli })) app.exit(0);

app.commandLine.appendSwitch('disable-component-update');

const PAGE = path.join(__dirname, '../../out/index.html');
const windows = new Map(); // webContents.id -> { win, init, ... }
let lastFocused = null;
const ctx = (e) => windows.get(e.sender.id);

function stateOf(win) {
  return { maximized: win.isMaximized(), fullscreen: win.isFullScreen(), focused: win.isFocused(), alwaysOnTop: win.isAlwaysOnTop(), minimized: win.isMinimized() };
}
function boundsOf(win) {
  const b = win.getBounds();
  const d = screen.getDisplayMatching(b);
  return { x: b.x - d.bounds.x, y: b.y - d.bounds.y, width: b.width, height: b.height, screen: { width: d.bounds.width, height: d.bounds.height } };
}

function updateBlur(c) {
  if (!desktop.canCompositorBlur(isX11) || c.win.isDestroyed()) return;
  if (!c.backdrop?.compositor) return desktop.setBlur(c.xid, null);
  const b = c.win.getBounds();
  const s = screen.getDisplayMatching(b).scaleFactor;
  const flat = c.win.isMaximized() || c.win.isFullScreen();
  desktop.setBlur(c.xid, desktop.roundedRegion(Math.round(b.width * s), Math.round(b.height * s), flat ? 0 : Math.round(c.backdrop.radius * s)));
}

function createWindow(init = {}) {
  const s = settings.resolved();
  const win = new BrowserWindow({
    width: 1000, height: 640, minWidth: 320, minHeight: 200,
    show: false, frame: false, transparent: true, backgroundColor: '#00000000', hasShadow: true,
    title: 'WTerminal', icon: path.join(__dirname, '../../assets/icon.png'),
    alwaysOnTop: s.alwaysOnTop || !!init.quake, skipTaskbar: !!init.quake,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false, spellcheck: false },
  });
  const wc = win.webContents;
  const c = { win, init, xid: win.getNativeWindowHandle().readUInt32LE(0), backdrop: null, force: false };
  const wcId = wc.id;
  windows.set(wcId, c);

  const pushState = () => { if (!win.isDestroyed()) { wc.send('win:state', stateOf(win)); updateBlur(c); } };
  for (const ev of ['maximize', 'unmaximize', 'enter-full-screen', 'leave-full-screen', 'focus', 'blur', 'minimize', 'restore', 'show']) win.on(ev, pushState);
  const pushBounds = () => { if (!win.isDestroyed()) wc.send('win:bounds', boundsOf(win)); };
  win.on('move', pushBounds);
  win.on('resize', () => { pushBounds(); updateBlur(c); });
  win.on('focus', () => { lastFocused = c; });

  win.on('close', (e) => {
    if (c.force) return;
    e.preventDefault();
    wc.send('win:close-request');
    // A page that no longer answers must not make the window impossible to close.
    c.closeTimer ??= setTimeout(() => { if (!win.isDestroyed()) win.destroy(); }, 3000);
  });
  wc.on('render-process-gone', () => { if (!win.isDestroyed()) win.destroy(); });
  win.on('closed', () => {
    clearTimeout(c.closeTimer);
    pty.killOwned(wc);
    desktop.forgetBlur(c.xid);
    windows.delete(wcId);
    if (lastFocused === c) lastFocused = [...windows.values()].at(-1) || null;
  });

  // Terminal output is untrusted: the page never navigates and never opens windows by itself.
  wc.on('will-navigate', (e) => e.preventDefault());
  wc.setWindowOpenHandler(({ url }) => { openExternal(url); return { action: 'deny' }; });
  wc.session.setSpellCheckerEnabled(false); // it would download dictionaries
  wc.session.setPermissionRequestHandler((_w, perm, cb) => cb(['notifications', 'clipboard-sanitized-write', 'local-fonts'].includes(perm)));
  win.loadFile(PAGE);
  return c;
}

function openExternal(url) {
  try { if (['http:', 'https:', 'mailto:'].includes(new URL(url).protocol)) shell.openExternal(url); } catch {}
}

function handleCli(o, first) {
  const s = settings.resolved();
  if (o.quake) {
    const c = [...windows.values()].find((w) => w.init.quake);
    if (c) c.win.webContents.send('win:quake');
    else createWindow({ quake: true, tab: o.tab });
    return;
  }
  const target = lastFocused && !lastFocused.init.quake ? lastFocused : null;
  if (!first && target && !o.newWindow && (s.windowingBehavior === 'useExisting')) {
    target.win.webContents.send('win:open-tab', o.tab || {});
    if (target.win.isMinimized()) target.win.restore();
    target.win.show();
    target.win.focus();
    return;
  }
  const restore = first && !o.tab && s.firstWindowPreference !== 'defaultProfile' ? settings.readState().layout : null;
  createWindow({ tab: o.tab, layout: restore, launchMode: o.launchMode });
}

// ---- IPC ------------------------------------------------------------------
const handle = (ch, fn) => ipcMain.handle(ch, (e, ...a) => fn(e, ...a));
const listen = (ch, fn) => ipcMain.on(ch, (e, ...a) => { const c = ctx(e); if (c && !c.win.isDestroyed()) fn(c, ...a); });

handle('init', (e) => {
  const c = ctx(e);
  return {
    init: c.init, settings: settings.payload(), state: stateOf(c.win), bounds: boundsOf(c.win),
    sys: {
      version: app.getVersion(), electron: process.versions.electron, chrome: process.versions.chrome, home: app.getPath('home'),
      desktop: process.env.XDG_CURRENT_DESKTOP || '', x11: isX11, compositorBlur: desktop.canCompositorBlur(isX11),
    },
  };
});
handle('settings:save', (_e, user) => {
  if (!user || typeof user !== 'object') return { error: 'Invalid settings' };
  try { settings.save(user); } catch (err) { return { error: err.message }; }
  applyGlobals();
  broadcastSettings();
  return {};
});
listen('settings:open', () => shell.openPath(settings.file).then((err) => { if (err) shell.showItemInFolder(settings.file); }));
listen('state:write', (_c, layout) => settings.writeState({ layout }));

handle('pty:spawn', (e, o) => { try { return pty.spawn(e.sender, o); } catch (err) { return { error: err.message }; } });
ipcMain.on('pty:write', (e, id, d) => pty.write(e.sender, id, String(d)));
ipcMain.on('pty:resize', (e, id, c, r) => pty.resize(e.sender, id, c, r));
ipcMain.on('pty:ack', (e, id, n) => pty.ack(e.sender, id, n));
ipcMain.on('pty:kill', (e, id) => pty.kill(e.sender, id));
handle('pty:cwd', (e, id) => pty.cwd(e.sender, id));
handle('pty:detach', (e, ids) => pty.detach(e.sender, ids));
handle('pty:attach', (e, id) => pty.attach(e.sender, id));

handle('win:ready', (e, o) => {
  const { win, init } = ctx(e);
  const s = settings.resolved();
  const area = (init.at ? screen.getDisplayNearestPoint(init.at) : screen.getDisplayMatching(win.getBounds())).workArea;
  if (init.quake) win.setBounds({ x: area.x, y: area.y, width: area.width, height: Math.round(area.height / 2) });
  else {
    const width = Math.min(area.width, Math.max(320, Math.round(o.width)));
    const height = Math.min(area.height, Math.max(200, Math.round(o.height)));
    if (init.at) win.setBounds({ x: Math.max(area.x, init.at.x - 120), y: Math.max(area.y, init.at.y - 20), width, height });
    else { win.setSize(width, height); if (s.centerOnLaunch) win.center(); }
  }
  const mode = init.launchMode || s.launchMode;
  win.show();
  if (!init.quake && !init.at) {
    if (/maximized/i.test(mode)) win.maximize();
    if (/fullscreen/i.test(mode)) win.setFullScreen(true);
  }
  return { focusMode: /focus/i.test(mode) };
});
listen('win:minimize', (c) => c.win.minimize());
listen('win:hide', (c, hide) => { if (hide) c.win.hide(); else { c.win.show(); c.win.focus(); } });
listen('win:maximize', (c) => { if (c.win.isFullScreen()) c.win.setFullScreen(false); else if (c.win.isMaximized()) c.win.unmaximize(); else c.win.maximize(); });
listen('win:destroy', (c) => { c.force = true; c.win.destroy(); });
listen('win:close-ack', (c) => { clearTimeout(c.closeTimer); c.closeTimer = null; });
listen('win:fullscreen', (c, on) => c.win.setFullScreen(on ?? !c.win.isFullScreen()));
listen('win:top', (c, on) => { c.win.setAlwaysOnTop(on); c.win.webContents.send('win:state', stateOf(c.win)); });
listen('win:flash', (c) => { if (!c.win.isFocused()) { c.win.flashFrame(true); c.win.once('focus', () => c.win.flashFrame(false)); } });
listen('win:title', (c, t) => c.win.setTitle(String(t)));
listen('win:backdrop', (c, b) => { c.backdrop = b; updateBlur(c); });
listen('win:create', (_c, init) => createWindow(init || {}));
listen('win:quit', () => { for (const c of [...windows.values()]) c.win.close(); });

handle('sys:wallpaper', (_e, custom, dark) => {
  const p = (custom && desktop.resolveImage(custom, dark)) || desktop.wallpaper(dark);
  return p ? pathToFileURL(p).href : '';
});
handle('sys:fonts', () => desktop.fonts());
handle('sys:pick', async (e, o) => {
  const r = await dialog.showOpenDialog(ctx(e).win, { properties: [o?.directory ? 'openDirectory' : 'openFile'], filters: o?.images ? [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'svg', 'avif'] }] : undefined });
  return r.canceled ? '' : r.filePaths[0];
});
handle('sys:save-text', async (e, text) => {
  const r = await dialog.showSaveDialog(ctx(e).win, { defaultPath: 'terminal.txt' });
  if (!r.canceled) await fs.promises.writeFile(r.filePath, String(text));
});
listen('sys:open', (_c, url) => openExternal(url));
handle('clip:read', () => clipboard.readText());
listen('clip:write', (_c, text, html) => clipboard.write(html ? { text, html } : { text }));

// ---- lifecycle ------------------------------------------------------------
function broadcastSettings() { for (const { win } of windows.values()) if (!win.isDestroyed()) win.webContents.send('settings:changed', settings.payload()); }
let applied = {};
function applyGlobals() {
  const s = settings.resolved();
  nativeTheme.themeSource = s.theme === 'light' || s.theme === 'dark' ? s.theme : 'system';
  if (applied.top !== undefined && applied.top !== s.alwaysOnTop) for (const { win } of windows.values()) win.setAlwaysOnTop(s.alwaysOnTop);
  if (applied.auto !== undefined && applied.auto !== s.startOnUserLogin) try { desktop.setAutostart(s.startOnUserLogin); } catch (e) { console.error('autostart:', e.message); }
  applied = { top: s.alwaysOnTop, auto: s.startOnUserLogin };
}

app.on('second-instance', (_e, _argv, _cwd, data) => handleCli(data?.cli || {}, false));
app.on('window-all-closed', () => { pty.killOrphans(); app.quit(); });

if (!relaunching) app.whenReady().then(() => {
  Menu.setApplicationMenu(null); // its accelerators would swallow terminal keys
  settings.read();
  applyGlobals();
  settings.watch(() => { applyGlobals(); broadcastSettings(); });
  handleCli(cli, true);
});
