'use strict';

// The Janvaani app icon, drawn in code so it can never go missing from the repo.
// Pure Node: zlib is the only import, which keeps the project dependency free.

const zlib = require('zlib');

const BG = [7, 11, 22];        // the app's dark background
const TEAL = [110, 231, 183];  // the app's accent colour
const GLYPH = [8, 20, 32];     // the microphone, in the background colour

const dist = (x1, y1, x2, y2) => Math.hypot(x1 - x2, y1 - y2);

// Signed distance to a rounded box, used for the mic body, arm and base.
function roundBox(u, v, cx, cy, halfW, halfH, radius) {
  const dx = Math.abs(u - cx) - (halfW - radius);
  const dy = Math.abs(v - cy) - (halfH - radius);
  const ax = Math.max(dx, 0);
  const ay = Math.max(dy, 0);
  return Math.hypot(ax, ay) + Math.min(Math.max(dx, dy), 0) - radius;
}

// Laid out in 0..1 so one drawing serves every icon size.
function inGlyph(u, v) {
  if (roundBox(u, v, 0.5, 0.415, 0.052, 0.093, 0.052) <= 0) return true; // mic body
  const ring = dist(u, v, 0.5, 0.415);
  if (ring >= 0.103 && ring <= 0.126 && v >= 0.415) return true;         // holder
  if (Math.abs(u - 0.5) <= 0.012 && v >= 0.54 && v <= 0.585) return true; // stem
  if (roundBox(u, v, 0.5, 0.594, 0.055, 0.012, 0.012) <= 0) return true;  // base
  return false;
}

function colourAt(u, v) {
  if (inGlyph(u, v)) return GLYPH;
  if (dist(u, v, 0.5, 0.5) <= 0.335) return TEAL;
  return BG;
}

// Supersample so the circle looks smooth instead of jagged.
function render(size) {
  const S = 4;
  const pixels = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let r = 0;
      let g = 0;
      let b = 0;
      for (let sy = 0; sy < S; sy++) {
        for (let sx = 0; sx < S; sx++) {
          const c = colourAt((x + (sx + 0.5) / S) / size, (y + (sy + 0.5) / S) / size);
          r += c[0];
          g += c[1];
          b += c[2];
        }
      }
      const n = S * S;
      const i = (y * size + x) * 4;
      pixels[i] = Math.round(r / n);
      pixels[i + 1] = Math.round(g / n);
      pixels[i + 2] = Math.round(b / n);
      pixels[i + 3] = 255;
    }
  }
  return pixels;
}

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([length, body, crc]);
}

function toPng(size, pixels) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bits per channel
  ihdr[9] = 6; // truecolour with alpha
  const stride = size * 4 + 1;
  const raw = Buffer.alloc(size * stride);
  for (let y = 0; y < size; y++) {
    raw[y * stride] = 0; // no filter
    pixels.copy(raw, y * stride + 1, y * size * 4, (y + 1) * size * 4);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0))
  ]);
}

// 192 and 512 are what a browser needs to offer "install"; 180 is the iPhone icon.
const ROUTES = {
  '/icon-192.png': 192,
  '/icon-512.png': 512,
  '/icon-180.png': 180
};

const cache = new Map();

function forRoute(pathname) {
  const size = ROUTES[pathname];
  if (!size) return null;
  if (!cache.has(size)) cache.set(size, toPng(size, render(size)));
  return cache.get(size);
}

module.exports = { forRoute, ROUTES };
