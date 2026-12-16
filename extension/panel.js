// Панель: состояние записи, переключение экранов, список записей, сохранение.
import * as about from './about.js';
import * as helper from './drag.js';
import * as editor from './editor.js';
import * as live from './live.js';
import { refract } from './lib/glass.js';
import { log, site } from './lib/log.js';
import { clock, label, songTitle } from './lib/names.js';
import { listRecordings, recoverRecordings, removeRecording, updateRecording } from './lib/store.js';

const $ = (id) => document.getElementById(id);
const events = new BroadcastChannel('yxo');

// Захват вкладки Chrome разрешает, только когда на ней нажали иконку или клавишу. Разрешение на все сайты не помогает,
// а переход на другой сайт его снимает. Поэтому Record ждёт нажатия и начинает запись сам.
const [{ shortcut }] = await chrome.commands.getAll();
const PRESS = shortcut ? `${shortcut} или иконку YXO` : 'иконку YXO сверху';
const NEED_CLICK = `Нажми ${PRESS}: Chrome разрешает запись каждой вкладки отдельно`;
const WAITING = `Нажми ${PRESS}, и запись начнётся`;
const SILENCE = 'Сейчас тишина. Проверь, что на вкладке играет звук.';
const SILENT = 'Записалась полная тишина, сохранять нечего. Возможно, сайт запрещает запись.';
const SILENCE_SECONDS = 3;

let state = { status: 'idle' };
let tab = null;
let grantedAt = 0; // когда увидели, что вкладку разрешили записывать
let wanted = false; // Record нажали раньше, чем разрешили вкладку
let heardAt = 0;
let editing = false; // в редакторе открыта запись
let opening = false; // запись загружается

// --- Экраны ---

// Адрес вкладки виден расширению, только если на ней нажали иконку. Заодно это признак, что запись разрешена.
const granted = () => Boolean(tab?.url);

async function refreshTab() {
  const before = granted() ? tab.id : null;
  [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (granted() && tab.id !== before) {
    grantedAt = Date.now();
    log('вкладка разрешена', site(tab.url));
  }
  render();
}

function render() {
  const { status } = state;
  const busy = status !== 'idle' || opening;
  const recording = status === 'starting' || status === 'recording';
  document.body.dataset.view = editing && status === 'idle' ? 'editor' : 'live';
  $('live').dataset.recording = busy;
  $('source').textContent = busy ? songTitle(state.title) : granted() ? songTitle(tab.title) : NEED_CLICK;
  const button = $('record');
  button.querySelector('span').textContent = recording ? 'Stop' : busy ? 'Сохраняю' : 'Record';
  button.querySelector('svg').toggleAttribute('hidden', !recording);
  button.disabled = busy && status !== 'recording';
  $('again').title = granted() ? `Новая запись: ${songTitle(tab.title)}` : 'Новая запись';
}

function setState(next) {
  state = next;
  render();
}

let noteTimer;
function note(text = '', stay = false) {
  clearTimeout(noteTimer);
  if ($('note').textContent !== text) {
    $('note').textContent = text;
    if (text) log('сообщение', text);
  }
  if (text && !stay) noteTimer = setTimeout(note, 4000);
}

function closeEditor() {
  editor.stop();
  editing = false;
  note();
  render();
}

// --- Запись ---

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
  if (state.status !== 'idle') return;
  wanted = !granted();
  if (wanted) return note(WAITING, true);
  note();
  editor.stop();
  const target = tab;
  live.reset();
  heardAt = 0;
  $('clock').textContent = clock(0);
  setState({ status: 'starting', title: target.title });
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
    await send('start', { streamId, title: target.title, url: /^https?:/.test(target.url) ? target.url : undefined });
  } catch (error) {
    setState({ status: 'idle' });
    note(explain(error));
  }
}

$('record').addEventListener('click', () => {
  if (state.status === 'recording') send('stop').catch((error) => note(error.message));
  else start();
});
$('again').addEventListener('click', () => { // сама запись начинается только по Record
  closeEditor();
  $('record').focus({ focusVisible: false });
});

function onAudio(message) {
  if (state.status !== 'recording') return;
  live.push(message);
  const seconds = message.at / message.rate;
  $('clock').textContent = clock(seconds);
  if (live.peakOf(message.spectrum) > 0.0005) heardAt = seconds;
  if (seconds - heardAt > SILENCE_SECONDS) note(SILENCE, true);
  else if ($('note').textContent === SILENCE) note();
}

/** Клик по иконке разрешает запись вкладки. Если разрешать нечего, он закрывает панель. Запись при этом продолжается. */
async function onIcon(tabId) {
  // Только что полученное разрешение могло прийти от этого же клика
  if (tab?.id === tabId && granted() && Date.now() - grantedAt > 300) return window.close();
  await refreshTab();
  if (tab?.id !== tabId) return; // клик был в другом окне
  if (!granted()) return window.close(); // служебная страница Chrome: разрешить её нельзя
  note();
  if (wanted) start();
}

events.onmessage = ({ data }) => {
  if (data.type === 'icon') {
    onIcon(data.tabId);
  } else if (data.type === 'state') {
    if (data.status === 'recording') editing = false;
    if (data.status === 'stopping') note();
    if (data.status === 'idle') live.reset();
    setState(data);
  } else if (data.type === 'audio') {
    onAudio(data);
  } else if (data.type === 'saved') {
    openSaved(data.id);
  } else if (data.type === 'silent') {
    note(SILENT);
  } else if (data.type === 'error') {
    note(data.text);
  }
};

chrome.tabs.onActivated.addListener(() => {
  if (wanted) note();
  wanted = false;
  refreshTab();
});
chrome.tabs.onUpdated.addListener((id) => { if (id === tab?.id) refreshTab(); });

// --- Список записей ---

async function openRecording(recording) {
  opening = true;
  wanted = false;
  render();
  try {
    await editor.load(recording);
    editing = true;
    return true;
  } catch (error) {
    note(`Не удалось открыть запись: ${error.message}`);
    return false;
  } finally {
    opening = false;
    render();
  }
}

async function openSaved(id) {
  opening = true; // сразу, чтобы между записью и редактором не мелькал Record
  const recordings = await listRecordings();
  $('ready-history').parentElement.classList.remove('empty');
  await openRecording(recordings.find((recording) => recording.id === id));
}

/** Закреплённую запись не вытеснят новые. */
function pinButton(recording) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'pin';
  button.innerHTML = '<svg aria-hidden="true"><use href="#i-pin"/></svg>';
  button.setAttribute('aria-label', `Закрепить запись ${label(recording)}`);
  const show = () => {
    button.setAttribute('aria-pressed', Boolean(recording.pinned));
    button.title = recording.pinned ? 'Закреплена: новые записи её не вытеснят' : 'Закрепить, чтобы новые записи её не вытеснили';
  };
  show();
  button.addEventListener('click', async (event) => {
    event.stopPropagation();
    recording.pinned = !recording.pinned;
    show();
    await updateRecording(recording.id, { pinned: recording.pinned });
  });
  return button;
}

/** Удаление в два клика: вернуть запись нельзя. Увёл мышь или фокус, и кнопка снова обычная. */
function deleteButton(recording) {
  const button = document.createElement('button');
  const reset = () => {
    button.classList.remove('sure');
    button.innerHTML = '<svg aria-hidden="true"><use href="#i-delete"/></svg>';
    button.setAttribute('aria-label', `Удалить запись ${label(recording)}`);
  };
  button.type = 'button';
  button.className = 'delete';
  button.title = 'Удалить';
  reset();
  button.addEventListener('pointerleave', reset);
  button.addEventListener('blur', reset);
  button.addEventListener('click', async (event) => {
    event.stopPropagation();
    if (!button.classList.contains('sure')) {
      button.classList.add('sure');
      button.textContent = 'Удалить?';
      button.removeAttribute('aria-label');
      return;
    }
    button.disabled = true;
    await removeRecording(recording.id);
    if (editing && recording.id === editor.current()?.id) {
      closeEditor();
    }
    const left = (await listRecordings()).length;
    $('ready-history').parentElement.classList.toggle('empty', !left);
    if (left) showHistory();
    else hideHistory();
  });
  return button;
}

async function showHistory() {
  const recordings = await listRecordings();
  $('history').querySelector('ul').replaceChildren(...recordings.map((recording) => {
    const row = document.createElement('li');
    // Ссылка не может лежать внутри кнопки, поэтому кнопка занимает всю строку, а текст и ссылка стоят поверх неё
    const entry = document.createElement('div');
    entry.className = 'entry';
    entry.innerHTML = '<button type="button" class="open"></button><svg aria-hidden="true"><use href="#i-play"/></svg>'
      + '<div class="text"><span class="name"></span><span class="meta"></span></div>';
    const button = entry.querySelector('.open');
    entry.querySelector('.name').textContent = label(recording);
    entry.querySelector('.meta').textContent = clock(recording.seconds);
    if (recording.url) {
      const link = document.createElement('a');
      Object.assign(link, { href: recording.url, target: '_blank', rel: 'noreferrer', title: 'Открыть страницу, откуда записан звук' });
      link.textContent = site(recording.url).replace(/^www\./, '');
      entry.querySelector('.meta').append(' · ', link);
    }
    button.setAttribute('aria-label', `Открыть запись ${label(recording)}`);
    button.setAttribute('aria-current', editing && recording.id === editor.current()?.id);
    button.addEventListener('click', async () => {
      hideHistory();
      if (await openRecording(recording)) editor.play();
    });
    row.append(entry, pinButton(recording), deleteButton(recording));
    return row;
  }));
  $('history').hidden = false;
  $('history-open').setAttribute('aria-expanded', true);
  $('history').querySelector('button')?.focus({ focusVisible: false });
}

function hideHistory() {
  $('history').hidden = true;
  $('history-open').setAttribute('aria-expanded', false);
}

for (const id of ['history-open', 'ready-history']) {
  $(id).addEventListener('click', (event) => {
    event.stopPropagation();
    showHistory();
  });
}
document.addEventListener('click', (event) => { if (!event.target.closest('#history')) hideHistory(); });

// --- Редактор: название, сохранение, перетаскивание ---

$('title').addEventListener('change', async () => {
  const recording = editor.current();
  const title = $('title').value.trim() || recording.title;
  $('title').value = title;
  await editor.rename(title);
});
$('title').addEventListener('keydown', (event) => { if (event.key === 'Enter') $('title').blur(); });

$('origin').addEventListener('click', () => chrome.tabs.create({ url: editor.current().url }));

$('trim').addEventListener('click', () => {
  const seconds = editor.trim();
  note(seconds > 0.002 ? `Срезано ${seconds.toFixed(3)} с` : 'Тишины по краям нет');
});

$('save').addEventListener('click', async () => {
  const button = $('save');
  button.disabled = true;
  try {
    const { url, name } = await editor.prepare();
    await chrome.downloads.download({ url, filename: `YXO/${name}`, conflictAction: 'uniquify' });
    note('Файл сохраняется в Загрузки/YXO');
  } catch (error) {
    note(`Не удалось сохранить файл: ${error.message}`);
  } finally {
    button.disabled = false;
  }
});

// Перетаскивание самой волны: наружу уходит WAV
const NEED_HELPER = 'Чтобы тянуть в DAW, один раз запусти install.cmd из папки YXO. В папку можно и без него.';

/** Кнопку мыши могли отпустить до того, как помощник подхватил файл. Это не клик. */
function ignoreClick() {
  const swallow = (event) => event.stopImmediatePropagation();
  addEventListener('click', swallow, true);
  addEventListener('pointerdown', () => removeEventListener('click', swallow, true), { capture: true, once: true });
}

helper.onError((text) => note(`Не получилось перетащить: ${text}`));
helper.connect();
$('grab').addEventListener('dragstart', (event) => {
  if (helper.available()) {
    event.preventDefault();
    ignoreClick();
    helper.start(editor.namedWav()).catch((error) => note(`Не получилось перетащить: ${error.message}`));
    return;
  }
  const file = editor.wav();
  event.dataTransfer.effectAllowed = 'copy';
  event.dataTransfer.setData('DownloadURL', `audio/wav:${file.name}:${file.url}`);
  event.dataTransfer.setDragImage(editor.thumbnail(), 20, 24);
});
$('grab').addEventListener('dragend', (event) => { if (event.dataTransfer.dropEffect === 'none') note(NEED_HELPER); });
$('grab').addEventListener('pointerdown', helper.connect); // помощник могли только что установить

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    hideHistory();
    about.hide();
  }
  if (event.code === 'Space' && document.body.dataset.view === 'editor' && !event.target.closest('button, input')) {
    event.preventDefault();
    $('play').click();
  }
});

// --- Запуск ---

for (const node of document.querySelectorAll('[data-lens]')) refract(node);
const { usage, quota } = await navigator.storage.estimate();
log('панель открыта', {
  version: chrome.runtime.getManifest().version,
  chrome: navigator.userAgent.match(/Chrome\/([\d.]+)/)?.[1],
  size: `${innerWidth}x${innerHeight}`,
  usedMb: Math.round(usage / 2 ** 20),
  freeMb: Math.round((quota - usage) / 2 ** 20),
});
await refreshTab();
if (await hasRecorder()) setState(await send('state'));
about.setup(() => state.status !== 'idle');
if (state.status === 'idle' && (await recoverRecordings())) note('Прошлая запись оборвалась. Сохранил всё, что успело записаться');
$('ready-history').parentElement.classList.toggle('empty', !(await listRecordings()).length);
