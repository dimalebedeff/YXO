import test from 'node:test';
import assert from 'node:assert/strict';
import { encodeFloat32, encodePcm24, wavHeader } from '../extension/lib/wav.js';
import { gainFor, overview, range, render, trimSilence } from '../extension/lib/audio.js';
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

test('float 32 бит хранит пики выше единицы', () => {
  const b = Buffer.from(encodeFloat32(new Float32Array([1.5]), new Float32Array([-2])));
  assert.deepEqual([b.readFloatLE(0), b.readFloatLE(4)], [1.5, -2]);
  const h = Buffer.from(wavHeader(8, 44100, { float: true }));
  assert.deepEqual([h.readUInt16LE(20), h.readUInt16LE(32), h.readUInt16LE(34)], [3, 8, 32]);
});

const burst = (total, from, to, level) => {
  const a = new Float32Array(total);
  a.fill(level, from, to);
  return a;
};

test('срез тишины оставляет звук с хвостом и не трогает полную тишину', () => {
  const ch = [burst(10000, 3000, 5000, 0.5), new Float32Array(10000)];
  assert.deepEqual(trimSilence(ch, 1000, 0, 10000), [2998, 5050]);
  assert.deepEqual(trimSilence(ch, 1000, 6000, 9000), [6000, 9000]);
  assert.deepEqual(trimSilence(ch, 1000, 3500, 4000), [3500, 4000]);
});

test('громкость: нормализация, защита от перегруза, тишина', () => {
  assert.ok(Math.abs(gainFor(0.5, true) * 0.5 - 0.966) < 1e-9);
  assert.equal(gainFor(2, false), 0.5);
  assert.equal(gainFor(0.5, false), 1);
  assert.equal(gainFor(0, true), 1);
});

test('готовый сэмпл: точная длина, края в нуле, исходник цел', () => {
  const ch = [burst(1000, 0, 1000, 2), burst(1000, 0, 1000, 1)];
  const [l, r] = render(ch, 48000, 100, 600, false);
  assert.equal(l.length, 500);
  assert.deepEqual([l[0], l[499], l[250], r[250]], [0, 0, 1, 0.5]);
  assert.equal(ch[0][100], 2);
});

test('обзор волны совпадает с точным подсчётом', () => {
  const a = Float32Array.from({ length: 5000 }, (_, i) => Math.sin(i));
  const ch = [a, a.map((x) => x / 2)];
  const [lo, hi] = range(ch, overview(ch), 0, 5000);
  assert.deepEqual([lo, hi], [Math.min(...a), Math.max(...a)]);
});
