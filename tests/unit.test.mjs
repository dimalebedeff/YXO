import { readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { encodePcm24, wavHeader } from '../extension/lib/wav.js';
import { gainFor, render, trimSilence } from '../extension/lib/audio.js';
import { createAnalyser, FIELDS, HOP } from '../extension/lib/spectrum.js';
import { shape } from '../extension/lib/shape.js';
import { key, tempo } from '../extension/lib/music.js';
import { gainAt, speedGain } from '../extension/lib/pointer.js';
import { isNewer, clock, label, parseTime, songTitle, stamp } from '../extension/lib/names.js';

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

test('имя записи', () => {
  const createdAt = new Date(2026, 11, 17, 0, 3, 7).getTime();
  const name = (title, more) => label({ title, createdAt, ...more });
  assert.equal(name('Loop', { bpm: 95, key: 'F# minor' }), '2026-12-17 00-03 95bpm F#m Loop');
  assert.equal(name('Loop', { bpm: null, key: 'C major' }), '2026-12-17 00-03 Cmaj Loop');
  assert.equal(name('(3) AC/DC: "Live"? - YouTube'), '2026-12-17 00-03 AC DC Live');
  assert.equal(name('...'), '2026-12-17 00-03 Запись');
  assert.equal(name('a​b‮'), '2026-12-17 00-03 ab');
  assert.equal(songTitle('Stream Loop by X | Listen online for free on SoundCloud'), 'Stream Loop by X');
  assert.equal(songTitle('How YouTube works - part 2'), 'How YouTube works - part 2');
  assert.equal(songTitle('YouTube'), 'YouTube');
});

test('часы', () => {
  assert.equal(clock(0), '00:00.0');
  assert.equal(clock(67.49), '01:07.4');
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
  const [l, r] = render(ch, 48000, 100, 600);
  assert.equal(l.length, 500);
  assert.deepEqual([l[0], l[499], l[250], r[250]], [0, 0, 1, 0.5]);
  assert.equal(ch[0][100], 2);
});


const RATE = 44100;
const sound = (seconds, f) =>
  Float32Array.from({ length: Math.ceil((seconds * RATE) / HOP) * HOP }, (_, i) => f(i / RATE));
const toneAt = (data, t) => shape(createAnalyser(RATE)(data, data), RATE).tone[Math.round((t * RATE) / HOP)];

test('цвет: бас внизу шкалы, середина посередине, тарелка наверху', () => {
  const sine = (f) => sound(0.5, (t) => 0.5 * Math.sin(2 * Math.PI * f * t));
  assert.ok(toneAt(sine(55), 0.3) < 0.1);
  const middle = toneAt(sine(700), 0.3);
  assert.ok(middle > 0.25 && middle < 0.6, String(middle));
  assert.ok(toneAt(sine(9000), 0.3) > 0.9);
});

test('каждый удар получает свой цвет', () => {
  const hit = (t, at, f) => (t < at ? 0 : 0.8 * Math.sin(2 * Math.PI * f * (t - at)) * Math.exp(-(t - at) * 25));
  const data = sound(1, (t) => hit(t, 0.1, 60) + hit(t, 0.5, 8000));
  assert.ok(toneAt(data, 0.15) < 0.2);
  assert.ok(toneAt(data, 0.55) > 0.8);
});

test('разбор кусками совпадает с разбором целиком', () => {
  const data = sound(0.4, (t) => Math.sin(t * 900) * Math.sin(t * 40000));
  const whole = createAnalyser(RATE)(data, data);
  const push = createAnalyser(RATE);
  const parts = [];
  for (let i = 0; i < data.length; i += 2048) {
    const part = data.subarray(i, i + 2048);
    parts.push(...push(part, part));
  }
  assert.equal(whole.length, (data.length / HOP) * FIELDS);
  assert.deepEqual(Float32Array.from(parts), whole);
});

test('время обрезки', () => {
  assert.equal(stamp(61.2404), '01:01.240');
  assert.deepEqual(['1:02.5', '62,5', '0.3', 'abc', ''].map(parseTime), [62.5, 62.5, 0.3, null, null]);
});

/** Бочка на каждую долю, тарелка между ними, короткий звук на второй и четвёртой. */
const beat = (bpm, seconds) => {
  const out = new Float32Array(seconds * RATE);
  const add = (at, length, f) => {
    const from = Math.round(at * RATE);
    for (let i = 0; i < length * RATE && from + i < out.length; i++) out[from + i] += f(i / RATE);
  };
  for (let n = 0; (n * 30) / bpm < seconds; n++) {
    const at = (n * 30) / bpm;
    if (n % 2 === 0) add(at, 0.2, (t) => 0.8 * Math.sin(2 * Math.PI * 55 * t) * Math.exp(-t * 20));
    if (n % 4 === 2) add(at, 0.15, (t) => 0.5 * Math.sin(t * 1e7) * Math.exp(-t * 25));
    add(at, 0.04, (t) => 0.15 * Math.sin(t * 3e7) * Math.exp(-t * 90));
  }
  return out;
};

test('темп', () => {
  for (const bpm of [88, 95, 128, 140]) assert.equal(tempo(beat(bpm, 12), RATE), bpm);
  assert.equal(tempo(new Float32Array(RATE * 5), RATE), null, 'тишина');
});

test('тональность', () => {
  const chords = (list) => {
    const out = new Float32Array(list.length * RATE);
    list.forEach((notes, n) => {
      for (let i = 0; i < RATE; i++) {
        for (const note of notes) {
          const f = 440 * 2 ** ((note - 69) / 12);
          for (const h of [1, 2, 3]) out[n * RATE + i] += (0.1 / h) * Math.sin((2 * Math.PI * f * h * i) / RATE);
        }
      }
    });
    return out;
  };
  const minor = (n) => [n, n + 3, n + 7];
  const major = (n) => [n, n + 4, n + 7];
  // i iv V i и I IV V I
  assert.equal(key(chords([minor(54), minor(59), major(61), minor(54)]), RATE), 'F# minor');
  assert.equal(key(chords([major(60), major(65), major(67), major(60)]), RATE), 'C major');
  assert.equal(key(beat(95, 8), RATE), null, 'у барабанов тональности нет');
});

test('точность по скорости мыши', () => {
  assert.equal(gainAt(0), 0.1);
  assert.equal(gainAt(150), 1); // обычное неспешное движение не замедляется
  assert.ok(gainAt(40) < gainAt(70) && gainAt(70) < gainAt(120));
  const slow = speedGain(0);
  for (let t = 40; t < 800; t += 40) assert.equal(slow(1, t), 0.1); // 25 px/с
  assert.ok(slow(3, 776) < 1, 'разгон без скачка');
  assert.equal([792, 808, 824, 840, 856].map((t) => slow(10, t)).at(-1), 1);
});

test('реверс', () => {
  const data = Float32Array.from({ length: 48000 }, (_, i) => i / 48000);
  const [out] = render([data, data], 48000, 1000, 2000, { reverse: true });
  assert.equal(out.length, 1000);
  assert.equal(out[100], data[1899]);
  assert.equal(data[1500], Math.fround(1500 / 48000), 'запись не тронута');
  assert.equal(label({ title: 'Loop', createdAt: new Date(2026, 0, 2, 3, 4).getTime(), reverse: true }), '2026-01-02 03-04 Loop reverse');
});

test('сравнение версий', () => {
  assert.equal(isNewer('0.9.1', '0.10.0'), true);
  assert.equal(isNewer('0.10.0', '0.9.1'), false);
  assert.equal(isNewer('1.0', '1.0.0'), false);
  assert.equal(isNewer('0.10.0', 'latest'), false);
});

test('цвета только из DESIGN.md', () => {
  const root = new URL('../', import.meta.url);
  const read = (path) => readFileSync(new URL(path, root), 'utf8');
  const design = read('DESIGN.md').toLowerCase();
  const files = readdirSync(new URL('extension/', root), { recursive: true }).map((f) => f.replaceAll('\\', '/'))
    .filter((f) => /\.(css|js|html)$/.test(f) && !f.startsWith('vendor'));
  const extra = files.flatMap((f) => {
    const text = read(`extension/${f}`).toLowerCase();
    const hex = [...text.matchAll(/#[0-9a-f]{6}\b/g)].map(([x]) => x);
    const rgba = [...text.matchAll(/rgba\((\d+, \d+, \d+),/g)].map(([, x]) => x).filter((x) => x !== '0, 0, 0'); // чёрный нужен маскам
    return [...hex, ...rgba].filter((x) => !design.includes(x)).map((x) => `${f}: ${x}`);
  });
  assert.deepEqual(extra, []);
});
