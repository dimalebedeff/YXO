// Готовый звук [left, right] в файл.
import { encodePcm24, wavHeader } from './wav.js';

const MP3_RATES = [32000, 44100, 48000];

export function toWav([left, right], rate) {
  const pcm = encodePcm24(left, right);
  return new Blob([wavHeader(pcm.length, rate), pcm], { type: 'audio/wav' });
}

/** MP3 считается в отдельном потоке, чтобы панель не подвисала. Звук уходит туда без копии, channels после этого пусты. */
export async function toMp3(channels, rate) {
  if (!MP3_RATES.includes(rate)) {
    channels = await resample(channels, rate, 48000);
    rate = 48000;
  }
  const worker = new Worker(new URL('./mp3-worker.js', import.meta.url), { type: 'module' });
  try {
    return await new Promise((resolve, reject) => {
      worker.onmessage = ({ data }) => resolve(data);
      worker.onerror = (event) => reject(new Error(event.message || 'кодировщик MP3 не запустился'));
      const [left, right] = channels;
      worker.postMessage({ left, right, sampleRate: rate }, [left.buffer, right.buffer]);
    });
  } finally {
    worker.terminate();
  }
}

async function resample(channels, from, to) {
  const context = new OfflineAudioContext(2, Math.ceil((channels[0].length * to) / from), to);
  const buffer = context.createBuffer(2, channels[0].length, from);
  channels.forEach((data, i) => buffer.copyToChannel(data, i));
  const source = context.createBufferSource();
  source.buffer = buffer;
  source.connect(context.destination);
  source.start();
  const out = await context.startRendering();
  return [out.getChannelData(0), out.getChannelData(1)];
}
