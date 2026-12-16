// Сквозная проверка в установленном Chrome с временным профилем.
// Откроет окно и несколько секунд будет тихо пищать.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdirSync, rmSync, readdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import puppeteer from 'puppeteer-core';
import { encodePcm24, wavHeader } from '../extension/lib/wav.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const out = join(root, 'tests', 'out');
rmSync(out, { recursive: true, force: true });
const profile = join(out, 'profile');
mkdirSync(join(profile, 'Default'), { recursive: true });
// Папку загрузок задаём настройкой профиля: подмена через отладочный протокол ломает имена файлов.
writeFileSync(join(profile, 'Default', 'Preferences'), JSON.stringify({ download: { default_directory: out } }));

const RATE = 48000;
const AMP = 0.05; // тихо: тон слышен в колонках
const sine = (f) => Float32Array.from({ length: RATE * 20 }, (_, i) => AMP * Math.sin((2 * Math.PI * f * i) / RATE));
const pcm = encodePcm24(sine(440), sine(660));
const tone = Buffer.concat([Buffer.from(wavHeader(pcm.length, RATE)), pcm]);

const player = `<button id=b>play</button><audio id=a src=/tone.wav></audio><script>b.onclick=()=>a.play()</script>`;
const pages = {
  '/element': `<title>(2) Тег audio: тест</title>${player}`,
  '/webaudio': `<title>Web Audio</title><button id=b>play</button><script>b.onclick=()=>{
    const c=new AudioContext(),m=c.createChannelMerger(2);m.connect(c.destination);
    [440,660].forEach((f,i)=>{const o=c.createOscillator(),g=c.createGain();g.gain.value=AMP;o.frequency.value=f;o.connect(g).connect(m,0,i);o.start()})}</script>`,
  '/iframe': `<title>Чужой iframe</title><iframe allow=autoplay src="http://localhost:PORT/element"></iframe>`,
  '/silent': '<title>Тишина</title>',
};
const server = createServer((req, res) => {
  if (req.url === '/tone.wav') return res.writeHead(200, { 'content-type': 'audio/wav' }).end(tone);
  const html = pages[req.url];
  res.writeHead(html ? 200 : 404, { 'content-type': 'text/html; charset=utf-8' });
  res.end((html ?? '').replace('PORT', server.address().port).replace('=AMP', `=${AMP}`));
});
await new Promise((r) => server.listen(0, r));
const base = `http://127.0.0.1:${server.address().port}`;

const chrome = ['C:/Program Files/Google/Chrome/Application/chrome.exe', process.env.CHROME_PATH].find((p) => p && existsSync(p));
const browser = await puppeteer.launch({
  executablePath: chrome,
  headless: false, // в скрытом режиме звук глушится и захват получает тишину
  userDataDir: profile,
  pipe: true,
  enableExtensions: true,
  args: ['--window-size=1200,800'],
});

const wavs = () => (existsSync(join(out, 'yxo')) ? readdirSync(join(out, 'yxo')) : [])
  .filter((f) => f.endsWith('.wav')).map((f) => join('yxo', f));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function analyse(file) {
  const b = readFileSync(file);
  const rate = b.readUInt32LE(24);
  const frames = (b.length - 44) / 6;
  assert.equal(b.readUInt32LE(40), b.length - 44, 'размер данных в заголовке');
  const at = (i, ch) => b.readIntLE(44 + i * 6 + ch * 3, 3) / 0x800000;
  const n = Math.floor(rate / 2);
  const from = Math.floor(frames / 2 - n / 2);
  const level = (ch, f) => {
    let re = 0;
    let im = 0;
    for (let i = 0; i < n; i++) {
      const x = at(from + i, ch);
      re += x * Math.cos((2 * Math.PI * f * i) / rate);
      im += x * Math.sin((2 * Math.PI * f * i) / rate);
    }
    return (2 * Math.hypot(re, im)) / n;
  };
  return { rate, seconds: frames / rate, L440: level(0, 440), L660: level(0, 660), R440: level(1, 440), R660: level(1, 660) };
}

try {
  const extension = await browser.installExtension(join(root, 'extension'));
  // Сразу после установки обработчик иконки ещё не зарегистрирован.
  const worker = await (await browser.waitForTarget((t) => t.type() === 'service_worker' && t.url().includes(extension.id))).worker();
  await worker.evaluate(() => new Promise((r) => { setTimeout(r, 300); }));

  let panel;
  for (const path of ['/element', '/webaudio', '/iframe']) {
    const page = await browser.newPage();
    await page.goto(base + path);
    await page.bringToFront();

    if (panel) {
      await sleep(300);
      assert.match(await panel.$eval('#source', (e) => e.textContent), /Нажми иконку/);
      await panel.evaluate(() => document.getElementById('record').click());
      await panel.waitForFunction(() => /Нажми иконку/.test(document.getElementById('note').textContent));
    }
    await extension.triggerAction(page);
    if (!panel) {
      const target = await browser.waitForTarget((t) => t.url().endsWith('/panel.html'), { timeout: 10000 });
      panel = await target.asPage();
      panel.on('pageerror', (e) => console.log('ошибка панели:', e.message));
    }
    await panel.waitForFunction(() => !/Нажми/.test(document.getElementById('source').textContent));

    const frame = path === '/iframe' ? page.frames()[1] : page;
    await (await frame.$('#b')).click(); // настоящий клик: без жеста Chrome не даст играть
    const click = (sel) => panel.evaluate((s) => document.querySelector(s).click(), sel);
    const label = (text) => panel.waitForFunction((t) => document.getElementById('record').textContent === t, {}, text);

    await click('#record');
    await label('Стоп');
    await sleep(3000);
    await panel.screenshot({ path: join(out, `panel${path.replace('/', '-')}.png`) });
    await click('#record');
    await label('Старт');
    await panel.waitForFunction(() => !document.getElementById('last').hidden);
    await sleep(200);
    const before = wavs();
    await click('#save');
    let file;
    for (let i = 0; i < 50 && !file; i++) {
      await sleep(100);
      file = wavs().find((f) => !before.includes(f));
    }
    assert.ok(file, `файл не скачался: ${await panel.$eval('#note', (e) => e.textContent)}`);
    await sleep(300);
    assert.match(file, /^yxo[\\/].+ \d{4}-\d\d-\d\d \d\d-\d\d-\d\d\.wav$/, 'папка и имя файла');
    const a = analyse(join(out, file));
    console.log(path, file, Object.fromEntries(Object.entries(a).map(([k, v]) => [k, +v.toFixed(4)])));
    assert.ok(a.seconds > 2.5 && a.seconds < 4.5, 'длительность');
    assert.ok(a.L440 > AMP * 0.9 && a.R660 > AMP * 0.9, 'каналы на месте');
    assert.ok(a.L660 < AMP * 0.02 && a.R440 < AMP * 0.02, 'каналы не смешаны');
    await page.close();
  }

  // Вкладку закрыли во время записи: записанное должно сохраниться.
  const page = await browser.newPage();
  await page.goto(`${base}/silent`);
  await page.bringToFront();
  await extension.triggerAction(page);
  await panel.waitForFunction(() => document.getElementById('source').textContent === 'Тишина');
  await panel.evaluate(() => document.getElementById('record').click());
  await panel.waitForFunction(() => /Сейчас тишина/.test(document.getElementById('note').textContent), { timeout: 8000 });
  await page.close();
  await panel.waitForFunction(() => document.getElementById('last-title').textContent === 'Тишина');
  console.log('закрытие вкладки и предупреждение о тишине: ок');
  await panel.screenshot({ path: join(out, 'panel-idle.png') });
} finally {
  await browser.close();
  server.close();
}
