'use strict';
// Drives the real program. Needs an X display (or run it under xvfb-run).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { _electron } = require('playwright-core');

const root = path.join(__dirname, '..');
const sh = { guid: '{sh}', name: 'Shell', commandline: 'bash --norc --noprofile' };
const base = { defaultProfile: '{sh}', animationSpeed: 300, profiles: { defaults: { bellStyle: [] }, list: [sh, { guid: '{two}', name: 'Second', commandline: 'bash --norc --noprofile', tabColor: '#107C10' }] } };

async function run(t, settings = base, args = []) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wterminal-test-'));
  if (settings !== null) fs.writeFileSync(path.join(dir, 'settings.json'), typeof settings === 'string' ? settings : JSON.stringify(settings));
  const env = { ...process.env, WTERMINAL_CONFIG_DIR: dir, PS1: '$ ' };
  delete env.WAYLAND_DISPLAY;
  const app = await _electron.launch({ cwd: root, executablePath: require('electron'), args: ['--no-sandbox', '.', ...args], env });
  t.after(() => { try { process.kill(app.process().pid, 'SIGKILL'); } catch {} fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); });
  const errors = [];
  const watch = async (page) => { page.on('pageerror', (e) => errors.push(e.stack)); await page.waitForSelector('html[data-ready=true]'); return page; };
  const page = await watch(await app.firstWindow());
  t.after(() => assert.deepEqual(errors, []));
  return { app, page, dir, watch, read: () => JSON.parse(fs.readFileSync(path.join(dir, 'settings.json'), 'utf8')) };
}
const text = (page) => page.evaluate(() => [...document.querySelectorAll('.view.active .xterm-rows')].map((x) => [...x.children].map((r) => r.textContent.replace(/\u00a0/g, ' ').trimEnd()).join('\n')).join('\n'));
const until = async (fn, what, ms = 8000) => { const end = Date.now() + ms; let v; while (Date.now() < end) { v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, 40)); } throw new Error('timed out: ' + what + ' (last: ' + JSON.stringify(v) + ')'); };
const see = (page, s) => until(async () => (await text(page)).includes(s), 'to see ' + s);
const count = (page, sel) => page.locator(sel).count();
const type = async (page, s) => { await page.keyboard.type(s); await page.keyboard.press('Enter'); };

test('shell, unicode, tabs and panes', async (t) => {
  const { page } = await run(t);
  await type(page, 'stty size; echo "ไทย น้ำ"; echo $((40+2))x');
  await see(page, '30 120'); await see(page, 'ไทย น้ำ'); await see(page, '42x');
  await page.keyboard.press('Alt+Shift+Equal');
  await until(async () => (await count(page, '.pane')) === 2, 'split');
  await page.keyboard.press('Alt+Shift+Minus');
  await until(async () => (await count(page, '.pane')) === 3, 'second split');
  await page.keyboard.press('Alt+ArrowLeft');
  await until(() => page.evaluate(() => document.activeElement.closest('.pane') === document.querySelector('.pane')), 'focus to move left');
  await page.keyboard.press('Alt+ArrowRight');
  await type(page, 'exit');
  await until(async () => (await count(page, '.pane')) === 2, 'pane to close on exit');
  await page.keyboard.press('Control+Shift+KeyT');
  await until(async () => (await count(page, '.tab')) === 2, 'new tab');
  assert.equal(await count(page, '.view.active .pane'), 1);
  await page.keyboard.press('Control+Alt+Digit1');
  assert.equal(await count(page, '.view.active .pane'), 2);
  // Only the selected tab may be painted.
  assert.equal(await page.evaluate(() => [...document.querySelectorAll('.xterm')].filter((x) => getComputedStyle(x).visibility === 'visible').length), 2);
  await page.locator('.tab-close').nth(1).click();
  await until(async () => (await count(page, '.tab')) === 1, 'tab to close');
});

test('large output is not lost and does not freeze the window', async (t) => {
  const { page } = await run(t);
  await type(page, 'seq 1 300000; echo done-$((1+1))');
  await until(async () => /300000\ndone-2/.test(await text(page)), 'the end of the output', 20000);
});

test('settings page previews, discards and saves', async (t) => {
  const { page, read } = await run(t);
  await page.keyboard.press('Control+Comma');
  await page.locator('.nav-item', { hasText: 'Personalization' }).click();
  const slider = page.locator('input[aria-label="Interface scale"]');
  const set = (v) => slider.evaluate((el, x) => { el.value = x; el.dispatchEvent(new Event('input')); el.dispatchEvent(new Event('change')); }, v);
  const ratio = () => page.evaluate(() => window.devicePixelRatio);
  const before = await ratio();
  await set(150);
  await until(async () => Math.abs((await ratio()) / before - 1.5) < 0.01, 'the scale preview');
  assert.equal(read().uiScale, undefined, 'a preview is not saved');
  await page.locator('footer .btn', { hasText: 'Discard' }).click();
  await until(async () => (await ratio()) === before, 'the scale to go back');
  await set(125);
  await page.locator('footer .btn', { hasText: 'Save' }).click();
  await until(() => read().uiScale === 125, 'the file');
  // Per-profile override and reset
  await page.locator('.nav-item', { hasText: 'Second' }).click();
  await page.locator('.card.link', { hasText: 'Appearance' }).click();
  await page.locator('input[aria-label="Font size"]').fill('20');
  await page.keyboard.press('Tab');
  await page.locator('footer .btn', { hasText: 'Save' }).click();
  await until(() => read().profiles.list[1].fontSize === 20, 'the profile override');
  await page.locator('.card', { hasText: 'Font size' }).locator('.reset').click();
  await page.locator('footer .btn', { hasText: 'Save' }).click();
  await until(() => !('fontSize' in read().profiles.list[1]), 'the reset');
});

test('shortcuts can be rebound', async (t) => {
  const { page, read } = await run(t);
  await page.keyboard.press('Control+Comma');
  await page.locator('.nav-item', { hasText: 'Shortcuts' }).click();
  await page.locator('.binding', { hasText: 'Duplicate tab' }).locator('.key-chord').click();
  await page.keyboard.press('Control+Alt+KeyU');
  await page.locator('.binding', { hasText: 'Duplicate tab' }).locator('.key-chord', { hasText: 'Ctrl+Alt+U' }).waitFor();
  await page.locator('footer .btn', { hasText: 'Save' }).click();
  await until(() => read().keybindings?.length === 2, 'the file');
  await page.locator('.tab').first().click();
  await page.keyboard.press('Control+Alt+KeyU');
  await until(async () => (await count(page, '.tab')) === 3, 'the new shortcut to work');
});

test('settings.json: edits apply live, errors are reported and never overwritten', async (t) => {
  const { page, dir } = await run(t);
  const file = path.join(dir, 'settings.json');
  fs.writeFileSync(file, JSON.stringify({ ...base, theme: 'light' }));
  await until(() => page.evaluate(() => document.documentElement.dataset.theme === 'light'), 'the theme');
  fs.writeFileSync(file, '{ "theme": ');
  await page.locator('.dialog', { hasText: 'Failed to load settings' }).waitFor();
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'light');
  assert.equal(fs.readFileSync(file, 'utf8'), '{ "theme": ');
});

test('a tab moved to a new window keeps its shell and its text', async (t) => {
  const { app, page, watch } = await run(t);
  await type(page, 'MARK=kept-$((3*7)); echo "$MARK"');
  await see(page, 'kept-21');
  await page.keyboard.press('Control+Shift+KeyT');
  await until(async () => (await count(page, '.tab')) === 2, 'second tab');
  await page.keyboard.press('Control+Alt+Digit1');
  const opened = app.waitForEvent('window');
  await page.keyboard.press('Control+Shift+KeyP');
  await page.keyboard.type('move tab to new');
  await page.keyboard.press('Enter');
  const second = await watch(await opened);
  await see(second, 'kept-21');
  await type(second, 'echo "again-$MARK"');
  await see(second, 'again-kept-21');
  assert.equal(await count(page, '.tab'), 1);
});

test('failed programs keep their pane open; -e runs a command', async (t) => {
  const { page } = await run(t, base, ['-e', 'bash', '-c', 'echo "args: $1"; exit 3', '_', 'a b']);
  await see(page, 'args: a b');
  await see(page, '[process exited with code 3 (0x00000003)]');
});

test('first start detects shells and turns on acrylic', async (t) => {
  const { read } = await run(t, null);
  const s = read();
  assert.ok(s.profiles.list.length >= 1 && s.profiles.list[0].commandline.startsWith('/'));
  assert.equal(s.profiles.defaults.useAcrylic, true);
});
