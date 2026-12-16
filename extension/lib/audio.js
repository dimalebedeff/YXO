// Чистая обработка звука. channels: [left, right], позиции в сэмплах.
const NORMAL_PEAK = 0.966; // -0.3 dBFS
const FADE_SECONDS = 0.001;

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
export function render(channels, sampleRate, from, to, { normalize = false, reverse = false } = {}) {
  const gain = gainFor(peakOf(channels, from, to), normalize);
  const length = to - from;
  const fade = Math.min(Math.round(sampleRate * FADE_SECONDS), length >> 1);
  return channels.map((data) => {
    const out = data.slice(from, to);
    if (reverse) out.reverse();
    if (gain !== 1) for (let i = 0; i < length; i++) out[i] *= gain;
    for (let i = 0; i < fade; i++) {
      out[i] *= i / fade;
      out[length - 1 - i] *= i / fade;
    }
    return out;
  });
}
