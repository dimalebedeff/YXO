// Редактор: волна, точная обрезка, прослушивание и готовый файл. Позиции внутри в сэмплах.
import { peakOf, render, trimSilence } from './lib/audio.js';
import { toMp3, toWav } from './lib/export.js';
import { label, parseTime, songTitle, stamp } from './lib/names.js';
import { FINE, speedGain } from './lib/pointer.js';
import { shape } from './lib/shape.js';
import { HOP } from './lib/spectrum.js';
import { loadAudio, updateRecording } from './lib/store.js';
import * as music from './music.js';
import { colorOf, contourPeak, dimmed, drawWave, fill, fit } from './lib/waveform.js';

const MIN_SECONDS = 0.01;
const MIN_VIEW = 0.02; // с, самое сильное приближение
const SEAM = 0.06; // с по каждую сторону стыка
const LOUPE = 44; // сэмплов по каждую сторону реза
const FLOOR_RISE = 130; // px: отражение начинается выше кнопок и проявляется постепенно
const FLOOR_BLEED = 24; // px: запас под размытие, чтобы нижний край не темнел
const MARGIN = 0.08; // поле за краями записи, доля ширины: там стоят ручки

const $ = (id) => document.getElementById(id);
const stage = $('stage');
const handles = { start: document.querySelector('[data-handle=start]'), end: document.querySelector('[data-handle=end]') };
const cuts = { start: document.querySelector('[data-cut=start]'), end: document.querySelector('[data-cut=end]') };
const loupe = $('loupe');
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

let take = null; // { recording, channels, rate, length, wave, gain, realGain }
let selection = { start: 0, end: 0 };
let view = { from: 0, to: 0 };
let held = ''; // какую границу сейчас двигают
let player = null;
let files = {}; // готовые файлы для текущих настроек: формат -> Promise
let ready = null; // готовый WAV
let loading = 0; // номер последней загрузки

const options = {
  loop: localStorage.loop === '1',
  normalize: localStorage.normalize === '1',
  mp3: localStorage.mp3 === '1',
};

export const current = () => take?.recording;

/** Открывает запись. Вернёт false, если за время загрузки открыли другую или закрыли редактор. */
export async function load(recording) {
  stop();
  const mine = ++loading;
  const audio = await loadAudio(recording).catch((error) => { if (mine === loading) throw error; });
  if (mine !== loading) return false;
  const { channels, spectrum } = audio;
  const rate = recording.sampleRate;
  const wave = shape(spectrum, rate);
  const length = channels[0].length;
  // Волна всегда во всю высоту: для точной обрезки тихая запись должна быть видна не хуже громкой
  take = {
    recording, channels, rate, length, wave,
    gain: fill(contourPeak(wave)),
    realGain: fill(peakOf(channels, 0, length)),
  };
  $('title').value = songTitle(recording.title);
  music.open(recording, (changes) => remember(changes, recording));
  $('reverse').setAttribute('aria-pressed', Boolean(recording.reverse));
  $('origin').hidden = !recording.url;
  // Запись открывается с той обрезкой, с которой её оставили
  const [start, end] = recording.end ? [recording.start, recording.end] : trimSilence(channels, rate, 0, take.length);
  select(start, end);
  if (!recording.measured) measure(); // в прошлый раз расчёт могли не дождаться
  const margin = ((end - start) * MARGIN) / (1 - 2 * MARGIN);
  look(start - margin, end + margin);
  return true;
}

/** Забывает запись: длинная занимает сотни мегабайт. */
export function close() {
  loading++;
  stop();
  endDrag();
  grab = null;
  dropFile();
  take = null;
}

/** Сохраняет правку вместе с записью. Темп может досчитаться, когда она уже закрыта. */
function remember(changes, recording = take.recording) {
  Object.assign(recording, changes);
  updateRecording(recording.id, changes).catch(console.error);
}

const measure = () => music.analyse(take.channels, take.rate, selection.start, selection.end);

// --- Выделение и вид ---

function setSelection(start, end) {
  const min = Math.min(take.length, Math.ceil(take.rate * MIN_SECONDS));
  start = clamp(Math.round(start), 0, take.length - min);
  end = clamp(Math.round(end), start + min, take.length);
  selection = { start, end };
  repaint();
}

/** Двигает одну границу, вторая стоит на месте. */
function moveEdge(edge, at) {
  const min = Math.ceil(take.rate * MIN_SECONDS);
  if (edge === 'start') setSelection(Math.min(at, selection.end - min), selection.end);
  else setSelection(selection.start, Math.max(at, selection.start + min));
}

/** Окончательное изменение: старый файл не годится, а если звук играет, он начинается заново с новым куском. */
function commit() {
  dropFile();
  const { start, end } = take.recording;
  if (start !== selection.start || end !== selection.end) {
    remember({ ...selection, measured: false });
    measure();
  }
  repaint();
  if (player) play();
}

function select(start, end) {
  setSelection(start, end);
  commit();
}

const widest = () => Math.max(take.rate * MIN_VIEW, take.length / (1 - 2 * MARGIN));

function look(from, to) {
  const span = clamp(to - from, take.rate * MIN_VIEW, widest());
  const margin = span * MARGIN;
  from = clamp(from, -margin, Math.max(-margin, take.length + margin - span));
  view = { from, to: from + span };
  repaint();
}

function zoom(factor, around = (view.from + view.to) / 2) {
  const span = clamp((view.to - view.from) * factor, take.rate * MIN_VIEW, widest());
  const from = around - ((around - view.from) / (view.to - view.from)) * span;
  look(from, from + span);
}

const toX = (sample) => ((sample - view.from) / (view.to - view.from)) * stage.clientWidth;
const toSample = (x) => view.from + (x / stage.clientWidth) * (view.to - view.from);
const eventX = (event) => event.clientX - stage.getBoundingClientRect().left;

// --- Прослушивание: играет ровно то, что уйдёт в файл ---

export function play(offset = 0) {
  stop();
  const { rate } = take;
  const context = new AudioContext({ sampleRate: rate });
  const data = rendered();
  const buffer = context.createBuffer(2, data[0].length, rate);
  data.forEach((channel, i) => buffer.copyToChannel(channel, i));
  const source = context.createBufferSource();
  source.buffer = buffer;
  source.loop = options.loop;
  source.connect(context.destination);
  source.start(0, offset);
  const mine = { context, offset, seconds: buffer.duration, startedAt: context.currentTime };
  source.onended = () => { if (player === mine) stop(); };
  player = mine;
  showPlaying(true);
  requestAnimationFrame(followPlayhead);
}

export function stop() {
  player?.context.close();
  player = null;
  showPlaying(false);
}

function showPlaying(on) {
  $('play').querySelector('span').textContent = on ? 'Stop' : 'Play';
  $('play').querySelector('use').setAttribute('href', on ? '#i-stop' : '#i-play');
  $('playhead').hidden = !on;
}

function followPlayhead() {
  if (!player) return;
  const t = player.offset + player.context.currentTime - player.startedAt;
  const inside = options.loop ? t % player.seconds : Math.min(t, player.seconds);
  const x = toX(take.recording.reverse ? selection.end - inside * take.rate : selection.start + inside * take.rate);
  $('playhead').style.translate = `${x}px`;
  $('playhead').style.opacity = x < 0 || x > stage.clientWidth ? 0 : 1;
  requestAnimationFrame(followPlayhead);
}

// --- Рисование ---

let scheduled = false;
let overviewKey = ''; // что нарисовано на маленькой волне: от зума и прокрутки она не меняется
function repaint() {
  if (scheduled) return;
  scheduled = true;
  requestAnimationFrame(() => {
    scheduled = false;
    if (take && stage.clientWidth) paint();
  });
}

function paint() {
  const { wave, rate, length, channels, gain, realGain } = take;
  const { start, end } = selection;

  const main = fit($('wave'));
  const step = (view.to - view.from) / main.width;
  const column = (sample) => Math.round((sample - view.from) / step);
  drawWave(main.g, wave, {
    ...main, rate, step, gain, realGain, channels, start: view.from, selected: [column(start), column(end)],
  });

  const small = fit($('overview-wave'));
  const key = [take.recording.id, small.width, small.height, start, end].join();
  if (key !== overviewKey) {
    overviewKey = key;
    const all = length / small.width;
    drawWave(small.g, wave, {
      ...small, rate, step: all, gain, start: 0, plain: true, selected: [Math.round(start / all), Math.round(end / all)],
    });
  }

  // Отсвет волны, как на мокром полу: вширь удары различимы, по вертикали тянутся мягкими полосами.
  // Для этого у canvas много столбцов и мало строк, растягивание само размывает его по вертикали.
  const floor = $('floor');
  floor.style.height = `${$('editor').clientHeight - document.querySelector('.drops').offsetTop + FLOOR_RISE + FLOOR_BLEED}px`;
  const g = floor.getContext('2d');
  g.imageSmoothingQuality = 'high';
  g.setTransform(1, 0, 0, -1, 0, floor.height);
  g.clearRect(0, 0, floor.width, floor.height);
  // Только плотная середина волны: тонкие пики после размытия пропадают
  g.drawImage($('wave'), 0, main.height / 2, main.width, main.height * 0.16, 0, 0, floor.width, floor.height);

  if (options.loop) paintSeam();
  place();
  paintLoupe();
}

/** Конец и начало лупа рядом, как они прозвучат. */
function paintSeam() {
  const { g, width, height, scale } = fit($('seam').querySelector('canvas'));
  if (!width) return;
  const half = Math.floor(width / 2);
  const { rate, gain, realGain, channels } = take;
  const step = (SEAM * rate) / half;
  const same = { height, scale, rate, step, gain, realGain, channels, plain: true };
  drawWave(g, take.wave, { ...same, width: half, start: selection.end - half * step });
  drawWave(g, take.wave, { ...same, x: half, width: width - half, start: selection.start });
  g.fillStyle = '#fff8ea';
  g.fillRect(half, 0, 1, height);
  // Отражённый стык это ровно стык звука задом наперёд
  $('seam').querySelector('canvas').style.scale = take.recording.reverse ? '-1 1' : '';
}

function place() {
  const width = stage.clientWidth;
  const { rate, length } = take;
  for (const edge of ['start', 'end']) {
    const x = Math.round(toX(selection[edge]) * devicePixelRatio) / devicePixelRatio;
    const outside = x < -0.5 || x > width + 0.5;
    cuts[edge].style.translate = `${clamp(x, 0, width - 1)}px`;
    cuts[edge].style.opacity = outside ? 0 : 1;
    handles[edge].style.translate = `${edge === 'start' ? clamp(x, 24, width) : clamp(x, 0, width - 25)}px`;
    handles[edge].style.opacity = outside ? 0.55 : 1;
    if (document.activeElement !== $(edge)) $(edge).value = stamp(selection[edge] / rate);
  }
  const left = clamp(toX(selection.start), 0, width);
  for (const id of ['ground', 'grab']) {
    $(id).style.left = `${left}px`;
    $(id).style.width = `${clamp(toX(selection.end), 0, width) - left}px`;
  }
  $('length').textContent = `${((selection.end - selection.start) / rate).toFixed(3)} с`;
  const from = clamp(view.from / length, 0, 1);
  $('window').style.left = `${from * 100}%`;
  $('window').style.width = `${(clamp(view.to / length, 0, 1) - from) * 100}%`;
}

/** Лупа у места реза: каждая точка это сэмпл. */
function paintLoupe() {
  loupe.hidden = !held;
  if (!held) return;
  const { g, width, height, scale } = fit(loupe.querySelector('canvas'));
  const { channels: [data], wave } = take;
  const cut = selection[held];
  const step = width / (LOUPE * 2);
  const middle = height * 0.42;
  let peak = 0.02;
  for (let i = cut - LOUPE; i <= cut + LOUPE; i++) peak = Math.max(peak, Math.abs(data[i] ?? 0));
  const y = (i) => middle - ((data[i] ?? 0) / peak) * height * 0.3;

  g.clearRect(0, 0, width, height);
  g.fillStyle = 'rgba(255, 240, 214, .2)';
  g.fillRect(0, middle, width, 1);
  g.fillStyle = 'rgba(255, 240, 214, .09)';
  g.fillRect(held === 'start' ? width / 2 : 0, 0, width / 2, height);
  g.lineWidth = 2 * scale;
  g.lineCap = 'round';
  for (let i = cut - LOUPE; i < cut + LOUPE; i++) {
    const x = (i - cut + LOUPE) * step;
    const color = colorOf(wave.tone[clamp(Math.floor(i / HOP), 0, wave.hops - 1)]);
    const kept = held === 'start' ? i >= cut : i < cut;
    g.strokeStyle = g.fillStyle = `rgb(${(kept ? color : dimmed(color)).map(Math.round).join()})`;
    g.globalAlpha = 0.34;
    g.beginPath();
    g.moveTo(x, middle);
    g.lineTo(x, y(i));
    g.lineTo(x + step, y(i + 1));
    g.lineTo(x + step, middle);
    g.fill();
    g.globalAlpha = 1;
    g.beginPath();
    g.moveTo(x, y(i));
    g.lineTo(x + step, y(i + 1));
    g.stroke();
  }
  g.fillStyle = '#fff8ea';
  g.fillRect(Math.round(width / 2), 0, 1, height * 0.78);
  loupe.querySelector('span').textContent = stamp(cut / take.rate);

  // Встаёт там, где дальше всего от обеих линий реза
  const size = loupe.offsetWidth;
  const right = stage.clientWidth - size - 14;
  const lines = [toX(selection.start), toX(selection.end)];
  const gap = (x) => Math.min(...lines.map((line) => Math.max(x - line, line - x - size)));
  const spots = [14, right, (lines[0] + lines[1] - size) / 2, lines[0] - size - 20, lines[1] + 20].map((x) => clamp(x, 14, right));
  loupe.style.left = `${spots.reduce((a, b) => (gap(b) > gap(a) + 1 ? b : a))}px`;
}

const observer = new ResizeObserver(repaint);
for (const node of [stage, document.querySelector('.drops')]) observer.observe(node);

// --- Мышь и клавиатура ---

let drag = null;

stage.addEventListener('pointerdown', (event) => {
  if (event.button !== 0 || !take) return;
  // Внутри выделения волну тянут наружу как файл. С Shift там же начинается новое выделение
  $('grab').draggable = !event.shiftKey;
  if (event.target === $('grab') && !event.shiftKey) return;
  stage.setPointerCapture(event.pointerId);
  const edge = event.target.closest('[data-handle]')?.dataset.handle;
  // Сначала drag: фокус уходит с прошлой ручки, и её blur не должен спрятать лупу
  drag = { edge, x: event.clientX, from: toSample(eventX(event)), at: edge ? selection[edge] : 0, moved: false, gain: speedGain(event.timeStamp) };
  if (edge) {
    held = edge;
    handles[edge].focus({ preventScroll: true, focusVisible: false });
  }
  repaint();
});

stage.addEventListener('pointermove', (event) => {
  if (!drag) return;
  const dx = event.clientX - drag.x;
  if (!drag.moved && Math.abs(dx) < 3) return;
  drag.moved = true;
  if (drag.edge) {
    // Граница отстаёт от мыши, поэтому курсор на это время прячем. С Shift точно при любой скорости
    stage.classList.add('trimming');
    const gain = drag.gain(dx, event.timeStamp);
    drag.x = event.clientX;
    drag.at += (dx / stage.clientWidth) * (view.to - view.from) * (event.shiftKey ? FINE : gain);
    moveEdge(drag.edge, drag.at);
    if (Math.abs(drag.at - selection[drag.edge]) > 1) drag.at = selection[drag.edge]; // упёрлась в край
  } else {
    const at = toSample(clamp(eventX(event), 0, stage.clientWidth));
    setSelection(Math.min(drag.from, at), Math.max(drag.from, at));
  }
});

function endDrag() {
  drag = null;
  held = '';
  stage.classList.remove('trimming');
}

stage.addEventListener('pointerup', () => {
  if (!drag) return;
  const { moved } = drag;
  endDrag();
  if (moved) commit();
  repaint();
});
$('grab').addEventListener('click', (event) => {
  if (event.shiftKey) return;
  const at = toSample(eventX(event));
  play((take.recording.reverse ? selection.end - at : at - selection.start) / take.rate);
});
stage.addEventListener('pointercancel', () => {
  endDrag();
  repaint();
});
stage.addEventListener('dblclick', (event) => {
  if (event.target.closest('[data-handle]')) return;
  stop();
  select(0, take.length);
  look(-take.length, take.length * 2); // вся запись с полями
});
stage.addEventListener('wheel', (event) => {
  event.preventDefault();
  if (event.shiftKey || Math.abs(event.deltaX) > Math.abs(event.deltaY)) {
    const shift = ((event.deltaX || event.deltaY) / 1000) * (view.to - view.from);
    look(view.from + shift, view.to + shift);
  } else {
    zoom(Math.exp(event.deltaY * 0.0015), toSample(eventX(event)));
  }
}, { passive: false });

const ARROWS = { ArrowLeft: -1, ArrowRight: 1 };
for (const [edge, handle] of Object.entries(handles)) {
  handle.addEventListener('keydown', (event) => {
    const direction = ARROWS[event.key];
    if (!direction) return;
    event.preventDefault();
    held = edge;
    moveEdge(edge, selection[edge] + direction * take.rate * (event.shiftKey ? 0.01 : 0.001));
    commit();
  });
  handle.addEventListener('blur', () => {
    if (drag) return;
    held = '';
    repaint();
  });
}

for (const edge of ['start', 'end']) {
  const input = $(edge);
  input.addEventListener('focus', () => input.select());
  input.addEventListener('keydown', (event) => { if (event.key === 'Enter') input.blur(); });
  input.addEventListener('change', () => {
    if (!take) return;
    const seconds = parseTime(input.value);
    if (seconds !== null) moveEdge(edge, seconds * take.rate);
    commit();
    input.value = stamp(selection[edge] / take.rate);
  });
}

const overview = $('overview');
let grab = null;
const overviewSample = (event) => {
  const box = overview.getBoundingClientRect();
  return ((event.clientX - box.left) / box.width) * take.length;
};
overview.addEventListener('pointerdown', (event) => {
  overview.setPointerCapture(event.pointerId);
  const at = overviewSample(event);
  const near = (12 / overview.clientWidth) * take.length;
  if (Math.abs(at - view.from) < near) grab = { edge: 'from' };
  else if (Math.abs(at - view.to) < near) grab = { edge: 'to' };
  else grab = { offset: at > view.from && at < view.to ? at - view.from : (view.to - view.from) / 2 };
  dragWindow(event);
});
function dragWindow(event) {
  if (!grab) return;
  const at = overviewSample(event);
  const min = take.rate * MIN_VIEW;
  if (grab.edge === 'from') look(Math.min(at, view.to - min), view.to);
  else if (grab.edge === 'to') look(view.from, Math.max(at, view.from + min));
  else look(at - grab.offset, at - grab.offset + view.to - view.from);
}
overview.addEventListener('pointermove', dragWindow);
for (const type of ['pointerup', 'pointercancel']) overview.addEventListener(type, () => { grab = null; });
overview.addEventListener('keydown', (event) => {
  const span = view.to - view.from;
  if (ARROWS[event.key]) look(view.from + ARROWS[event.key] * span * 0.1, view.to + ARROWS[event.key] * span * 0.1);
  else if (event.key === 'ArrowUp') zoom(0.7);
  else if (event.key === 'ArrowDown') zoom(1 / 0.7);
  else return;
  event.preventDefault();
});

// --- Кнопки ---

function toggle(name, apply) {
  const show = () => $(name).setAttribute('aria-pressed', options[name]);
  show();
  $(name).addEventListener('click', () => {
    options[name] = !options[name];
    localStorage[name] = options[name] ? '1' : '0';
    show();
    apply();
  });
}
$('seam').hidden = !options.loop;
toggle('loop', () => {
  $('seam').hidden = !options.loop;
  repaint();
  if (player) play();
});
toggle('normalize', commit);

$('reverse').addEventListener('click', () => {
  remember({ reverse: !take.recording.reverse });
  $('reverse').setAttribute('aria-pressed', take.recording.reverse);
  commit();
});

$('play').addEventListener('click', () => (player ? stop() : play()));

/** Возвращает, сколько секунд тишины срезано. */
export function trim() {
  const before = selection.end - selection.start;
  select(...trimSilence(take.channels, take.rate, selection.start, selection.end));
  return (before - (selection.end - selection.start)) / take.rate;
}

const showFormat = () => { $('format').textContent = options.mp3 ? 'MP3' : 'WAV'; };
showFormat();
$('format').addEventListener('click', () => {
  options.mp3 = !options.mp3;
  localStorage.mp3 = options.mp3 ? '1' : '0';
  showFormat();
});

// --- Готовый файл ---

function dropFile() {
  // Сохранение или перетаскивание прошлого файла могло ещё не закончиться
  for (const old of Object.values(files)) {
    old.then(({ url }) => setTimeout(() => URL.revokeObjectURL(url), 60000), () => {});
  }
  files = {};
  ready = null;
}

const rendered = () => render(take.channels, take.rate, selection.start, selection.end,
  { normalize: options.normalize, reverse: take.recording.reverse });

const packed = (blob) => ({ blob, url: URL.createObjectURL(blob) });

// Имя собирается в последний момент: темп и название меняются, а звук остаётся тем же
const named = (file, extension, recording) => ({
  ...file,
  name: `${label(recording)}.${extension}`,
});

/** WAV из выделения сразу, без ожидания: перетаскивание ждать не умеет. { blob, url, name } */
export function wav() {
  if (!ready) {
    ready = packed(toWav(rendered(), take.rate));
    files.wav = Promise.resolve(ready);
  }
  return named(ready, 'wav', take.recording);
}

/** Ждёт темп и тональность для имени. Пока ждём, могут открыть другую запись или нажать Reverse, поэтому всё берём сразу. */
async function settled(file, extension) {
  const { recording } = take;
  const { reverse } = recording;
  const done = await file;
  await music.settled();
  return named(done, extension, { ...recording, reverse });
}

/** WAV с окончательным именем. */
export const namedWav = () => settled(wav(), 'wav');

/** Файл в выбранном формате. */
export async function prepare() {
  if (!options.mp3) return namedWav();
  const mine = files;
  mine.mp3 ??= toMp3(rendered(), take.rate).then(packed);
  mine.mp3.catch(() => { delete mine.mp3; });
  return settled(mine.mp3, 'mp3');
}

/** Картинка под курсором: маленькая волна выделения. */
export function thumbnail() {
  const scale = devicePixelRatio || 1;
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(180 * scale);
  canvas.height = Math.round(48 * scale);
  const g = canvas.getContext('2d');
  const { width, height } = canvas;
  if (take.recording.reverse) g.setTransform(-1, 0, 0, 1, width, 0);
  drawWave(g, take.wave, {
    width, height, scale, rate: take.rate, gain: take.gain, plain: true,
    start: selection.start, step: (selection.end - selection.start) / width,
  });
  g.globalCompositeOperation = 'destination-over';
  g.fillStyle = '#1a1410';
  g.beginPath();
  g.roundRect(0, 0, width, height, 12 * scale);
  g.fill();
  return canvas;
}

export async function rename(title) {
  take.recording.title = title; // сначала в памяти: файл могут сохранить сразу же
  await updateRecording(take.recording.id, { title });
}
