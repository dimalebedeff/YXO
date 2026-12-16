import test from 'node:test';
import assert from 'node:assert/strict';
import { encodePcm24, wavHeader } from '../extension/lib/wav.js';
import { clock, fileName } from '../extension/lib/names.js';

test('PCM 24 бит: чередование каналов, знак и ограничение', () => {
  const b = Buffer.from(encodePcm24(new Float32Array([0, 1, -1]), new Float32Array([0.5, 2, -0.5])));
  const v = Array.from({ length: 6 }, (_, i) => b.readIntLE(i * 3, 3));
  assert.deepEqual(v, [0, 4194304, 8388607, 8388607, -8388608, -4194304]);
});

test('заголовок WAV', () => {
  const h = Buffer.from(wavHeader(600, 48000));
  assert.equal(h.toString('latin1', 0, 4) + h.toString('latin1', 8, 16), 'RIFFWAVEfmt ');
  assert.equal(h.readUInt32LE(4), 636);
  assert.equal(h.readUInt32LE(28), 288000);
  assert.equal(h.readUInt16LE(34), 24);
  assert.equal(h.readUInt32LE(40), 600);
});

test('имя файла', () => {
  const d = new Date(2026, 11, 16, 9, 5, 7);
  assert.equal(fileName('(3) AC/DC: "Live"?', d, 'wav'), 'AC DC Live 2026-12-16 09-05-07.wav');
  assert.equal(fileName('...', d, 'wav'), 'Запись 2026-12-16 09-05-07.wav');
  assert.equal(fileName('a​b‮', d, 'mp3'), 'ab 2026-12-16 09-05-07.mp3');
});

test('часы', () => {
  assert.equal(clock(0), '00:00.0');
  assert.equal(clock(67.49), '01:07.4');
});
