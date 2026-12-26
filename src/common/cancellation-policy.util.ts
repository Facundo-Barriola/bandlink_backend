import { wallClockNow } from './wall-clock.util';

/** Horas de anticipación con las que el músico puede cancelar con reembolso (CU28/CU31). */
export function freeCancellationHours(): number {
  const raw = Number(process.env.BOOKING_FREE_CANCELLATION_HOURS || 24);
  return Number.isFinite(raw) && raw >= 0 ? raw : 24;
}

export function isWithinFreeCancellation(startsAt: Date): boolean {
  return wallClockNow().getTime() <= startsAt.getTime() - freeCancellationHours() * 3_600_000;
}
