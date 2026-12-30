import icons from './icons.js';

/** h('div.card#id', {onclick, class, style:{}}, ...children) */
export function h(sel, props, ...children) {
  if (props && (props instanceof Node || typeof props !== 'object' || Array.isArray(props))) { children.unshift(props); props = null; }
  const [, tag, rest] = /^([\w-]*)(.*)$/.exec(sel);
  const el = document.createElement(tag || 'div');
  for (const m of rest.matchAll(/([.#])([\w-]+)/g)) m[1] === '.' ? el.classList.add(m[2]) : (el.id = m[2]);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.classList.add(...String(v).split(' ').filter(Boolean));
    else if (k === 'style') for (const [p, x] of Object.entries(v)) p.startsWith('--') ? el.style.setProperty(p, x) : (el.style[p] = x);
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k in el && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...children.flat(9).filter((c) => c != null && c !== false));
  return el;
}

const parsed = new Map();
export function icon(name, cls = '') {
  if (!parsed.has(name)) {
    const t = document.createElement('template');
    t.innerHTML = icons[name] || '';
    parsed.set(name, t.content.firstElementChild);
  }
  const span = h('span.icon', { class: cls, 'aria-hidden': 'true' });
  const svg = parsed.get(name);
  if (svg) span.append(svg.cloneNode(true));
  return span;
}

// ---- motion -------------------------------------------------------------
export const motion = { enabled: true, speed: 1 };
export const EASE_OUT = 'cubic-bezier(0, 0, 0, 1)'; // Fluent "fast out, slow in"
export const EASE_POINT = 'cubic-bezier(0.55, 0.55, 0, 1)'; // point to point
export const EASE_QUAD = 'cubic-bezier(0.25, 0.46, 0.45, 0.94)'; // XAML QuadraticEase, as used by panes
export const EASE_EXIT = 'cubic-bezier(1, 0, 1, 1)';

/** Run a keyframe animation in Windows' timing; resolves at the end, at once when motion is off. */
export function animate(el, frames, ms, easing = EASE_OUT, opts = {}) {
  if (!motion.enabled || !el.isConnected) return Promise.resolve();
  const an = el.animate(frames, { duration: ms / motion.speed, easing, ...opts });
  return an.finished.then(() => {}, () => {});
}

/** Animate siblings from their old positions after `change` moves them. */
export function flip(els, change, ms = 200) {
  const before = new Map(els.map((e) => [e, e.getBoundingClientRect()]));
  change();
  for (const [e, a] of before) {
    if (!e.isConnected) continue;
    const b = e.getBoundingClientRect();
    const dx = a.left - b.left, dy = a.top - b.top;
    if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) animate(e, [{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], ms, EASE_POINT);
  }
}

// ---- colors ---------------------------------------------------------------
export const isHex = (s) => /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(s || '');
export function hexToRgb(hex) {
  let s = (hex || '').replace('#', '');
  if (s.length === 3) s = [...s].map((c) => c + c).join('');
  const n = parseInt(s.slice(0, 6), 16) || 0;
  return [n >> 16, (n >> 8) & 255, n & 255];
}
export const rgbToHex = (r, g, b) => '#' + [r, g, b].map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0')).join('').toUpperCase();
export const rgba = (hex, a) => `rgba(${hexToRgb(hex).join(', ')}, ${a})`;
export const luminance = (hex) => { const [r, g, b] = hexToRgb(hex).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
export const mix = (a, b, t) => { const x = hexToRgb(a), y = hexToRgb(b); return rgbToHex(...x.map((v, i) => v + (y[i] - v) * t)); };
export function hexToHsv(hex) {
  const [r, g, b] = hexToRgb(hex).map((v) => v / 255), max = Math.max(r, g, b), d = max - Math.min(r, g, b);
  let hue = 0;
  if (d) hue = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [hue * 60, max ? d / max : 0, max];
}
export function hsvToHex(hue, s, v) {
  const f = (n) => { const k = (n + hue / 60) % 6; return (v - v * s * Math.max(0, Math.min(k, 4 - k, 1))) * 255; };
  return rgbToHex(f(5), f(3), f(1));
}
