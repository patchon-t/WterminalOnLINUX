'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { resolve, parseJsonc, normalizeKeys, ACTIONS, KEYBINDINGS } = require('../src/shared/defaults');
const { parseCli } = require('../src/main/cli');
const { splitArgs } = require('../src/main/pty');
const { roundedRegion } = require('../src/main/desktop');

test('profiles inherit from profiles.defaults and then from the built-in values', () => {
  const s = resolve({ profiles: { defaults: { opacity: 60, fontSize: 14 }, list: [{ name: 'A' }, { name: 'B', opacity: 90 }] } });
  assert.deepEqual(s.profiles.map((p) => [p.opacity, p.fontSize, p.cursorShape]), [[60, 14, 'bar'], [90, 14, 'bar']]);
  assert.equal(s.defaultProfile, 'A');
});
test('values of the wrong type fall back instead of breaking the window', () => {
  const s = resolve({ uiScale: 'big', theme: 7, profiles: { list: [{ name: 'A', opacity: '50', bellStyle: 'none' }, null] } });
  assert.equal(s.uiScale, 100);
  assert.equal(s.theme, 'dark');
  assert.equal(s.profiles.length, 1);
  assert.equal(s.profiles[0].opacity, 100);
  assert.deepEqual(s.profiles[0].bellStyle, []);
  assert.equal(resolve({ uiScale: 9999 }).uiScale, 300);
  for (const x of [null, undefined, [], 'x']) assert.equal(resolve(x).profiles.length, 0);
});
test('Windows Terminal files can be pasted in: comments, trailing commas, font object, keybindings', () => {
  const s = resolve(parseJsonc(`{ // comment
    "profiles": { "defaults": { "font": { "face": "Fira Code", "size": 11, "weight": "light" } }, "list": [ { "name": "x", "commandline": "echo // \\"no, comment\\"", }, ] }, /* c */
    "actions": [ { "command": { "action": "sendInput", "input": "hi" }, "keys": "ctrl+shift+h" }, { "command": "unbound", "keys": "ctrl+shift+w" } ],
    "keybindings": [ { "id": "Terminal.FindText", "keys": "F3" }, { "id": null, "keys": "ctrl+v" }, ],
  }`));
  const [p] = s.profiles;
  assert.deepEqual([p.fontFace, p.fontSize, p.fontWeight, p.commandline], ['Fira Code', 11, 'light', 'echo // "no, comment"']);
  assert.equal(s.keys.get('f3'), 'Terminal.FindText');
  assert.equal(s.keys.has('ctrl+v'), false);
  assert.equal(s.keys.has('ctrl+shift+w'), false);
  assert.equal(s.actions.find((a) => a.id === s.keys.get('ctrl+shift+h')).command.input, 'hi');
});
test('key names are canonical', () => {
  assert.equal(normalizeKeys('Shift+Ctrl+plus'), 'ctrl+shift+=');
  assert.equal(normalizeKeys('ctrl++'), 'ctrl+=');
  assert.equal(normalizeKeys('alt+shift+-'), 'alt+shift+-');
  assert.equal(normalizeKeys('ctrl+PgUp'), 'ctrl+pageup');
  const ids = new Set(ACTIONS.map((a) => a.id));
  assert.equal(ids.size, ACTIONS.length);
  for (const b of KEYBINDINGS) { assert.ok(ids.has(b.id), b.id); assert.equal(normalizeKeys(b.keys), b.keys); }
});
test('command line', () => {
  assert.deepEqual(parseCli(['-d', 'src', '-p', 'Zsh', '--title=x y'], '/w'), { tab: { cwd: '/w/src', profile: 'Zsh', title: 'x y' } });
  assert.deepEqual(parseCli(['-e', 'htop', '-d', '1'], '/w'), { tab: { argv: ['htop', '-d', '1'], cwd: '/w' } });
  assert.deepEqual(parseCli(['--ozone-platform=x11', '--no-sandbox', '.'], '/w'), {});
  assert.deepEqual(parseCli(['-M', '-f', '--quake'], '/w'), { launchMode: 'maximized-focus', quake: true });
});
test('command lines are split like a shell does', () => {
  assert.deepEqual(splitArgs(`ssh  -t me@host "tmux new -A -s 'a b'" x\\ y '' `), ['ssh', '-t', 'me@host', "tmux new -A -s 'a b'", 'x y', '']);
});
test('blur region covers the rounded window once and fits into what xprop accepts', () => {
  for (const radius of [1, 8, 12, 24, 48]) {
    const r = roundedRegion(400, 300, radius);
    assert.ok(r.length <= 64, `${r.length} numbers for radius ${radius}`);
    let area = 0;
    for (let i = 0; i < r.length; i += 4) { area += r[i + 2] * r[i + 3]; assert.ok(r[i] >= 0 && r[i] + r[i + 2] <= 400 && r[i + 1] + r[i + 3] <= 300); }
    const exact = 120000 - (4 - Math.PI) * radius * radius;
    assert.ok(area <= 120000 && Math.abs(area - exact) <= 20 * radius + 4, `${radius}: ${area} vs ${exact}`);
  }
  assert.deepEqual(roundedRegion(10, 10, 0), [0, 0, 10, 10]);
});
