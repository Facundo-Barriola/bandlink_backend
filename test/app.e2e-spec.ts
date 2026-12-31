/**
 * Pruebas de punta a punta contra una base real, ya migrada y descartable.
 * Usan E2E_DATABASE_URL (nunca DATABASE_URL) para no tocar la base de desarrollo.
 *   E2E_DATABASE_URL=postgresql://... pnpm test:e2e
 */
import { randomUUID } from 'node:crypto';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from 'src/app.module';
import { PrismaService } from 'src/prisma/prisma.service';
import { wallClockNow } from 'src/common/wall-clock.util';
import { MailerService } from 'src/mailer/resend.service';
import { EmailDomainService } from 'src/auth/email-domain.service';
import { RehearsalsService } from 'src/rehearsals/rehearsals.service';
import { SosService } from 'src/sos/sos.service';
import { RedisLocationService } from 'src/geo/redis-location.service';

const HOUR = 3_600_000;
const suite = process.env.E2E_DATABASE_URL ? describe : describe.skip;

suite('BandLink (e2e)', () => {
  let app: INestApplication;
  let db: PrismaService;
  let roomId: string;
  let genreId: string;
  let mpRefunds: string[] = [];
  const realFetch = global.fetch;
  const users: Record<string, { id: string; token: string }> = {};
  const run = Date.now().toString(36);
  const verificationTokens: Record<string, string> = {};

  const http = () => request(app.getHttpServer());
  const as = (who: string) => ({ Authorization: `Bearer ${users[who].token}` });

  async function signUp(name: string) {
    const email = `${name}.${run}@test.com`;
    await http().post('/auth/register')
      .send({ email, password: 'Clave1234!', username: `${name}_${run}`, display_name: name })
      .expect(201);
    // Sin verificar el mail no se puede entrar
    const blocked = await http().post('/auth/login').send({ email, password: 'Clave1234!' }).expect(403);
    expect(blocked.body.code).toBe('EMAIL_NOT_VERIFIED');
    await http().post('/auth/verifyEmail').send({ token: verificationTokens[email] }).expect(201);
    const { body } = await http().post('/auth/login').send({ email, password: 'Clave1234!' }).expect(201);
    users[name] = { id: body.user.userId, token: body.access_token };
  }

  /** Reserva confirmada que empieza dentro de `hours` horas, con un pago aprobado si se pide. */
  async function booking(user: string, hours: number, paid = false, status = 'confirmed') {
    const starts = new Date(wallClockNow().getTime() + hours * HOUR);
    const b = await db.bookings.create({
      data: {
        room_id: roomId, user_id: users[user].id, status, total_amount: 1000,
        starts_at: starts, ends_at: new Date(starts.getTime() + HOUR),
      },
    });
    if (paid) {
      await db.payments.create({
        data: {
          booking_id: b.booking_id, provider: 'mercadopago', amount: 1000, currency: 'ARS',
          status: 'approved', mp_payment_id: `mp-${b.booking_id}`, external_reference: `ref-${b.booking_id}`,
          approved_at: new Date(),
        },
      });
    }
    return b.booking_id;
  }

  const cancel = (id: string, who: string) =>
    http().post(`/bookings/${id}/cancel`).set(as(who)).send({});

  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(RedisLocationService)
      .useValue({ removeUserLocation: async () => {}, setUserLocation: async () => {}, getNearbyUsers: async () => [] })
      .overrideProvider(MailerService)
      .useValue({
        sendVerificationMail: async (to: string, token: string) => { verificationTokens[to] = token; },
        sendResetPasswordEmail: async () => {},
      })
      .overrideProvider(EmailDomainService)
      .useValue({ canReceiveMail: async (email: string) => !email.endsWith('@noexiste.test') })
      .compile();
    app = module.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true }));
    await app.init();
    db = app.get(PrismaService);

    // Mercado Pago simulado
    global.fetch = (async (url: string, init?: any) => {
      const refund = /payments\/(.+)\/refunds$/.exec(String(url));
      if (refund) {
        if (refund[1].includes('falla')) {
          return { ok: false, json: async () => ({ message: 'sin saldo' }) };
        }
        mpRefunds.push(refund[1]);
        return { ok: true, json: async () => ({ id: `r-${mpRefunds.length}-${run}`, status: 'approved' }) };
      }
      const payment = /v1\/payments\/(.+)$/.exec(String(url));
      if (payment) {
        return {
          ok: true,
          json: async () => ({ id: payment[1], status: 'approved', external_reference: payment[1].replace('mp-', 'ref-') }),
        };
      }
      return realFetch(url as any, init);
    }) as any;

    for (const name of ['ana', 'beto', 'caro', 'sala']) await signUp(name);
    genreId = (await db.genres.create({ data: { name: `Genero ${run}`, normalized_name: `genero_${run}`, external_id: randomUUID() } })).genre_id;
    for (const name of ['ana', 'beto', 'caro']) {
      await db.musician_profile.create({ data: { user_id: users[name].id, years_experience: 1 } });
      await db.user_roles.create({ data: { user_id: users[name].id, role: 'MUSICIAN' } });
    }
    const studio = await db.studios.create({ data: { owner_user_id: users.sala.id, name: `Sala ${run}` } });
    roomId = (await db.rehearsal_rooms.create({
      data: { studio_id: studio.studio_id, name: 'A', base_hourly_price: 1000, is_active: true },
    })).room_id;
  }, 60_000);

  afterAll(async () => {
    global.fetch = realFetch;
    await app?.close();
  });

  it('no registra un mail cuyo dominio no existe', async () => {
    await http().post('/auth/register')
      .send({ email: 'alguien@noexiste.test', password: 'Clave1234!', username: `nadie_${run}`, display_name: 'Nadie' })
      .expect(400);
  });

  describe('Reservas y reembolsos', () => {
    beforeEach(() => { mpRefunds = []; });

    it('reserva un turno de hoy que empieza en una hora', async () => {
      const starts = new Date(wallClockNow().getTime() + HOUR);
      await http().post('/bookings/hold').set(as('ana'))
        .send({ room_id: roomId, starts_at: starts, ends_at: new Date(starts.getTime() + HOUR) })
        .expect(201);
    });

    it('si cancela la sala, reembolsa siempre', async () => {
      const id = await booking('ana', 2, true);
      const { body } = await cancel(id, 'sala').expect(201);
      expect(body.refund).toEqual({ status: 'refunded', amount: 1000 });
      expect(mpRefunds).toEqual([`mp-${id}`]);
    });

    it('si cancela el músico con anticipación, reembolsa', async () => {
      const { body } = await cancel(await booking('ana', 48, true), 'ana').expect(201);
      expect(body.refund.status).toBe('refunded');
    });

    it('si cancela el músico sobre la hora, no reembolsa', async () => {
      const { body } = await cancel(await booking('ana', 5, true), 'ana').expect(201);
      expect(body.refund.status).toBe('not_eligible');
      expect(mpRefunds).toEqual([]);
    });

    it('si Mercado Pago falla, la reserva queda cancelada y se puede reintentar', async () => {
      const id = await booking('ana', 48, true);
      await db.payments.updateMany({ where: { booking_id: id }, data: { mp_payment_id: 'falla' } });
      const { body } = await cancel(id, 'sala').expect(201);
      expect(body.status).toBe('cancelled_by_studio');
      expect(body.refund.status).toBe('failed');
      await db.payments.updateMany({ where: { booking_id: id }, data: { mp_payment_id: `mp-${id}` } });
      await http().post(`/payments/bookings/${id}/refund`).set(as('sala')).send({}).expect(201);
    });

    it('un aviso tardío de pago no revive una reserva cancelada: devuelve el dinero', async () => {
      const id = await booking('ana', 48, true, 'cancelled_by_user');
      await http().post('/payments/webhooks/mercadopago').send({ type: 'payment', data: { id: `mp-${id}` } }).expect(201);
      const b = await db.bookings.findUniqueOrThrow({ where: { booking_id: id } });
      expect(b.status).toBe('cancelled_by_user');
      expect(mpRefunds).toEqual([`mp-${id}`]);
    });

    it('un aviso de pago aprobado confirma la reserva pendiente', async () => {
      const id = await booking('ana', 72, true, 'pending_payment');
      await http().post('/payments/webhooks/mercadopago').send({ type: 'payment', data: { id: `mp-${id}` } }).expect(201);
      const b = await db.bookings.findUniqueOrThrow({ where: { booking_id: id } });
      expect(b.status).toBe('confirmed');
    });
  });

  describe('Chat de reserva', () => {
    it('funciona con reserva activa y se bloquea al cancelar', async () => {
      const id = await booking('beto', 30);
      const open = (who: string) => http().post(`/chat/conversations/booking/${id}`).set(as(who));
      const conv = (await open('beto').expect(201)).body.conversation_id;
      expect((await open('sala').expect(201)).body.conversation_id).toBe(conv);
      await open('ana').expect(403);

      const send = () => http().post(`/chat/conversations/${conv}/messages`).set(as('beto')).send({ body: 'Hola' });
      await send().expect(201);
      const list = await http().get('/chat/conversations').set(as('sala')).expect(200);
      expect(list.body.find((c: any) => c.conversation_id === conv).booking.can_send).toBe(true);

      await cancel(id, 'beto').expect(201);
      await send().expect(403);
      await http().get(`/chat/conversations/${conv}/messages`).set(as('beto')).expect(200);
    });
  });

  describe('Bandas', () => {
    let bandId: string;
    let conv: string;
    let betoMember: string;

    it('acepta una postulación y suma al músico al chat', async () => {
      bandId = (await http().post('/bands').set(as('ana')).send({ name: `Banda ${run}` }).expect(201)).body.band_id;
      const openChat = (who: string) => http().post(`/chat/conversations/band/${bandId}`).set(as(who));
      conv = (await openChat('ana').expect(201)).body.conversation_id;
      await openChat('beto').expect(403);

      const instrument = await db.instrument.create({ data: { name: `Bajo ${run}`, normalized_name: `bajo_${run}`, external_id: randomUUID() } });
      const opening = (await http().post(`/bands/${bandId}/openings`).set(as('ana'))
        .send({ instrument_id: instrument.instrument_id }).expect(201)).body;
      await http().post(`/bands/openings/${opening.opening_id}/apply`).set(as('beto')).send({}).expect(201);
      const apps = (await http().get(`/bands/${bandId}/openings/${opening.opening_id}/applications`)
        .set(as('ana')).expect(200)).body;
      expect(apps).toHaveLength(1);
      await http().patch(`/bands/openings/applications/${apps[0].application_id}/accept`).set(as('ana')).expect(200);

      await http().get(`/chat/conversations/${conv}/messages`).set(as('beto')).expect(200);
    });

    it('publica un evento como banda y avisa a seguidores e interesados', async () => {
      await db.follows.create({ data: { follower_user_id: users.caro.id, target_type: 'band', target_id: bandId } });
      await db.musician_genre.createMany({ data: [users.ana.id, users.beto.id, users.caro.id].map((user_id) => ({ user_id, genre_id: genreId })) });
      const event = (await http().post('/events').set(as('ana')).send({
        title: 'Fecha', host_band_id: bandId, starts_at: new Date(Date.now() + 48 * HOUR),
      }).expect(201)).body;
      await new Promise((r) => setTimeout(r, 1000));
      const sent = await db.notifications.findMany({
        where: { payload: { path: ['event_id'], equals: event.event_id } },
        select: { user_id: true, notification_type: true },
      });
      // caro sigue a la banda y además comparte género: un solo aviso. Los miembros, ninguno.
      expect(sent).toEqual([{ user_id: users.caro.id, notification_type: 'event_published' }]);
    });

    it('transfiere la banda y el dueño anterior puede salir y pierde el chat', async () => {
      const members = (await http().get(`/bands/${bandId}/members`).set(as('ana')).expect(200)).body;
      betoMember = members.find((m: any) => m.users.user_id === users.beto.id).band_member_id;
      const transfer = (who: string) =>
        http().post(`/bands/${bandId}/members/${betoMember}/transfer-ownership`).set(as(who));
      await transfer('caro').expect(403);
      await http().delete(`/bands/${bandId}/members/me`).set(as('ana')).expect(400);
      await transfer('ana').expect(201);
      await http().delete(`/bands/${bandId}/members/me`).set(as('ana')).expect(200);
      await http().get(`/chat/conversations/${conv}/messages`).set(as('ana')).expect(403);
    });
  });

  describe('Spotify', () => {
    const link = 'https://open.spotify.com/artist/4Z8W4fKeB5YxbusRsdQVPb';

    it('guarda, muestra y borra el link del músico', async () => {
      const save = (spotify_url: string) => http().patch('/musicians/profile').set(as('caro')).send({ spotify_url });
      const seen = async () =>
        (await http().get(`/musicians/profile/${users.caro.id}`).set(as('ana')).expect(200)).body.musician_profile.spotify_url;
      await save(`${link}?si=xyz`).expect(200);
      expect(await seen()).toBe(link);
      const mine = (await http().get('/musicians/profile').set(as('caro')).expect(200)).body;
      expect(mine.musician_profile.spotify_url).toBe(link);
      await save('https://malo.com').expect(400);
      await http().patch('/musicians/profile').set(as('caro')).send({ years_experience: 4 }).expect(200);
      expect(await seen()).toBe(link);
      await save('').expect(200);
      expect(await seen()).toBeNull();
    });

    it('en la banda solo lo cambia el dueño', async () => {
      const id = (await http().post('/bands').set(as('caro')).send({ name: `Spoti ${run}` }).expect(201)).body.band_id;
      const save = (who: string) => http().patch(`/bands/${id}`).set(as(who)).send({ spotify_url: link });
      await save('ana').expect(403);
      await save('caro').expect(200);
      expect((await http().get(`/bands/${id}`).set(as('ana')).expect(200)).body.spotify_url).toBe(link);
    });
  });

  describe('Ensayo inteligente', () => {
    let bandId: string;
    let owner: Record<string, string>;
    const everyDay = (start_minute: number, end_minute: number) =>
      [0, 1, 2, 3, 4, 5, 6].map((day_of_week) => ({ day_of_week, start_minute, end_minute }));
    const setSlots = (who: string, slots: object[]) =>
      http().put('/rehearsals/availability').set(as(who)).send({ slots });
    const create = (body: object = {}) =>
      http().post(`/rehearsals/bands/${bandId}/plans`).set(owner).send({ duration_minutes: 120, days: 7, ...body });
    const overview = async (who = 'ana') =>
      (await http().get(`/rehearsals/bands/${bandId}`).set(as(who)).expect(200)).body;
    const vote = (who: string, planId: string, option_ids: string[]) =>
      http().put(`/rehearsals/plans/${planId}/response`).set(as(who)).send({ option_ids });

    beforeAll(async () => {
      owner = as('ana');
      bandId = (await http().post('/bands').set(owner).send({ name: `Ensayo ${run}` }).expect(201)).body.band_id;
      await db.band_members.create({
        data: { band_id: bandId, user_id: users.beto.id, role: 'member', status: 'Activo', joined_at: new Date() },
      });
      const time = (h: number) => new Date(Date.UTC(1970, 0, 1, h));
      await db.room_availability_rules.createMany({
        data: [0, 1, 2, 3, 4, 5, 6].map((day_of_week) => ({ room_id: roomId, day_of_week, start_time: time(10), end_time: time(23) })),
      });
    });

    it('pide disponibilidad antes de proponer', async () => {
      await create().expect(400);
      await setSlots('ana', [{ day_of_week: 1, start_minute: 1200, end_minute: 1100 }]).expect(400);
      const { body } = await setSlots('ana', [...everyDay(18 * 60, 20 * 60), ...everyDay(20 * 60, 22 * 60)]).expect(200);
      expect(body.slots).toHaveLength(7);
      expect(body.slots[0]).toEqual({ day_of_week: 0, start_minute: 1080, end_minute: 1320 });
      await setSlots('beto', everyDay(20 * 60, 23 * 60)).expect(200);
    });

    it('propone solo turnos en que coinciden y reserva cuando votan todos', async () => {
      const planId = (await create().expect(201)).body.plan_id;
      await create().expect(409);
      const [plan] = (await overview()).plans;
      expect(plan.rehearsal_options.length).toBeGreaterThan(1);
      for (const o of plan.rehearsal_options) {
        expect(new Date(o.starts_at).getUTCHours()).toBe(20);
        expect(o.available_user_ids).toHaveLength(2);
      }
      const [first, second] = plan.rehearsal_options.map((o: any) => o.option_id);

      await http().get(`/rehearsals/bands/${bandId}`).set(as('caro')).expect(403);
      await vote('caro', planId, [first]).expect(403);
      await vote('ana', planId, [users.ana.id]).expect(400);
      expect((await vote('ana', planId, [first, second]).expect(200)).body.status).toBe('voting');
      expect((await vote('beto', planId, [second]).expect(200)).body.status).toBe('booked');

      const [done] = (await overview('beto')).plans;
      expect(done.bookings).toMatchObject({ status: 'confirmed', starts_at: plan.rehearsal_options[1].starts_at });
      const mine = (await http().get('/bookings/me/active').set(owner).expect(200)).body.items;
      expect(mine.map((b: any) => b.booking_id)).toContain(done.bookings.booking_id);
      await vote('ana', planId, [first]).expect(400);
    });

    it('si ocupan el turno ganador mientras votan, usa la siguiente opción', async () => {
      const planId = (await create().expect(201)).body.plan_id;
      const [{ rehearsal_options: options }] = (await overview()).plans;
      await db.bookings.create({
        data: { room_id: roomId, user_id: users.caro.id, status: 'confirmed', starts_at: options[0].starts_at, ends_at: options[0].ends_at },
      });
      await vote('ana', planId, [options[0].option_id, options[1].option_id]).expect(200);
      expect((await vote('beto', planId, [options[0].option_id, options[1].option_id]).expect(200)).body.status).toBe('booked');
      expect((await overview()).plans[0].bookings.starts_at).toBe(options[1].starts_at);
    });

    it('sin acuerdo no reserva nada', async () => {
      const planId = (await create().expect(201)).body.plan_id;
      await http().post(`/rehearsals/plans/${planId}/close`).set(owner).expect(400);
      await http().post(`/rehearsals/plans/${planId}/close`).set(as('beto')).expect(403);
      await vote('ana', planId, []).expect(200);
      expect((await vote('beto', planId, []).expect(200)).body.status).toBe('no_agreement');
    });

    it('al vencer el plazo reserva una sola vez aunque el cierre se dispare en paralelo', async () => {
      const planId = (await create().expect(201)).body.plan_id;
      const [{ rehearsal_options: options }] = (await overview()).plans;
      await vote('ana', planId, [options[0].option_id]).expect(200);
      await db.rehearsal_plans.update({ where: { plan_id: planId }, data: { closes_at: new Date(Date.now() - 1000) } });
      const before = await db.bookings.count();
      const service = app.get(RehearsalsService);
      await Promise.all([service.closeExpiredPlans(), service.closeExpiredPlans(), service.closeExpiredPlans()]);
      expect(await db.bookings.count()).toBe(before + 1);
      expect((await overview()).plans[0].status).toBe('booked');
    });

    it('dos personas no pueden reservar el mismo turno a la vez', async () => {
      const starts = new Date(wallClockNow().getTime() + 40 * 24 * HOUR);
      const hold = (who: string) => http().post('/bookings/hold').set(as(who))
        .send({ room_id: roomId, starts_at: starts, ends_at: new Date(starts.getTime() + HOUR) });
      const results = await Promise.all([hold('ana'), hold('beto'), hold('caro')]);
      expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409]);
    });
  });

  describe('SOS músico', () => {
    let bandId: string;
    let drums: string;
    const names = ['dani', 'eva', 'fede'];
    const soon = () => new Date(Date.now() + 26 * HOUR);
    const create = (body: object = {}) =>
      http().post(`/sos/bands/${bandId}`).set(as('ana')).send({ instrument_id: drums, starts_at: soon(), ...body });
    const act = (who: string, id: string, action: string) => http().post(`/sos/${id}/${action}`).set(as(who));
    const alerts = (who: string, type: string) =>
      db.notifications.count({ where: { user_id: users[who].id, notification_type: type } });

    beforeAll(async () => {
      bandId = (await http().post('/bands').set(as('ana')).send({ name: `Sos ${run}` }).expect(201)).body.band_id;
      drums = (await db.instrument.create({ data: { name: `Bateria ${run}`, normalized_name: `bateria_${run}`, external_id: randomUUID() } })).instrument_id;
      for (const name of names) {
        await signUp(name);
        await db.musician_instrument.create({
          data: { user_id: users[name].id, instrument_id: drums, level: name === 'fede' ? 'Principiante' : 'Avanzado' },
        });
      }
    });

    it('avisa solo a quienes pueden cubrirlo', async () => {
      await http().post(`/sos/bands/${bandId}`).set(as('dani')).send({ instrument_id: drums, starts_at: soon() }).expect(403);
      await create({ starts_at: new Date(Date.now() - HOUR) }).expect(400);

      // eva cargó disponibilidad, pero no para ese día
      const day = wallClockNow(soon()).getUTCDay();
      await http().put('/rehearsals/availability').set(as('eva'))
        .send({ slots: [{ day_of_week: (day + 3) % 7, start_minute: 0, end_minute: 1440 }] }).expect(200);
      const { body } = await create({ min_level: 'Intermedio' }).expect(201);
      expect(body.notified).toBe(1);
      expect(await alerts('dani', 'sos_received')).toBe(1);
      expect(await alerts('eva', 'sos_received')).toBe(0);
      expect((await http().get('/sos').set(as('fede')).expect(200)).body.open).toEqual([]);
      await act('fede', body.sos.sos_id, 'accept').expect(403);
      await act('ana', body.sos.sos_id, 'cancel').expect(201);
    });

    it('si aceptan dos a la vez entra uno solo, y pasa al chat hasta que se libera', async () => {
      const id = (await create().expect(201)).body.sos.sos_id;
      const results = await Promise.all([act('dani', id, 'accept'), act('eva', id, 'accept')]);
      expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
      const winner = results[0].status === 201 ? 'dani' : 'eva';
      const conv = results.find((r) => r.status === 201)!.body.conversation_id;
      const read = () => http().get(`/chat/conversations/${conv}/messages`).set(as(winner));
      await read().expect(200);
      expect(await alerts('ana', 'sos_accepted')).toBe(1);

      await act('dani', id, 'release').expect(403);
      await act('ana', id, 'release').expect(201);
      await read().expect(403);
      expect((await http().get('/sos').set(as(winner)).expect(200)).body.open).toHaveLength(1);

      await act(winner, id, 'accept').expect(201);
      await act(winner, id, 'withdraw').expect(201);
      await act(winner, id, 'accept').expect(201);
      await db.sos_requests.update({ where: { sos_id: id }, data: { starts_at: new Date(Date.now() - 25 * HOUR) } });
      await app.get(SosService).closePastRequests();
      await read().expect(403);
    });
  });

  describe('Eventos públicos', () => {
    it('muestra los públicos sin sesión y nunca los privados', async () => {
      const create = (title: string, visibility: string) => http().post('/events').set(as('caro'))
        .send({ title, visibility, starts_at: new Date(Date.now() + 24 * HOUR) }).expect(201);
      const pub = (await create(`Pub ${run}`, 'public')).body.event_id;
      const priv = (await create(`Priv ${run}`, 'private')).body.event_id;

      const ids = (await http().get('/public/events?limit=50').expect(200)).body.map((e: any) => e.event_id);
      expect(ids).toContain(pub);
      expect(ids).not.toContain(priv);
      const filtered = (await http().get('/public/events?limit=50&visibility=private').expect(200)).body;
      expect(filtered.map((e: any) => e.event_id)).not.toContain(priv);
      await http().get(`/public/events/${pub}`).expect(200);
      await http().get(`/public/events/${priv}`).expect(404);
      const suggested = (await http().get('/discovery/events').set(as('beto')).expect(200)).body;
      expect(suggested.map((e: any) => e.event_id)).not.toContain(priv);
      await http().get('/events').expect(401);
    });
  });

  describe('Moderación', () => {
    it('solo un administrador ve y resuelve reportes', async () => {
      const report = (await http().post('/reviews/reports').set(as('ana'))
        .send({ target_type: 'user', target_id: users.caro.id, reason: 'Spam' }).expect(201)).body;
      await http().get('/reviews/reports').set(as('beto')).expect(403);
      await db.user_roles.create({ data: { user_id: users.beto.id, role: 'ADMIN' } });
      const list = (await http().get('/reviews/reports').set(as('beto')).expect(200)).body;
      expect(list.map((r: any) => r.report_id)).toContain(report.report_id);
      const resolve = () => http().patch(`/reviews/reports/${report.report_id}`).set(as('beto')).send({ status: 'resolved' });
      await resolve().expect(200);
      await resolve().expect(404);
      const me = (await http().get('/auth/me').set(as('beto')).expect(200)).body;
      expect(me.user_roles[0].role).toBe('MUSICIAN');
    });
  });

  describe('Baja de cuenta', () => {
    it('no deja si hay reservas activas', async () => {
      await booking('caro', 90);
      await http().delete('/auth/delete').set(as('caro')).expect(409);
      await http().delete('/auth/delete').set(as('sala')).expect(409);
    });

    it('borra los datos personales, conserva la reserva y traspasa las bandas', async () => {
      await db.bookings.updateMany({ where: { status: { in: ['hold', 'confirmed'] } }, data: { status: 'completed' } });
      await http().delete('/auth/delete').set(as('beto')).expect(200);
      const user = await db.users.findUniqueOrThrow({ where: { user_id: users.beto.id }, include: { musician_profile: true, sessions: true, bookings: true } });
      expect(user).toMatchObject({ display_name: 'Usuario eliminado', is_active: false, musician_profile: null, sessions: [] });
      expect(user.email).not.toContain('beto');
      expect(user.bookings.length).toBeGreaterThan(0);
      expect(await db.bands.count({ where: { owner_user_id: users.beto.id } })).toBe(0);
      await http().get('/auth/me').set(as('beto')).expect(401);
      await http().delete('/auth/delete').set(as('sala')).expect(200);
    });
  });

  it('limita los intentos de login', async () => {
    const attempt = () => http().post('/auth/login').send({ email: 'nadie@test.com', password: 'x12345678' });
    let last = 0;
    for (let i = 0; i < 12; i++) last = (await attempt()).status;
    expect(last).toBe(429);
  });
});
