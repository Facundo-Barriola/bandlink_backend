import { mergeSlots, planRehearsal, PlannerMember, PlannerRoom } from './rehearsal-planner';

// Lunes 4 de enero de 2027, 10:00 (hora de pared)
const now = new Date('2027-01-04T10:00:00Z');
const at = (iso: string) => new Date(iso).getTime();
const MON = 1;
const TUE = 2;

const room = (over: Partial<PlannerRoom> = {}): PlannerRoom => ({
  room_id: 'sala', hourly_price: 1000, min_minutes: 60, location: null, busy: [],
  rules: [{ day: TUE, start: 18 * 60, end: 23 * 60 }],
  ...over,
});
const member = (user_id: string, over: Partial<PlannerMember> = {}): PlannerMember => ({
  user_id, location: null, busy: [], slots: [{ day: TUE, start: 20 * 60, end: 22 * 60 }],
  ...over,
});
const plan = (rooms: PlannerRoom[], members: PlannerMember[], durationMinutes = 120) =>
  planRehearsal({ rooms, members, now, days: 7, durationMinutes });

describe('planRehearsal', () => {
  it('encuentra el único turno en que coinciden todos', () => {
    const options = plan([room()], [member('a'), member('b')]);
    expect(options).toHaveLength(1);
    expect(options[0]).toMatchObject({
      starts_at: new Date('2027-01-05T20:00:00Z'), ends_at: new Date('2027-01-05T22:00:00Z'),
      price: 2000, available_user_ids: ['a', 'b'],
    });
  });

  it('esquiva las reservas de la sala y los compromisos de los integrantes', () => {
    const busy = [{ start: at('2027-01-05T20:30:00Z'), end: at('2027-01-05T21:00:00Z') }];
    expect(plan([room({ busy })], [member('a')])).toEqual([]);
    expect(plan([room()], [member('a', { busy })])).toEqual([]);
  });

  it('exige al menos la mitad de la banda', () => {
    const none = { slots: [] };
    expect(plan([room()], [member('a'), member('b', none)])).toHaveLength(1);
    expect(plan([room()], [member('a'), member('b', none), member('c', none)])).toEqual([]);
  });

  it('prioriza que vayan más, y después precio y cercanía', () => {
    const cheap = room({ room_id: 'barata', hourly_price: 500, rules: [{ day: MON, start: 20 * 60, end: 22 * 60 }] });
    const members = [member('a', { slots: [{ day: MON, start: 1200, end: 1320 }, { day: TUE, start: 1200, end: 1320 }] }), member('b')];
    expect(plan([cheap, room()], members).map((o) => o.room_id)).toEqual(['sala', 'barata']);

    const near = room({ room_id: 'cerca', location: { lat: -34.6, lng: -58.4 } });
    const far = room({ room_id: 'lejos', location: { lat: -34.9, lng: -57.9 } });
    const local = [member('a', { location: { lat: -34.6, lng: -58.41 } })];
    const options = plan([far, near], local);
    expect(options.map((o) => o.room_id)).toEqual(['cerca', 'lejos']);
    expect(options[0].avg_distance_km).toBeLessThan(1.5);
  });

  it('no propone turnos inmediatos ni más cortos que el mínimo de la sala', () => {
    const soon = room({ rules: [{ day: MON, start: 11 * 60, end: 12 * 60 }] });
    const free = member('a', { slots: [{ day: MON, start: 0, end: 1440 }] });
    // el lunes siguiente cae fuera de los 7 días
    expect(plan([soon], [free], 60)).toEqual([]);
    expect(plan([room({ min_minutes: 180 })], [member('a')])).toEqual([]);
  });

  it('varía las opciones en lugar de correr el mismo turno media hora', () => {
    const always = member('a', { slots: [0, 1, 2, 3, 4, 5, 6].map((day) => ({ day, start: 0, end: 1440 })) });
    const rules = [0, 1, 2, 3, 4, 5, 6].map((day) => ({ day, start: 600, end: 1380 }));
    const options = plan([room({ rules })], [always]);
    expect(options).toHaveLength(5);
    expect(new Set(options.map((o) => o.starts_at.toISOString().slice(0, 10))).size).toBe(5);
  });
});

describe('mergeSlots', () => {
  it('une franjas pegadas del mismo día', () => {
    expect(mergeSlots([{ day: 1, start: 1200, end: 1320 }, { day: 1, start: 1080, end: 1200 }, { day: 2, start: 1200, end: 1320 }]))
      .toEqual([{ day: 1, start: 1080, end: 1320 }, { day: 2, start: 1200, end: 1320 }]);
  });
});
