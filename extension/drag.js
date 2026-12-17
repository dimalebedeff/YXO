// Связь с помощником helper/yxo-drag.cs: он перетаскивает настоящий файл, который принимают DAW, и обновляет расширение.
// Без него остаётся перетаскивание самого Chrome, а оно работает только с папками.
import { log, take } from './lib/log.js';

const HOST = 'com.yxo.drag';
const PART = 3 * 2 ** 20; // байт в одном сообщении
const LOG_EVERY = 3000; // мс

let port = null;
let logging = 0;
let ready = false;
let updates = false;
let updating = null; // { resolve, reject }, пока идёт обновление
let report = () => {};

export const available = () => ready;
export const canUpdate = () => updates;
export const onError = (callback) => { report = callback; };

export function connect() {
  if (port) return;
  const mine = chrome.runtime.connectNative(HOST);
  port = mine;
  mine.onMessage.addListener(({ type, text, canUpdate: can, log: writes, dropped }) => {
    log('помощник', { type, text, canUpdate: can, dropped });
    if (type === 'ready') {
      [ready, updates] = [true, Boolean(can)];
      if (writes) {
        sendLog();
        logging = setInterval(sendLog, LOG_EVERY);
      }
    }
    if (type === 'updated') updating?.resolve();
    if (type === 'error') (updating?.reject ?? report)(updating ? new Error(text) : text);
  });
  mine.onDisconnect.addListener(() => {
    log('помощник отключился', chrome.runtime.lastError?.message); // если он не установлен, это не ошибка
    port = null;
    clearInterval(logging);
    ready = updates = false;
    updating?.reject(new Error('Помощник закрылся. Запусти install.cmd в папке YXO'));
  });
}

async function sendLog() {
  const lines = await take();
  if (lines.length) port?.postMessage({ type: 'log', text: lines.join('\r\n') });
}

const base64 = (blob) => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(reader.result.slice(reader.result.indexOf(',') + 1));
  reader.onerror = () => reject(reader.error);
  reader.readAsDataURL(blob);
});

/** Ставит новую версию поверх текущей. После этого расширение надо перезапустить. */
export async function update(version, current) {
  try {
    await new Promise((resolve, reject) => {
      updating = { resolve, reject };
      port.postMessage({ type: 'update', version, current });
    });
  } finally {
    updating = null;
  }
}

let turn = 0;

/** Передаёт файл (Promise) помощнику, пока кнопка мыши зажата. Дальше его тянет он. Новое перетаскивание отменяет прошлое. */
export async function start(file) {
  const mine = ++turn;
  const to = port;
  const { blob, name } = await file;
  if (mine !== turn) return;
  to.postMessage({ type: 'file', name });
  for (let at = 0; at < blob.size; at += PART) {
    const data = await base64(blob.slice(at, at + PART));
    if (mine !== turn) return;
    to.postMessage({ type: 'data', data });
  }
  to.postMessage({ type: 'drag' });
}
