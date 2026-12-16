// Связь с помощником helper/yxo-drag.cs: он перетаскивает настоящий файл, который принимают DAW.
// Без него остаётся перетаскивание самого Chrome, а оно работает только с папками.
const HOST = 'com.yxo.drag';
const PART = 3 * 2 ** 20; // байт в одном сообщении

let port = null;
let ready = false;
let report = () => {};

export const available = () => ready;
export const onError = (callback) => { report = callback; };

export function connect() {
  if (port) return;
  const mine = chrome.runtime.connectNative(HOST);
  port = mine;
  mine.onMessage.addListener(({ type, text }) => {
    if (type === 'ready') ready = true;
    if (type === 'error') report(text);
  });
  mine.onDisconnect.addListener(() => {
    void chrome.runtime.lastError; // помощник не установлен: это не ошибка
    port = null;
    ready = false;
  });
}

const base64 = (blob) => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(reader.result.slice(reader.result.indexOf(',') + 1));
  reader.onerror = () => reject(reader.error);
  reader.readAsDataURL(blob);
});

/** Передаёт файл (Promise) помощнику, пока кнопка мыши зажата. Дальше его тянет он. */
export async function start(file) {
  const to = port;
  const { blob, name } = await file;
  to.postMessage({ type: 'file', name });
  for (let at = 0; at < blob.size; at += PART) {
    to.postMessage({ type: 'data', data: await base64(blob.slice(at, at + PART)) });
  }
  to.postMessage({ type: 'drag' });
}
