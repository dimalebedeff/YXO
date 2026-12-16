import { latestRecording } from './lib/store.js';
import { clock, fileName } from './lib/names.js';

const $ = (id) => document.getElementById(id);
const events = new BroadcastChannel('yxo');
const audio = $('audio');
const ctx = $('scope').getContext('2d');

const NEED_CLICK = 'Нажми иконку yxo на панели Chrome, чтобы разрешить запись этой вкладки.';
const SILENCE_SECONDS = 3;

let state = { status: 'idle' };
let tab = null;
let peaks = [];
let heardAt = 0;
let last = null;

// --- Вкладка и запись ---

async function refreshTab() {
  [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  render();
}

// Адрес вкладки виден расширению, только если на ней нажали иконку. Заодно это признак, что запись разрешена.
const granted = () => Boolean(tab?.url);

function render() {
  const recording = state.status === 'recording';
  $('source-label').textContent = recording ? 'Идёт запись' : 'Вкладка';
  $('source').textContent = recording ? state.title : granted() ? tab.title : NEED_CLICK;
  $('record').textContent = recording ? 'Стоп' : state.status === 'stopping' ? 'Сохраняю' : 'Старт';
  $('record').classList.toggle('on', recording);
  $('record').disabled = state.status === 'starting' || state.status === 'stopping';
}

function setState(next) {
  state = next;
  render();
}

const note = (text = '') => { $('note').textContent = text; };

async function send(type, data) {
  const answer = await chrome.runtime.sendMessage({ target: 'offscreen', type, ...data });
  if (!answer.ok) throw new Error(answer.error);
  return answer;
}

const hasRecorder = async () =>
  (await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] })).length > 0;

function explain(error) {
  const text = error.message;
  if (/has not been invoked|activeTab/i.test(text)) return NEED_CLICK;
  if (/cannot be captured|chrome pages/i.test(text)) return 'Эту страницу Chrome записывать не разрешает.';
  if (/active stream/i.test(text)) return 'Звук этой вкладки уже захватывает другое расширение.';
  return `Не получилось начать запись: ${text}`;
}

async function start() {
  note();
  audio.pause();
  const target = tab;
  setState({ status: 'starting' });
  try {
    if (!(await hasRecorder())) {
      await chrome.offscreen.createDocument({
        url: 'offscreen.html',
        reasons: ['USER_MEDIA'],
        justification: 'Запись звука вкладки',
      });
    }
    // Идентификатор живёт несколько секунд, поэтому берём его последним.
    const streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: target.id });
    peaks = [];
    heardAt = 0;
    await send('start', { streamId, title: target.title });
  } catch (error) {
    setState({ status: 'idle' });
    note(explain(error));
  }
}

$('record').addEventListener('click', () => {
  if (state.status === 'recording') send('stop').catch((error) => note(error.message));
  else start();
});

events.onmessage = ({ data }) => {
  if (data.type === 'tab-granted') {
    note();
    refreshTab();
  } else if (data.type === 'state') {
    setState(data);
    if (data.status !== 'recording') note();
  } else if (data.type === 'level') {
    onLevel(data);
  } else if (data.type === 'saved') {
    showLast();
  } else if (data.type === 'error') {
    note(data.text);
  }
};

chrome.tabs.onActivated.addListener(refreshTab);
chrome.tabs.onUpdated.addListener((id) => { if (id === tab?.id) refreshTab(); });

// --- Уровень ---

function onLevel({ peak, seconds }) {
  $('clock').textContent = clock(seconds);
  if (peak > 0.0005) heardAt = seconds;
  note(seconds - heardAt > SILENCE_SECONDS ? 'Сейчас тишина. Проверь, что на вкладке играет звук.' : '');
  peaks.push(peak);
  drawScope();
}

function drawScope() {
  const { canvas } = ctx;
  const scale = devicePixelRatio;
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  canvas.width = width * scale;
  canvas.height = height * scale;
  ctx.scale(scale, scale);
  ctx.fillStyle = '#ffa726';
  const step = 4;
  peaks = peaks.slice(-Math.floor(width / step));
  peaks.forEach((peak, i) => {
    const bar = Math.max(2, Math.min(1, peak) * (height - 12));
    ctx.fillRect(width - (peaks.length - i) * step, (height - bar) / 2, 2, bar);
  });
}
new ResizeObserver(drawScope).observe($('scope'));

// --- Последняя запись ---

async function showLast() {
  const recording = await latestRecording();
  if (!recording) return;
  if (last) URL.revokeObjectURL(last.url);
  last = { ...recording, url: URL.createObjectURL(recording.blob) };
  audio.src = last.url;
  $('last').hidden = false;
  $('last-title').textContent = last.title;
  $('last-time').textContent = clock(last.seconds);
  $('seek').value = 0;
}

$('play').addEventListener('click', () => (audio.paused ? audio.play() : audio.pause()));
audio.addEventListener('play', () => { $('play').textContent = 'Пауза'; });
audio.addEventListener('pause', () => { $('play').textContent = 'Слушать'; });
audio.addEventListener('timeupdate', () => { $('seek').value = audio.currentTime / last.seconds; });
$('seek').addEventListener('input', () => { audio.currentTime = $('seek').value * last.seconds; });

$('save').addEventListener('click', async () => {
  try {
    const name = fileName(last.title, new Date(last.createdAt), 'wav');
    await chrome.downloads.download({ url: last.url, filename: `yxo/${name}`, conflictAction: 'uniquify' });
    note('Файл сохраняется в папку yxo внутри Загрузок.');
  } catch (error) {
    note(`Не удалось сохранить файл: ${error.message}`);
  }
});

// --- Запуск ---

await refreshTab();
await showLast();
if (await hasRecorder()) setState(await send('state'));
