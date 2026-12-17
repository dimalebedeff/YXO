// Хранилище записей. Звук пишется кусками прямо во время записи, поэтому при падении Chrome пропадёт
// не больше последней секунды с небольшим.
//
// recordings: { id, title, url, createdAt, sampleRate, seconds, done, pinned,
//               start, end (обрезка в сэмплах), reverse, bpm, key, factor,
//               measured (bpm и key посчитаны для этой обрезки) }
// chunks, ключ [id записи, номер]: { pcm: Float32Array (левый и правый чередуются), spectrum: Float32Array }
import { createAnalyser } from './spectrum.js';

const KEEP = 10; // закреплённые не в счёт
const SILENCE = 0.0001; // -80 dBFS: тише этого записи нет

export const isSilent = (peak) => peak < SILENCE;

const wrap = (request) => new Promise((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});

const finished = (tx) => new Promise((resolve, reject) => {
  tx.oncomplete = resolve;
  tx.onabort = tx.onerror = () => reject(tx.error);
});

let opening;
function open() {
  opening ??= (() => {
    const request = indexedDB.open('yxo', 2);
    request.onupgradeneeded = ({ oldVersion }) => {
      if (oldVersion < 1) request.result.createObjectStore('recordings', { keyPath: 'id', autoIncrement: true });
      request.result.createObjectStore('chunks');
    };
    return wrap(request);
  })();
  return opening;
}

const chunksOf = (id) => IDBKeyRange.bound([id, 0], [id, Infinity]);

async function change(stores, action) {
  const tx = (await open()).transaction(stores, 'readwrite');
  const done = finished(tx);
  const [result] = await Promise.all([action(tx), done]);
  return result;
}

export const createRecording = (data) =>
  change('recordings', (tx) => wrap(tx.objectStore('recordings').add({ ...data, seconds: 0, done: false })));

export const addChunk = (id, index, chunk) =>
  change('chunks', (tx) => wrap(tx.objectStore('chunks').add(chunk, [id, index])));

/** Меняет поля записи. */
export const updateRecording = (id, changes) => change('recordings', async (tx) => {
  const store = tx.objectStore('recordings');
  const old = await wrap(store.get(id));
  if (old) store.put({ ...old, ...changes });
});

export const removeRecording = (id) => change(['recordings', 'chunks'], async (tx) => {
  tx.objectStore('recordings').delete(id);
  tx.objectStore('chunks').delete(chunksOf(id));
});

/** Помечает запись готовой и удаляет самые старые из незакреплённых сверх KEEP. */
export const finishRecording = (id, seconds) => change(['recordings', 'chunks'], async (tx) => {
  const store = tx.objectStore('recordings');
  store.put({ ...(await wrap(store.get(id))), seconds, done: true });
  for (const old of (await wrap(store.getAll())).filter((r) => !r.pinned).slice(0, -KEEP)) {
    store.delete(old.id);
    tx.objectStore('chunks').delete(chunksOf(old.id));
  }
});

async function allRecordings() {
  return wrap((await open()).transaction('recordings').objectStore('recordings').getAll());
}

/** Готовые записи, новые первыми. */
export const listRecordings = async () => (await allRecordings()).filter((r) => r.done !== false).reverse();

/** Доводит до конца записи, оборванные вместе с Chrome. Вызывать, только когда запись не идёт. */
export async function recoverRecordings() {
  let recovered = 0;
  for (const { id, sampleRate } of (await allRecordings()).filter((r) => r.done === false)) {
    let frames = 0;
    let peak = 0;
    await eachChunk(id, ({ pcm }) => {
      frames += pcm.length / 2;
      for (const x of pcm) peak = Math.max(peak, Math.abs(x));
    });
    if (frames && !isSilent(peak)) {
      await finishRecording(id, frames / sampleRate);
      recovered++;
    } else {
      await removeRecording(id);
    }
  }
  return recovered;
}

async function eachChunk(id, action) {
  const request = (await open()).transaction('chunks').objectStore('chunks').openCursor(chunksOf(id));
  await new Promise((resolve, reject) => {
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) return resolve();
      action(cursor.value);
      cursor.continue();
    };
  });
}

/** Звук записи: { channels: [left, right], spectrum }. */
export async function loadAudio(recording) {
  if (recording.blob) return loadOld(recording);
  const { id, seconds, sampleRate } = recording;
  const frames = Math.round(seconds * sampleRate);
  const channels = [new Float32Array(frames), new Float32Array(frames)];
  const parts = [];
  let at = 0;
  await eachChunk(id, ({ pcm, spectrum }) => {
    for (let i = 0; i < pcm.length; i += 2, at++) {
      channels[0][at] = pcm[i];
      channels[1][at] = pcm[i + 1];
    }
    parts.push(spectrum);
  });
  if (!at) throw new Error('звук записи не найден');
  return { channels, spectrum: join(parts) };
}

/** Записи версий 0.1 и 0.2 хранились одним WAV. */
async function loadOld({ blob, sampleRate }) {
  const buffer = await new OfflineAudioContext(2, 1, sampleRate).decodeAudioData(await blob.arrayBuffer());
  const channels = [buffer.getChannelData(0), buffer.getChannelData(1)];
  return { channels, spectrum: createAnalyser(sampleRate)(...channels) };
}

export function join(parts) {
  const out = new Float32Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}
