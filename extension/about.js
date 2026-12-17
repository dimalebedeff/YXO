// Окно «О расширении»: ссылки, версия и обновление из релизов GitHub.
import * as helper from './drag.js';
import { log } from './lib/log.js';
import { isNewer } from './lib/names.js';

const REPO = 'dimalebedeff/yxo';
const CHECK_EVERY = 6 * 3600 * 1000;

const $ = (id) => document.getElementById(id);
const current = chrome.runtime.getManifest().version;
const button = $('update');
let latest = null;
let busy = () => false;

export function hide() {
  $('about').hidden = true;
  $('info').setAttribute('aria-expanded', false);
}

function showState(text) {
  $('update-state').textContent = text;
}

function show() {
  const found = latest && isNewer(current, latest);
  $('info').classList.toggle('news', Boolean(found));
  button.hidden = !found;
  button.textContent = found ? `Обновить до ${latest}` : '';
  showState(found ? '' : latest ? 'Последняя версия' : '');
}

/**
 * Ответ помним 6 часов, чтобы не спрашивать при каждом открытии панели. Номер берём из manifest.json в main, а не
 * из API релизов: у API 60 запросов в час на адрес, и за VPN они часто уже потрачены.
 */
async function check() {
  const saved = JSON.parse(localStorage.updateCheck ?? 'null');
  if (saved && Date.now() - saved.at < CHECK_EVERY) {
    latest = saved.version;
  } else {
    const response = await fetch(`https://raw.githubusercontent.com/${REPO}/main/extension/manifest.json`);
    if (!response.ok) return;
    latest = (await response.json()).version;
    localStorage.updateCheck = JSON.stringify({ at: Date.now(), version: latest });
  }
  show();
}

async function update() {
  // Заменить файлы может только помощник. Без него открываем страницу загрузки
  if (!helper.canUpdate()) {
    chrome.tabs.create({ url: `https://github.com/${REPO}/releases/latest` });
    showState('Распакуй архив поверх старой папки и запусти install.cmd');
    return;
  }
  if (busy()) return showState('Сначала останови запись');
  button.disabled = true;
  log('обновление', { from: current, to: latest });
  showState('Скачиваю…');
  try {
    await helper.update(latest, current);
    // Пока качалось, могли начать запись. Перезапуск её оборвёт, поэтому ждём
    showState(busy() ? 'Готово. Включится после записи' : 'Готово. Сейчас панель закроется, открой её снова');
    const restart = () => (busy() ? setTimeout(restart, 2000) : chrome.runtime.reload());
    setTimeout(restart, 2000);
  } catch (error) {
    log('обновление не удалось', error);
    showState(error.message);
    button.disabled = false;
  }
}

export function setup(isBusy) {
  busy = isBusy;
  $('version').textContent = current;
  $('info').addEventListener('click', (event) => {
    event.stopPropagation();
    const open = $('about').hidden;
    if (open && !button.disabled) show(); // помощник мог подключиться позже
    $('about').hidden = !open;
    $('info').setAttribute('aria-expanded', open);
  });
  document.addEventListener('click', (event) => { if (!event.target.closest('#about')) hide(); });
  button.addEventListener('click', update);
  check().catch(() => {}); // без интернета просто не показываем обновление
}
