// Журнал для отладки: файл yxo.log в папке YXO. Писать файлы умеет только помощник, а он работает, пока открыта панель.
// Поэтому строки копятся в IndexedDB (она есть и у записи, и у фонового скрипта), а панель их передаёт.
// Названия и адреса страниц сюда не пишем, только сайт: журнал отправляют другому человеку.
const KEEP = 3000; // строк без помощника
const source = self.document ? location.pathname.slice(1, -5) : 'background';

const opened = new Promise((resolve, reject) => {
  const request = indexedDB.open('yxo-log', 1);
  request.onupgradeneeded = () => request.result.createObjectStore('lines', { autoIncrement: true });
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});
opened.catch(() => {});

/** Пишет событие. Сбой журнала ничему не мешает. */
export async function log(event, data) {
  const line = { at: Date.now(), source, event, data: data instanceof Error ? data.stack ?? data.message : data };
  try {
    const store = (await opened).transaction('lines', 'readwrite').objectStore('lines');
    store.add(line).onsuccess = ({ target }) => {
      if (target.result % 100 === 0) store.delete(IDBKeyRange.upperBound(target.result - KEEP));
    };
  } catch { /* без журнала */ }
}

/** Забирает накопленные строки. Их отдают помощнику, он пишет файл. */
export async function take() {
  const store = (await opened).transaction('lines', 'readwrite').objectStore('lines');
  const lines = await new Promise((resolve, reject) => {
    const request = store.getAll();
    request.onsuccess = () => {
      if (request.result.length) store.clear();
      resolve(request.result);
    };
    request.onerror = () => reject(request.error);
  });
  return lines.map((l) => [
    `${new Date(l.at).toLocaleString('sv')}.${String(l.at % 1000).padStart(3, '0')}`, `[${l.source}]`, l.event,
    l.data === undefined ? '' : typeof l.data === 'string' ? l.data : JSON.stringify(l.data),
  ].join(' ').trimEnd());
}

export const site = (url) => { try { return new URL(url).hostname; } catch { return undefined; } };

self.addEventListener('error', (event) => log('ошибка', event.error ?? event.message));
self.addEventListener('unhandledrejection', (event) => log('ошибка', event.reason instanceof Error ? event.reason : String(event.reason)));
