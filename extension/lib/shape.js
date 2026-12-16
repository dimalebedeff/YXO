// Из данных спектра в рисунок: границы ударов, один цвет на удар, гладкий контур.
// Все времена в секундах, подобраны по виду волны в FL Studio.
import { BANDS, FIELDS, HOP } from './spectrum.js';

const CLOSE = 0.024; // окно, которое склеивает периоды баса в сплошной контур
const CLOSE_TONAL = 0.007; // для мелодии окно уже, контур подробнее
const SMOOTH = 0.004;
const HIT_GAP = 0.045; // минимум между ударами
const HIT_RISE = 8; // рост полосы за 7 мс, с которого начинается удар (9 дБ)
const HIT_COLOR = 0.06; // цвет удара берём по его началу
const DRIFT = 0.25; // дальше цвет медленно плывёт

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

/** Скользящий максимум или минимум окном 2r + 1. */
function slide(a, r, max) {
  const n = a.length;
  const out = new Float32Array(n);
  const queue = new Int32Array(n);
  let head = 0;
  let tail = 0;
  for (let i = 0; i < n + r; i++) {
    if (i < n) {
      while (tail > head && (max ? a[queue[tail - 1]] <= a[i] : a[queue[tail - 1]] >= a[i])) tail--;
      queue[tail++] = i;
    }
    const c = i - r;
    if (c >= 0) {
      while (queue[head] < c - r) head++;
      out[c] = a[queue[head]];
    }
  }
  return out;
}
const close = (a, r) => slide(slide(a, r, true), r, false);

/**
 * data: Float32Array из spectrum.js. knownPeak: самый громкий момент, если он уже за пределами data.
 * Возвращает массивы по шагам сетки: контур hi/lo, tone 0..1 (низ..верх), age (с от начала удара), grain.
 */
export function shape(data, rate, knownPeak = 0) {
  const hops = data.length / FIELDS;
  const steps = (s) => Math.max(1, Math.round((s * rate) / HOP));
  const rawHi = new Float32Array(hops);
  const rawLo = new Float32Array(hops);
  const energy = new Float32Array(hops);
  const moment = new Float32Array(hops); // энергия, умноженная на высоту полосы
  let peak = knownPeak;
  for (let m = 0; m < hops; m++) {
    const at = m * FIELDS;
    rawHi[m] = data[at];
    rawLo[m] = data[at + 1];
    for (let b = 0; b < BANDS; b++) {
      energy[m] += data[at + 2 + b];
      moment[m] += (data[at + 2 + b] * b) / (BANDS - 1);
    }
    if (energy[m] > peak) peak = energy[m];
  }

  // Удары
  const floor = peak * 2.5e-5;
  const back = steps(0.007);
  const starts = [0];
  let last = -steps(0.06);
  for (let m = back; m < hops; m++) {
    if (m - last < steps(HIT_GAP) || energy[m] < floor * 8) continue;
    let hit = false;
    for (let b = 0; b < BANDS && !hit; b++) {
      const now = data[m * FIELDS + 2 + b];
      const before = data[(m - back) * FIELDS + 2 + b];
      hit = now > 0.25 * energy[m] && now > HIT_RISE * (before + floor);
    }
    if (!hit) continue;
    let k = m;
    while (k > m - back && Math.max(rawHi[k - 1], rawLo[k - 1]) > Math.max(rawHi[m], rawLo[m]) * 0.25) k--;
    if (k > starts.at(-1)) starts.push(k);
    last = m;
  }
  starts.push(hops);

  // Цвет
  const tone = new Float32Array(hops);
  const age = new Float32Array(hops);
  const drift = 1 / steps(DRIFT);
  for (let s = 0; s < starts.length - 1; s++) {
    const from = starts[s];
    const to = starts[s + 1];
    let sum = 0;
    let total = 1e-12;
    for (let m = from; m < Math.min(to, from + steps(HIT_COLOR)); m++) {
      sum += moment[m];
      total += energy[m];
    }
    let t = total > floor ? sum / total : 0.62;
    let hitPeak = 0;
    for (let m = from; m < to; m++) {
      if (energy[m] > hitPeak) hitPeak = energy[m];
      // Тихий хвост цвет почти не двигает
      if (energy[m] > floor * 4) t += (moment[m] / energy[m] - t) * drift * Math.min(1, energy[m] / (hitPeak * 0.05));
      tone[m] = t;
      age[m] = ((m - from) * HOP) / rate;
    }
  }

  // Контур
  const contour = (raw) => {
    const wide = close(raw, steps(CLOSE / 2));
    const fine = close(raw, steps(CLOSE_TONAL / 2));
    for (let m = 0; m < hops; m++) {
      if (tone[m] >= 0.8) continue;
      const k = 0.8 * clamp((tone[m] - 0.28) / 0.12, 0, 1) * clamp((age[m] - 0.06) / 0.09, 0, 1);
      wide[m] += (fine[m] - wide[m]) * k;
    }
    // Сглаживание не выходит за границы удара, поэтому атака остаётся резкой
    const out = new Float32Array(hops);
    const max = steps(SMOOTH);
    for (let s = 0; s < starts.length - 1; s++) {
      const from = starts[s];
      const to = starts[s + 1];
      for (let m = from; m < to; m++) {
        const w = Math.min(Math.round(max * clamp((m - from) / steps(0.06), 1, 3.5)), Math.round((m - from) * 0.5));
        if (w < 1) {
          out[m] = wide[m];
          continue;
        }
        let sum = 0;
        let total = 0;
        for (let k = -w; k <= w; k += w > 8 ? 2 : 1) {
          const j = m + k;
          if (j < from || j >= to) continue;
          const g = 1 - Math.abs(k) / (w + 1);
          sum += wide[j] * g;
          total += g;
        }
        out[m] = sum / total;
      }
    }
    return out;
  };
  const hi = contour(rawHi);
  const lo = contour(rawLo);

  // Зерно: бледные полосы по периодам внутри баса, силуэт не трогает
  const grain = new Float32Array(hops);
  for (let m = 0; m < hops; m++) {
    const k = clamp((0.34 - tone[m]) / 0.14, 0, 1) * clamp((age[m] - 0.012) / 0.02, 0, 1);
    const height = hi[m] + lo[m];
    if (k && height > 0.04) grain[m] = k * clamp(((rawHi[m] - rawLo[m]) / height) * 2, -1, 1);
  }
  return { hops, hi, lo, tone, age, energy, peak, grain };
}
