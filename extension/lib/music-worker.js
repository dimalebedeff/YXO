import { key, tempo } from './music.js';

self.onmessage = ({ data: { id, mono, rate } }) => {
  self.postMessage({ id, bpm: tempo(mono, rate), key: key(mono, rate) });
};
