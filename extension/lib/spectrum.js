// Из звука в данные для волны. Работает потоком: запись скармливает куски по мере поступления.
//
// Шаг сетки HOP сэмплов. На каждый шаг FIELDS чисел:
// верхний пик, нижний пик, взвешенная энергия четырёх полос (низ, нижняя середина, верхняя середина, верх).
export const HOP = 32;
export const FIELDS = 6;
export const BANDS = 4;
const BLOCK = HOP * 64;

const CROSSOVER = [180, 900, 4500]; // Гц
const WEIGHT = [1, 1.25, 2.1, 2.5]; // верх обычно тише, без веса он бы терялся
const RELEASE = [0.018, 0.01, 0.006, 0.004]; // с

/** Фильтр 2-го порядка, меняет массив на месте и помнит состояние между блоками. */
function biquad(frequency, rate, high) {
  const w = (2 * Math.PI * frequency) / rate;
  const cos = Math.cos(w);
  const alpha = Math.sin(w) * Math.SQRT1_2;
  const a0 = 1 + alpha;
  const b0 = (high ? 1 + cos : 1 - cos) / 2 / a0;
  const b1 = (high ? -2 : 2) * b0;
  const a1 = (-2 * cos) / a0;
  const a2 = (1 - alpha) / a0;
  const state = new Float64Array(4);
  return (data) => {
    let [x1, x2, y1, y2] = state;
    for (let i = 0; i < data.length; i++) {
      const x = data[i];
      const y = b0 * (x + x2) + b1 * x1 - a1 * y1 - a2 * y2;
      x2 = x1;
      x1 = x;
      y2 = y1;
      y1 = y;
      data[i] = y;
    }
    // Денормали в тишине тормозят процессор
    state.set([x1, x2, y1, y2].map((v) => (Math.abs(v) < 1e-20 ? 0 : v)));
  };
}

/** Делит сигнал на полосы фильтрами Линквица-Райли 4-го порядка (два одинаковых подряд). */
function splitter(rate) {
  const pair = (f, high) => [biquad(f, rate, high), biquad(f, rate, high)];
  const filters = CROSSOVER.map((f) => ({ low: pair(f, false), high: pair(f, true) }));
  return (signal) => {
    let rest = Float64Array.from(signal);
    const bands = filters.map(({ low, high }) => {
      const band = rest.slice();
      low.forEach((filter) => filter(band));
      high.forEach((filter) => filter(rest));
      return band;
    });
    return [...bands, rest];
  };
}

/** Возвращает функцию push(left, right). Длина куска кратна HOP, кроме последнего. */
export function createAnalyser(rate) {
  const splitLeft = splitter(rate);
  const splitRight = splitter(rate);
  const power = new Float64Array(BANDS);

  const block = (left, right, out) => {
    const hops = Math.ceil(left.length / HOP);
    for (let h = 0; h < hops; h++) {
      const end = Math.min(left.length, (h + 1) * HOP);
      let hi = 0;
      let lo = 0;
      for (let i = h * HOP; i < end; i++) {
        hi = Math.max(hi, left[i], right[i]);
        lo = Math.min(lo, left[i], right[i]);
      }
      out[h * FIELDS] = hi;
      out[h * FIELDS + 1] = -lo;
    }
    const l = splitLeft(left);
    const r = splitRight(right);
    for (let b = 0; b < BANDS; b++) {
      const release = Math.exp(-1 / (RELEASE[b] * rate));
      const weight = WEIGHT[b] ** 2;
      const lb = l[b];
      const rb = r[b];
      let p = power[b];
      for (let h = 0; h < hops; h++) {
        const end = Math.min(left.length, (h + 1) * HOP);
        let top = 0;
        for (let i = h * HOP; i < end; i++) {
          const v = (lb[i] * lb[i] + rb[i] * rb[i]) / 2;
          p = v > p ? p + (v - p) * 0.35 : p * release;
          if (p > top) top = p;
        }
        out[h * FIELDS + 2 + b] = top * weight;
      }
      power[b] = p < 1e-30 ? 0 : p;
    }
  };

  return function push(left, right) {
    const out = new Float32Array(Math.ceil(left.length / HOP) * FIELDS);
    for (let i = 0; i < left.length; i += BLOCK) {
      block(left.subarray(i, i + BLOCK), right.subarray(i, i + BLOCK), out.subarray((i / HOP) * FIELDS));
    }
    return out;
  };
}
