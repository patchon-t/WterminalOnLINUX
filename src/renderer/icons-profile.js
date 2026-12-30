import { h, icon } from './dom.js';
// Small glyphs for the detected shells, drawn in the spirit of Windows' profile icons.
const svg = (body) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16">${body}</svg>`;
const win = (bg, text, fg = '#fff') => svg(`<rect x="0.5" y="1.5" width="15" height="13" rx="2" fill="${bg}"/><text x="8" y="11.2" font-family="Cascadia Mono" font-weight="700" font-size="8" text-anchor="middle" fill="${fg}">${text}</text>`);
export const SHELL_ICONS = {
  bash: win('#2B3137', '$_'),
  zsh: win('#1F5B2E', '%_'),
  fish: win('#0B5C7A', '&gt;&lt;'),
  pwsh: svg('<path d="M3.6 2h11.2c.6 0 .9.4.8 1l-2.3 10c-.1.6-.7 1-1.3 1H.9c-.6 0-.9-.4-.8-1L2.4 3c.1-.6.6-1 1.2-1z" fill="#2671BE"/><path d="M5 4.6 8.4 8 4 11.4M8 11.4h3.4" fill="none" stroke="#fff" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/>'),
  nu: win('#3AA675', 'nu'),
  xonsh: win('#6B3FA0', '@_'),
  elvish: win('#8A4B08', '~&gt;'),
  ksh: win('#444', 'k_'),
  sh: win('#444', '$_'),
};
/** `value` is a built-in name, a path or URL of an image, or an emoji. */
export function profileIcon(value, home = '') {
  if (!value) return icon('window_console_20', 'profile-icon');
  const el = h('span.icon.profile-icon');
  if (SHELL_ICONS[value]) el.innerHTML = SHELL_ICONS[value];
  else if (/^(\/|~\/|file:|data:)/.test(value)) {
    const src = /^(file|data):/.test(value) ? value : 'file://' + value.replace(/^~/, home).split('/').map(encodeURIComponent).join('/');
    el.append(h('img', { src, alt: '', onerror: () => el.replaceWith(icon('window_console_20', 'profile-icon')) }));
  } else el.append(h('span.emoji', [...value].slice(0, 4).join('')));
  return el;
}
