'use strict';
const path = require('node:path');

const HELP = `WTerminal - a Windows Terminal look-alike for Linux

Usage: wterminal [options] [-- command [args...]]

  -d, --startingDirectory <dir>   Start in this directory
  -p, --profile <name>            Use this profile
      --title <title>             Initial tab title
      --tabColor <#rrggbb>        Tab color
  -e <command> [args...]          Run a command instead of the shell (same as --)
  -w, --window new                Always open a new window
  -M, --maximized                 Launch maximized
  -F, --fullscreen                Launch full screen
  -f, --focus                     Launch in focus mode
      --quake                     Toggle the drop-down window (bind this to a global shortcut)
  -v, --version                   Print the version
  -h, --help                      Print this help`;

function parseCli(argv, cwd) {
  const tab = {}, out = {};
  let modes = [];
  for (let i = 0; i < argv.length; i++) {
    const [flag, inline] = argv[i].startsWith('--') && argv[i].includes('=') ? [argv[i].slice(0, argv[i].indexOf('=')), argv[i].slice(argv[i].indexOf('=') + 1)] : [argv[i]];
    const val = () => inline ?? argv[++i] ?? '';
    if (flag === '--' || flag === '-e') { if (argv.length > i + 1) tab.argv = argv.slice(i + 1); break; }
    else if (['-d', '--startingDirectory', '--working-directory', '--workdir'].includes(flag)) { const v = val(); tab.cwd = v.startsWith('~') ? v : path.resolve(cwd, v); }
    else if (flag === '-p' || flag === '--profile') tab.profile = val();
    else if (flag === '--title') tab.title = val();
    else if (flag === '--tabColor') tab.color = val();
    else if (flag === '-w' || flag === '--window') out.newWindow = ['new', '-1'].includes(val());
    else if (flag === '-M' || flag === '--maximized') modes.push('maximized');
    else if (flag === '-F' || flag === '--fullscreen') modes.push('fullscreen');
    else if (flag === '-f' || flag === '--focus') modes.push('focus');
    else if (flag === '--quake') out.quake = true;
    else if (flag === '-h' || flag === '--help') out.help = true;
    else if (flag === '-v' || flag === '--version') out.version = true;
    // Anything else is a Chromium switch or a stray argument.
  }
  if (modes.length) out.launchMode = modes.join('-');
  // Like other terminals: with a command, the current directory is the caller's.
  if (tab.argv && !tab.cwd) tab.cwd = cwd;
  if (Object.keys(tab).length) out.tab = tab;
  return out;
}
module.exports = { parseCli, HELP };
