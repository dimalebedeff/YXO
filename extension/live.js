// Живая волна во время записи и свет лампы.
import { FIELDS, HOP } from './lib/spectrum.js';
import { join } from './lib/store.js';
import { shape } from './lib/shape.js';
import { contourPeak, drawWave, fill, fit } from './lib/waveform.js';

const SPAN = 3.2; // секунд на экране
const MARGIN = 1; // запас слева, чтобы цвет ударов не менялся у края
const LAG = 0.12; // звук приходит кусками, с небольшой задержкой волна едет ровно
const FRESH = 0.2; // с у правого края, где контур и цвет ещё уточняются
const EDGE = 6; // столбцов запаса на стыке
const FRAME = 1000 / 61; // мс

const $ = (id) => document.getElementById(id);
const canvas = $('live-wave');
const lamp = $('lamp');
const calm = matchMedia('(prefers-reduced-motion: reduce)');

let live = null;
let frame = 0;
let last = 0;

export function reset() {
  live = null;
  cancelAnimationFrame(frame);
  frame = 0;
  lamp.removeAttribute('style');
  const { g, width, height } = fit(canvas);
  g.clearRect(0, 0, width, height);
}

export function push({ at, spectrum, rate }) {
  live ??= { rate, base: at / HOP, parts: new Float32Array(0), energy: 0, loud: 0.1, gain: 0, shown: at / rate, level: 0, hue: 0.3 };
  let data = join([live.parts, spectrum]);
  const extra = data.length / FIELDS - Math.ceil(((SPAN + MARGIN) * rate) / HOP);
  if (extra > 0) {
    data = data.slice(extra * FIELDS);
    live.base += extra;
  }
  live.parts = data;
  live.wave = shape(data, rate, live.energy);
  live.energy = live.wave.peak;
  live.loud = Math.max(live.loud, contourPeak(live.wave));
  live.available = at / rate + (spectrum.length / FIELDS) * (HOP / rate);
  if (!frame) frame = requestAnimationFrame(tick);
}

/** Самый громкий пик куска. */
export function peakOf(spectrum) {
  let peak = 0;
  for (let i = 0; i < spectrum.length; i += FIELDS) peak = Math.max(peak, spectrum[i], spectrum[i + 1]);
  return peak;
}

function tick(now) {
  frame = requestAnimationFrame(tick);
  if (now - last < FRAME) return;
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  live.shown = Math.max(live.available - 0.4, Math.min(live.available - LAG / 2, live.shown + dt));
  paint();
  glow();
}

/** Сдвигает готовую картинку и дорисовывает правый край. Целиком рисует, только когда сменился масштаб. */
function paint() {
  const { g, width, height, scale } = fit(canvas);
  if (!width) return;
  const { rate, wave, base } = live;
  const step = Math.round((SPAN * rate) / width);
  const end = Math.floor((live.shown * rate) / step); // целые столбцы: волна едет, а не мерцает
  if (Math.abs(fill(live.loud) / live.gain - 1) > 0.02) live.gain = fill(live.loud);
  const view = `${width} ${height} ${live.gain}`;
  const moved = end - live.end;
  let fresh = width;
  if (view === live.view) {
    if (!moved) return;
    fresh = Math.min(width, moved + Math.ceil((FRESH * rate) / step));
  }
  live.view = view;
  live.end = end;
  if (fresh < width) {
    g.globalCompositeOperation = 'copy'; // иначе под прозрачным останется старая волна
    g.drawImage(canvas, -moved, 0);
    g.globalCompositeOperation = 'source-over';
  }
  const skip = fresh < width ? EDGE : 0;
  g.clearRect(width - fresh + skip, 0, fresh, height);
  drawWave(g, wave, {
    x: width - fresh, width: fresh, height, scale, rate, step, skip, gain: live.gain,
    start: (end - fresh) * step - base * HOP,
  });
}

function glow() {
  if (calm.matches) return;
  const { wave } = live;
  const m = Math.min(wave.hops - 1, Math.max(0, Math.floor((live.shown * live.rate) / HOP - live.base)));
  const level = Math.max(wave.hi[m], wave.lo[m]) * live.gain;
  live.level += (level - live.level) * (level > live.level ? 0.5 : 0.08);
  live.hue += (wave.tone[m] - live.hue) * 0.15;
  const mix = (a, b) => Math.round(a + (b - a) * live.hue);
  lamp.style.backgroundColor = `rgb(${mix(236, 255)}, ${mix(120, 186)}, ${mix(48, 84)})`;
  lamp.style.scale = (0.93 + live.level * 0.12).toFixed(3);
}
