// BPM и тональность. На входе моно, на выходе число и строка или null, если уверенности нет.

/** Быстрое преобразование Фурье с окном Ханна. Возвращает функцию: срез сигнала -> амплитуды. */
function spectrumOf(size) {
  const half = size / 2;
  const cos = Float64Array.from({ length: half }, (_, i) => Math.cos((2 * Math.PI * i) / size));
  const sin = Float64Array.from({ length: half }, (_, i) => Math.sin((2 * Math.PI * i) / size));
  const hann = Float64Array.from({ length: size }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size));
  const bits = Math.log2(size);
  const order = Uint32Array.from({ length: size }, (_, i) => {
    let r = 0;
    for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b);
    return r;
  });
  const re = new Float64Array(size);
  const im = new Float64Array(size);
  const out = new Float64Array(half);
  return (data, from) => {
    for (let i = 0; i < size; i++) re[order[i]] = (data[from + i] ?? 0) * hann[i];
    im.fill(0);
    for (let len = 2; len <= size; len *= 2) {
      const step = size / len;
      for (let start = 0; start < size; start += len) {
        for (let k = 0; k < len / 2; k++) {
          const a = start + k;
          const b = a + len / 2;
          const c = cos[k * step];
          const s = sin[k * step];
          const x = re[b] * c + im[b] * s;
          const y = im[b] * c - re[b] * s;
          re[b] = re[a] - x;
          im[b] = im[a] - y;
          re[a] += x;
          im[a] += y;
        }
      }
    }
    for (let i = 0; i < half; i++) out[i] = (Math.hypot(re[i], im[i]) * 4) / size;
    return out;
  };
}

// --- Темп ---

const FRAMES = 100; // отсчётов огибающей в секунду
const FLUX_SIZE = 2048;
const BANDS = 24;
const MIN_BPM = 60;
const MAX_BPM = 190;
const USUAL_BPM = 112; // из кратных темпов берём тот, что ближе сюда
const USUAL_WIDTH = 0.75; // октав
const SLOW_BPM = 82; // медленнее обычно пишут вдвое быстрее: не 70, а 140

/** Насколько резко в каждый момент прибавляется звука, по полосам частот. */
function onsets(mono, rate) {
  const magnitudes = spectrumOf(FLUX_SIZE);
  const count = Math.floor((mono.length / rate) * FRAMES);
  const edges = Array.from({ length: BANDS + 1 }, (_, b) =>
    Math.round((40 * (12000 / 40) ** (b / BANDS) * FLUX_SIZE) / rate));
  let before = new Float64Array(BANDS);
  const flux = new Float64Array(count);
  for (let f = 0; f < count; f++) {
    const spectrum = magnitudes(mono, Math.round((f * rate) / FRAMES) - FLUX_SIZE / 2);
    const now = new Float64Array(BANDS);
    for (let b = 0; b < BANDS; b++) {
      let sum = 0;
      for (let i = edges[b]; i < Math.max(edges[b] + 1, edges[b + 1]); i++) sum += spectrum[i] ** 2;
      now[b] = Math.log1p(1000 * Math.sqrt(sum));
      if (f) flux[f] += Math.max(0, now[b] - before[b]);
    }
    before = now;
  }
  // Вычитаем местное среднее: остаются только сами удары
  const r = FRAMES / 4;
  return flux.map((v, i) => {
    let sum = 0;
    for (let j = i - r; j <= i + r; j++) sum += flux[j] ?? 0;
    return Math.max(0, v - sum / (2 * r + 1));
  });
}

export function tempo(mono, rate) {
  const flux = onsets(mono, rate);
  const longest = Math.min(flux.length * 0.75, FRAMES * 12);
  if (longest < FRAMES * 1.5) return null;
  const mean = flux.reduce((a, b) => a + b, 0) / flux.length;
  const centered = flux.map((v) => v - mean);
  const match = Float64Array.from({ length: Math.floor(longest) }, (_, lag) => {
    let sum = 0;
    for (let i = lag; i < centered.length; i++) sum += centered[i] * centered[i - lag];
    return sum / (centered.length - lag);
  });
  const at = (lag) => {
    const i = Math.floor(lag);
    return i + 1 < match.length ? match[i] + (match[i + 1] - match[i]) * (lag - i) : 0;
  };
  // Верный темп совпадает сам с собой через 1, 2, 3... долей
  const strength = (bpm) => {
    const beat = (60 / bpm) * FRAMES;
    let sum = 0;
    let n = 0;
    for (let k = 1; k * beat < match.length - 1 && k <= 16; k++, n++) sum += at(k * beat);
    return sum / n / match[0];
  };
  let best = null;
  for (let bpm = MIN_BPM; bpm <= MAX_BPM; bpm += 0.05) {
    const found = strength(bpm);
    const score = found * Math.exp(-0.5 * (Math.log2(bpm / USUAL_BPM) / USUAL_WIDTH) ** 2);
    if (!best || score > best.score) best = { bpm, found, score };
  }
  if (!(best.found > 0.12)) return null;
  const bpm = best.bpm < SLOW_BPM ? best.bpm * 2 : best.bpm;
  // Почти всё пишут в целых BPM
  const whole = Math.round(bpm);
  return Math.abs(bpm / whole - 1) < 0.0035 ? whole : Math.round(bpm * 10) / 10;
}

// --- Тональность ---

const KEY_SIZE = 16384;
const NOTES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
// Как часто каждая ступень звучит в мажоре и миноре (профили Албрехта и Шанахана)
const PROFILES = {
  major: [0.748, 0.06, 0.488, 0.082, 0.67, 0.46, 0.096, 0.715, 0.104, 0.366, 0.057, 0.4],
  minor: [0.712, 0.084, 0.474, 0.618, 0.049, 0.46, 0.105, 0.747, 0.404, 0.067, 0.133, 0.33],
};

function correlation(a, b) {
  const mean = (v) => v.reduce((x, y) => x + y, 0) / v.length;
  const ma = mean(a);
  const mb = mean(b);
  let ab = 0;
  let aa = 0;
  let bb = 0;
  a.forEach((x, i) => {
    ab += (x - ma) * (b[i] - mb);
    aa += (x - ma) ** 2;
    bb += (b[i] - mb) ** 2;
  });
  return ab / Math.sqrt(aa * bb || 1);
}

/** Пики спектра: [нота с дробной частью, громкость]. Шум и удары отсеиваются: у них нет узких пиков. */
function peaks(mono, rate) {
  const magnitudes = spectrumOf(KEY_SIZE);
  const found = [];
  const from = Math.ceil((55 * KEY_SIZE) / rate);
  const to = Math.floor((2100 * KEY_SIZE) / rate);
  for (let start = 0; start === 0 || start + KEY_SIZE <= mono.length; start += KEY_SIZE / 2) {
    const s = magnitudes(mono, start);
    let top = 0;
    for (let i = from; i < to; i++) top = Math.max(top, s[i]);
    if (top < 0.0005) continue;
    for (let i = from; i < to; i++) {
      if (s[i] < top * 0.02 || s[i] <= s[i - 1] || s[i] < s[i + 1]) continue;
      let around = 0;
      for (let j = i - 12; j <= i + 12; j++) around += s[j];
      if (s[i] < (around / 25) * 2.5) continue;
      const [a, b, c] = [s[i - 1], s[i], s[i + 1]].map((v) => Math.log(v + 1e-12));
      const bin = i + (0.5 * (a - c)) / (a - 2 * b + c || 1);
      found.push([69 + 12 * Math.log2((bin * rate) / KEY_SIZE / 440), Math.sqrt(s[i] / top)]);
    }
  }
  return found;
}

export function key(mono, rate) {
  const found = peaks(mono, rate);
  if (found.length < 8) return null;
  // Запись может быть чуть выше или ниже 440 Гц
  let x = 0;
  let y = 0;
  for (const [note, loud] of found) {
    x += loud * Math.cos(2 * Math.PI * note);
    y += loud * Math.sin(2 * Math.PI * note);
  }
  const shift = Math.atan2(y, x) / (2 * Math.PI);
  const chroma = new Array(12).fill(0);
  for (const [note, loud] of found) {
    const nearest = Math.round(note - shift);
    const off = Math.abs(note - shift - nearest);
    chroma[((nearest % 12) + 12) % 12] += loud * Math.max(0, 1 - off * 2);
  }
  let best = { score: -1 };
  for (const [mode, profile] of Object.entries(PROFILES)) {
    for (let tonic = 0; tonic < 12; tonic++) {
      const score = correlation(chroma, profile.map((_, i) => profile[(i - tonic + 12) % 12]));
      if (score > best.score) best = { score, name: `${NOTES[tonic]} ${mode}` };
    }
  }
  return best.score > 0.6 ? best.name : null;
}
