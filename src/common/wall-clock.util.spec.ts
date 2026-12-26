import { wallClockNow } from './wall-clock.util';

describe('wallClockNow', () => {
  it('expresa la hora de Buenos Aires como si fuera UTC', () => {
    expect(wallClockNow(new Date('2026-12-26T21:00:00Z')).toISOString()).toBe('2026-12-26T18:00:00.000Z');
  });

  it('cambia de día cuando corresponde', () => {
    expect(wallClockNow(new Date('2027-01-01T02:30:00Z')).toISOString()).toBe('2026-12-31T23:30:00.000Z');
  });

  it('a medianoche devuelve las 00 y no las 24', () => {
    expect(wallClockNow(new Date('2026-12-26T03:00:00Z')).toISOString()).toBe('2026-12-26T00:00:00.000Z');
  });
});
