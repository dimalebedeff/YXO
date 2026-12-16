// Запись живёт здесь, а не в панели: панель можно закрыть, и ни запись, ни звук вкладки не прервутся.
import { encodeFloat32, wavHeader } from './lib/wav.js';
import { addRecording } from './lib/store.js';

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

async function start({ streamId, title }) {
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

    const source = context.createMediaStreamSource(stream);
    const recorder = new AudioWorkletNode(context, 'yxo-recorder', {
      numberOfOutputs: 0,
      channelCount: 2,
      channelCountMode: 'explicit',
    });
    const current = { title, stream, context, recorder, sampleRate: context.sampleRate, frames: 0, parts: [], bytes: 0 };
    recorder.port.onmessage = ({ data }) => {
      if (data.type === 'chunk') onChunk(current, data);
      else current.flushed();
    };
    source.connect(recorder);
    source.connect(context.destination); // захват глушит вкладку, возвращаем звук в колонки
    track.addEventListener('ended', () => stop()); // вкладку закрыли

    session = current;
    setStatus('recording');
    chrome.runtime.sendMessage({ target: 'background', type: 'badge', recording: true }).catch(() => {});
  } catch (error) {
    stream?.getTracks().forEach((track) => track.stop());
    context?.close();
    session = null;
    setStatus('idle');
    throw error;
  }
}

function onChunk(current, { left, right }) {
  const pcm = encodeFloat32(left, right); // с запасом: громкие сайты дают пики выше 1
  current.parts.push(new Blob([pcm])); // Blob Chrome может вытеснить на диск, память не растёт
  current.bytes += pcm.length;
  current.frames += left.length;

  let peak = 0;
  for (let i = 0; i < left.length; i++) peak = Math.max(peak, Math.abs(left[i]), Math.abs(right[i]));
  const seconds = current.frames / current.sampleRate;
  events.postMessage({ type: 'level', peak, seconds });
  if (seconds >= MAX_SECONDS) stop();
}

async function stop() {
  if (status !== 'recording') return;
  const current = session;
  setStatus('stopping');
  try {
    await new Promise((resolve) => {
      current.flushed = resolve;
      current.recorder.port.postMessage('stop');
      setTimeout(resolve, 1000); // если аудиопоток уже умер, не зависаем
    });
    current.stream.getTracks().forEach((track) => track.stop());
    await current.context.close();
    if (current.frames) {
      await addRecording({
        title: current.title,
        createdAt: Date.now(),
        seconds: current.frames / current.sampleRate,
        sampleRate: current.sampleRate,
        blob: new Blob([wavHeader(current.bytes, current.sampleRate, { float: true }), ...current.parts], { type: 'audio/wav' }),
      });
      events.postMessage({ type: 'saved' });
    }
  } catch (error) {
    events.postMessage({ type: 'error', text: `Не удалось сохранить запись: ${error.message}` });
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
