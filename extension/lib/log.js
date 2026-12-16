// Журнал для отладки. Живёт в IndexedDB: она есть и у панели, и у записи, и у фонового скрипта.
// Названия и адреса страниц сюда не пишем, только сайт: журнал отправляют другому человеку.
const KEEP = 3000; // строк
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

/** Журнал целиком, текстом. */
export async function dump() {
  const store = (await opened).transaction('lines').objectStore('lines');
  const lines = await new Promise((resolve, reject) => {
    const request = store.getAll();
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  const { quota, usage } = await navigator.storage.estimate();
  const mb = (bytes) => `${Math.round(bytes / 2 ** 20)} МБ`;
  return [
    `YXO ${chrome.runtime.getManifest().version}`,
    navigator.userAgent,
    `Место: занято ${mb(usage)} из ${mb(quota)}`,
    '',
    ...lines.map((l) => [new Date(l.at).toLocaleString('sv'), String(l.at % 1000).padStart(3, '0'), l.source, l.event,
      l.data === undefined ? '' : typeof l.data === 'string' ? l.data : JSON.stringify(l.data)].join(' ').trim()),
  ].join('\r\n');
}

export const site = (url) => { try { return new URL(url).hostname; } catch { return undefined; } };

self.addEventListener('error', (event) => log('ошибка', event.error ?? event.message));
self.addEventListener('unhandledrejection', (event) => log('ошибка', event.reason instanceof Error ? event.reason : String(event.reason)));
