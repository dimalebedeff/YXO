// Точность по скорости: медленное движение мыши сдвигает границу до 10 раз точнее, быстрое один к одному.
export const FINE = 0.1;
const SLOW = 80; // px/с, медленнее этого самая высокая точность
const FAST = 450; // px/с, быстрее этого граница идёт вровень с мышью
const SMOOTH = 50; // мс, чтобы множитель не дёргался от события к событию

export function gainAt(speed) {
  const t = Math.max(0, Math.min(1, (speed - SLOW) / (FAST - SLOW)));
  return FINE + (1 - FINE) * t * t * (3 - 2 * t);
}

/** Следит за скоростью одного движения. Возвращает функцию: сдвиг в px и время в мс -> множитель. */
export function speedGain(startedAt) {
  let last = startedAt;
  let speed = null;
  return (dx, now) => {
    const passed = Math.max(1, now - last);
    last = now;
    const current = (Math.abs(dx) / passed) * 1000;
    speed = speed === null ? current : speed + (current - speed) * (1 - Math.exp(-passed / SMOOTH));
    return gainAt(speed);
  };
}
