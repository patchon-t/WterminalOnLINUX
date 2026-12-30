'use strict';
const esbuild = require('esbuild');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const watch = process.argv.includes('--watch');
const opts = {
  entryPoints: [path.join(root, 'src/renderer/main.js'), path.join(root, 'src/renderer/style.css')],
  outdir: path.join(root, 'out'),
  bundle: true,
  minify: !watch,
  sourcemap: watch ? 'inline' : false,
  target: 'chrome140',
  loader: { '.svg': 'text', '.woff2': 'file' },
  assetNames: 'fonts/[name]',
  logLevel: 'info',
};
fs.rmSync(opts.outdir, { recursive: true, force: true });
fs.mkdirSync(opts.outdir, { recursive: true });
fs.copyFileSync(path.join(root, 'src/renderer/index.html'), path.join(opts.outdir, 'index.html'));
(watch ? esbuild.context(opts).then((c) => c.watch()) : esbuild.build(opts)).catch(() => process.exit(1));
