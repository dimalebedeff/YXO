const pad = (n) => String(n).padStart(2, '0');

/** Имя файла из заголовка вкладки: без символов, которые не примут Windows и chrome.downloads. */
export function fileName(title, date, ext) {
  const clean = (title ?? '')
    .replace(/^\(\d+\+?\)\s*/, '') // счётчик уведомлений вида «(3) »
    .replace(/[\\/:*?"<>|~%]/g, ' ')
    .replace(/\p{C}/gu, '')
    .replace(/\s+/g, ' ');
  const base = [...clean].slice(0, 70).join('').replace(/^[\s.]+|[\s.]+$/g, '') || 'Запись';
  const day = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  const time = [date.getHours(), date.getMinutes(), date.getSeconds()].map(pad).join('-');
  return `${base} ${day} ${time}.${ext}`;
}

export function clock(seconds) {
  const tenths = Math.floor(seconds * 10);
  return `${pad(Math.floor(tenths / 600))}:${pad(Math.floor(tenths / 10) % 60)}.${tenths % 10}`;
}
