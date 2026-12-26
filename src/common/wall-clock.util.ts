/**
 * Los horarios de reservas, reglas y bloqueos se guardan como "hora de pared"
 * combinada en UTC: una reserva de las 18:00 en Buenos Aires se guarda 18:00Z.
 * Para compararlos con "ahora" hay que usar la misma convención; con new Date()
 * quedan corridos la diferencia horaria (3 h en Argentina).
 */
const APP_TIMEZONE = process.env.APP_TIMEZONE ?? 'America/Argentina/Buenos_Aires';

const formatter = new Intl.DateTimeFormat('en-US', {
  timeZone: APP_TIMEZONE,
  hourCycle: 'h23',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});

/** "Ahora" en la misma convención que starts_at / ends_at de las reservas. */
export function wallClockNow(now: Date = new Date()): Date {
  const parts = Object.fromEntries(
    formatter.formatToParts(now).map((p) => [p.type, Number(p.value)]),
  );
  return new Date(
    Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second),
  );
}
