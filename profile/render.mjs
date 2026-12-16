// Draws every profile card twice (light and dark) into profile/cards/ and writes README.md.
// Cards are plain SVG: no scripts, no outside files, animation only with CSS keyframes.
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import * as simpleIcons from 'simple-icons';
import subsetFont from 'subset-font';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.dirname(here);
const config = JSON.parse(await fs.readFile(path.join(here, 'config.json'), 'utf8'));
const cardsDir = path.join(here, 'cards');

const fontDir = path.join(root, 'node_modules', '@fontsource', 'jetbrains-mono', 'files');
const fontFiles = {
  400: await fs.readFile(path.join(fontDir, 'jetbrains-mono-latin-400-normal.woff2')),
  700: await fs.readFile(path.join(fontDir, 'jetbrains-mono-latin-700-normal.woff2')),
};
const CHAR = 0.6; // JetBrains Mono advance width, in em

// ---------------------------------------------------------------- helpers

const n = (v) => String(Number(v.toFixed(2)));
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const fmt = (v) => (v >= 100000 ? `${Math.round(v / 1000)}k` : v.toLocaleString('en-US'));

// Shrinks text to fit a width, and cuts it with ".." when even the smallest size is too wide.
function fit(str, size, maxWidth, minSize = 10) {
  let text = String(str);
  let fitted = Math.min(size, maxWidth / (Math.max(1, text.length) * CHAR));
  if (fitted < minSize) {
    fitted = minSize;
    const room = Math.max(3, Math.floor(maxWidth / (minSize * CHAR)));
    if (text.length > room) text = text.slice(0, room - 2) + '..';
  }
  return { text, size: Math.floor(fitted * 10) / 10 };
}

function rgb(hex) {
  const h = hex.replace('#', '');
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
}
function hex([r, g, b]) {
  return '#' + [r, g, b].map((v) => clamp(Math.round(v), 0, 255).toString(16).padStart(2, '0')).join('').toUpperCase();
}
function mix(a, b, t) {
  const A = rgb(a);
  const B = rgb(b);
  return hex(A.map((v, i) => v + (B[i] - v) * t));
}
function luminance(color) {
  const [r, g, b] = rgb(color).map((v) => v / 255);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function seeded(seed) {
  let a = [...seed].reduce((h, ch) => Math.imul(h ^ ch.charCodeAt(0), 16777619), 2166136261) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function theme(mode) {
  const accent = config.accent.toUpperCase();
  const dark = mode === 'dark';
  const card = dark ? '#130C08' : '#FBF5EE';
  const base = {
    mode,
    dark,
    accent,
    card,
    border: dark ? '#2E1F16' : '#EBD9CB',
    text: dark ? '#FBF5EE' : '#1E120B',
    dim: dark ? '#A9968A' : '#7A6558',
    tile: dark ? '#1B120C' : '#FFFFFF',
    accentText: dark ? mix(accent, '#FFFFFF', 0.12) : mix(accent, '#000000', 0.22),
  };
  // Squares from empty to full.
  base.sq = dark
    ? [mix(card, accent, 0.09), mix(card, accent, 0.3), mix(card, accent, 0.58), accent, mix(accent, '#FFFFFF', 0.42)]
    : [mix(card, accent, 0.08), mix('#FFFFFF', accent, 0.3), mix('#FFFFFF', accent, 0.6), accent, mix(accent, '#000000', 0.36)];
  // Seven face shades, indexed by how bright the photo pixel is (0 = darkest pixel).
  base.face = dark
    ? [0.16, 0.3, 0.46, 0.64, 0.82, 1].map((t) => mix(card, accent, t)).concat(mix(accent, '#FFFFFF', 0.45))
    : [mix(accent, '#000000', 0.55), mix(accent, '#000000', 0.28), accent].concat([0.76, 0.56, 0.38, 0.22].map((t) => mix('#FFFFFF', accent, t)));
  return base;
}

// Line icons used when simple-icons has no logo for a name.
const LINE_ICONS = {
  aws: 'M7 18.5a4.5 4.5 0 0 1-.7-8.95A6 6 0 0 1 18 10a4.25 4.25 0 0 1-.5 8.5H7z',
  git: 'M6 3.5v11M6 14.5a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM18 3.5a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM18 9.5c0 4-4 5-12 5.5',
  generic: 'M5 5h14v14H5zM9 9h6v6H9z',
};

function findIcon(slug) {
  const key = 'si' + slug.charAt(0).toUpperCase() + slug.slice(1).toLowerCase();
  const icon = simpleIcons[key];
  if (icon) return { path: icon.path, hex: '#' + icon.hex.toUpperCase(), line: false };
  return { path: LINE_ICONS[slug.toLowerCase()] ?? LINE_ICONS.generic, hex: null, line: true };
}

// A logo drawn inside a size x size box at (x, y), tinted so it stays visible on the card.
function logo(t, slug, x, y, size) {
  const icon = findIcon(slug);
  const s = size / 24;
  const tf = `transform="translate(${n(x)} ${n(y)}) scale(${n(s)})"`;
  if (icon.line) {
    return `<path ${tf} d="${icon.path}" fill="none" stroke="${t.accentText}" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>`;
  }
  const lum = luminance(icon.hex);
  let fill = icon.hex;
  if (t.dark && lum < 0.2) fill = t.text;
  if (!t.dark && lum > 0.8) fill = t.text;
  return `<path ${tf} d="${icon.path}" fill="${fill}"/>`;
}

// Same-sized squares, grouped by colour to keep the file small.
function squares(items, size, radius) {
  const byFill = new Map();
  for (const it of items) {
    if (!byFill.has(it.fill)) byFill.set(it.fill, []);
    byFill.get(it.fill).push(it);
  }
  let out = '';
  for (const [fill, list] of byFill) {
    out += `<g fill="${fill}">`;
    for (const it of list) {
      out += `<rect x="${n(it.x)}" y="${n(it.y)}" width="${n(size)}" height="${n(size)}" rx="${n(radius)}"${it.cls ? ` class="${it.cls}"` : ''}${it.extra ?? ''}/>`;
    }
    out += '</g>';
  }
  return out;
}

const KINDS = {
  p: ['opacity:0;transform:scale(.3)', 'opacity:1;transform:scale(1)'],
  f: ['opacity:0', 'opacity:1'],
  d: ['opacity:0;transform:translateY(-36px)', 'opacity:1;transform:translateY(0)'],
  x: ['opacity:0;transform:scaleX(0)', 'opacity:1;transform:scaleX(1)'],
  g: ['transform:scaleY(0)', 'transform:scaleY(1)'],
};
const STEP = 0.08; // seconds; appear times snap to this so cards share keyframes

class Card {
  constructor(name, w, h, mode, period = 12) {
    this.name = name;
    this.w = w;
    this.h = h;
    this.t = theme(mode);
    this.period = period;
    this.parts = [];
    this.defs = [];
    this.css = [];
    this.chars = { 400: new Set(), 700: new Set() };
    this.frames = new Map();
  }

  // Class that makes an element appear `time` seconds into the loop.
  // Kinds: p pop, f fade, d drop, x flip, g grow down, h hide (visible first, gone after `time`).
  at(kind, time) {
    const step = Math.max(0, Math.round(time / STEP));
    const key = kind + step;
    if (!this.frames.has(key)) this.frames.set(key, { kind, pct: clamp(((step * STEP) / this.period) * 100, 0, 78) });
    return `A ${key}`;
  }

  add(svg) {
    this.parts.push(svg);
    return this;
  }

  // `max` is the widest the text may be: it shrinks, then gets cut, to stay inside.
  text(x, y, str, { size = 14, weight = 400, fill, anchor, cls, opacity, max, min } = {}) {
    if (max) ({ text: str, size } = fit(str, size, max, min));
    for (const ch of String(str)) this.chars[weight].add(ch);
    return (
      `<text x="${n(x)}" y="${n(y)}" font-size="${n(size)}"${weight === 700 ? ' font-weight="700"' : ''}` +
      ` fill="${fill ?? this.t.text}"${anchor ? ` text-anchor="${anchor}"` : ''}${cls ? ` class="${cls}"` : ''}` +
      `${opacity ? ` opacity="${opacity}"` : ''}>${esc(str)}</text>`
    );
  }

  // Section heading: a square, a bold word and a dim shell command.
  title(word, command, { x = 40, y = 46, time = 0 } = {}) {
    const t = this.t;
    let out = `<g class="${this.at('f', time)}">`;
    out += `<rect x="${x}" y="${y - 11}" width="11" height="11" rx="2.5" fill="${t.accent}"/>`;
    out += this.text(x + 22, y, word, { size: 16, weight: 700 });
    if (command) out += this.text(x + 22 + (word.length + 2) * 16 * CHAR, y, command, { size: 13, fill: t.dim });
    out += '</g>';
    return out;
  }

  sampleLabel() {
    const t = this.t;
    const label = 'Sample data';
    const w = label.length * 11 * CHAR + 20;
    const x = this.w - 40 - w;
    return (
      `<rect x="${n(x)}" y="30" width="${n(w)}" height="22" rx="6" fill="none" stroke="${t.border}"/>` +
      this.text(x + w / 2, 45, label, { size: 11, fill: t.dim, anchor: 'middle' })
    );
  }

  async svg(alt) {
    const t = this.t;
    let fontCss = '';
    for (const weight of [400, 700]) {
      const text = [...this.chars[weight]].sort().join('');
      if (!text) continue;
      const subset = await subsetFont(fontFiles[weight], text, { targetFormat: 'woff2' });
      fontCss += `@font-face{font-family:JBM;font-weight:${weight};src:url(data:font/woff2;base64,${Buffer.from(subset).toString('base64')}) format('woff2')}`;
    }
    let frameCss = '';
    for (const [key, { kind, pct }] of this.frames) {
      const a = n(pct);
      const b = n(pct + 2.6);
      if (kind === 'h') {
        // Resting state is hidden, so with reduced motion these never show.
        frameCss += `@keyframes ${key}{0%,${a}%{opacity:1}${b}%,100%{opacity:0}}.${key}{animation-name:${key};opacity:0}`;
        continue;
      }
      const [hid, vis] = KINDS[kind];
      const start = pct === 0 ? '0%' : `0%,${a}%`;
      frameCss += `@keyframes ${key}{${start}{${hid}}${b}%,86%{${vis}}90%,100%{${hid}}}`;
      frameCss += `.${key}{animation-name:${key}${kind === 'g' ? ';transform-origin:50% 0' : ''}}`;
    }
    const style =
      fontCss +
      `text{font-family:JBM,'JetBrains Mono',ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}` +
      `.A{animation-duration:${this.period}s;animation-iteration-count:infinite;animation-timing-function:ease-out;transform-box:fill-box;transform-origin:center}` +
      frameCss +
      this.css.join('') +
      `@media (prefers-reduced-motion:reduce){*{animation:none!important}}`;
    return (
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${this.w} ${this.h}" width="${this.w}" height="${this.h}" role="img" aria-label="${esc(alt)}">` +
      `<title>${esc(alt)}</title>` +
      `<style>${style}</style>` +
      (this.defs.length ? `<defs>${this.defs.join('')}</defs>` : '') +
      `<rect x="1" y="1" width="${this.w - 2}" height="${this.h - 2}" rx="16" fill="${t.card}" stroke="${t.border}" stroke-width="2"/>` +
      this.parts.join('') +
      `</svg>\n`
    );
  }
}

// ---------------------------------------------------------------- data

async function loadData() {
  try {
    const data = JSON.parse(await fs.readFile(path.join(here, 'data', 'github.json'), 'utf8'));
    // Numbers fetched for another account are not this profile's numbers.
    if (String(data.login).toLowerCase() !== config.username.toLowerCase()) return sampleData();
    return { ...data, sample: false };
  } catch {
    return sampleData();
  }
}

// Stand-in numbers, used only when nothing has been fetched. Cards that show them carry a "Sample data" label.
function sampleData() {
  const rand = seeded('sample');
  const days = [];
  const end = new Date(Date.UTC(2026, 0, 31));
  const start = new Date(end);
  start.setUTCDate(start.getUTCDate() - 364 - end.getUTCDay());
  for (let d = new Date(start); d <= end; d.setUTCDate(d.getUTCDate() + 1)) {
    const r = rand();
    const quiet = d.getUTCMonth() === 6 && d.getUTCDate() < 10;
    days.push({
      date: d.toISOString().slice(0, 10),
      count: quiet || r < 0.22 ? 0 : Math.floor(r * r * 14) + 1,
      weekday: d.getUTCDay(),
    });
  }
  return {
    sample: true,
    fetchedAt: end.toISOString().slice(0, 10),
    totals: { commits: 1240, pullRequests: 86, issues: 31, stars: 212, repos: 24, followers: 40 },
    languages: [
      { name: 'TypeScript', size: 46 },
      { name: 'Java', size: 24 },
      { name: 'Python', size: 16 },
      { name: 'Kotlin', size: 9 },
      { name: 'Shell', size: 5 },
    ],
    calendar: { total: days.reduce((s, d) => s + d.count, 0), days },
  };
}

// The photo as a 40x40 grid: -1 for background, otherwise 0..6 by brightness.
async function loadFace() {
  const a = config.avatar ?? {};
  const file = path.join(here, a.file ?? 'avatar.jpg');
  const meta = await sharp(file).metadata();
  const side = Math.min(meta.width, meta.height);
  const size = clamp(Math.round(side * (a.crop?.size ?? 1)), 40, side);
  const left = clamp(Math.round(meta.width * (a.crop?.x ?? 0)), 0, meta.width - size);
  const top = clamp(Math.round(meta.height * (a.crop?.y ?? 0)), 0, meta.height - size);
  const G = 40;
  const { data } = await sharp(file)
    .extract({ left, top, width: size, height: size })
    .resize(G, G, { fit: 'fill' })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const px = (x, y) => [data[(y * G + x) * 3], data[(y * G + x) * 3 + 1], data[(y * G + x) * 3 + 2]];
  const hsv = ([r, g, b]) => {
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const d = max - min;
    let h = 0;
    if (d) {
      if (max === r) h = ((g - b) / d) % 6;
      else if (max === g) h = (b - r) / d + 2;
      else h = (r - g) / d + 4;
    }
    return [(h * 60 + 360) % 360, max ? d / max : 0, max / 255];
  };

  // Background colour = average of the four corners.
  const corners = [];
  for (const [cx, cy] of [[0, 0], [G - 3, 0], [0, G - 3], [G - 3, G - 3]]) {
    for (let y = 0; y < 3; y++) for (let x = 0; x < 3; x++) corners.push(px(cx + x, cy + y));
  }
  const bg = [0, 1, 2].map((i) => corners.reduce((s, c) => s + c[i], 0) / corners.length);
  const [bgHue, bgSat] = hsv(bg);
  const isBackground = (c) => {
    if (a.background === 'none') return false;
    const dist = Math.hypot(c[0] - bg[0], c[1] - bg[1], c[2] - bg[2]);
    if (dist < 48) return true;
    if (bgSat < 0.25) return false;
    const [h, s] = hsv(c);
    const dh = Math.min(Math.abs(h - bgHue), 360 - Math.abs(h - bgHue));
    return dh < 30 && s > 0.2;
  };

  const lum = [];
  const grid = [];
  for (let y = 0; y < G; y++) {
    grid.push([]);
    for (let x = 0; x < G; x++) {
      const c = px(x, y);
      if (isBackground(c)) grid[y].push(-1);
      else {
        const l = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
        grid[y].push(l);
        lum.push(l);
      }
    }
  }
  // Seven bins with the same number of squares each, so the face keeps contrast whatever the photo.
  lum.sort((p, q) => p - q);
  const cuts = [1, 2, 3, 4, 5, 6].map((i) => lum[Math.floor((lum.length * i) / 7)] ?? 255);
  return grid.map((row) => row.map((l) => (l < 0 ? -1 : cuts.filter((c) => l >= c).length)));
}

// 5x7 pixel font.
const GLYPHS = {
  A: '01110 10001 10001 11111 10001 10001 10001',
  B: '11110 10001 10001 11110 10001 10001 11110',
  C: '01111 10000 10000 10000 10000 10000 01111',
  D: '11110 10001 10001 10001 10001 10001 11110',
  E: '11111 10000 10000 11110 10000 10000 11111',
  F: '11111 10000 10000 11110 10000 10000 10000',
  G: '01111 10000 10000 10111 10001 10001 01111',
  H: '10001 10001 10001 11111 10001 10001 10001',
  I: '11111 00100 00100 00100 00100 00100 11111',
  J: '00111 00010 00010 00010 00010 10010 01100',
  K: '10001 10010 10100 11000 10100 10010 10001',
  L: '10000 10000 10000 10000 10000 10000 11111',
  M: '10001 11011 10101 10101 10001 10001 10001',
  N: '10001 11001 10101 10011 10001 10001 10001',
  O: '01110 10001 10001 10001 10001 10001 01110',
  P: '11110 10001 10001 11110 10000 10000 10000',
  Q: '01110 10001 10001 10001 10101 10010 01101',
  R: '11110 10001 10001 11110 10100 10010 10001',
  S: '01111 10000 10000 01110 00001 00001 11110',
  T: '11111 00100 00100 00100 00100 00100 00100',
  U: '10001 10001 10001 10001 10001 10001 01110',
  V: '10001 10001 10001 10001 10001 01010 00100',
  W: '10001 10001 10001 10101 10101 11011 10001',
  X: '10001 10001 01010 00100 01010 10001 10001',
  Y: '10001 10001 01010 00100 00100 00100 00100',
  Z: '11111 00001 00010 00100 01000 10000 11111',
  0: '01110 10001 10011 10101 11001 10001 01110',
  1: '00100 01100 00100 00100 00100 00100 01110',
  2: '01110 10001 00001 00010 00100 01000 11111',
  3: '11110 00001 00001 01110 00001 00001 11110',
  4: '00010 00110 01010 10010 11111 00010 00010',
  5: '11111 10000 11110 00001 00001 10001 01110',
  6: '01110 10000 10000 11110 10001 10001 01110',
  7: '11111 00001 00010 00100 01000 01000 01000',
  8: '01110 10001 10001 01110 10001 10001 01110',
  9: '01110 10001 10001 01111 00001 00001 01110',
  '-': '000 000 000 111 000 000 000',
  _: '00000 00000 00000 00000 00000 00000 11111',
  '.': '0 0 0 0 0 0 1',
  ' ': '00 00 00 00 00 00 00',
};

// Columns of lit rows for a word: result[col] = [row, ...].
function pixelWord(word) {
  const cols = [];
  for (const ch of word.toUpperCase()) {
    const rows = (GLYPHS[ch] ?? GLYPHS['-']).split(' ');
    for (let c = 0; c < rows[0].length; c++) {
      cols.push(rows.map((r, i) => (r[c] === '1' ? i : -1)).filter((i) => i >= 0));
    }
    cols.push([]);
  }
  cols.pop();
  return cols;
}

// ---------------------------------------------------------------- cards

async function headerCard(mode, face) {
  const c = new Card('header', 1280, 420, mode, 14);
  const t = c.t;
  const rand = seeded(config.username + 'header');

  // Face: 40x40 squares.
  const FP = 8.5;
  const fx = 44;
  const fy = 40;
  const faceItems = [];
  face.forEach((row, y) =>
    row.forEach((v, x) => {
      faceItems.push({
        x: fx + x * FP,
        y: fy + y * FP,
        fill: v < 0 ? t.sq[0] : t.face[v],
        cls: c.at('p', 0.1 + ((x + y) / 78) * 1.9),
      });
    }),
  );
  c.add(squares(faceItems, 7, 1.6));

  // Name: a grid that starts as a random contribution graph, then spells the name left to right.
  const pad = 2;
  const rows = 7 + 6;
  const gx = 432;
  const gw = 804;
  const minPitch = 6;
  // A name too long for the grid at the smallest square size is cut to what fits.
  let name = config.headerName;
  while (name.length > 1 && pixelWord(name).length + pad * 2 > Math.floor(gw / minPitch)) name = name.slice(0, -1);
  const word = pixelWord(name);
  const cols = word.length + pad * 2;
  const pitch = clamp(Math.floor(gw / cols), minPitch, 18);
  const size = pitch - 2.5;
  const gh = rows * pitch;
  const gy = Math.round((420 - (gh + 86)) / 2);
  const reveal = (col) => 2 + col * 0.035;

  const baseItems = [];
  const nameItems = [];
  let noise = '';
  let clip = '';
  for (let col = 0; col < cols; col++) {
    const lit = word[col - pad] ?? [];
    const noiseItems = [];
    for (let row = 0; row < rows; row++) {
      const x = gx + col * pitch;
      const y = gy + row * pitch;
      baseItems.push({ x, y, fill: t.sq[0], cls: c.at('p', rand() * 0.5) });
      const r = rand();
      const level = r < 0.42 ? 0 : r < 0.66 ? 1 : r < 0.84 ? 2 : r < 0.95 ? 3 : 4;
      if (level) noiseItems.push({ x, y, fill: t.sq[level], cls: c.at('p', 0.1 + rand() * 0.7) });
      if (lit.includes(row - 3)) {
        nameItems.push({ x, y, fill: t.accent, cls: c.at('p', reveal(col) + 0.06) });
        clip += `<rect x="${n(x)}" y="${n(y)}" width="${n(size)}" height="${n(size)}" rx="2.5"/>`;
      }
    }
    noise += `<g class="${c.at('h', reveal(col))}">${squares(noiseItems, size, 2.5)}</g>`;
  }
  c.add(squares(baseItems, size, 2.5));
  c.add(squares(nameItems, size, 2.5));
  c.add(noise);

  // A soft light that sweeps across the finished name.
  const sweepStart = ((reveal(cols) + 0.7) / c.period) * 100;
  c.defs.push(`<clipPath id="nm">${clip}</clipPath>`);
  c.defs.push(
    `<linearGradient id="sg"><stop offset="0" stop-color="#FFFFFF" stop-opacity="0"/><stop offset=".5" stop-color="#FFFFFF" stop-opacity=".7"/><stop offset="1" stop-color="#FFFFFF" stop-opacity="0"/></linearGradient>`,
  );
  c.css.push(
    `@keyframes sw{0%,${n(sweepStart)}%{transform:translateX(0);opacity:0}${n(sweepStart + 1)}%{opacity:1}${n(sweepStart + 13)}%{transform:translateX(${gw + 200}px);opacity:1}${n(sweepStart + 14)}%,100%{transform:translateX(${gw + 200}px);opacity:0}}` +
      `.sw{animation:sw ${c.period}s linear infinite}`,
  );
  c.add(`<g clip-path="url(#nm)"><rect class="sw" x="${gx - 200}" y="${gy}" width="180" height="${gh}" fill="url(#sg)" opacity="0"/></g>`);

  // Role and tagline.
  c.add(c.text(gx, gy + gh + 44, config.role, { size: 22, weight: 700, cls: c.at('f', 1), max: gw, min: 12 }));
  const sub = [config.tagline, config.location].filter(Boolean).join('  ·  ');
  c.add(
    `<g class="${c.at('f', 1.4)}"><rect x="${gx}" y="${gy + gh + 64}" width="10" height="10" rx="2.5" fill="${t.accent}"/>` +
      c.text(gx + 20, gy + gh + 74, sub, { size: 15, fill: t.dim, max: gw - 20 }) +
      '</g>',
  );
  return c.svg(`${config.headerName}: ${config.role}. ${config.tagline}`);
}

async function aboutCard(mode) {
  const lines = config.about;
  const rowH = 42;
  const top = 100;
  const c = new Card('about', 1280, top + lines.length * rowH + 16, mode, 12);
  const t = c.t;
  c.add(c.title('about', 'git log --graph'));
  const nodeX = 58;
  lines.forEach((line, i) => {
    const y = top + i * rowH;
    const time = 0.5 + i * 0.42;
    if (i < lines.length - 1) {
      c.add(`<rect x="${nodeX + 4.75}" y="${y - 3}" width="2.5" height="${rowH - 12}" fill="${t.sq[2]}" class="${c.at('g', time + 0.16)}"/>`);
    }
    const node =
      i === 0
        ? `<rect x="${nodeX}" y="${y - 15}" width="12" height="12" rx="3" fill="${t.card}" stroke="${t.accent}" stroke-width="2.5" class="${c.at('p', time)}"/>`
        : `<rect x="${nodeX}" y="${y - 15}" width="12" height="12" rx="3" fill="${t.accent}" class="${c.at('p', time)}"/>`;
    c.add(node);
    const hash = crypto.createHash('sha1').update(line.message).digest('hex').slice(0, 7);
    const size = 16;
    const cw = size * CHAR;
    let x = 92;
    let row = c.text(x, y - 4, hash, { size, fill: t.dim });
    x += 8 * cw;
    if (i === 0) {
      const head = fit(`(HEAD -> ${config.branch})`, size, 30 * cw, size).text;
      row += c.text(x, y - 4, head, { size, weight: 700, fill: t.accentText });
      x += (head.length + 1) * cw;
    }
    const date = fit(line.date, 13, 150, 13).text;
    const dateW = date.length * 13 * CHAR;
    row += c.text(x, y - 4, line.message, { size, max: 1240 - dateW - 24 - x, min: 11 });
    row += c.text(1240, y - 4, date, { size: 13, fill: t.dim, anchor: 'end' });
    c.add(`<g class="${c.at('f', time + 0.08)}">${row}</g>`);
  });
  return c.svg(`About, as a git log: ${lines.map((l) => `${l.message} (${l.date})`).join('; ')}`);
}

async function stackCard(mode) {
  const items = config.stack.slice(0, 16);
  const perRow = 8;
  const rowsCount = Math.ceil(items.length / perRow);
  const tileW = 138;
  const tileH = 112;
  const pitchX = 151.7;
  const pitchY = 126;
  const c = new Card('stack', 1280, 78 + rowsCount * pitchY + 26, mode, 12);
  const t = c.t;
  c.add(c.title('stack', `ls ~/stack | wc -l  ${items.length}`));
  items.forEach((item, i) => {
    const x = 40 + (i % perRow) * pitchX;
    const y = 78 + Math.floor(i / perRow) * pitchY;
    c.add(
      `<g class="${c.at('x', 0.4 + i * 0.13)}">` +
        `<rect x="${n(x)}" y="${y}" width="${tileW}" height="${tileH}" rx="12" fill="${t.tile}" stroke="${t.border}" stroke-width="1.5"/>` +
        logo(t, item.icon ?? item.name, x + tileW / 2 - 19, y + 20, 38) +
        c.text(x + tileW / 2, y + 90, item.name, { size: 14, weight: 700, anchor: 'middle', max: tileW - 16, min: 9 }) +
        '</g>',
    );
  });
  return c.svg(`Stack: ${items.map((i) => i.name).join(', ')}`);
}

async function statsCard(mode, data) {
  const c = new Card('stats', 630, 320, mode, 12);
  const t = c.t;
  c.add(c.title('stats', 'git shortlog -sn'));
  if (data.sample) c.add(c.sampleLabel());
  const stats = [
    ['commits', data.totals.commits],
    ['PRs', data.totals.pullRequests],
    ['issues', data.totals.issues],
    ['stars', data.totals.stars],
    ['repos', data.totals.repos],
  ];
  const max = Math.max(...stats.map((s) => s[1]), 1);
  const maxBlocks = 9;
  const blockW = 70;
  const blockH = 14;
  const pitch = 18;
  const baseY = 262;
  stats.forEach(([label, value], i) => {
    const cx = 75 + i * 120;
    // Log scale, so a small number still gets a visible tower next to a large one.
    const blocks = value > 0 ? Math.max(1, Math.round((maxBlocks * Math.log10(value + 1)) / Math.log10(max + 1))) : 0;
    const start = 0.4 + i * 0.3;
    c.add(`<rect x="${cx - blockW / 2}" y="${baseY}" width="${blockW}" height="${blockH}" rx="3.5" fill="${t.sq[0]}" class="${c.at('f', 0.2)}"/>`);
    for (let b = 0; b < blocks; b++) {
      const level = b === blocks - 1 ? 4 : b >= blocks - 3 ? 3 : 2;
      c.add(
        `<rect x="${cx - blockW / 2}" y="${baseY - (b + 1) * pitch}" width="${blockW}" height="${blockH}" rx="3.5" fill="${t.sq[level]}" class="${c.at('d', start + b * 0.11)}"/>`,
      );
    }
    c.add(c.text(cx, baseY - blocks * pitch - 12, fmt(value), { size: 17, weight: 700, anchor: 'middle', cls: c.at('f', start + blocks * 0.11 + 0.1) }));
    c.add(c.text(cx, baseY + 36, label, { size: 13, fill: t.dim, anchor: 'middle', cls: c.at('f', 0.2) }));
  });
  return c.svg(`Stats: ${stats.map(([label, value]) => `${fmt(value)} ${label}`).join(', ')}${data.sample ? ' (sample data)' : ''}`);
}

// Whole percentages that add up to exactly 100.
function percentages(languages, uncounted = 0) {
  const total = languages.reduce((s, l) => s + l.size, 0) + uncounted;
  if (!total) return [];
  let list = languages.map((l) => ({ name: l.name, share: (l.size / total) * 100 }));
  const top = list.slice(0, 5);
  const rest = list.slice(5).reduce((s, l) => s + l.share, 0) + (uncounted / total) * 100;
  list = rest > 0 ? [...top, { name: 'Other', share: rest }] : top;
  const floors = list.map((l) => ({ ...l, pct: Math.floor(l.share), frac: l.share - Math.floor(l.share) }));
  let left = 100 - floors.reduce((s, l) => s + l.pct, 0);
  for (const l of [...floors].sort((a, b) => b.frac - a.frac)) {
    if (left <= 0) break;
    l.pct += 1;
    left -= 1;
  }
  return floors;
}

async function languagesCard(mode, data) {
  const c = new Card('languages', 630, 320, mode, 12);
  const t = c.t;
  c.add(c.title('languages', '1 square = 1%'));
  if (data.sample) c.add(c.sampleLabel());
  const list = percentages(data.languages, data.otherLanguagesSize ?? 0);
  const palette = [t.sq[3], t.sq[4], t.sq[2], t.sq[1], t.dim, t.border];
  const pitch = 21.5;
  const gx = 40;
  const gy = 78;
  const items = [];
  let k = 0;
  list.forEach((lang, li) => {
    for (let q = 0; q < lang.pct; q++, k++) {
      items.push({ x: gx + (k % 10) * pitch, y: gy + Math.floor(k / 10) * pitch, fill: palette[li], cls: c.at('p', 0.3 + k * 0.024) });
    }
  });
  for (; k < 100; k++) items.push({ x: gx + (k % 10) * pitch, y: gy + Math.floor(k / 10) * pitch, fill: t.sq[0], cls: c.at('p', 0.3) });
  c.add(squares(items, 18, 3.5));
  if (!list.length) c.add(c.text(300, 180, 'no public code yet', { size: 14, fill: t.dim }));
  list.forEach((lang, li) => {
    const y = 96 + li * 34;
    c.add(
      `<g class="${c.at('f', 0.5 + li * 0.3)}"><rect x="296" y="${y - 12}" width="13" height="13" rx="3" fill="${palette[li]}"/>` +
        c.text(320, y, lang.name, { size: 15, weight: 700, max: 210, min: 10 }) +
        c.text(590, y, `${lang.pct}%`, { size: 15, fill: t.dim, anchor: 'end' }) +
        '</g>',
    );
  });
  return c.svg(`Languages: ${list.map((l) => `${l.name} ${l.pct}%`).join(', ')}${data.sample ? ' (sample data)' : ''}`);
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const day = (iso) => `${MONTHS[Number(iso.slice(5, 7)) - 1]} ${Number(iso.slice(8, 10))}`;
const dayYear = (iso) => `${day(iso)}, ${iso.slice(0, 4)}`;

function streaks(days, today) {
  let longest = { length: 0, start: -1, end: -1 };
  let run = 0;
  days.forEach((d, i) => {
    run = d.count > 0 ? run + 1 : 0;
    if (run > longest.length) longest = { length: run, start: i - run + 1, end: i };
  });
  // Today may still be empty, so the current streak is allowed to end yesterday.
  let end = days.length - 1;
  if (end >= 0 && days[end].count === 0) end -= 1;
  let start = end;
  while (start >= 0 && days[start].count > 0) start -= 1;
  let current = { length: Math.max(0, end - start), start: start + 1, end };
  // Old data: if the graph stops more than two days before `today`, that streak is over.
  const last = days.length ? Date.parse(days[days.length - 1].date + 'T00:00:00Z') : 0;
  if (today && Date.parse(today + 'T00:00:00Z') - last > 2 * 86400000) current = { length: 0, start: 0, end: -1 };
  return { longest, current };
}

async function streakCard(mode, data) {
  const c = new Card('streak', 1280, 330, mode, 13);
  const t = c.t;
  c.add(c.title('streak', 'git log --since="1 year ago"'));
  if (data.sample) c.add(c.sampleLabel());
  const days = data.calendar.days;
  const counts = days.map((d) => d.count).filter((v) => v > 0).sort((a, b) => a - b);
  const q = (f) => counts[Math.min(counts.length - 1, Math.floor(counts.length * f))] ?? 1;
  const cuts = [q(0.25), q(0.5), q(0.75)];
  const level = (v) => (v <= 0 ? 0 : 1 + cuts.filter((cut) => v > cut).length);
  // Sample data has no real "today"; real data is measured against the day the cards are drawn.
  const { longest, current } = streaks(days, data.sample ? null : new Date().toISOString().slice(0, 10));

  const pitch = 15;
  const gx = 40;
  const gy = 104;
  const offset = days.length ? days[0].weekday : 0;
  const pos = (i) => ({ x: gx + Math.floor((i + offset) / 7) * pitch, y: gy + ((i + offset) % 7) * pitch });
  const weeks = Math.ceil((days.length + offset) / 7);
  const items = days.map((d, i) => ({ ...pos(i), fill: t.sq[level(d.count)], cls: c.at('p', 0.2 + (Math.floor((i + offset) / 7) / Math.max(1, weeks)) * 1.5) }));
  c.add(squares(items, 12, 2.5));

  // Month names above the graph.
  let lastMonth = '';
  let lastX = -100;
  days.forEach((d, i) => {
    const month = d.date.slice(5, 7);
    if (month === lastMonth) return;
    lastMonth = month;
    const { x } = pos(i);
    if (i > 0 && x - lastX >= 30) {
      c.add(c.text(x, gy - 10, MONTHS[Number(month) - 1], { size: 11, fill: t.dim, cls: c.at('f', 0.3) }));
      lastX = x;
    }
  });

  // The longest streak lights up one day at a time.
  if (longest.length > 0) {
    const step = Math.min(0.08, 3.4 / longest.length);
    const glow = [];
    for (let i = longest.start; i <= longest.end; i++) {
      glow.push({ x: pos(i).x + 0.75, y: pos(i).y + 0.75, fill: 'none', cls: c.at('p', 2.3 + (i - longest.start) * step) });
    }
    c.add(`<g stroke="${t.dark ? t.text : t.sq[4]}" stroke-width="1.5">${squares(glow, 10.5, 2)}</g>`);
  }

  // Legend.
  const ly = gy + 7 * pitch + 22;
  c.add(
    `<g class="${c.at('f', 0.4)}">` +
      c.text(gx, ly + 10, 'Less', { size: 11, fill: t.dim }) +
      t.sq.map((fill, i) => `<rect x="${gx + 36 + i * 15}" y="${ly}" width="12" height="12" rx="2.5" fill="${fill}"/>`).join('') +
      c.text(gx + 36 + 5 * 15 + 4, ly + 10, 'More', { size: 11, fill: t.dim }) +
      `<rect x="${gx + 180.75}" y="${ly + 0.75}" width="10.5" height="10.5" rx="2" fill="${t.sq[3]}" stroke="${t.dark ? t.text : t.sq[4]}" stroke-width="1.5"/>` +
      c.text(gx + 200, ly + 10, 'longest streak', { size: 11, fill: t.dim }) +
      '</g>',
  );

  // Numbers on the right.
  const rx = 900;
  const range = (s) => (s.length > 0 ? `${dayYear(days[s.start].date)} - ${dayYear(days[s.end].date)}` : 'no days yet');
  const blocks = [
    [fmt(data.calendar.total), 'contributions in the last year', '', t.text],
    [`${fmt(current.length)} ${current.length === 1 ? 'day' : 'days'}`, 'current streak', range(current), t.text],
    [`${fmt(longest.length)} ${longest.length === 1 ? 'day' : 'days'}`, 'longest streak', range(longest), t.accentText],
  ];
  blocks.forEach(([big, label, sub, fill], i) => {
    const y = 108 + i * 78;
    c.add(
      `<g class="${c.at('f', 0.8 + i * 0.5)}">` +
        `<rect x="${rx}" y="${y - 24}" width="4" height="52" rx="2" fill="${i === 2 ? t.accent : t.sq[2]}"/>` +
        c.text(rx + 20, y, big, { size: 28, weight: 700, fill }) +
        c.text(rx + 20, y + 22, sub ? `${label}  ·  ${sub}` : label, { size: 12, fill: t.dim }) +
        '</g>',
    );
  });
  return c.svg(
    `Streak: ${fmt(data.calendar.total)} contributions in the last year, current streak ${current.length} days, longest streak ${longest.length} days${data.sample ? ' (sample data)' : ''}`,
  );
}

async function projectsHeadingCard(mode) {
  const c = new Card('projects', 1280, 76, mode, 12);
  c.add(c.title('projects', `ls ~/projects | wc -l  ${config.projects.length}`, { y: 44 }));
  const t = c.t;
  const rand = seeded(config.username + 'projects');
  const items = [];
  for (let i = 0; i < 22; i++) {
    const r = rand();
    items.push({ x: 1240 - 12 - i * 15, y: 32, fill: t.sq[r < 0.35 ? 0 : r < 0.6 ? 1 : r < 0.8 ? 2 : r < 0.93 ? 3 : 4], cls: c.at('p', 0.2 + i * 0.05) });
  }
  c.add(squares(items, 12, 2.5));
  return c.svg(`Projects: ${config.projects.length}`);
}

function wrap(text, width) {
  const lines = [];
  let line = '';
  // A word longer than a line is split, so nothing runs off the card.
  const words = String(text)
    .split(/\s+/)
    .flatMap((word) => word.match(new RegExp(`.{1,${width}}`, 'g')) ?? []);
  for (const word of words) {
    if (line && (line + ' ' + word).length > width) {
      lines.push(line);
      line = word;
    } else line = line ? line + ' ' + word : word;
  }
  if (line) lines.push(line);
  return lines;
}

async function projectCard(mode, project, index) {
  const c = new Card(`project-${index + 1}`, 630, 200, mode, 12);
  const t = c.t;
  const rand = seeded(project.name);
  c.add(
    `<g class="${c.at('f', 0.2)}"><rect x="32" y="35" width="12" height="12" rx="3" fill="${t.accent}"/>` +
      c.text(56, 47, project.name, { size: 19, weight: 700, max: 410, min: 11 }) +
      '</g>',
  );
  const items = [];
  for (let i = 0; i < 7; i++) {
    const r = rand();
    items.push({ x: 598 - 12 - i * 15, y: 35, fill: t.sq[r < 0.3 ? 0 : r < 0.55 ? 1 : r < 0.78 ? 2 : r < 0.93 ? 3 : 4], cls: c.at('p', 0.3 + i * 0.08) });
  }
  c.add(squares(items, 12, 2.5));
  const lines = wrap(project.description, 62);
  // Three lines fit; a longer description ends with ".." instead of vanishing.
  if (lines.length > 3) lines.splice(2, lines.length, lines[2].slice(0, 60) + '..');
  lines.forEach((line, i) => c.add(c.text(32, 86 + i * 23, line, { size: 14.5, fill: t.dim, cls: c.at('f', 0.5 + i * 0.2) })));
  const language = fit(project.language ?? '', 13, 150, 13).text;
  let bottom = `<rect x="32" y="158" width="12" height="12" rx="3" fill="${t.sq[3]}"/>` + c.text(52, 169, language, { size: 13, weight: 700 });
  const tagsLeft = 52 + language.length * 13 * CHAR + 16;
  let x = 598;
  for (const tag of [...(project.tags ?? [])].reverse()) {
    const w = tag.length * 12 * CHAR + 18;
    if (x - w < tagsLeft) break; // no room left beside the language
    x -= w;
    bottom += `<rect x="${n(x)}" y="152" width="${n(w)}" height="24" rx="7" fill="${t.sq[0]}" stroke="${t.border}"/>` + c.text(x + w / 2, 168.5, tag, { size: 12, fill: t.dim, anchor: 'middle' });
    x -= 8;
  }
  c.add(`<g class="${c.at('f', 1.1)}">${bottom}</g>`);
  return c.svg(`${project.name}: ${project.description} ${project.language}. Tags: ${(project.tags ?? []).join(', ')}`);
}

async function linkCard(mode, link, index) {
  const c = new Card(`link-${index + 1}`, 300, 84, mode, 12);
  const t = c.t;
  const label = fit(link.name, 17, 300 - 48 - 38, 10);
  const size = label.size;
  const textW = label.text.length * size * CHAR;
  const total = 26 + 12 + textW;
  const x = (300 - total) / 2;
  c.add(`<g class="${c.at('p', 0.2 + index * 0.25)}">${logo(t, link.icon ?? link.name, x, 29, 26)}</g>`);
  c.add(c.text(x + 38, 48, label.text, { size, weight: 700, cls: c.at('f', 0.4 + index * 0.25) }));
  const items = [0, 1, 2].map((i) => ({ x: 268 - i * 11, y: 14, fill: t.sq[3 - i], cls: c.at('p', 0.6 + i * 0.12) }));
  c.add(squares(items, 8, 2));
  return c.svg(link.name);
}

async function footerCard(mode) {
  const c = new Card('footer', 1280, 156, mode, 11);
  const t = c.t;
  const command = fit(`git push origin ${config.branch}`, 17, 1100, 17).text;
  const size = 17;
  const cw = size * CHAR;
  c.add(c.text(40, 52, '$', { size, weight: 700, fill: t.accentText, cls: c.at('f', 0.1) }));
  [...command].forEach((ch, i) => {
    if (ch !== ' ') c.add(c.text(40 + (i + 2) * cw, 52, ch, { size, cls: c.at('f', 0.3 + i * 0.06) }));
  });
  const typed = 0.3 + command.length * 0.06;
  const count = 48;
  const pitch = 25;
  const items = [];
  for (let i = 0; i < count; i++) items.push({ x: 40 + i * pitch, y: 74, fill: t.sq[0], cls: c.at('f', 0.1) });
  c.add(squares(items, 21, 4));
  const fill = [];
  for (let i = 0; i < count; i++) {
    const level = i > count - 4 ? 4 : i % 7 === 3 ? 2 : 3;
    fill.push({ x: 40 + i * pitch, y: 74, fill: t.sq[level], cls: c.at('p', typed + 0.3 + i * 0.05) });
  }
  c.add(squares(fill, 21, 4));
  const done = typed + 0.3 + count * 0.05 + 0.3;
  c.add(c.text(40, 128, 'Everything up-to-date', { size: 15, weight: 700, fill: t.accentText, cls: c.at('f', done) }));
  c.add(c.text(1240, 128, `github.com/${config.username}`, { size: 13, fill: t.dim, anchor: 'end', cls: c.at('f', done + 0.3) }));
  return c.svg(`$ ${command}. Everything up-to-date.`);
}

// ---------------------------------------------------------------- output

const data = await loadData();
const face = await loadFace();

const cards = [
  { name: 'header', make: (m) => headerCard(m, face), alt: `${config.headerName}: ${config.role}` },
  { name: 'about', make: aboutCard, alt: `About ${config.username}, written as a git log` },
  { name: 'stack', make: stackCard, alt: `Stack: ${config.stack.map((s) => s.name).join(', ')}` },
  { name: 'stats', make: (m) => statsCard(m, data), alt: 'GitHub stats: commits, pull requests, issues, stars and repos' },
  { name: 'languages', make: (m) => languagesCard(m, data), alt: 'Languages, one square per percent' },
  { name: 'streak', make: (m) => streakCard(m, data), alt: 'Contributions in the last year and the longest streak' },
  { name: 'projects', make: projectsHeadingCard, alt: 'Projects' },
  ...config.projects.map((p, i) => ({ name: `project-${i + 1}`, make: (m) => projectCard(m, p, i), alt: `${p.name}: ${p.description}`, url: p.url })),
  ...config.links.map((l, i) => ({ name: `link-${i + 1}`, make: (m) => linkCard(m, l, i), alt: l.name, url: l.url })),
  { name: 'footer', make: footerCard, alt: `git push origin ${config.branch}: Everything up-to-date` },
];

await fs.mkdir(cardsDir, { recursive: true });
for (const file of await fs.readdir(cardsDir)) {
  if (file.endsWith('.svg')) await fs.rm(path.join(cardsDir, file));
}
for (const card of cards) {
  for (const mode of ['light', 'dark']) {
    await fs.writeFile(path.join(cardsDir, `${card.name}-${mode}.svg`), await card.make(mode));
  }
}

function picture(card, width) {
  const img =
    `<picture><source media="(prefers-color-scheme: dark)" srcset="profile/cards/${card.name}-dark.svg">` +
    `<img src="profile/cards/${card.name}-light.svg" width="${width}" alt="${esc(card.alt)}"></picture>`;
  return card.url ? `<a href="${esc(card.url)}">${img}</a>` : img;
}
const byName = (name) => cards.find((card) => card.name === name);
const projectCards = cards.filter((card) => card.name.startsWith('project-'));
const linkCards = cards.filter((card) => card.name.startsWith('link-'));
const pairs = [];
for (let i = 0; i < projectCards.length; i += 2) pairs.push(projectCards.slice(i, i + 2));

const readme = [
  '<!-- Generated by profile/render.mjs. Edit profile/config.json, not this file. -->',
  `<p align="center">${picture(byName('header'), '100%')}</p>`,
  `<p align="center">${picture(byName('about'), '100%')}</p>`,
  `<p align="center">${picture(byName('stack'), '100%')}</p>`,
  `<p align="center">\n  ${picture(byName('stats'), '49%')}\n  ${picture(byName('languages'), '49%')}\n</p>`,
  `<p align="center">${picture(byName('streak'), '100%')}</p>`,
  `<p align="center">${picture(byName('projects'), '100%')}</p>`,
  ...pairs.map((pair) => `<p align="center">\n  ${pair.map((card) => picture(card, '49%')).join('\n  ')}\n</p>`),
  linkCards.length ? `<p align="center">\n  ${linkCards.map((card) => picture(card, '23%')).join('\n  ')}\n</p>` : '',
  `<p align="center">${picture(byName('footer'), '100%')}</p>`,
]
  .filter(Boolean)
  .join('\n\n');
await fs.writeFile(path.join(root, 'README.md'), readme + '\n');

console.log(`Rendered ${cards.length * 2} cards into profile/cards/ (${data.sample ? 'sample data' : 'real data from ' + data.fetchedAt}) and wrote README.md.`);
