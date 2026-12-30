import { h, icon, animate, EASE_OUT } from './dom.js';
import { closeFlyouts } from './controls.js';
import { profileIcon } from './icons-profile.js';

export const prettyKeys = (k) => k.split('+').map((p) => ({ ctrl: 'Ctrl', alt: 'Alt', shift: 'Shift', super: 'Super', pageup: 'PgUp', pagedown: 'PgDn', '=': 'Plus', '-': 'Minus', left: 'Left', right: 'Right', up: 'Up', down: 'Down' }[p] || (p.length === 1 ? p.toUpperCase() : p[0].toUpperCase() + p.slice(1)))).join('+');

let current = null;
export const paletteOpen = () => !!current;

function match(text, q) {
  // Subsequence match that prefers word starts and runs; returns null or {score, hits}.
  const t = text.toLowerCase(), hits = [];
  let score = 0, from = 0;
  for (const c of q.toLowerCase().replace(/\s+/g, '')) {
    const i = t.indexOf(c, from);
    if (i < 0) return null;
    if (i === hits.at(-1) + 1) score += 6;
    if (i === 0 || /[\s:,-]/.test(t[i - 1])) score += 8;
    score -= Math.min(4, i - from);
    hits.push(i);
    from = i + 1;
  }
  return { score, hits };
}
const highlight = (text, hits) => { const s = new Set(hits); return [...text].map((c, i) => (s.has(i) ? h('b', c) : c)); };

function open(el, input) {
  closePalette();
  closeFlyouts();
  const layer = h('div.palette-layer', { onpointerdown: (e) => { if (e.target === layer) closePalette(); } }, el);
  document.body.append(layer);
  current = { layer, el };
  animate(el, [{ opacity: 0, transform: 'translateY(-16px)' }, { opacity: 1, transform: 'none' }], 167, EASE_OUT);
  input?.focus();
}
let after = null;
export const setPaletteFocus = (fn) => { after = fn; };
export function closePalette() {
  if (!current) return;
  const { layer, el } = current;
  current = null;
  layer.style.pointerEvents = 'none';
  animate(el, [{ opacity: 1 }, { opacity: 0, transform: 'translateY(-8px)' }], 83, 'linear', { fill: 'forwards' }).then(() => layer.remove());
  after?.();
}

/** items: {name, keys, icon, iconEl, run, items} */
export function openPalette(root) {
  let stack = [{ title: '', items: root }], shown = [], sel = 0;
  const input = h('input.textbox', { type: 'text', placeholder: 'Type a command name...', spellcheck: 'false', 'aria-label': 'Command palette' });
  const crumb = h('div.palette-crumb');
  const list = h('div.palette-list', { role: 'listbox' });
  const select = (i, scroll = true) => {
    sel = Math.max(0, Math.min(shown.length - 1, i));
    [...list.children].forEach((r, n) => r.setAttribute('aria-selected', String(n === sel)));
    if (scroll) list.children[sel]?.scrollIntoView({ block: 'nearest' });
  };
  const run = (it) => {
    if (it.items) { stack.push({ title: it.name, items: it.items }); input.value = ''; render(); animate(list, [{ opacity: 0, transform: 'translateX(24px)' }, { opacity: 1, transform: 'none' }], 167); input.focus(); return; }
    closePalette();
    it.run();
  };
  const render = () => {
    const q = input.value.trim(), items = stack.at(-1).items;
    shown = q ? items.map((it) => ({ it, m: match(it.name, q) })).filter((x) => x.m).sort((a, b) => b.m.score - a.m.score) : items.map((it) => ({ it }));
    crumb.replaceChildren(...(stack.length > 1 ? [h('button.icon-btn', { title: 'Back', onclick: back }, icon('chevron_right_16', 'flip-x')), stack.at(-1).title] : []));
    list.replaceChildren(...shown.map(({ it, m }, i) => h('button.palette-item', { role: 'option', tabindex: '-1', onpointermove: () => { if (sel !== i) select(i, false); }, onclick: () => run(it) },
      it.iconEl?.() || icon(it.icon || 'chevron_right_16', it.icon ? '' : 'invisible'), h('span.palette-name', m ? highlight(it.name, m.hits) : it.name),
      (it.keys || []).slice(0, 1).map((k) => h('span.key-chord', prettyKeys(k))), it.items && icon('chevron_right_12'))));
    if (!shown.length) list.append(h('div.palette-empty', 'No matching commands'));
    select(0);
  };
  const back = () => { if (stack.length > 1) { stack.pop(); input.value = ''; render(); input.focus(); } else closePalette(); };
  input.addEventListener('input', render);
  const el = h('div.palette', input, crumb, list);
  el.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') select(sel === shown.length - 1 ? 0 : sel + 1);
    else if (e.key === 'ArrowUp') select(sel === 0 ? shown.length - 1 : sel - 1);
    else if (e.key === 'PageDown') select(sel + 8);
    else if (e.key === 'PageUp') select(sel - 8);
    else if (e.key === 'Enter') { if (shown[sel]) run(shown[sel].it); }
    else if (e.key === 'Escape') back();
    else if (e.key === 'Backspace' && !input.value && stack.length > 1) back();
    else return;
    e.preventDefault();
    e.stopPropagation();
  });
  render();
  open(el, input);
}

/** Ctrl+Tab overlay: stays open while Ctrl is held, commits on release. */
export function tabSwitcher(tabs, start, pick, home) {
  let sel = start;
  const rows = tabs.map((t, i) => h('button.palette-item', { tabindex: '-1', onclick: () => { sel = i; commit(); } }, t.kind === 'settings' ? icon('settings_20') : profileIcon(t.icon, home), h('span.palette-name', t.title)));
  const list = h('div.palette-list', rows);
  const show = () => rows.forEach((r, i) => r.setAttribute('aria-selected', String(i === sel)));
  const commit = () => { cleanup(); closePalette(); pick(tabs[sel]); };
  const down = (e) => {
    if (e.key === 'Tab') sel = (sel + (e.shiftKey ? tabs.length - 1 : 1)) % tabs.length;
    else if (e.key === 'ArrowDown') sel = (sel + 1) % tabs.length;
    else if (e.key === 'ArrowUp') sel = (sel + tabs.length - 1) % tabs.length;
    else if (e.key === 'Escape') { cleanup(); closePalette(); } else return;
    show();
    rows[sel].scrollIntoView({ block: 'nearest' });
    e.preventDefault();
    e.stopImmediatePropagation();
  };
  const up = (e) => { if (e.key === 'Control') commit(); };
  const cancel = () => { cleanup(); closePalette(); };
  const cleanup = () => { removeEventListener('keydown', down, true); removeEventListener('keyup', up, true); removeEventListener('blur', cancel); };
  addEventListener('keydown', down, true);
  addEventListener('keyup', up, true);
  addEventListener('blur', cancel);
  open(h('div.palette.switcher', list));
  show();
}
