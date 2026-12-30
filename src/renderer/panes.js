// The pane tree: leaves are Pane objects, inner nodes are Split objects.
import { h, animate, EASE_QUAD, motion } from './dom.js';
import { Pane } from './pane.js';

export class Split {
  /** dir 'row' puts b right of a, 'col' puts b below a. */
  constructor(app, dir, a, b, ratio = 0.5) {
    Object.assign(this, { app, dir, a, b, ratio });
    this.sash = h('div.sash');
    this.boxA = h('div.split-box', a.el);
    this.boxB = h('div.split-box', b.el);
    this.el = h('div.split', this.boxA, this.sash, this.boxB);
    a.parent = b.parent = this;
    this.sash.addEventListener('pointerdown', (e) => this.drag(e));
    this.layout();
  }
  layout() {
    this.el.dataset.dir = this.dir;
    this.boxA.style.flex = `${this.ratio} 1 0`;
    this.boxB.style.flex = `${1 - this.ratio} 1 0`;
  }
  setRatio(r) { this.ratio = Math.min(0.95, Math.max(0.05, r)); this.layout(); }
  drag(e) {
    e.preventDefault();
    this.sash.setPointerCapture(e.pointerId);
    const move = (ev) => {
      const r = this.el.getBoundingClientRect();
      this.setRatio(this.dir === 'row' ? (ev.clientX - r.left) / r.width : (ev.clientY - r.top) / r.height);
    };
    this.sash.addEventListener('pointermove', move);
    this.sash.addEventListener('pointerup', () => this.sash.removeEventListener('pointermove', move), { once: true });
  }
  replace(old, next) {
    const key = this.a === old ? 'a' : 'b';
    this[key] = next;
    next.parent = this;
    (key === 'a' ? this.boxA : this.boxB).replaceChildren(next.el);
  }
}

export const leaves = (n) => (!n ? [] : n instanceof Pane ? [n] : [...leaves(n.a), ...leaves(n.b)]);

function setNode(tab, old, next) {
  const parent = old.parent;
  if (parent) parent.replace(old, next);
  else { tab.root = next; next.parent = null; tab.view.replaceChildren(next.el); }
}

/** Windows Terminal slides a new pane in over 200 ms with a quadratic ease. */
async function slide(app, box, dir, frames) {
  if (!motion.enabled) return;
  app.animatingPanes = (app.animatingPanes || 0) + 1;
  const prop = dir === 'row' ? 'maxWidth' : 'maxHeight';
  const full = dir === 'row' ? box.offsetWidth : box.offsetHeight;
  // Keep the content at its final size so that the text does not reflow on the way.
  const inner = box.firstElementChild;
  inner.style[dir === 'row' ? 'width' : 'height'] = full + 'px';
  await animate(box, frames.map((f) => ({ [prop]: f * full + 'px' })), 200, EASE_QUAD);
  inner.style.width = inner.style.height = '';
  app.animatingPanes--;
}

export async function splitPane(app, tab, target, side, pane) {
  if (side === 'auto') side = target.el.offsetWidth > target.el.offsetHeight ? 'right' : 'down';
  const dir = side === 'left' || side === 'right' ? 'row' : 'col', first = side === 'left' || side === 'up';
  const parent = target.parent;
  const split = first ? new Split(app, dir, pane, target) : new Split(app, dir, target, pane);
  target.parent = parent; // setNode needs the old position
  setNode(tab, target, split);
  target.parent = split;
  pane.open();
  await slide(app, first ? split.boxA : split.boxB, dir, [0, 1]);
  for (const p of leaves(split)) p.scheduleFit();
}

/** Take a pane out of the tree; its sibling grows into the space. Returns the sibling. */
export async function removePane(app, tab, pane, dispose) {
  const split = pane.parent;
  if (!split) { dispose(); return null; }
  const box = split.a === pane ? split.boxA : split.boxB;
  pane.leaving = true;
  await slide(app, box, split.dir, [1, 0]);
  dispose();
  // The tree may have changed while the animation ran.
  const cur = pane.parent, sib = cur.a === pane ? cur.b : cur.a;
  setNode(tab, cur, sib);
  for (const p of leaves(sib)) p.scheduleFit();
  return sib;
}

export function neighbour(tab, pane, direction) {
  const all = leaves(tab.root).filter((p) => !p.leaving), i = all.indexOf(pane);
  if (direction === 'nextInOrder') return all[(i + 1) % all.length];
  if (direction === 'previousInOrder') return all[(i + all.length - 1) % all.length];
  const r = pane.el.getBoundingClientRect();
  let best = null, score = Infinity;
  for (const p of all) {
    if (p === pane) continue;
    const q = p.el.getBoundingClientRect();
    const horizontal = direction === 'left' || direction === 'right';
    const gap = { left: r.left - q.right, right: q.left - r.right, up: r.top - q.bottom, down: q.top - r.bottom }[direction];
    const overlap = horizontal ? Math.min(r.bottom, q.bottom) - Math.max(r.top, q.top) : Math.min(r.right, q.right) - Math.max(r.left, q.left);
    if (gap < -2 || overlap <= 0) continue;
    const s = gap * 1000 - overlap;
    if (s < score) { score = s; best = p; }
  }
  return best;
}

export function resizePane(pane, direction) {
  const dir = direction === 'left' || direction === 'right' ? 'row' : 'col';
  let n = pane;
  while (n.parent && n.parent.dir !== dir) n = n.parent;
  if (!n.parent) return false;
  n.parent.setRatio(n.parent.ratio + (direction === 'left' || direction === 'up' ? -0.05 : 0.05));
  return true;
}

export async function serializeTree(n, opts) {
  if (n instanceof Pane) return n.serialize(opts);
  return { type: 'split', dir: n.dir, ratio: n.ratio, a: await serializeTree(n.a, opts), b: await serializeTree(n.b, opts) };
}

export function buildTree(app, o, makePane) {
  if (o.type !== 'split') return makePane(o);
  return new Split(app, o.dir === 'col' ? 'col' : 'row', buildTree(app, o.a, makePane), buildTree(app, o.b, makePane), Number(o.ratio) || 0.5);
}
