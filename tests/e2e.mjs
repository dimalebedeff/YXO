// Сквозная проверка в установленном Chrome с временным профилем.
// Откроет окно Chrome, звук в колонки не идёт.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { cpSync, mkdirSync, rmSync, readdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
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
const AMP = 0.05;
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
  '/loud': `<title>Громко</title><button id=b>play</button><script>b.onclick=()=>{
    const c=new AudioContext(),o=c.createOscillator(),g=c.createGain();g.gain.value=1.5;o.frequency.value=100;o.connect(g).connect(c.destination);o.start()}</script>`,
  '/beat': `<title>Бит для проверки волны</title><button id=b>play</button><script>b.onclick=()=>{
    const c=new AudioContext(),n=c.createBuffer(1,c.sampleRate,c.sampleRate);n.getChannelData(0).forEach((_,i,a)=>a[i]=Math.random()*2-1);
    const env=(t,v,d)=>{const g=c.createGain();g.gain.setValueAtTime(v,t);g.gain.exponentialRampToValueAtTime(.0001,t+d);g.connect(c.destination);return g};
    const osc=(t,f,v,d,type)=>{const o=c.createOscillator();o.type=type||'sine';o.frequency.setValueAtTime(f*(type?1:3),t);if(!type)o.frequency.exponentialRampToValueAtTime(f,t+.05);o.connect(env(t,v,d));o.start(t);o.stop(t+d)};
    const noise=(t,f,v,d)=>{const s=c.createBufferSource(),h=c.createBiquadFilter();s.buffer=n;h.type='highpass';h.frequency.value=f;s.connect(h).connect(env(t,v,d));s.start(t);s.stop(t+d)};
    for(let i=0;i<160;i++){const t=c.currentTime+.1+i*.158;if(i%8==0||i%16==10)osc(t,50,.75,.55);if(i%8==4){noise(t,1200,.5,.18);osc(t,190,.3,.1)}
    noise(t,7000,.18,.05);if(i%4==2)[0,3,7].forEach(k=>osc(t,440*2**((k+[0,-4,3,-2][(i>>4)%4])/12),.07,.4,'triangle'))}}</script>`,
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
  args: ['--window-size=1200,900', '--disable-audio-output'], // вывод в никуда, но захват работает,
});

const files = () => (existsSync(join(out, 'yxo')) ? readdirSync(join(out, 'yxo')) : [])
  .filter((f) => /\.(wav|mp3)$/.test(f)).map((f) => join('yxo', f));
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
  // Копия без ключа получает чужой номер, и Chrome не пускает её к настоящему помощнику: иначе тест пишет в yxo.log
  const copy = join(out, 'extension');
  cpSync(process.env.YXO_EXTENSION ?? join(root, 'extension'), copy, { recursive: true });
  const { key, ...plainManifest } = JSON.parse(readFileSync(join(copy, 'manifest.json'), 'utf8'));
  writeFileSync(join(copy, 'manifest.json'), JSON.stringify(plainManifest));
  const extension = await browser.installExtension(copy);
  // Сразу после установки обработчик иконки ещё не зарегистрирован.
  const worker = await (await browser.waitForTarget((t) => t.type() === 'service_worker' && t.url().includes(extension.id))).worker();
  await worker.evaluate(() => new Promise((r) => { setTimeout(r, 300); }));

  let panel;
  const click = (sel) => panel.evaluate((x) => document.querySelector(x).click(), sel);
  const stored = () => panel.evaluate(async () => (await (await import('/lib/store.js')).listRecordings()).length);
  // Новая запись только открывает стартовый экран
  const fresh = async () => {
    if ((await panel.evaluate(() => document.body.dataset.view)) !== 'editor') return;
    await click('#again');
    await sleep(300);
    assert.equal(await panel.evaluate(() => document.body.dataset.view), 'live');
    assert.equal((await panel.$eval('#record', (e) => e.textContent)).trim(), 'Record', 'запись сама не началась');
  };
  // Сообщение, как будто оно пришло из другого окна
  const say = (message) => panel.evaluate((m) => new BroadcastChannel('yxo').postMessage(m), message);
  const ready = (view) => panel.waitForFunction((v) => document.body.dataset.view === v, {}, view);
  const recording = () => panel.waitForFunction(() => {
    const b = document.getElementById('record');
    return b.textContent === 'Stop' && !b.disabled;
  });
  const shot = async (name) => {
    await panel.bringToFront();
    await panel.screenshot({ path: join(out, `${name}.png`) });
  };
  const text = (sel) => panel.$eval(sel, (e) => e.textContent);
  const openedTitle = (title) => panel.waitForFunction((t) =>
    document.body.dataset.view === 'editor' && document.getElementById('title').value === t, {}, title);
  async function record(page, title, ms) {
    await page.bringToFront();
    await extension.triggerAction(page);
    await panel.waitForFunction((t) => document.getElementById('again').title.endsWith(t), {}, title);
    await (await page.$('#b')).click();
    await sleep(300);
    await fresh();
    await click('#record');
    await recording();
    await sleep(ms);
  }
  async function save() {
    const before = files();
    await click('#save');
    let file;
    for (let i = 0; i < 50 && !file; i++) {
      await sleep(100);
      file = files().find((f) => !before.includes(f));
    }
    assert.ok(file, `файл не скачался: ${await panel.$eval('#note', (e) => e.textContent)}`);
    assert.match(file, /^yxo[\\/]\d{4}-\d\d-\d\d \d\d-\d\d .+\.(wav|mp3)$/, 'папка и имя файла');
    await sleep(300);
    return file;
  }
  for (const path of ['/element', '/webaudio', '/iframe']) {
    const page = await browser.newPage();
    await page.goto(base + path);
    await page.bringToFront();

    const waiting = Boolean(panel); // дальше запись начнётся сама, как только нажмут иконку
    if (waiting) {
      await sleep(300);
      await fresh();
      await click('#record'); // на новой вкладке иконку ещё не нажимали
      await panel.waitForFunction(() => /запись начнётся/.test(document.getElementById('note').textContent));
    }
    await extension.triggerAction(page);
    if (!panel) {
      const target = await browser.waitForTarget((t) => t.url().endsWith('/panel.html'), { timeout: 10000 });
      panel = await target.asPage();
      panel.on('pageerror', (e) => console.log('ошибка панели:', e.message));
      panel.on('console', (m) => { if (['error', 'warn'].includes(m.type())) console.log('консоль панели:', m.text()); });
      await panel.setViewport({ width: 400, height: 860, deviceScaleFactor: 2 });
      // Настоящий помощник здесь не нужен: вместо него запись всего, что ему сказали
      await panel.evaluateOnNewDocument(() => {
        window.helper = { installed: localStorage.testHelper === '1', said: [], log: JSON.parse(sessionStorage.log ?? '[]') };
        addEventListener('pagehide', () => { sessionStorage.log = JSON.stringify(window.helper.log); });
        localStorage.updateCheck ??= JSON.stringify({ at: Date.now(), version: '0.0.1' }); // в GitHub не ходим
        chrome.runtime.reload = () => { window.helper.reloaded = true; };
        chrome.runtime.connectNative = () => {
          const event = () => ({ calls: [], addListener(f) { this.calls.push(f); } });
          const port = { onMessage: event(), onDisconnect: event(), postMessage: (m) => (m.type === 'log' ? window.helper.log.push(m.text) : window.helper.said.push(m)) };
          const { installed } = window.helper;
          window.helper.answer = (m) => port.onMessage.calls.forEach((f) => f(m));
          setTimeout(() => (installed ? port.onMessage : port.onDisconnect).calls.forEach((f) => f({ type: 'ready', canUpdate: true, log: true })));
          return port;
        };
      });
      await panel.reload();
      await sleep(1000);
      assert.equal(await panel.$eval('#ready-history', (e) => e.offsetWidth), 0, 'список пуст, кнопка скрыта');
      await shot('ready');
    }
    await panel.waitForFunction(() => document.getElementById('again').title.length > 'Новая запись: '.length);

    const frame = path === '/iframe' ? page.frames()[1] : page;
    await (await frame.$('#b')).click(); // настоящий клик: без жеста Chrome не даст играть
    if (!waiting) {
      await fresh();
      await click('#record');
    }
    await recording();
    await sleep(3000);
    await click('#record');
    await ready('editor');
    await sleep(200);
    const file = await save();
    const a = analyse(join(out, file));
    console.log(path, file, Object.fromEntries(Object.entries(a).map(([k, v]) => [k, +v.toFixed(4)])));
    assert.ok(a.seconds > 2.5 && a.seconds < 4.5, 'длительность');
    assert.ok(a.L440 > AMP * 0.9 && a.R660 > AMP * 0.9, 'каналы на месте');
    assert.ok(a.L660 < AMP * 0.02 && a.R440 < AMP * 0.02, 'каналы не смешаны');
    await page.close();
  }

  // Редактор на последней записи.
  const seconds = (id) => panel.$eval(id, (e) => {
    const [m, rest] = e.value.split(':');
    return m * 60 + +rest;
  });
  const type = (id, v) => panel.$eval(id, (e, x) => { e.value = x; e.dispatchEvent(new Event('change')); }, v);
  await panel.evaluate(() => document.getElementById('stage').dispatchEvent(new MouseEvent('dblclick', { bubbles: true })));
  await type('#start', '0,5');
  await type('#end', '0:01.750');
  let cut = analyse(join(out, await save()));
  assert.equal(cut.seconds, 1.25, 'вырезан ровно выделенный кусок');
  assert.equal(await text('#length'), '1.250 с');
  assert.ok(Math.abs(cut.L440 - AMP) < AMP * 0.05, 'громкость не тронута');
  await click('#normalize');
  cut = analyse(join(out, await save()));
  assert.ok(Math.abs(cut.L440 - 0.966) < 0.02, `нормализация: ${cut.L440}`);

  // MP3 раскодируем самим Chrome и сверяем длину и громкость
  await click('#format');
  const mp3 = await save();
  assert.match(mp3, /\.mp3$/);
  const decoded = await panel.evaluate(async (base64) => {
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    const b = await new OfflineAudioContext(2, 1, 48000).decodeAudioData(bytes.buffer);
    const peak = (ch) => b.getChannelData(ch).slice(20000, 40000).reduce((m, x) => Math.max(m, Math.abs(x)), 0);
    return { seconds: b.duration, left: peak(0), right: peak(1) };
  }, readFileSync(join(out, mp3)).toString('base64'));
  console.log('mp3', decoded, `${Math.round((readFileSync(join(out, mp3)).length * 8) / decoded.seconds / 1000)} кбит/с`);
  assert.ok(Math.abs(decoded.seconds - 1.25) < 0.1 && Math.abs(decoded.left - 0.966) < 0.05, 'MP3');
  await click('#format');

  const box = await (await panel.$('#stage')).boundingBox();
  const handleX = (edge) => panel.$eval(`[data-handle=${edge}] i`, (e) => {
    const r = e.getBoundingClientRect();
    return [r.x + r.width / 2, r.y + r.height / 2];
  });
  const drag = async ([x, y], dx) => {
    await panel.mouse.move(x, y);
    await panel.mouse.down();
    await panel.mouse.move(x + dx, y, { steps: 6 });
    const loupe = await panel.$eval('#loupe', (e) => !e.hidden);
    await panel.mouse.up();
    return loupe;
  };
  const total = await panel.evaluate(async () => (await (await import('/lib/store.js')).listRecordings())[0].seconds);
  const px = total / 0.84 / box.width; // по краям поля под ручки
  assert.ok(await drag(await handleX('end'), 60), 'лупа видна, пока тянешь');
  const moved = (await seconds('#end')) - 1.75;
  assert.ok(moved > 60 * px * 0.5 && moved < 60 * px + 0.02 && (await seconds('#start')) === 0.5, `быстро: почти вровень с мышью, ${moved / px} px`);
  const slowly = await seconds('#end');
  const [ex, ey] = await handleX('end');
  await panel.mouse.move(ex, ey);
  await panel.mouse.down();
  for (let i = 1; i <= 20; i++) {
    await panel.mouse.move(ex - i, ey);
    await sleep(60);
  }
  assert.equal(await panel.$eval('#stage', (e) => getComputedStyle(e).cursor), 'none');
  await panel.mouse.up();
  const fine = (slowly - (await seconds('#end'))) / px;
  console.log(`обрезка: быстро 60 px -> ${(moved / px).toFixed(1)}, медленно 20 px -> ${fine.toFixed(1)}`);
  assert.ok(fine > 1.5 && fine < 3, 'медленно: в 10 раз точнее');
  assert.ok(await drag(await handleX('start'), 10), 'лупа видна на второй ручке сразу после первой');
  assert.ok(await drag(await handleX('end'), -10), 'и обратно');
  await panel.keyboard.down('Shift');
  await drag([box.x + 200, box.y + 60], -100); // новое выделение справа налево
  await panel.keyboard.up('Shift');
  assert.ok(Math.abs((await seconds('#end')) - (await seconds('#start')) - 100 * px) < 0.02, 'новое выделение');
  const before = await seconds('#start');
  await panel.focus('[data-handle=start]');
  await panel.keyboard.press('ArrowRight');
  assert.ok(Math.abs((await seconds('#start')) - before - 0.001) < 0.0011, 'стрелка двигает на 1 мс');

  await click('#loop');
  await click('#play');
  await sleep(1600); // дольше выделения: луп обязан играть дальше
  assert.equal((await text('#play')).trim(), 'Stop', 'луп играет');
  await click('#loop');
  await panel.waitForFunction(() => document.getElementById('play').textContent.trim() === 'Play');
  await click('#normalize');
  console.log('редактор: ок');

  // Переименование попадает в имя файла и в список
  await type('#title', 'Мой #1 луп');
  assert.match(await save(), /Мой #1 луп/); // # бывает и в тональности
  await click('#history-open');
  await panel.waitForFunction(() => document.querySelectorAll('#history li').length === 3);
  assert.match(await text('#history li .name'), /^\d{4}-\d\d-\d\d \d\d-\d\d .*Мой #1 луп$/);
  await panel.evaluate(() => document.querySelectorAll('#history .open')[1].click());
  await openedTitle('Web Audio');
  await click('#play');
  console.log('история и переименование: ок');

  // Данные, которые уходят в систему при перетаскивании
  const dragged = await panel.evaluate(() => {
    const data = new DataTransfer();
    document.getElementById('grab').dispatchEvent(new DragEvent('dragstart', { dataTransfer: data, bubbles: true }));
    return data.getData('DownloadURL');
  });
  assert.match(dragged, /^audio\/wav:\d{4}-\d\d-\d\d \d\d-\d\d ([A-G]#?(m|maj) )?Web Audio\.wav:blob:chrome-extension:/);

  // С помощником файл уходит ему целиком, а перетаскивание Chrome отменяется
  const passed = await panel.evaluate(async () => {
    window.helper.installed = true;
    const wave = document.getElementById('grab');
    wave.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    await new Promise((r) => { setTimeout(r, 50); });
    const event = new DragEvent('dragstart', { dataTransfer: new DataTransfer(), bubbles: true, cancelable: true });
    wave.dispatchEvent(event);
    const { said } = window.helper;
    while (said.at(-1)?.type !== 'drag') await new Promise((r) => { setTimeout(r, 20); });
    const bytes = said.filter((m) => m.type === 'data').map((m) => atob(m.data)).join('');
    const { wav } = await import('/editor.js');
    const same = bytes === Array.from(new Uint8Array(await wav().blob.arrayBuffer()), (b) => String.fromCharCode(b)).join('');
    wave.click(); // кнопку отпустили раньше, чем помощник подхватил
    return { first: said[0], cancelled: event.defaultPrevented, same, size: bytes.length, play: document.getElementById('play').textContent.trim() };
  });
  assert.ok(passed.first.type === 'file' && / Web Audio\.wav$/.test(passed.first.name) && passed.size > 1000);
  assert.ok(passed.cancelled && passed.same && passed.play === 'Play', 'передача помощнику');
  await panel.reload(); // дальше снова без помощника
  console.log('передача помощнику: ок');

  // Вид на настоящем материале
  const beat = await browser.newPage();
  await beat.goto(`${base}/beat`);
  await record(beat, 'волны', 5200);
  await shot('rec');
  await click('#record');
  await openedTitle('Бит для проверки волны');
  await panel.waitForFunction(() => document.getElementById('bpm').textContent === '95 BPM');
  // Обрезка и реверс возвращаются при повторном открытии
  await type('#start', '0:01.000');
  await type('#end', '0:02.000');
  const plain = readFileSync(join(out, await save()));
  await click('#reverse');
  const backName = await save();
  const back = readFileSync(join(out, backName));
  assert.match(backName, /reverse\.wav$/);
  const last = (plain.length - 44) / 6 - 1;
  for (const i of [5000, 20000, 30000]) assert.equal(back.readIntLE(44 + i * 6, 3), plain.readIntLE(44 + (last - i) * 6, 3), 'задом наперёд');
  await shot('reverse');
  await click('#history-open');
  await panel.waitForFunction(() => !document.getElementById('history').hidden);
  // Клик по сайту открывает страницу, а не запись. Клик мышью рядом, по названию, открывает запись
  const shown = await panel.$eval('#title', (e) => e.value);
  const source = browser.waitForTarget((t) => t.url() === `${base}/beat` && t !== beat.target(), { timeout: 5000 });
  await panel.click('#history li a');
  await (await (await source).page()).close();
  await beat.bringToFront();
  assert.equal(await panel.$eval('#title', (e) => e.value), shown);
  await panel.mouse.click(...await panel.$eval('#history li:nth-child(2) .name', (e) => { const r = e.getBoundingClientRect(); return [r.x + 20, r.y + 8]; }));
  await panel.waitForFunction(() => document.getElementById('title').value !== 'Бит для проверки волны');
  assert.equal(await panel.$eval('#reverse', (e) => e.getAttribute('aria-pressed')), 'false');
  await click('#history-open');
  await panel.waitForFunction(() => !document.getElementById('history').hidden);
  await click('#history .open');
  await openedTitle('Бит для проверки волны');
  assert.deepEqual([await seconds('#start'), await seconds('#end')], [1, 2], 'обрезка на месте');
  assert.equal(await panel.$eval('#reverse', (e) => e.getAttribute('aria-pressed')), 'true');
  await click('#play');
  await click('#reverse');
  await panel.evaluate(() => document.getElementById('stage').dispatchEvent(new MouseEvent('dblclick', { bubbles: true })));
  await click('#trim');
  await panel.waitForFunction(() => document.getElementById('bpm').textContent === '95 BPM');
  console.log('обрезка и реверс запоминаются: ок');

  // Ссылка на страницу, откуда записан звук
  const opened = browser.waitForTarget((t) => t.url() === `${base}/beat` && t !== beat.target(), { timeout: 5000 });
  await click('#origin');
  await (await (await opened).page()).close();
  await beat.bringToFront();
  const [command] = await worker.evaluate(() => chrome.commands.getAll());
  assert.equal(command.shortcut, 'Alt+T');
  console.log('ссылка и горячая клавиша: ок');

  const manifest = await worker.evaluate(() => chrome.runtime.getManifest());
  // «О расширении»: ссылки и обновление. Ответ GitHub подменён, сеть не нужна
  const about = async (version, installed) => {
    await panel.evaluate((v, i) => {
      localStorage.updateCheck = JSON.stringify({ at: Date.now(), version: v });
      localStorage.testHelper = i ? '1' : '';
    }, version, installed);
    await panel.reload();
  };
  await about('99.0.0', false);
  await panel.waitForSelector('#info.news');
  await click('#info');
  assert.deepEqual(await panel.$$eval('#about a', (all) => all.map((a) => a.href)), ['https://github.com/dimalebedeff/yxo', 'https://t.me/dimalebedeff']);
  assert.equal(await text('#update'), 'Обновить до 99.0.0');
  await about('99.0.0', true);
  await panel.waitForSelector('#info.news');
  await sleep(200);
  await click('#info');
  assert.equal(await text('#update'), 'Обновить до 99.0.0');
  await shot('about');
  await click('#update');
  const asked = await panel.evaluate(() => window.helper.said.at(-1));
  assert.deepEqual(asked, { type: 'update', version: '99.0.0', current: manifest.version });
  await panel.evaluate(() => window.helper.answer({ type: 'error', text: 'Не скачалось' }));
  await panel.waitForFunction(() => document.getElementById('update-state').textContent === 'Не скачалось');
  await click('#update');
  // Пока качалось обновление, началась запись: перезапуск ждёт её конца
  await say({ type: 'state', status: 'recording', title: 'Запись' });
  await panel.evaluate(() => window.helper.answer({ type: 'updated' }));
  await sleep(2500);
  assert.equal(await text('#update-state'), 'Готово. Включится после записи');
  assert.equal(await panel.evaluate(() => window.helper.reloaded), undefined, 'запись не оборвана');
  await say({ type: 'state', status: 'idle' });
  await panel.waitForFunction(() => window.helper.reloaded);
  // Журнал панель сама передаёт помощнику
  const journal = await panel.evaluate(() => window.helper.log.join('\n'));
  for (const part of ['[background] установка', '[panel] панель открыта', '[offscreen] запись', '[offscreen] стоп', 'вкладка разрешена 127.0.0.1']) {
    assert.ok(journal.includes(part), `в логе нет «${part}»`);
  }
  assert.ok(!/Бит для проверки|\/beat/.test(journal), 'названий и адресов в логе нет');
  await about('0.0.1', false);
  await panel.waitForFunction(() => document.getElementById('update-state').textContent === 'Последняя версия');
  assert.equal(await panel.$eval('#info', (e) => e.classList.contains('news')), false);
  await click('#ready-history');
  await panel.waitForFunction(() => !document.getElementById('history').hidden);
  await click('#history .open');
  await openedTitle('Бит для проверки волны');
  console.log('о расширении: ок');


  console.log('темп и тональность:', await text('#bpm'), await text('#key'));
  await sleep(500);
  await shot('edit');

  // Темп и тональность стоят в начале имени, даже если сохранить до конца расчёта
  await click('#trim');
  const inName = (await save()).slice(4, -4).replace(/ \(\d+\)$/, '');
  const short = (await text('#key')).replace(' minor', 'm').replace(' major', 'maj');
  assert.ok(inName.endsWith(` 95bpm ${short} Бит для проверки волны`), inName);
  const inList = async () => {
    await click('#history-open');
    await panel.waitForFunction(() => !document.getElementById('history').hidden);
    const name = await text('#history li .name');
    await panel.keyboard.press('Escape');
    return name;
  };
  assert.equal(await inList(), inName, 'в списке то же имя, что у файла');
  await click('#bpm');
  assert.ok((await save()).includes(' 190bpm '), 'темп сменили кликом');
  await click('#trim');
  assert.ok((await save()).includes(' 190bpm '), 'поправка темпа переживает обрезку');
  assert.match(await inList(), / 190bpm /);
  await click('#bpm');

  // Настоящая мышь: захват волны начинает перетаскивание, выделение при этом не меняется
  const cdp = await panel.createCDPSession();
  await cdp.send('Input.setInterceptDrags', { enabled: true });
  const caught = new Promise((resolve) => { cdp.once('Input.dragIntercepted', resolve); });
  const [from, to] = [await seconds('#start'), await seconds('#end')];
  const grab = await (await panel.$('#grab')).boundingBox();
  // Перехват видит только мышь из своей же сессии
  const mouse = (type, dx, buttons) => cdp.send('Input.dispatchMouseEvent',
    { type, x: grab.x + dx, y: grab.y + 100, button: 'left', buttons, clickCount: 1 });
  await mouse('mousePressed', 120, 1);
  mouse('mouseMoved', 130, 1).catch(() => {});
  mouse('mouseMoved', 160, 1).catch(() => {});
  const { data } = await Promise.race([caught, sleep(3000).then(() => { throw new Error('перетаскивание не началось'); })]);
  assert.equal(data.dragOperationsMask, 1, 'копирование');
  await cdp.send('Input.dispatchDragEvent', { type: 'dragCancel', x: 0, y: 0, data });
  await mouse('mouseReleased', 160, 0);
  await cdp.send('Input.setInterceptDrags', { enabled: false });
  assert.deepEqual([await seconds('#start'), await seconds('#end')], [from, to]);
  await panel.mouse.click(grab.x + 120, grab.y + 100);
  assert.equal((await text('#play')).trim(), 'Stop', 'клик по волне играет');
  await click('#play');
  console.log('захват волны: ок');
  await click('#loop');
  await click('#normalize');
  await sleep(300);
  await shot('edit-loop');
  await click('#history-open');
  await sleep(300);
  await shot('history');
  await panel.keyboard.press('Escape');
  await panel.setViewport({ width: 320, height: 640, deviceScaleFactor: 2 });
  await sleep(400);
  await shot('edit-320');
  await panel.setViewport({ width: 480, height: 900, deviceScaleFactor: 2 });
  await click('#loop');
  await click('#normalize');
  await sleep(400);
  const [hx, hy] = await handleX('start');
  await panel.mouse.move(hx, hy);
  await panel.mouse.down();
  await panel.mouse.move(hx + 40, hy, { steps: 4 });
  await sleep(200);
  await shot('edit-480-loupe');
  await panel.mouse.up();
  await panel.setViewport({ width: 400, height: 860, deviceScaleFactor: 2 });
  await beat.close();

  // Громкий источник: запись не должна срезать пики, файл не должен перегружаться.
  const loud = await browser.newPage();
  await loud.goto(`${base}/loud`);
  await record(loud, 'Громко', 1500);
  await click('#record');
  await openedTitle('Громко');
  const peak = await panel.evaluate(async () => {
    const { listRecordings, loadAudio } = await import('/lib/store.js');
    const { channels: [data] } = await loadAudio((await listRecordings())[0]);
    return data.reduce((m, x) => Math.max(m, Math.abs(x)), 0);
  });
  console.log('пик громкого источника в записи:', peak);
  await loud.close();

  // Вкладку закрыли во время записи: записанное должно сохраниться.
  const page = await browser.newPage();
  await page.goto(`${base}/silent`);
  await page.bringToFront();
  await extension.triggerAction(page);
  await panel.waitForFunction(() => document.getElementById('again').title.endsWith('Тишина'));
  await fresh();
  await click('#record');
  await panel.waitForFunction(() => /Сейчас тишина/.test(document.getElementById('note').textContent), { timeout: 8000 });
  const had = await stored();
  await page.close();
  await panel.waitForFunction(() => /полная тишина/.test(document.getElementById('note').textContent));
  assert.equal(await stored(), had, 'тишина не сохранилась');
  assert.equal(await panel.evaluate(() => document.body.dataset.view), 'live');
  console.log('тишина: ок');

  // Вкладку со звуком закрыли во время записи: записанное сохранилось
  const closing = await browser.newPage();
  await closing.goto(`${base}/webaudio`);
  await record(closing, 'Web Audio', 1500);
  await closing.close();
  await openedTitle('Web Audio');
  console.log('закрытие вкладки: ок');

  // Обрыв посреди записи: убиваем документ записи и открываем панель заново.
  const crash = await browser.newPage();
  await crash.goto(`${base}/webaudio`);
  await record(crash, 'Web Audio', 3500);
  await panel.evaluate(() => chrome.offscreen.closeDocument());
  await panel.reload();
  await panel.waitForFunction(() => /оборвалась/.test(document.getElementById('note').textContent));
  const rescued = await panel.evaluate(async () => {
    const { listRecordings, loadAudio } = await import('/lib/store.js');
    const [r] = await listRecordings();
    const { channels } = await loadAudio(r);
    return { title: r.title, seconds: r.seconds, loaded: channels[0].length / r.sampleRate };
  });
  console.log('после обрыва спасено:', rescued);
  assert.ok(rescued.title === 'Web Audio' && rescued.seconds >= 2 && rescued.loaded === rescued.seconds);

  // Быстрые действия не путают записи
  const order = await panel.evaluate(async () => {
    const store = await import('/lib/store.js');
    const { createAnalyser } = await import('/lib/spectrum.js');
    const seed = async (title, seconds) => {
      const id = await store.createRecording({ title, createdAt: Date.now(), sampleRate: 48000 });
      const pcm = Float32Array.from({ length: 96000 }, (_, i) => 0.3 * Math.sin((i >> 1) / 20) * (1 - (i % 48000) / 48000));
      const side = Float32Array.from({ length: 48000 }, (_, i) => pcm[i * 2]);
      for (let i = 0; i < seconds; i++) await store.addChunk(id, i, { pcm, spectrum: createAnalyser(48000)(side, side) });
      await store.finishRecording(id, seconds);
      return id;
    };
    return [await seed('длинная', 240), await seed('короткая', 12)];
  });
  await panel.evaluate(() => {
    window.measured = 0;
    const { postMessage } = Worker.prototype;
    Worker.prototype.postMessage = function count(message, ...rest) {
      if (message.mono) window.measured++;
      return postMessage.call(this, message, ...rest);
    };
  });
  const openBoth = (first, second) => panel.evaluate(async (a, b) => {
    const find = (t) => [...document.querySelectorAll('#history li')].find((li) => li.querySelector('.name').textContent.includes(t)).querySelector('.open');
    document.getElementById('history-open').click();
    while (document.getElementById('history').hidden) await new Promise((r) => { setTimeout(r, 20); });
    const next = b && find(b);
    find(a).click();
    if (next) next.click();
  }, first, second);
  await panel.evaluate(() => { document.getElementById('history').hidden = true; });
  await openBoth('длинная', 'короткая');
  await openedTitle('короткая');
  await sleep(2500);
  assert.equal(await panel.$eval('#title', (e) => e.value), 'короткая', 'длинная не заменила короткую');
  assert.equal(await panel.evaluate(() => window.measured), 1, 'темп посчитан один раз');
  const isMeasured = (id) => panel.waitForFunction(async (i) => (await (await import('/lib/store.js')).listRecordings()).find((r) => r.id === i).measured, {}, id);
  await isMeasured(order[1]);

  // Normalize, Reverse и повторное открытие темп не пересчитывают, новая обрезка пересчитывает
  await click('#normalize');
  await click('#normalize');
  await click('#reverse');
  await click('#reverse');
  await openBoth('короткая');
  await sleep(1000);
  assert.equal(await panel.evaluate(() => window.measured), 1, 'лишних расчётов нет');
  await type('#end', '0:08.000');
  const savedName = await Promise.all([save(), openBoth('длинная')]).then(([name]) => name);
  await openedTitle('длинная');
  assert.match(savedName, /короткая\.wav$/, 'сохранилась та запись, на которой нажали');
  assert.ok(Math.abs(analyse(join(out, savedName)).seconds - 8) < 0.1, 'и с её обрезкой');
  // Расчёт прервали, открыв другую запись. При следующем открытии он повторится
  await openBoth('короткая');
  await openedTitle('короткая');
  await isMeasured(order[1]);

  // Второе перетаскивание отменяет первое
  await openBoth('длинная');
  await openedTitle('длинная');
  const parts = await panel.evaluate(async () => {
    window.helper.installed = true;
    const wave = document.getElementById('grab');
    const pull = () => wave.dispatchEvent(new DragEvent('dragstart', { dataTransfer: new DataTransfer(), bubbles: true, cancelable: true }));
    const { said } = window.helper;
    const pause = (ms) => new Promise((r) => { setTimeout(r, ms); });
    wave.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    await pause(50);
    pull();
    while (!said.some((m) => m.type === 'data')) await pause(1);
    wave.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    pull();
    while (said.at(-1)?.type !== 'drag') await pause(20);
    await pause(300);
    const { wav } = await import('/editor.js');
    const second = said.slice(said.findLastIndex((m) => m.type === 'file'));
    const size = second.filter((m) => m.type === 'data').reduce((n, m) => n + atob(m.data).length, 0);
    return { files: said.filter((m) => m.type === 'file').length, drags: said.filter((m) => m.type === 'drag').length, same: size === wav().blob.size };
  });
  assert.deepEqual(parts, { files: 2, drags: 1, same: true }, 'второе перетаскивание целое');

  // Запись начали в другом окне: звук редактора замолкает, запись из памяти уходит
  await click('#loop');
  await panel.evaluate(() => { if (document.getElementById('play').textContent.trim() === 'Play') document.getElementById('play').click(); });
  await say({ type: 'state', status: 'recording', title: 'Из другого окна' });
  await panel.waitForFunction(() => document.getElementById('play').textContent.trim() === 'Play');
  assert.equal(await panel.evaluate(async () => (await import('/editor.js')).current()), undefined);
  await say({ type: 'state', status: 'idle' });
  await say({ type: 'limit' });
  await panel.waitForFunction(() => /30 минут/.test(document.getElementById('note').textContent));
  await click('#loop');

  // Частоту, которой нет в MP3, переводим в 48 кГц
  const high = await panel.evaluate(async () => {
    const { toMp3 } = await import('/lib/export.js');
    const tone96 = () => Float32Array.from({ length: 96000 }, (_, i) => 0.5 * Math.sin(i / 30));
    const blob = await toMp3([tone96(), tone96()], 96000);
    return (await new OfflineAudioContext(2, 1, 48000).decodeAudioData(await blob.arrayBuffer())).duration;
  });
  assert.ok(Math.abs(high - 1) < 0.1, `MP3 из 96 кГц: ${high}`);
  await panel.evaluate(async (ids) => {
    const store = await import('/lib/store.js');
    for (const id of ids) await store.removeRecording(id);
  }, order);
  console.log('быстрые действия: ок');

  // Хранится не больше десяти записей, вместе со звуком
  const kept = await panel.evaluate(async () => {
    const store = await import('/lib/store.js');
    const pin = (await store.listRecordings())[0].id;
    await store.updateRecording(pin, { pinned: true });
    for (let i = 0; i < 12; i++) {
      const id = await store.createRecording({ title: `t${i}`, createdAt: Date.now(), sampleRate: 48000 });
      await store.addChunk(id, 0, { pcm: new Float32Array(96000), spectrum: new Float32Array(9000) });
      await store.finishRecording(id, 1);
    }
    const db = await new Promise((r) => { const q = indexedDB.open('yxo'); q.onsuccess = () => r(q.result); });
    const chunks = await new Promise((r) => { const q = db.transaction('chunks').objectStore('chunks').count(); q.onsuccess = () => r(q.result); });
    const list = await store.listRecordings();
    const pinned = list.find((r) => r.id === pin);
    const own = await new Promise((r) => { const q = db.transaction('chunks').objectStore('chunks').count(IDBKeyRange.bound([pin, 0], [pin, Infinity])); q.onsuccess = () => r(q.result); });
    await store.removeRecording(pin);
    return { count: list.length, first: list[0].title, pinned: pinned?.pinned, chunks: chunks - own };
  });
  assert.deepEqual(kept, { count: 11, first: 't11', pinned: true, chunks: 10 });
  console.log('десять последних и закреплённая: ок');

  // Удаление в один клик. Открытая запись закрывается вместе с удалением
  const rows = () => panel.$$eval('#history .name', (all) => all.map((e) => e.textContent));
  await panel.reload();
  await sleep(500);
  await click('#ready-history');
  await panel.waitForFunction(() => document.querySelectorAll('#history li').length === 10);
  await click('#history .delete');
  await panel.waitForFunction(() => document.querySelectorAll('#history li').length === 9);
  assert.match((await rows())[0], / t10$/);
  await click('#history .open');
  await openedTitle('t10');
  await click('#history-open');
  await panel.waitForFunction(() => !document.getElementById('history').hidden);
  await click('#history .delete');
  await ready('live');
  const orphans = await panel.evaluate(async () => {
    const db = await new Promise((r) => { const q = indexedDB.open('yxo'); q.onsuccess = () => r(q.result); });
    return new Promise((r) => { const q = db.transaction('chunks').objectStore('chunks').count(); q.onsuccess = () => r(q.result); });
  });
  assert.equal(orphans, 8, 'звук удалён вместе с записью');
  console.log('удаление записей: ок');

  // Иконка закрывает панель на уже разрешённой вкладке и открывает снова, а на новой вкладке только разрешает запись
  const isPanel = (t) => t.url().endsWith('/panel.html');
  const other = await browser.newPage();
  await other.goto(`${base}/silent`);
  await other.bringToFront();
  await extension.triggerAction(other);
  await panel.waitForFunction(() => document.getElementById('again').title.endsWith('Тишина'));
  await sleep(500);
  assert.ok(browser.targets().some(isPanel), 'новая вкладка: панель осталась');
  await extension.triggerAction(other);
  for (let i = 0; i < 30 && browser.targets().some(isPanel); i++) await sleep(100);
  assert.ok(!browser.targets().some(isPanel), 'повторный клик закрыл панель');
  await extension.triggerAction(other);
  await browser.waitForTarget(isPanel, { timeout: 5000 });
  await sleep(1000);
  assert.ok(browser.targets().some(isPanel), 'и открыл снова');
  console.log('иконка открывает и закрывает: ок');
} finally {
  await browser.close();
  server.close();
}
