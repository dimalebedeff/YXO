const KEEP = 10;

const wrap = (request) => new Promise((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});

let opening;
function open() {
  opening ??= (() => {
    const request = indexedDB.open('yxo', 1);
    request.onupgradeneeded = () =>
      request.result.createObjectStore('recordings', { keyPath: 'id', autoIncrement: true });
    return wrap(request);
  })();
  return opening;
}

/** Сохраняет запись и удаляет самые старые сверх KEEP. */
export async function addRecording(recording) {
  const tx = (await open()).transaction('recordings', 'readwrite');
  const finished = new Promise((resolve, reject) => {
    tx.oncomplete = resolve;
    tx.onabort = tx.onerror = () => reject(tx.error);
  });
  const store = tx.objectStore('recordings');
  store.add(recording);
  const keys = store.getAllKeys();
  keys.onsuccess = () => keys.result.slice(0, -KEEP).forEach((key) => store.delete(key));
  await finished;
}

export async function latestRecording() {
  const tx = (await open()).transaction('recordings');
  const cursor = await wrap(tx.objectStore('recordings').openCursor(null, 'prev'));
  return cursor?.value;
}
