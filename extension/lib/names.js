const pad = (n) => String(n).padStart(2, '0');

const COUNTER = /^\(\d+\+?\)\s*/; // счётчик уведомлений вида «(3) »
const SITE = /\s+[-–—|•]\s+(?:(?:Listen online[^|]*)?SoundCloud|YouTube(?: Music)?|Spotify|TikTok|VK(?: Видео| Музыка)?|ВКонтакте|Bandcamp|Twitch|Rutube|Sample Focus)\s*$/i;

/** Название без счётчика уведомлений и хвоста вида « - YouTube». */
export function songTitle(title) {
  const full = (title ?? '').trim();
  return full.replace(COUNTER, '').replace(SITE, '').trim() || full;
}

// F# minor -> F#m, C major -> Cmaj
const shortKey = (key) => key?.replace(' minor', 'm').replace(' major', 'maj');

/**
 * Имя записи, одно и то же в списке и у файла: «2026-12-17 00-03 95bpm F#m Название». Неизвестное пропускается.
 * Символы, которые не примут Windows и chrome.downloads, убраны.
 */
export function label({ title, createdAt, bpm, key, reverse }) {
  const clean = songTitle(title)
    .replace(/[\\/:*?"<>|~%]/g, ' ')
    .replace(/\p{C}/gu, '')
    .replace(/\s+/g, ' ');
  const base = [...clean].slice(0, 70).join('').replace(/^[\s.]+|[\s.]+$/g, '') || 'Запись';
  const date = new Date(createdAt);
  const day = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  const time = `${pad(date.getHours())}-${pad(date.getMinutes())}`;
  return [day, time, bpm && `${bpm}bpm`, shortKey(key), base, reverse && 'reverse'].filter(Boolean).join(' ');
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

/** Новее ли версия b, чем a: 0.10.0 новее 0.9.1. */
export function isNewer(a, b) {
  const [x, y] = [a, b].map((version) => version.split('.').map(Number));
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const step = (y[i] ?? 0) - (x[i] ?? 0);
    if (step) return step > 0;
  }
  return false;
}
