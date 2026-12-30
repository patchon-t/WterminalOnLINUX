import { normalizeKeys } from '../shared/defaults.js';

/** Layout-independent name of a key event, e.g. "ctrl+shift+t" also with a Thai layout active. */
export function eventKeys(e) {
  if (['Control', 'Shift', 'Alt', 'Meta', 'AltGraph'].includes(e.key)) return '';
  const code = e.code, named = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right', ContextMenu: 'menu', ' ': 'space', Spacebar: 'space' };
  const byCode = { Comma: ',', Period: '.', Slash: '/', Semicolon: ';', Quote: "'", BracketLeft: '[', BracketRight: ']', Backslash: '\\', Backquote: '`', Minus: '-', Equal: '=', NumpadAdd: '=', NumpadSubtract: '-' };
  let k = named[e.key] || (e.key.length > 1 ? e.key.toLowerCase() : '');
  if (!k) {
    if (/^[a-z]$/i.test(e.key)) k = e.key.toLowerCase();
    else k = /^(?:Key|Digit|Numpad)([A-Z0-9])$/.exec(code)?.[1].toLowerCase() || byCode[code] || e.key.toLowerCase();
  }
  return normalizeKeys([e.ctrlKey && 'ctrl', e.altKey && 'alt', e.shiftKey && 'shift', e.metaKey && 'super', k].filter(Boolean).join('+'));
}
