// Строка «95 BPM   F# minor» под длиной сэмпла. Считает в отдельном потоке, панель не ждёт.
const SHORTEST = 10; // с: короткий сэмпл слушаем вместе с тем, что вокруг него
const LONGEST = 60;
const SLOWEST = 40;
const FASTEST = 250; // BPM: за этими пределами поправка кликом уже не подходит
const DELAY = 250; // мс, чтобы не считать на каждое движение

const bpmButton = document.getElementById('bpm');
const keyLabel = document.getElementById('key');
const worker = new Worker(new URL('./lib/music-worker.js', import.meta.url), { type: 'module' });

let last = 0;
let timer;
let bpm = null;
let key = null;
let factor = 1; // во сколько раз темп поправили кликом
let changed = () => {};
let waiting = []; // кто ждёт конца расчёта
let busy = false;

function show(nextBpm, nextKey) {
  bpm = nextBpm;
  key = nextKey;
  bpmButton.textContent = bpm ? `${bpm} BPM` : '';
  bpmButton.hidden = !bpm;
  keyLabel.textContent = key ?? '';
  keyLabel.hidden = !key;
}

function finish() {
  busy = false;
  for (const resolve of waiting) resolve();
  waiting = [];
}

worker.onmessage = ({ data }) => {
  if (data.id !== last) return;
  const corrected = data.bpm * factor;
  show(corrected >= SLOWEST && corrected <= FASTEST ? corrected : data.bpm, data.key);
  changed({ bpm, key, factor });
  finish();
};
worker.onerror = finish;

/** Ждёт, пока досчитается последнее изменение. */
export const settled = () => (busy ? new Promise((resolve) => { waiting.push(resolve); }) : Promise.resolve());

/** Показывает то, что уже известно о записи. onChange получает { bpm, key, factor }, когда они меняются. */
export function open(recording, onChange) {
  clearTimeout(timer);
  last++;
  factor = recording.factor ?? 1;
  changed = onChange;
  show(recording.bpm ?? null, recording.key ?? null);
  finish();
}

export function analyse([left, right], rate, start, end) {
  clearTimeout(timer);
  const id = ++last;
  busy = true;
  timer = setTimeout(() => {
    const length = Math.min(left.length, Math.max(SHORTEST * rate, Math.min(LONGEST * rate, end - start)));
    const from = Math.round(Math.max(0, Math.min(left.length - length, (start + end - length) / 2)));
    const mono = new Float32Array(Math.floor(length));
    for (let i = 0; i < mono.length; i++) mono[i] = (left[from + i] + right[from + i]) / 2;
    worker.postMessage({ id, mono, rate }, [mono.buffer]);
  }, DELAY);
}

// Темп вдвое больше или меньше на слух часто одинаково верен, поэтому переключается кликом
bpmButton.addEventListener('click', () => {
  const times = bpm >= 110 ? 0.5 : 2;
  factor *= times;
  show(bpm * times, key);
  changed({ bpm, key, factor });
});
