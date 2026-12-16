// Редактор последней записи: волна, выделение, прослушивание ровно того, что уйдёт в файл.
import { gainFor, overview, peakOf, range, render, trimSilence } from './lib/audio.js';
import { encodePcm24, wavHeader } from './lib/wav.js';

const $ = (id) => document.getElementById(id);
const canvas = $('wave');
const g = canvas.getContext('2d');
const HANDLE = 10; // px, зона захвата ручки
const MIN_SECONDS = 0.01;

let recording = null;
let channels = null;
let rate = 0;
let length = 0;
let blocks = null;
let selection = [0, 0];
let view = [0, 0]; // видимая часть записи
let gain = 1;
let player = null; // { context, startedAt, offset, seconds }
let frame = 0;

const options = {
  loop: localStorage.loop === '1',
  normalize: localStorage.normalize === '1',
};

export async function load(next) {
  stop();
  const context = new OfflineAudioContext(2, 1, next.sampleRate);
  const buffer = await context.decodeAudioData(await next.blob.arrayBuffer());
  recording = next;
  channels = [buffer.getChannelData(0), buffer.getChannelData(1)];
  rate = buffer.sampleRate;
  length = buffer.length;
  blocks = overview(channels);
  view = [0, length];
  $('wave-title').textContent = next.title;
  select(...trimSilence(channels, rate, 0, length));
}

/** Готовый WAV выделения. */
export function exportWav() {
  const pcm = encodePcm24(...render(channels, rate, ...selection, options.normalize));
  return { recording, blob: new Blob([wavHeader(pcm.length, rate), pcm], { type: 'audio/wav' }) };
}

// --- Выделение ---

const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
const minLength = () => Math.min(length, Math.ceil(rate * MIN_SECONDS));

function setSelection(from, to) {
  from = clamp(Math.round(from), 0, length - minLength());
  to = clamp(Math.round(to), from + minLength(), length);
  selection = [from, to];
  $('from').value = (from / rate).toFixed(3);
  $('to').value = (to / rate).toFixed(3);
  $('from').max = $('to').max = (length / rate).toFixed(3);
  $('selected').textContent = `${((to - from) / rate).toLocaleString('ru', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} с`;
  draw();
}

/** Окончательное изменение: пересчитать громкость и, если звук играет, начать заново с новым куском. */
function select(from, to) {
  setSelection(from, to);
  gain = gainFor(peakOf(channels, ...selection), options.normalize);
  draw();
  if (player) play();
}

// --- Прослушивание ---

function play(offset = 0) {
  stop();
  const context = new AudioContext({ sampleRate: rate });
  const data = render(channels, rate, ...selection, options.normalize);
  const buffer = context.createBuffer(2, data[0].length, rate);
  data.forEach((channel, i) => buffer.copyToChannel(channel, i));
  const source = context.createBufferSource();
  source.buffer = buffer;
  source.loop = options.loop;
  source.connect(context.destination);
  source.start(0, offset);
  const current = { context, offset, seconds: buffer.duration, startedAt: context.currentTime };
  source.onended = () => { if (player === current) stop(); };
  player = current;
  $('play').textContent = 'Пауза';
  tick();
}

export function stop() {
  cancelAnimationFrame(frame);
  player?.context.close();
  player = null;
  $('play').textContent = 'Слушать';
  if (channels) draw();
}

function tick() {
  draw();
  frame = requestAnimationFrame(tick);
}

function playhead() {
  if (!player) return null;
  const t = player.offset + player.context.currentTime - player.startedAt;
  return selection[0] + (options.loop ? t % player.seconds : Math.min(t, player.seconds)) * rate;
}

// --- Рисование ---

const toX = (sample) => ((sample - view[0]) / (view[1] - view[0])) * canvas.clientWidth;
const toSample = (x) => view[0] + (x / canvas.clientWidth) * (view[1] - view[0]);

function draw() {
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  if (!channels || !width) return;
  const scale = devicePixelRatio;
  if (canvas.width !== Math.round(width * scale) || canvas.height !== Math.round(height * scale)) {
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
  }
  g.setTransform(scale, 0, 0, scale, 0, 0);
  g.clearRect(0, 0, width, height);

  const [x0, x1] = selection.map(toX);
  g.fillStyle = 'rgba(255, 167, 38, .14)';
  g.fillRect(x0, 0, x1 - x0, height);

  const middle = height / 2;
  const half = middle - 6;
  for (let x = 0; x < width; x++) {
    const inside = x >= x0 && x <= x1;
    const k = inside ? gain : 1;
    const [lo, hi] = range(channels, blocks, toSample(x), toSample(x + 1)).map((v) => clamp(v * k, -1, 1));
    g.fillStyle = inside ? '#ffa726' : '#8a7560';
    g.fillRect(x, middle - hi * half, 1, Math.max(1, (hi - lo) * half));
  }

  g.fillStyle = '#f4e6d0';
  for (const x of [x0, x1]) {
    g.fillRect(x - 1, 0, 2, height);
    g.fillRect(x - 4, middle - 12, 8, 24);
  }
  const head = playhead();
  if (head !== null) g.fillRect(toX(head), 0, 1, height);
}
new ResizeObserver(draw).observe(canvas);

// --- Мышь ---

let drag = null;

function hit(x) {
  const [a, b] = selection.map((s) => Math.abs(toX(s) - x));
  if (Math.min(a, b) > HANDLE) return null;
  if (a === b) return x < toX(selection[0]) ? 'from' : 'to';
  return a < b ? 'from' : 'to';
}

canvas.addEventListener('pointerdown', (event) => {
  if (event.button !== 0 || !channels) return;
  canvas.setPointerCapture(event.pointerId);
  drag = { handle: hit(event.offsetX), x: event.offsetX, anchor: toSample(event.offsetX), moved: false };
});

canvas.addEventListener('pointermove', (event) => {
  const x = clamp(event.offsetX, 0, canvas.clientWidth);
  if (!drag) {
    canvas.style.cursor = channels && hit(x) ? 'ew-resize' : 'text';
    return;
  }
  if (!drag.moved && Math.abs(x - drag.x) < 3) return;
  drag.moved = true;
  const at = toSample(x);
  if (drag.handle === 'from') setSelection(Math.min(at, selection[1] - minLength()), selection[1]);
  else if (drag.handle === 'to') setSelection(selection[0], at);
  else setSelection(Math.min(drag.anchor, at), Math.max(drag.anchor, at));
});

canvas.addEventListener('pointerup', () => {
  if (!drag) return;
  const { moved, anchor } = drag;
  drag = null;
  if (moved) select(...selection);
  else if (anchor >= selection[0] && anchor < selection[1]) play((anchor - selection[0]) / rate);
});
canvas.addEventListener('pointercancel', () => { drag = null; });
canvas.addEventListener('dblclick', () => { stop(); select(0, length); });

canvas.addEventListener('wheel', (event) => {
  if (!channels) return;
  event.preventDefault();
  let span = view[1] - view[0];
  let from = view[0];
  if (event.shiftKey || Math.abs(event.deltaX) > Math.abs(event.deltaY)) {
    from += ((event.deltaX || event.deltaY) / canvas.clientWidth) * span;
  } else {
    const at = toSample(event.offsetX);
    span = clamp(span * 1.002 ** event.deltaY, Math.min(length, 200), length);
    from = at - (event.offsetX / canvas.clientWidth) * span;
  }
  from = clamp(from, 0, length - span);
  view = [from, from + span];
  draw();
}, { passive: false });

// --- Кнопки ---

function toggle(id, name, apply) {
  const show = () => $(id).setAttribute('aria-pressed', options[name]);
  show();
  $(id).addEventListener('click', () => {
    options[name] = !options[name];
    localStorage[name] = options[name] ? '1' : '0';
    show();
    apply();
  });
}
toggle('loop', 'loop', () => { if (player) play(); });
toggle('normalize', 'normalize', () => { if (channels) select(...selection); });

$('play').addEventListener('click', () => (player ? stop() : play()));
$('trim').addEventListener('click', () => select(...trimSilence(channels, rate, ...selection)));
$('from').addEventListener('change', () => select(Math.min($('from').value * rate, selection[1] - minLength()), selection[1]));
$('to').addEventListener('change', () => select(selection[0], $('to').value * rate));

document.addEventListener('keydown', (event) => {
  if (event.code !== 'Space' || event.target.closest('button, input') || $('editor').hidden) return;
  event.preventDefault();
  $('play').click();
});
