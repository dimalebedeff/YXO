// Чистая обработка звука. channels: [left, right], позиции в сэмплах.
const BLOCK = 256;
const NORMAL_PEAK = 0.966; // -0.3 dBFS
const FADE_SECONDS = 0.001;

/** Минимумы и максимумы блоков по BLOCK сэмплов, чтобы быстро рисовать длинные записи. */
export function overview(channels) {
  const blocks = Math.ceil(channels[0].length / BLOCK);
  const min = new Float32Array(blocks);
  const max = new Float32Array(blocks);
  for (const data of channels) {
    for (let i = 0; i < data.length; i++) {
      const b = (i / BLOCK) | 0;
      const x = data[i];
      if (x < min[b]) min[b] = x;
      if (x > max[b]) max[b] = x;
    }
  }
  return { min, max };
}

/** [минимум, максимум] на отрезке: для крупных отрезков по обзору, для мелких по сэмплам. */
export function range(channels, view, from, to) {
  let lo = 0;
  let hi = 0;
  if (to - from >= BLOCK * 2) {
    const end = Math.min(view.min.length, Math.ceil(to / BLOCK));
    for (let b = Math.floor(from / BLOCK); b < end; b++) {
      if (view.min[b] < lo) lo = view.min[b];
      if (view.max[b] > hi) hi = view.max[b];
    }
    return [lo, hi];
  }
  const start = Math.floor(from);
  const end = Math.min(channels[0].length, Math.max(start + 1, Math.ceil(to)));
  for (const data of channels) {
    for (let i = start; i < end; i++) {
      if (data[i] < lo) lo = data[i];
      if (data[i] > hi) hi = data[i];
    }
  }
  return [lo, hi];
}

export function peakOf(channels, from, to) {
  let peak = 0;
  for (const data of channels) {
    for (let i = from; i < to; i++) {
      const x = Math.abs(data[i]);
      if (x > peak) peak = x;
    }
  }
  return peak;
}

/** Сужает отрезок до звука. Порог -60 dBFS или -50 дБ от пика, смотря что выше. Полная тишина не режется. */
export function trimSilence(channels, sampleRate, from, to) {
  const threshold = Math.max(0.001, peakOf(channels, from, to) * 0.00316);
  const loud = (i) => Math.abs(channels[0][i]) > threshold || Math.abs(channels[1][i]) > threshold;
  let start = from;
  while (start < to && !loud(start)) start++;
  if (start === to) return [from, to];
  let end = to;
  while (!loud(end - 1)) end--;
  return [
    Math.max(from, start - Math.round(sampleRate * 0.002)),
    Math.min(to, end + Math.round(sampleRate * 0.05)), // хвост затухания
  ];
}

/** Множитель громкости: нормализация либо только защита от перегруза. */
export function gainFor(peak, normalize) {
  if (!peak) return 1;
  if (normalize) return NORMAL_PEAK / peak;
  return peak > 1 ? 1 / peak : 1;
}

/** Готовый сэмпл: вырезка, громкость и микрофейды, чтобы края не щёлкали. Длина не меняется. */
export function render(channels, sampleRate, from, to, normalize) {
  const gain = gainFor(peakOf(channels, from, to), normalize);
  const length = to - from;
  const fade = Math.min(Math.round(sampleRate * FADE_SECONDS), length >> 1);
  return channels.map((data) => {
    const out = data.slice(from, to);
    if (gain !== 1) for (let i = 0; i < length; i++) out[i] *= gain;
    for (let i = 0; i < fade; i++) {
      out[i] *= i / fade;
      out[length - 1 - i] *= i / fade;
    }
    return out;
  });
}
