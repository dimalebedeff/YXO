// Рисует иконки без зависимостей: янтарная волна на тёмно-коричневой плашке.
import { deflateSync, crc32 } from 'node:zlib';
import { writeFileSync } from 'node:fs';

const BG = [0x1a, 0x14, 0x10];
const FG = [0xff, 0xa7, 0x26];
const BARS = [0.3, 0.62, 0.9, 0.5, 0.24];
const SS = 8;

const inRounded = (x, y, x0, y0, x1, y1, r) => {
  if (x < x0 || x > x1 || y < y0 || y > y1) return false;
  const dx = Math.max(x0 + r - x, x - (x1 - r), 0);
  const dy = Math.max(y0 + r - y, y - (y1 - r), 0);
  return dx * dx + dy * dy <= r * r;
};

function color(x, y) {
  if (!inRounded(x, y, 0, 0, 1, 1, 0.22)) return null;
  for (let i = 0; i < BARS.length; i++) {
    const cx = 0.18 + i * 0.16;
    const h = BARS[i] * 0.38;
    if (inRounded(x, y, cx - 0.05, 0.5 - h, cx + 0.05, 0.5 + h, 0.05)) return FG;
  }
  return BG;
}

function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body), body.length + 4);
  return out;
}

for (const size of [16, 32, 48, 128]) {
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const sum = [0, 0, 0];
      let hits = 0;
      for (let i = 0; i < SS * SS; i++) {
        const c = color((x + ((i % SS) + 0.5) / SS) / size, (y + (Math.floor(i / SS) + 0.5) / SS) / size);
        if (!c) continue;
        hits++;
        c.forEach((v, k) => { sum[k] += v; });
      }
      const at = y * (size * 4 + 1) + 1 + x * 4;
      if (hits) sum.forEach((v, k) => { raw[at + k] = Math.round(v / hits); });
      raw[at + 3] = Math.round((hits / (SS * SS)) * 255);
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr.set([8, 6, 0, 0, 0], 8);
  writeFileSync(new URL(`../extension/icons/${size}.png`, import.meta.url), Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0)),
  ]));
}
