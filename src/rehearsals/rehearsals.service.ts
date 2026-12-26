import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { BookingsService } from 'src/bookings/bookings.service';
import { toPoint } from 'src/common/distance.util';
import { wallClockNow } from 'src/common/wall-clock.util';
import { Prisma } from 'src/generated/prisma/client';
import { NotificationsService } from 'src/notifications/notifications.service';
import { PrismaService } from 'src/prisma/prisma.service';
import { AvailabilityService } from './availability.service';
import { CreateRehearsalPlanDTO } from './dto/rehearsals.dto';
import { Interval, planRehearsal, PlannerRoom } from './rehearsal-planner';

const HOUR = 3_600_000;
const BAND_MEMBER_ACTIVE = 'Activo';
const VOTING_HOURS = 48;

type CloseReason = 'everyone_voted' | 'manual' | 'deadline';
type CloseResult = { status: 'booked' | 'no_agreement' | 'unavailable'; bookingId?: string };

/**
 * Ensayo inteligente: propone turnos cruzando la disponibilidad de la banda con las
 * salas libres, la banda vota y el turno ganador se reserva solo.
 */
@Injectable()
export class RehearsalsService {
  private readonly logger = new Logger(RehearsalsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly availability: AvailabilityService,
    private readonly bookings: BookingsService,
    private readonly notifications: NotificationsService,
  ) {}

  async getOverview(userId: string, bandId: string) {
    const memberIds = await this.getMemberIds(bandId);
    this.assertMember(memberIds, userId);

    const [members, plans] = await Promise.all([
      this.prisma.users.findMany({
        where: { user_id: { in: memberIds } },
        select: {
          user_id: true,
          username: true,
          display_name: true,
          _count: { select: { musician_availability: true } },
        },
      }),
      this.prisma.rehearsal_plans.findMany({
        where: { band_id: bandId },
        orderBy: { created_at: 'desc' },
        take: 5,
        select: {
          plan_id: true,
          created_by: true,
          duration_minutes: true,
          status: true,
          closes_at: true,
          created_at: true,
          bookings: { select: { booking_id: true, room_id: true, starts_at: true, status: true } },
          rehearsal_responses: { select: { user_id: true, option_ids: true } },
          rehearsal_options: {
            orderBy: { position: 'asc' },
            select: {
              option_id: true,
              room_id: true,
              starts_at: true,
              ends_at: true,
              price: true,
              avg_distance_km: true,
              available_user_ids: true,
              rehearsal_rooms: {
                select: { name: true, studios: { select: { studio_id: true, name: true } } },
              },
            },
          },
        },
      }),
    ]);

    return {
      members: members.map(({ _count, ...m }) => ({
        ...m,
        has_availability: _count.musician_availability > 0,
      })),
      votes_needed: this.votesNeeded(memberIds.length),
      plans: plans.map(({ rehearsal_responses, ...plan }) => {
        const responses = rehearsal_responses.filter((r) => memberIds.includes(r.user_id));
        return {
          ...plan,
          responded_user_ids: responses.map((r) => r.user_id),
          my_option_ids: responses.find((r) => r.user_id === userId)?.option_ids ?? null,
          rehearsal_options: plan.rehearsal_options.map((o) => ({
            ...o,
            votes: responses.filter((r) => r.option_ids.includes(o.option_id)).length,
          })),
        };
      }),
    };
  }

  async createPlan(userId: string, bandId: string, dto: CreateRehearsalPlanDTO) {
    const memberIds = await this.getMemberIds(bandId);
    this.assertMember(memberIds, userId);

    const [members, rooms] = await Promise.all([
      this.availability.loadMembers(memberIds),
      this.loadRooms(dto),
    ]);
    if (members.every((m) => m.slots.length === 0)) {
      throw new BadRequestException('Todavía nadie de la banda cargó su disponibilidad');
    }

    const options = planRehearsal({
      rooms,
      members,
      now: wallClockNow(),
      days: dto.days,
      durationMinutes: dto.duration_minutes,
    });
    if (options.length === 0) {
      throw new BadRequestException(
        'No encontramos turnos en los que pueda al menos la mitad de la banda. Probá con más días, menos horas u otro precio.',
      );
    }

    // La votación cierra antes del primer turno propuesto, para llegar a reservarlo
    const firstStart = Math.min(...options.map((o) => o.starts_at.getTime()));
    const untilFirst = firstStart - wallClockNow().getTime() - 2 * HOUR;
    const closesAt = new Date(Date.now() + Math.min(VOTING_HOURS * HOUR, Math.max(untilFirst, HOUR)));

    const plan = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${bandId}))`;
      const open = await tx.rehearsal_plans.findFirst({
        where: { band_id: bandId, status: 'voting' },
        select: { plan_id: true },
      });
      if (open) throw new ConflictException('La banda ya tiene una votación abierta');

      return tx.rehearsal_plans.create({
        data: {
          band_id: bandId,
          created_by: userId,
          duration_minutes: dto.duration_minutes,
          closes_at: closesAt,
          rehearsal_options: { create: options.map((o, position) => ({ ...o, position })) },
        },
        select: { plan_id: true },
      });
    });

    await this.notify(memberIds.filter((id) => id !== userId), 'rehearsal_plan_created', {
      band_id: bandId,
      from_user_id: userId,
    });
    return plan;
  }

  async respond(userId: string, planId: string, optionIds: string[]) {
    const plan = await this.prisma.rehearsal_plans.findUnique({
      where: { plan_id: planId },
      select: {
        band_id: true,
        status: true,
        rehearsal_options: { select: { option_id: true } },
      },
    });
    if (!plan) throw new NotFoundException('Votación no encontrada');
    const memberIds = await this.getMemberIds(plan.band_id);
    this.assertMember(memberIds, userId);
    if (plan.status !== 'voting') throw new BadRequestException('La votación ya cerró');

    const valid = plan.rehearsal_options.map((o) => o.option_id);
    if (optionIds.some((id) => !valid.includes(id))) {
      throw new BadRequestException('Una de las opciones no es de esta votación');
    }

    await this.prisma.rehearsal_responses.upsert({
      where: { plan_id_user_id: { plan_id: planId, user_id: userId } },
      create: { plan_id: planId, user_id: userId, option_ids: optionIds },
      update: { option_ids: optionIds, responded_at: new Date() },
    });

    const responded = await this.prisma.rehearsal_responses.count({
      where: { plan_id: planId, user_id: { in: memberIds } },
    });
    const result = responded >= memberIds.length ? await this.close(planId, 'everyone_voted') : null;
    return { status: result?.status ?? 'voting' };
  }

  /** Quien la propuso (o el dueño) no espera al resto y reserva lo más votado. */
  async closeNow(userId: string, planId: string) {
    await this.getManagedPlan(userId, planId);
    const result = await this.close(planId, 'manual');
    if (!result) throw new BadRequestException('La votación ya cerró');
    return { status: result.status };
  }

  async cancelPlan(userId: string, planId: string) {
    await this.getManagedPlan(userId, planId);
    const { count } = await this.prisma.rehearsal_plans.updateMany({
      where: { plan_id: planId, status: 'voting' },
      data: { status: 'cancelled', closed_at: new Date() },
    });
    if (count === 0) throw new BadRequestException('La votación ya cerró');
    return { status: 'cancelled' };
  }

  @Cron(CronExpression.EVERY_5_MINUTES)
  async closeExpiredPlans() {
    const expired = await this.prisma.rehearsal_plans.findMany({
      where: { status: 'voting', closes_at: { lte: new Date() } },
      select: { plan_id: true },
      take: 50,
    });
    for (const { plan_id } of expired) {
      await this.close(plan_id, 'deadline').catch((e) =>
        this.logger.error(`No se pudo cerrar la votación ${plan_id}`, e),
      );
    }
  }

  /**
   * Cierra la votación y reserva la opción más votada que siga libre. Todo ocurre en
   * una transacción con la fila bloqueada: aunque el último voto y el cron lleguen
   * juntos, se hace una sola reserva. Devuelve null si ya estaba cerrada.
   */
  private async close(planId: string, reason: CloseReason): Promise<CloseResult | null> {
    const closed = await this.prisma.$transaction(
      async (tx) => {
        const [locked] = await tx.$queryRaw<{ status: string }[]>`
          SELECT status FROM bands.rehearsal_plans WHERE plan_id = ${planId}::uuid FOR UPDATE`;
        if (locked?.status !== 'voting') return null;

        const plan = await tx.rehearsal_plans.findUniqueOrThrow({
          where: { plan_id: planId },
          select: {
            band_id: true,
            created_by: true,
            bands: { select: { name: true, owner_user_id: true } },
            rehearsal_options: { orderBy: { position: 'asc' } },
            rehearsal_responses: { select: { user_id: true, option_ids: true } },
          },
        });
        const memberIds = await this.getMemberIds(plan.band_id, tx);
        const votes = (optionId: string) =>
          plan.rehearsal_responses.filter(
            (r) => memberIds.includes(r.user_id) && r.option_ids.includes(optionId),
          ).length;
        const winners = plan.rehearsal_options
          .map((option) => ({ option, votes: votes(option.option_id) }))
          .filter((w) => w.votes >= this.votesNeeded(memberIds.length))
          .sort((a, b) => b.votes - a.votes);

        if (winners.length === 0 && reason === 'manual') {
          throw new BadRequestException('Ninguna opción tiene todavía los votos de la mitad de la banda');
        }

        // Si quien la propuso ya no está en la banda, la reserva va a nombre del dueño
        const bookedBy = memberIds.includes(plan.created_by) ? plan.created_by : plan.bands.owner_user_id;
        let bookingId: string | undefined;
        for (const { option } of winners) {
          bookingId = await this.tryBook(tx, bookedBy, option, plan.bands.name);
          if (bookingId) break;
        }

        const status: CloseResult['status'] = bookingId
          ? 'booked'
          : winners.length > 0
            ? 'unavailable'
            : 'no_agreement';
        await tx.rehearsal_plans.update({
          where: { plan_id: planId },
          data: { status, booking_id: bookingId, closed_at: new Date() },
        });
        return { status, bookingId, bandId: plan.band_id, memberIds };
      },
      { timeout: 15_000 },
    );
    if (!closed) return null;

    await this.notify(
      closed.memberIds,
      closed.status === 'booked' ? 'rehearsal_booked' : 'rehearsal_failed',
      {
        band_id: closed.bandId,
        reason: closed.status,
        ...(closed.bookingId && { booking_id: closed.bookingId }),
      },
    );
    return { status: closed.status, bookingId: closed.bookingId };
  }

  /** undefined si alguien ocupó el turno mientras la banda votaba. */
  private async tryBook(
    tx: Prisma.TransactionClient,
    userId: string,
    option: { room_id: string; starts_at: Date; ends_at: Date },
    bandName: string,
  ) {
    try {
      const booking = await this.bookings.createConfirmedBooking(tx, {
        userId,
        roomId: option.room_id,
        startsAt: option.starts_at,
        endsAt: option.ends_at,
        notes: `Ensayo de ${bandName}`,
      });
      return booking.booking_id;
    } catch (error) {
      if (error instanceof ConflictException || error instanceof BadRequestException) return undefined;
      throw error;
    }
  }

  private async loadRooms(dto: CreateRehearsalPlanDTO): Promise<PlannerRoom[]> {
    const now = wallClockNow();
    const until = new Date(now.getTime() + (dto.days + 1) * 24 * HOUR);
    const rooms = await this.prisma.rehearsal_rooms.findMany({
      where: {
        is_active: true,
        studios: { is_active: { not: false } },
        base_hourly_price: { gt: 0, ...(dto.max_hourly_price && { lte: dto.max_hourly_price }) },
        room_availability_rules: { some: {} },
      },
      select: {
        room_id: true,
        base_hourly_price: true,
        min_booking_minutes: true,
        studios: { select: { places: { select: { lat: true, lng: true } } } },
        room_availability_rules: { select: { day_of_week: true, start_time: true, end_time: true } },
        room_blocks: {
          where: { ends_at: { gt: now }, starts_at: { lt: until } },
          select: { starts_at: true, ends_at: true },
        },
        bookings: {
          where: {
            ends_at: { gt: now },
            starts_at: { lt: until },
            status: { in: ['hold', 'pending', 'pending_payment', 'confirmed'] },
          },
          select: { starts_at: true, ends_at: true },
        },
      },
      take: 500,
    });

    const minutes = (time: Date) => time.getUTCHours() * 60 + time.getUTCMinutes();
    const interval = (i: { starts_at: Date; ends_at: Date }): Interval => ({
      start: i.starts_at.getTime(),
      end: i.ends_at.getTime(),
    });
    return rooms.map((r) => ({
      room_id: r.room_id,
      hourly_price: Number(r.base_hourly_price),
      min_minutes: r.min_booking_minutes ?? 0,
      location: toPoint(r.studios.places),
      rules: r.room_availability_rules.flatMap((rule) =>
        rule.day_of_week !== null && rule.start_time && rule.end_time
          ? [{ day: rule.day_of_week, start: minutes(rule.start_time), end: minutes(rule.end_time) }]
          : [],
      ),
      busy: [...r.room_blocks, ...r.bookings].map(interval),
    }));
  }

  private votesNeeded(members: number) {
    return Math.max(1, Math.ceil(members / 2));
  }

  private async getMemberIds(bandId: string, db: Prisma.TransactionClient = this.prisma) {
    const members = await db.band_members.findMany({
      where: { band_id: bandId, left_at: null, status: BAND_MEMBER_ACTIVE },
      select: { user_id: true },
    });
    return members.map((m) => m.user_id);
  }

  private assertMember(memberIds: string[], userId: string) {
    if (!memberIds.includes(userId)) {
      throw new ForbiddenException('Solo para integrantes de la banda');
    }
  }

  private async getManagedPlan(userId: string, planId: string) {
    const plan = await this.prisma.rehearsal_plans.findUnique({
      where: { plan_id: planId },
      select: { created_by: true, bands: { select: { owner_user_id: true } } },
    });
    if (!plan) throw new NotFoundException('Votación no encontrada');
    if (plan.created_by !== userId && plan.bands.owner_user_id !== userId) {
      throw new ForbiddenException('Solo quien propuso el ensayo o el dueño de la banda pueden hacerlo');
    }
  }

  private async notify(userIds: string[], type: string, payload: Prisma.InputJsonObject) {
    await Promise.all(userIds.map((id) => this.notifications.createNotification(id, type, payload)));
  }
}
