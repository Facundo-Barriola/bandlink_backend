import { distanceKm, GeoPoint } from 'src/common/distance.util';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const STEP_MINUTES = 30;
/** No proponemos turnos que empiecen ya: la banda tiene que llegar a votar. */
const MIN_NOTICE = 3 * 60 * MINUTE;

/** Franja semanal en minutos desde las 00:00. day: 0 = domingo. */
export interface WeeklySlot {
  day: number;
  start: number;
  end: number;
}

export interface Interval {
  start: number;
  end: number;
}

export interface PlannerRoom {
  room_id: string;
  hourly_price: number;
  min_minutes: number;
  location: GeoPoint | null;
  rules: WeeklySlot[];
  busy: Interval[];
}

export interface PlannerMember {
  user_id: string;
  location: GeoPoint | null;
  slots: WeeklySlot[];
  busy: Interval[];
}

export interface PlannedOption {
  room_id: string;
  starts_at: Date;
  ends_at: Date;
  price: number;
  avg_distance_km: number | null;
  available_user_ids: string[];
}

export interface PlannerInput {
  rooms: PlannerRoom[];
  members: PlannerMember[];
  /** "Ahora" en hora de pared (ver wall-clock.util). */
  now: Date;
  days: number;
  durationMinutes: number;
  maxOptions?: number;
}

const overlaps = (list: Interval[], start: number, end: number) =>
  list.some((i) => i.start < end && i.end > start);

const covers = (slots: WeeklySlot[], day: number, start: number, end: number) =>
  slots.some((s) => s.day === day && s.start <= start && s.end >= end);

/**
 * Cruza la disponibilidad de los integrantes con los turnos libres de las salas.
 * Ordena por cuántos pueden ir y desempata por precio y cercanía. Solo propone
 * turnos a los que pueda ir al menos la mitad de la banda.
 */
export function planRehearsal(input: PlannerInput): PlannedOption[] {
  const { rooms, members, now, days, durationMinutes, maxOptions = 5 } = input;
  const today = Math.floor(now.getTime() / DAY) * DAY;
  const minimum = Math.max(1, Math.ceil(members.length / 2));
  const candidates: PlannedOption[] = [];

  for (let offset = 0; offset < days; offset++) {
    const dayStart = today + offset * DAY;
    const day = new Date(dayStart).getUTCDay();

    for (const room of rooms) {
      if (room.min_minutes > durationMinutes) continue;

      for (const rule of room.rules) {
        if (rule.day !== day) continue;

        for (let from = rule.start; from + durationMinutes <= rule.end; from += STEP_MINUTES) {
          const to = from + durationMinutes;
          const start = dayStart + from * MINUTE;
          const end = dayStart + to * MINUTE;
          if (start < now.getTime() + MIN_NOTICE || overlaps(room.busy, start, end)) continue;

          const available = members.filter(
            (m) => covers(m.slots, day, from, to) && !overlaps(m.busy, start, end),
          );
          if (available.length < minimum) continue;

          const distances = available
            .filter((m) => m.location && room.location)
            .map((m) => distanceKm(m.location!, room.location!));

          candidates.push({
            room_id: room.room_id,
            starts_at: new Date(start),
            ends_at: new Date(end),
            price: Math.round(room.hourly_price * durationMinutes * (100 / 60)) / 100,
            avg_distance_km: distances.length
              ? Math.round((distances.reduce((a, b) => a + b, 0) / distances.length) * 10) / 10
              : null,
            available_user_ids: available.map((m) => m.user_id),
          });
        }
      }
    }
  }

  return pickVaried(rank(candidates), maxOptions);
}

function rank(options: PlannedOption[]): PlannedOption[] {
  const maxPrice = Math.max(1, ...options.map((o) => o.price));
  const maxDistance = Math.max(1, ...options.map((o) => o.avg_distance_km ?? 0));
  // Sin ubicación conocida no es ni cerca ni lejos: queda en el medio
  const cost = (o: PlannedOption) =>
    o.price / maxPrice + (o.avg_distance_km === null ? 0.5 : o.avg_distance_km / maxDistance);

  return options
    .map((option) => ({ option, cost: cost(option) }))
    .sort(
      (a, b) =>
        b.option.available_user_ids.length - a.option.available_user_ids.length ||
        a.cost - b.cost ||
        a.option.starts_at.getTime() - b.option.starts_at.getTime(),
    )
    .map((x) => x.option);
}

/** Evita cinco variantes del mismo turno: una opción por sala y día, y dos como máximo por día. */
function pickVaried(ranked: PlannedOption[], max: number): PlannedOption[] {
  const picked: PlannedOption[] = [];
  const dayOf = (o: PlannedOption) => o.starts_at.toISOString().slice(0, 10);

  for (const option of ranked) {
    if (picked.length === max) break;
    const sameDay = picked.filter((p) => dayOf(p) === dayOf(option));
    if (sameDay.length >= 2 || sameDay.some((p) => p.room_id === option.room_id)) continue;
    picked.push(option);
  }
  return picked;
}

/** Une franjas pegadas o superpuestas del mismo día (18–20 y 20–22 → 18–22). */
export function mergeSlots(slots: WeeklySlot[]): WeeklySlot[] {
  const merged: WeeklySlot[] = [];
  for (const slot of [...slots].sort((a, b) => a.day - b.day || a.start - b.start)) {
    const last = merged[merged.length - 1];
    if (last && last.day === slot.day && slot.start <= last.end) {
      last.end = Math.max(last.end, slot.end);
    } else {
      merged.push({ ...slot });
    }
  }
  return merged;
}
