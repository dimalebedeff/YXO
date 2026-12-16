const pad = (n) => String(n).padStart(2, '0');

/** Имя файла: темп и тональность, если известны, потом заголовок вкладки без символов, которые не примут Windows и chrome.downloads. */
export function fileName(title, date, ext, { bpm, key } = {}) {
  const clean = (title ?? '')
    .replace(/^\(\d+\+?\)\s*/, '') // счётчик уведомлений вида «(3) »
    .replace(/[\\/:*?"<>|~%]/g, ' ')
    .replace(/\p{C}/gu, '')
    .replace(/\s+/g, ' ');
  const base = [...clean].slice(0, 70).join('').replace(/^[\s.]+|[\s.]+$/g, '') || 'Запись';
  const day = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  const time = [date.getHours(), date.getMinutes(), date.getSeconds()].map(pad).join('-');
  return `${[bpm && `${bpm} BPM`, key, base, day, time].filter(Boolean).join(' ')}.${ext}`;
}

export function clock(seconds) {
  const tenths = Math.floor(seconds * 10);
  return `${pad(Math.floor(tenths / 600))}:${pad(Math.floor(tenths / 10) % 60)}.${tenths % 10}`;
}

/** Секунды в 00:01.240. */
export function stamp(seconds) {
  const ms = Math.round(seconds * 1000);
  return `${pad(Math.floor(ms / 60000))}:${pad(Math.floor(ms / 1000) % 60)}.${String(ms % 1000).padStart(3, '0')}`;
}

/** Понимает 1:02.5, 62.5 и 62,5. Иначе null. */
export function parseTime(text) {
  const match = text.trim().replace(',', '.').match(/^(?:(\d+):)?(\d+(?:\.\d+)?)$/);
  return match ? Number(match[1] ?? 0) * 60 + Number(match[2]) : null;
}
