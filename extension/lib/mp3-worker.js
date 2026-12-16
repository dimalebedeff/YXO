import { Mp3Encoder } from '../vendor/lame.js';

const KBPS = 320;
const BLOCK = 1152 * 20;

const toInt16 = (data) => Int16Array.from(data, (x) => Math.max(-32768, Math.min(32767, Math.round(x * 32768))));

self.onmessage = ({ data: { left, right, sampleRate } }) => {
  const encoder = new Mp3Encoder(2, sampleRate, KBPS);
  const parts = [];
  for (let i = 0; i < left.length; i += BLOCK) {
    // Кодировщик отдаёт срез общего буфера, поэтому копируем
    parts.push(encoder.encodeBuffer(toInt16(left.subarray(i, i + BLOCK)), toInt16(right.subarray(i, i + BLOCK))).slice());
  }
  parts.push(encoder.flush().slice());
  self.postMessage(new Blob(parts, { type: 'audio/mpeg' }));
};
