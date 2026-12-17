// Запись живёт здесь, а не в панели: панель можно закрыть, и ни запись, ни звук вкладки не прервутся.
import { log, site } from './lib/log.js';
import { createAnalyser } from './lib/spectrum.js';
import { addChunk, createRecording, finishRecording, isSilent, join, removeRecording } from './lib/store.js';

const MAX_SECONDS = 30 * 60;
const events = new BroadcastChannel('yxo');

let status = 'idle'; // idle | starting | recording | stopping
let session = null;

const snapshot = () => ({
  status,
  title: session?.title,
  seconds: session ? session.frames / session.sampleRate : 0,
});

function setStatus(next) {
  status = next;
  events.postMessage({ type: 'state', ...snapshot() });
}

async function start({ streamId, title, url }) {
  if (status !== 'idle') throw new Error('Запись уже идёт.');
  status = 'starting';
  let stream;
  let context;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { mandatory: { chromeMediaSource: 'tab', chromeMediaSourceId: streamId } },
    });
    const [track] = stream.getAudioTracks();
    context = new AudioContext({ sampleRate: track.getSettings().sampleRate ?? 48000 });
    await context.audioWorklet.addModule('recorder-worklet.js');
    await context.resume();
    const { sampleRate } = context;
    const id = await createRecording({ title, url, createdAt: Date.now(), sampleRate });

    const source = context.createMediaStreamSource(stream);
    const recorder = new AudioWorkletNode(context, 'yxo-recorder', {
      numberOfOutputs: 0,
      channelCount: 2,
      channelCountMode: 'explicit',
    });
    const current = {
      id, title, stream, context, recorder, sampleRate,
      analyse: createAnalyser(sampleRate),
      frames: 0,
      peak: 0,
      since: 0,
      slowest: 0,
      pending: { pcm: [], spectrum: [], frames: 0 },
      chunks: 0,
      savedFrames: 0,
      saving: Promise.resolve(),
      failed: null,
    };
    recorder.port.onmessage = ({ data }) => {
      if (data.type === 'chunk') onChunk(current, data);
      else current.flushed(data.lost);
    };
    source.connect(recorder);
    source.connect(context.destination); // захват глушит вкладку, возвращаем звук в колонки
    track.addEventListener('ended', () => { log('вкладка перестала отдавать звук'); stop(); }); // вкладку закрыли
    context.addEventListener('statechange', () => log('звуковой движок', context.state));
    log('запись', { id, site: site(url), rate: sampleRate, track: track.getSettings().sampleRate });

    session = current;
    setStatus('recording');
    chrome.runtime.sendMessage({ target: 'background', type: 'badge', recording: true }).catch(() => {});
  } catch (error) {
    log('запись не началась', error);
    stream?.getTracks().forEach((track) => track.stop());
    context?.close();
    session = null;
    setStatus('idle');
    throw error;
  }
}

function onChunk(current, { left, right }) {
  const spectrum = current.analyse(left, right);
  const pcm = new Float32Array(left.length * 2); // float: громкие сайты дают пики выше 1
  for (let i = 0; i < left.length; i++) {
    pcm[i * 2] = left[i];
    pcm[i * 2 + 1] = right[i];
    current.peak = Math.max(current.peak, Math.abs(left[i]), Math.abs(right[i]));
  }
  current.since ||= performance.now();
  const { pending } = current;
  pending.pcm.push(pcm);
  pending.spectrum.push(spectrum);
  pending.frames += left.length;
  events.postMessage({ type: 'audio', at: current.frames, spectrum, rate: current.sampleRate });
  current.frames += left.length;
  if (pending.frames >= current.sampleRate) save(current);
  if (status === 'recording' && current.frames / current.sampleRate >= MAX_SECONDS) {
    log('предел длины');
    stop().then(() => events.postMessage({ type: 'limit' }));
  }
}

/** Раз в секунду отдаёт накопленное на диск. */
function save(current) {
  const { pcm, spectrum, frames } = current.pending;
  if (!frames) return;
  current.pending = { pcm: [], spectrum: [], frames: 0 };
  const index = current.chunks++;
  current.saving = current.saving.then(async () => {
    if (current.failed) return; // дыр в середине записи не оставляем
    const began = performance.now();
    try {
      await addChunk(current.id, index, { pcm: join(pcm), spectrum: join(spectrum) });
      current.savedFrames += frames;
      current.slowest = Math.max(current.slowest, performance.now() - began);
    } catch (error) {
      current.failed = error;
      stop();
    }
  });
}

async function stop() {
  if (status !== 'recording') return;
  const current = session;
  setStatus('stopping');
  try {
    const lost = await new Promise((resolve) => {
      current.flushed = resolve;
      current.recorder.port.postMessage('stop');
      setTimeout(resolve, 1000, 'нет ответа'); // если аудиопоток уже умер, не зависаем
    });
    const real = (performance.now() - current.since) / 1000;
    current.stream.getTracks().forEach((track) => track.stop());
    await current.context.close();
    save(current);
    await current.saving;
    // Записано заметно меньше, чем прошло, или lost больше нуля: в звуке были пропуски
    log('стоп', {
      id: current.id, seconds: current.frames / current.sampleRate, real, lost,
      peak: current.peak, slowestSave: Math.round(current.slowest),
    });
    if (isSilent(current.peak)) {
      await removeRecording(current.id);
      events.postMessage({ type: 'silent' });
    } else if (current.savedFrames) {
      await finishRecording(current.id, current.savedFrames / current.sampleRate);
      events.postMessage({ type: 'saved', id: current.id });
    }
    if (current.failed) throw current.failed;
  } catch (error) {
    log('запись сохранилась не целиком', error);
    events.postMessage({ type: 'error', text: `Запись сохранилась не целиком: ${error.message}` });
  } finally {
    session = null;
    setStatus('idle');
    chrome.runtime.sendMessage({ target: 'background', type: 'badge', recording: false }).catch(() => {});
  }
}

const commands = { start, stop, state: async () => {} };

chrome.runtime.onMessage.addListener((message, _sender, reply) => {
  if (message.target !== 'offscreen') return;
  commands[message.type](message).then(
    () => reply({ ok: true, ...snapshot() }),
    (error) => reply({ ok: false, error: error.message }),
  );
  return true;
});
