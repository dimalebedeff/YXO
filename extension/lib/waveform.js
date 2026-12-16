// Отрисовка волны: сплошная заливка, столбец равен физическому пикселю, край сглажен точным покрытием.
import { HOP } from './spectrum.js';

// Низкие частоты красные, середина кремовая, верх бледно-зелёный
const RAMP = [
  [0, '#ae525a'], [0.12, '#cb7168'], [0.3, '#e0a090'], [0.5, '#e9e4c0'],
  [0.72, '#bfd5b2'], [0.9, '#8cbfa6'], [1, '#7fa9a4'],
];
const ATTACK = [246, 232, 205]; // светлая кромка на атаке удара

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const mix = (a, b, k) => a + (b - a) * k;
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

const PALETTE = Array.from({ length: 256 }, (_, i) => {
  const u = i / 255;
  let s = 0;
  while (s < RAMP.length - 2 && u > RAMP[s + 1][0]) s++;
  const [u0, a] = RAMP[s];
  const [u1, b] = RAMP[s + 1];
  const k = clamp((u - u0) / (u1 - u0), 0, 1);
  return rgb(a).map((v, j) => mix(v, rgb(b)[j], k));
});

export const colorOf = (tone) => PALETTE[Math.round(clamp(tone, 0, 1) * 255)];

/** Цвет вырезанной части: тёплый серый той же светлоты. */
export function dimmed([r, g, b]) {
  const v = 62 + (0.3 * r + 0.59 * g + 0.11 * b) * 0.243;
  return [v * 1.08, v * 0.97, v * 0.86];
}

/** Множитель, с которым самое громкое место занимает всю высоту. Почти тишину не раздувает. */
export const fill = (peak) => 0.97 / Math.max(peak, 0.02);

export const contourPeak = ({ hi, lo }) =>
  hi.reduce((peak, value, i) => Math.max(peak, value, lo[i]), 0);

/** Подгоняет холст под физические пиксели. */
export function fit(canvas) {
  const scale = devicePixelRatio || 1;
  const width = Math.round(canvas.clientWidth * scale);
  const height = Math.round(canvas.clientHeight * scale);
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  return { g: canvas.getContext('2d'), width, height, scale };
}

const images = new Map();
function imageFor(g, width, height) {
  const key = `${width}x${height}`;
  let image = images.get(key);
  if (!image) {
    if (images.size > 6) images.clear();
    const data = g.createImageData(width, height);
    image = { data, pixels: new Uint32Array(data.data.buffer) };
    images.set(key, image);
  }
  image.pixels.fill(0);
  return image;
}

/**
 * wave: результат shape(). rate: частота. start: сэмпл у левого края. step: сэмплов на столбец.
 * gain: множитель высоты контура, realGain: высоты настоящей волны. selected: [от, до] в столбцах, остальное рисуется приглушённым.
 * channels: сам звук, чтобы при сильном приближении показать настоящую волну.
 * skip: сколько столбцов слева посчитать, но не рисовать, чтобы стык с готовой картинкой был ровным.
 * plain: без зерна и бликов, для мелких видов.
 */
export function drawWave(g, wave, {
  x = 0, width, height, scale, rate, start, step, gain, realGain = gain, selected, channels, plain = false, skip = 0,
}) {
  const middle = height / 2;
  const points = width + 1;
  const up = new Float32Array(points);
  const down = new Float32Array(points);
  const thin = 0.5 * scale; // нить в тишине
  const perColumn = step / HOP;
  const amp = middle - scale;

  // При сильном приближении гладкий контур переходит в настоящую волну
  const msPerPixel = ((step * scale) / rate) * 1000;
  const k = channels ? clamp((1.3 - msPerPixel) / 0.8, 0, 1) : 0;
  const real = k * k * (3 - 2 * k);

  for (let c = 0; c < points; c++) {
    const s = start + c * step;
    const f = s / HOP;
    const m = Math.floor(f);
    let u = 0;
    let d = 0;
    if (m >= 0 && m < wave.hops) {
      if (perColumn >= 1) {
        for (let j = m, end = Math.min(wave.hops, Math.floor(f + perColumn) + 1); j < end; j++) {
          if (wave.hi[j] > u) u = wave.hi[j];
          if (wave.lo[j] > d) d = wave.lo[j];
        }
      } else {
        const j = Math.min(wave.hops - 1, m + 1);
        u = mix(wave.hi[m], wave.hi[j], f - m);
        d = mix(wave.lo[m], wave.lo[j], f - m);
      }
      if (real) {
        let p = 0;
        let q = 0;
        for (const data of channels) {
          for (let i = Math.floor(s), end = Math.max(s + 1, s + step); i < end; i++) {
            const v = data[i] ?? 0;
            if (v > p) p = v;
            if (-v > q) q = -v;
          }
        }
        u = mix(u * gain, p * realGain, real);
        d = mix(d * gain, q * realGain, real);
      } else {
        u *= gain;
        d *= gain;
      }
    }
    up[c] = Math.max(thin, u * amp);
    down[c] = Math.max(thin, d * amp);
  }

  // Цвет столбцов
  const tones = new Float32Array(width);
  const sparks = new Float32Array(width);
  const grains = new Float32Array(width);
  const grainy = plain || perColumn > 24 ? 0 : 0.115 * (1 - real);
  for (let c = 0; c < width; c++) {
    const m = clamp(Math.floor((start + (c + 0.5) * step) / HOP), 0, wave.hops - 1);
    tones[c] = wave.tone[m];
    sparks[c] = !plain && wave.age[m] < 0.007 && wave.energy[m] > wave.peak * 0.02 ? 0.3 : 0;
    if (grainy) {
      const from = clamp(Math.floor((start + c * step) / HOP), 0, wave.hops - 1);
      const to = Math.min(wave.hops, from + Math.max(1, Math.round(perColumn)));
      let sum = 0;
      for (let j = from; j < to; j++) sum += wave.grain[j];
      grains[c] = (sum / (to - from)) * grainy;
    }
  }
  const ink = new Uint32Array(width);
  const blur = Math.round(1.5 * scale);
  for (let c = 0; c < width; c++) {
    const from = Math.max(0, c - blur);
    const to = Math.min(width - 1, c + blur);
    let tone = 0;
    let spark = 0;
    for (let j = from; j <= to; j++) {
      tone += tones[j];
      spark += sparks[j];
    }
    const n = to - from + 1;
    let color = colorOf(tone / n);
    if (spark) color = color.map((v, i) => mix(v, ATTACK[i], spark / n));
    const z = grains[c];
    if (z > 0) color = [mix(color[0], 236, z), mix(color[1], 150, z), mix(color[2], 140, z)];
    else if (z < 0) color = [color[0] * (1 + z), color[1] * (1 + z * 1.35), color[2] * (1 + z)];
    if (selected && (c < selected[0] || c >= selected[1])) color = dimmed(color);
    ink[c] = (Math.round(color[2]) << 16) | (Math.round(color[1]) << 8) | Math.round(color[0]);
  }

  const { data, pixels } = imageFor(g, width, height);
  const top = middle - 1;
  // Сглаживает ступеньки, но не срезает острые пики
  const smooth = (v) => v.map((own, c) =>
    Math.min(top, Math.max(own, (v[Math.max(0, c - 1)] + 2 * own + v[Math.min(points - 1, c + 1)]) / 4)));
  fillSide(pixels, smooth(up), ink, width, height, -1);
  fillSide(pixels, smooth(down), ink, width, height, 1);
  g.putImageData(data, x, 0, skip, 0, width - skip, height);
}

/** Половина волны от оси: внутри сплошной цвет, на краю доля покрытия пикселя отрезком контура. */
function fillSide(pixels, contour, ink, width, height, direction) {
  const base = new Float32Array(width);
  const slope = new Float32Array(width);
  let far = 0;
  for (let c = 0; c < width; c++) {
    const rise = Math.max(1, Math.abs(contour[c + 1] - contour[c]));
    const center = (contour[c] + contour[c + 1]) / 2;
    base[c] = center - rise / 2;
    slope[c] = 1 / rise;
    far = Math.max(far, center + rise / 2);
  }
  const axis = Math.floor(height / 2);
  for (let y = 0; y <= far; y++) {
    const row = (direction < 0 ? axis - 1 - y : axis + y);
    if (row < 0 || row >= height) break;
    const line = row * width;
    for (let c = 0; c < width; c++) {
      const cover = 1 - (y + 0.5 - base[c]) * slope[c];
      if (cover >= 1) pixels[line + c] = 0xff000000 | ink[c];
      else if (cover > 0) pixels[line + c] = (Math.round(cover * 255) << 24) | ink[c];
    }
  }
}
