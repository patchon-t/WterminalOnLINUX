import { h, icon, animate, EASE_OUT, isHex, hexToHsv, hsvToHex } from './dom.js';

// ---- flyouts --------------------------------------------------------------
let layers = []; // open flyouts, innermost last
export const hasFlyout = () => layers.length > 0;
let restoreFocus = null;
export const setFocusRestorer = (fn) => { restoreFocus = fn; };

export function closeFlyouts(from = 0) {
  const gone = layers.splice(from);
  for (const l of gone.reverse()) {
    l.onclose?.();
    l.el.style.pointerEvents = 'none';
    animate(l.el, [{ opacity: 1 }, { opacity: 0 }], 83, 'linear', { fill: 'forwards' }).then(() => l.el.remove());
  }
  if (gone.length && !layers.length) restoreFocus?.();
}
addEventListener('pointerdown', (e) => {
  if (!layers.length) return;
  const i = layers.findLastIndex((l) => l.el.contains(e.target));
  // Clicking the button that opened a flyout closes it instead of opening it again.
  if (i < 0 && layers[0].anchor?.contains?.(e.target)) {
    const stop = (ev) => ev.stopPropagation();
    addEventListener('click', stop, { capture: true, once: true });
    addEventListener('pointerup', () => setTimeout(() => removeEventListener('click', stop, true)), { once: true });
  }
  if (i < layers.length - 1) closeFlyouts(i + 1);
}, true);
addEventListener('blur', () => closeFlyouts());
addEventListener('resize', () => closeFlyouts());

/**
 * Show `el` near an anchor element or a {x, y} point. WinUI flyouts slide out of
 * the anchor edge behind a clip while the content fades in.
 */
export function openFlyout(el, anchor, { placement = 'bottom', level = 0, onclose, align = 'start' } = {}) {
  closeFlyouts(level);
  el.classList.add('flyout');
  document.body.append(el);
  // At fractional scales the exact fit rounds down and the longest label would get an ellipsis.
  if (el.classList.contains('menu')) el.style.width = `${Math.ceil(el.getBoundingClientRect().width) + 1}px`;
  const r = anchor.getBoundingClientRect?.() || { left: anchor.x, right: anchor.x, top: anchor.y, bottom: anchor.y, width: 0 };
  const w = el.offsetWidth, ht = el.offsetHeight, M = 4;
  let x, y, up = false;
  if (placement === 'right') {
    x = r.right - 2; y = r.top - 5;
    if (x + w > innerWidth - M) x = Math.max(M, r.left - w + 2);
  } else {
    x = align === 'end' ? r.right - w : align === 'center' ? r.left + (r.width - w) / 2 : r.left;
    y = r.bottom + (r.width ? 4 : 0);
    if (y + ht > innerHeight - M && r.top - ht - 4 >= M) { y = r.top - ht - (r.width ? 4 : 0); up = true; }
  }
  el.style.left = Math.max(M, Math.min(x, innerWidth - w - M)) + 'px';
  el.style.top = Math.max(M, Math.min(y, innerHeight - ht - M)) + 'px';
  const from = up ? 'inset(50% 0 0 0 round 8px)' : 'inset(0 0 50% 0 round 8px)';
  animate(el, [{ clipPath: from }, { clipPath: 'inset(0 0 0 0 round 8px)' }], 250, EASE_OUT);
  for (const c of el.children) animate(c, [{ transform: `translateY(${up ? 50 : -50}px)` }, { transform: 'none' }], 250, EASE_OUT);
  animate(el, [{ opacity: 0 }, { opacity: 1 }], 83, 'linear');
  layers.push({ el, anchor, onclose });
  return () => { const i = layers.findIndex((l) => l.el === el); if (i >= 0) closeFlyouts(i); };
}

/** items: {label, icon, keys, checked, disabled, action, items} or '-' */
export function openMenu(items, anchor, opts = {}) {
  const level = opts.level || 0;
  let timer;
  const run = (it) => { closeFlyouts(); it.action?.(); };
  const rows = items.filter(Boolean).map((it) => {
    if (it === '-') return h('div.menu-sep');
    const row = h('button.menu-item', { disabled: it.disabled, role: 'menuitem', tabindex: '-1' },
      it.iconEl || (it.icon ? icon(it.icon) : h('span.icon', it.checked ? icon('checkmark_16') : '')),
      h('span.menu-label', it.label), it.keys && h('span.menu-keys', it.keys), it.items && icon('chevron_right_12', 'menu-chevron'));
    const sub = () => openMenu(it.items, row, { placement: 'right', level: level + 1 });
    row.addEventListener('pointerenter', () => {
      row.focus();
      clearTimeout(timer);
      timer = setTimeout(() => { if (!row.isConnected) return; it.items ? sub() : closeFlyouts(level + 1); }, 200);
    });
    row.addEventListener('click', () => { clearTimeout(timer); it.items ? sub() : run(it); });
    row._sub = it.items && sub;
    return row;
  });
  const el = h('div.menu', { role: 'menu' }, h('div.menu-body', rows));
  el.addEventListener('keydown', (e) => {
    const btns = [...el.querySelectorAll('.menu-item:not(:disabled)')], i = btns.indexOf(document.activeElement);
    const go = (n) => btns[(n + btns.length) % btns.length]?.focus();
    if (e.key === 'ArrowDown') go(i + 1);
    else if (e.key === 'ArrowUp') go(i < 0 ? -1 : i - 1);
    else if (e.key === 'Home') go(0);
    else if (e.key === 'End') go(-1);
    else if (e.key === 'ArrowRight') { btns[i]?._sub?.(); layers.at(-1)?.el.querySelector('.menu-item')?.focus(); }
    else if (e.key === 'ArrowLeft' && level) { closeFlyouts(level); }
    else if (e.key === 'Escape') closeFlyouts(level);
    else if (e.key === 'Tab') { /* stay inside the menu */ } else return;
    e.preventDefault();
    e.stopPropagation();
  });
  const close = openFlyout(el, anchor, { ...opts, level, onclose: () => { clearTimeout(timer); opts.onclose?.(); if (level) anchor.focus?.(); } });
  if (!level) el.querySelector('.menu-item:not(:disabled)')?.focus({ focusVisible: !!opts.keyboard });
  return close;
}

// ---- dialog -----------------------------------------------------------------
/** WinUI ContentDialog. Resolves with 'primary', 'secondary' or null. */
export function showDialog({ title, body, primary, secondary, close = 'Cancel', defaultButton = 'primary' }) {
  closeFlyouts();
  return new Promise((done) => {
    const btn = (label, value) => label && h('button.btn', { class: value === defaultButton ? 'accent' : '', onclick: () => finish(value) }, label);
    const box = h('div.dialog', { role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
      h('div.dialog-body', h('h2', title), h('div.dialog-text', body)),
      h('div.dialog-buttons', btn(primary, 'primary'), btn(secondary, 'secondary'), btn(close, 'close')));
    const smoke = h('div.smoke', box);
    const finish = (v) => {
      removeEventListener('keydown', onKey, true);
      animate(box, [{ transform: 'none' }, { transform: 'scale(1.05)' }], 167, EASE_OUT, { fill: 'forwards' });
      animate(smoke, [{ opacity: 1 }, { opacity: 0 }], 83, 'linear', { fill: 'forwards' }).then(() => { smoke.remove(); restoreFocus?.(); });
      done(v === 'close' ? null : v);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') finish('close');
      else if (e.key === 'Tab') {
        const f = [...box.querySelectorAll('button, input, a')];
        f[(f.indexOf(document.activeElement) + (e.shiftKey ? f.length - 1 : 1)) % f.length]?.focus();
      } else if (e.key === 'Enter' && document.activeElement?.tagName !== 'BUTTON') finish(defaultButton);
      else { e.stopImmediatePropagation(); return; }
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    addEventListener('keydown', onKey, true);
    document.body.append(smoke);
    (box.querySelector('input') || box.querySelector('.accent') || box.querySelector('button'))?.focus();
    animate(smoke, [{ opacity: 0 }, { opacity: 1 }], 83, 'linear');
    animate(box, [{ transform: 'scale(1.05)' }, { transform: 'none' }], 250, EASE_OUT);
  });
}
export const dialogOpen = () => !!document.querySelector('.smoke');

let toastTimer;
export function toast(text) {
  document.querySelector('.toast')?.remove();
  clearTimeout(toastTimer);
  const el = h('div.toast', { role: 'status' }, icon('info_20'), h('span', text));
  document.body.append(el);
  animate(el, [{ opacity: 0, transform: 'translate(-50%, 20px)' }, { opacity: 1, transform: 'translate(-50%, 0)' }], 250);
  toastTimer = setTimeout(() => animate(el, [{ opacity: 1 }, { opacity: 0 }], 167, 'linear', { fill: 'forwards' }).then(() => el.remove()), 4000);
}

// ---- form controls ------------------------------------------------------------
export function toggle(value, onchange, label) {
  const text = h('span.toggle-text', value ? 'On' : 'Off');
  const el = h('button.toggle', { role: 'switch', 'aria-checked': String(!!value), 'aria-label': label, onclick: () => {
    const v = el.getAttribute('aria-checked') !== 'true';
    el.setAttribute('aria-checked', String(v));
    text.textContent = v ? 'On' : 'Off';
    onchange(v);
  } }, text, h('span.toggle-track', h('span.toggle-knob')));
  return el;
}

export function checkbox(value, label, onchange) {
  const el = h('button.checkbox', { role: 'checkbox', 'aria-checked': String(!!value), onclick: () => {
    const v = el.getAttribute('aria-checked') !== 'true';
    el.setAttribute('aria-checked', String(v));
    onchange(v);
  } }, h('span.check', icon('checkmark_16')), label);
  return el;
}

/** options: [value, label] or {value, label, el} */
export function combo(value, options, onchange, label) {
  const opts = options.map((o) => (Array.isArray(o) ? { value: o[0], label: o[1] } : typeof o === 'string' ? { value: o, label: o } : o));
  const text = h('span.combo-text');
  const show = () => { const o = opts.find((x) => x.value === value); text.replaceChildren(...(o?.el ? [o.el()] : [o ? o.label : String(value ?? '')])); };
  show();
  const set = (v) => { if (v === value) return; value = v; show(); onchange(v); };
  const open = () => {
    const rows = opts.map((o) => h('button.combo-item', { role: 'option', tabindex: '-1', 'aria-selected': String(o.value === value), onclick: () => { closeFlyouts(); el.focus(); set(o.value); } }, o.el ? o.el() : o.label));
    const list = h('div.combo-list', { role: 'listbox', style: { minWidth: el.offsetWidth + 8 + 'px' } }, h('div.combo-body', rows));
    openFlyout(list, el, {});
    // The popup opens over the box with the selected item on top of it.
    const r = el.getBoundingClientRect(), i = Math.max(0, opts.findIndex((o) => o.value === value));
    const body = list.firstChild;
    rows[i]?.scrollIntoView({ block: 'nearest' });
    const y = r.top + r.height / 2 - (rows[i].offsetTop - body.scrollTop + rows[i].offsetHeight / 2);
    list.style.top = Math.max(4, Math.min(y, innerHeight - list.offsetHeight - 4)) + 'px';
    list.style.left = Math.max(4, Math.min(r.left - 4, innerWidth - list.offsetWidth - 4)) + 'px';
    rows[i]?.focus();
    let typed = '', timer;
    list.addEventListener('keydown', (e) => {
      const n = rows.indexOf(document.activeElement);
      if (e.key === 'ArrowDown') rows[Math.min(n + 1, rows.length - 1)].focus();
      else if (e.key === 'ArrowUp') rows[Math.max(n - 1, 0)].focus();
      else if (e.key === 'Escape') { closeFlyouts(); el.focus(); }
      else if (e.key.length === 1 && e.key !== ' ') {
        clearTimeout(timer); timer = setTimeout(() => { typed = ''; }, 800);
        typed += e.key.toLowerCase();
        rows[opts.findIndex((o) => o.label.toLowerCase().startsWith(typed))]?.focus();
      } else return;
      e.preventDefault(); e.stopPropagation();
    });
  };
  const el = h('button.combo', { role: 'combobox', 'aria-haspopup': 'listbox', 'aria-label': label, onclick: open }, text, icon('chevron_down_12', 'combo-chevron'));
  el.addEventListener('keydown', (e) => {
    const i = opts.findIndex((o) => o.value === value), d = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (!d) return;
    e.preventDefault();
    if (e.altKey) open(); else if (opts[i + d]) set(opts[i + d].value);
  });
  return el;
}

/** `live` fires while dragging, `onchange` when the value settles. */
export function slider(value, { min, max, step = 1, suffix = '', label }, onchange, live) {
  const out = h('span.slider-value', value + suffix);
  const input = h('input.slider', { type: 'range', min: String(min), max: String(max), step: String(step), 'aria-label': label });
  input.value = value;
  const paint = () => { input.style.setProperty('--pos', ((input.value - min) / (max - min)) * 100 + '%'); out.textContent = input.value + suffix; };
  paint();
  input.addEventListener('input', () => { paint(); live?.(Number(input.value)); });
  input.addEventListener('change', () => onchange(Number(input.value)));
  return h('div.slider-box', input, out);
}

export function textbox(value, onchange, { placeholder = '', browse, width, label } = {}) {
  const input = h('input.textbox', { type: 'text', placeholder, spellcheck: 'false', 'aria-label': label });
  input.value = value ?? '';
  if (width) input.style.width = width;
  input.addEventListener('change', () => onchange(input.value));
  if (!browse) return input;
  return h('div.row', input, h('button.btn', { onclick: async () => { const p = await window.wt.sys.pickFile(browse); if (p) { input.value = p; onchange(p); } } }, 'Browse...'));
}

export function numberbox(value, { min, max, step = 1, label }, onchange) {
  const dec = (String(step).split('.')[1] || '').length;
  const input = h('input.textbox', { type: 'text', inputmode: 'decimal', role: 'spinbutton', 'aria-label': label });
  const set = (v, fire = true) => {
    if (!Number.isFinite(v)) v = value;
    v = Number(Math.min(max, Math.max(min, v)).toFixed(dec));
    input.value = v;
    if (v !== value) { value = v; if (fire) onchange(v); }
  };
  input.value = value;
  input.addEventListener('change', () => set(parseFloat(input.value)));
  input.addEventListener('keydown', (e) => { const d = { ArrowUp: 1, ArrowDown: -1 }[e.key]; if (d) { e.preventDefault(); set(value + d * step); } });
  return h('div.numberbox', input,
    h('button', { tabindex: '-1', 'aria-label': 'Increase', onclick: () => set(value + step) }, icon('chevron_up_16')),
    h('button', { tabindex: '-1', 'aria-label': 'Decrease', onclick: () => set(value - step) }, icon('chevron_down_16')));
}

export function colorPicker(value, onchange, presets = []) {
  let [hue, s, v] = hexToHsv(isHex(value) ? value : '#0078D4');
  const thumb = h('span.sv-thumb'), sv = h('div.sv', thumb), hueThumb = h('span.hue-thumb'), bar = h('div.hue', hueThumb);
  const hex = h('input.textbox', { type: 'text', spellcheck: 'false', 'aria-label': 'Hex color', style: { width: '100px' } });
  const swatch = h('span.swatch');
  const paint = () => {
    const c = hsvToHex(hue, s, v);
    sv.style.setProperty('--hue', hsvToHex(hue, 1, 1));
    thumb.style.left = s * 100 + '%'; thumb.style.top = (1 - v) * 100 + '%';
    hueThumb.style.left = (hue / 360) * 100 + '%';
    swatch.style.background = c;
    if (document.activeElement !== hex) hex.value = c;
    return c;
  };
  const drag = (el, fn) => el.addEventListener('pointerdown', (e) => {
    el.setPointerCapture(e.pointerId);
    const move = (ev) => {
      const r = el.getBoundingClientRect();
      fn(Math.min(1, Math.max(0, (ev.clientX - r.left) / r.width)), Math.min(1, Math.max(0, (ev.clientY - r.top) / r.height)));
      onchange(paint());
    };
    move(e);
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', () => el.removeEventListener('pointermove', move), { once: true });
  });
  drag(sv, (x, y) => { s = x; v = 1 - y; });
  drag(bar, (x) => { hue = Math.min(359.9, x * 360); });
  const pick = (c) => { [hue, s, v] = hexToHsv(c); onchange(paint()); };
  hex.addEventListener('input', () => { if (isHex(hex.value)) pick(hex.value); });
  paint();
  return h('div.color-picker', presets.length ? h('div.presets', presets.map((c) => h('button.preset', { title: c, 'aria-label': c, style: { background: c }, onclick: () => pick(c) }))) : null, sv, bar, h('div.row', swatch, hex));
}

/** Swatch button that opens a color picker; `empty` is the label of the "no value" state. */
export function colorButton(value, onchange, { empty, presets, fallback, label } = {}) {
  const chip = h('span.swatch'), text = h('span');
  const paint = () => { chip.style.background = value || fallback || 'transparent'; text.textContent = value ? value.toUpperCase() : empty || ''; };
  paint();
  const el = h('button.btn.color-btn', { 'aria-label': label, onclick: () => {
    const picker = colorPicker(value || fallback, (c) => { value = c; paint(); onchange(c); }, presets);
    openFlyout(h('div.picker-flyout', h('div', picker, empty && h('button.btn.wide', { onclick: () => { value = ''; paint(); closeFlyouts(); onchange(''); } }, empty))), el, { align: 'end' });
  } }, chip, text);
  return el;
}
