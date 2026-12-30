import { h, animate } from './dom.js';
const wt = window.wt;

// Two ways to get a blurred backdrop:
//  - compositor: ask KWin to blur whatever is behind the (transparent) window, i.e. real acrylic;
//  - wallpaper: paint a blurred copy of the desktop picture, aligned with the screen. That is how
//    Mica works on Windows, and it is the only option on desktops without a blur protocol.
export class Backdrop {
  constructor(app) {
    this.app = app;
    this.canvas = h('canvas');
    this.el = h('div.backdrop', this.canvas, h('div.backdrop-tint'), h('div.backdrop-noise'));
    this.el.querySelector('.backdrop-noise').style.backgroundImage = `url(${noise()})`;
    this.key = '';
    this.kind = 'none';
  }

  async update({ mica, acrylic }) {
    const { S, sys, dark } = this.app;
    const real = !mica && acrylic && S.acrylicSource !== 'wallpaper' && sys.compositorBlur;
    const painted = mica || (acrylic && !real);
    this.kind = real ? 'compositor' : painted ? 'wallpaper' : 'none';
    wt.win.backdrop({ compositor: real, radius: S.cornerRadius });
    this.el.dataset.kind = mica ? 'mica' : this.kind;
    if (!painted) { this.key = ''; return; }
    const radius = mica ? Math.max(80, S.blurRadius * 2) : S.blurRadius;
    const { screen } = this.app.bounds;
    const key = [S.wallpaperPath, dark, radius, screen.width, screen.height].join('|');
    if (key === this.key) return;
    this.key = key;
    const url = await wt.sys.wallpaper(S.wallpaperPath, dark);
    if (this.key !== key) return;
    const img = url && await new Promise((ok) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => ok(null); i.src = url; });
    if (this.key !== key) return;
    this.el.classList.toggle('no-wallpaper', !img);
    if (img) this.paint(img, radius, screen);
    this.place();
    animate(this.canvas, [{ opacity: 0 }, { opacity: 1 }], 167, 'linear');
  }

  paint(img, radius, screen) {
    // Blur once at low resolution; moving the window then only moves a texture.
    const W = 960, scale = W / screen.width, H = Math.round(screen.height * scale), r = radius * scale;
    const c = this.canvas, g = c.getContext('2d');
    c.width = W; c.height = H;
    const f = Math.max((W + 4 * r) / img.width, (H + 4 * r) / img.height), w = img.width * f, ht = img.height * f;
    g.filter = `blur(${r}px) saturate(1.25)`;
    g.drawImage(img, (W - w) / 2, (H - ht) / 2, w, ht);
  }

  place() {
    const b = this.app.bounds, z = this.app.zoom;
    this.canvas.style.width = b.screen.width / z + 'px';
    this.canvas.style.height = b.screen.height / z + 'px';
    this.canvas.style.transform = `translate(${-b.x / z}px, ${-b.y / z}px)`;
  }
}

function noise() {
  const c = document.createElement('canvas'), n = (c.width = c.height = 128), g = c.getContext('2d'), d = g.createImageData(n, n);
  for (let i = 0; i < d.data.length; i += 4) { d.data[i] = d.data[i + 1] = d.data[i + 2] = Math.random() * 255; d.data[i + 3] = 255; }
  g.putImageData(d, 0, 0);
  return c.toDataURL();
}
