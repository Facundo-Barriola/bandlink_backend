import { BadRequestException, Injectable } from '@nestjs/common';
import { PrismaService } from 'src/prisma/prisma.service';
import { toPoint } from 'src/common/distance.util';
import { wallClockNow } from 'src/common/wall-clock.util';
import { UpdateAvailabilityDTO } from './dto/rehearsals.dto';
import { Interval, mergeSlots, PlannerMember } from './rehearsal-planner';

const DAY = 86_400_000;

@Injectable()
export class AvailabilityService {
  constructor(private readonly prisma: PrismaService) {}

  async getMine(userId: string) {
    const user = await this.prisma.users.findUniqueOrThrow({
      where: { user_id: userId },
      select: {
        places: { select: { place_id: true, name: true, city: true, lat: true, lng: true } },
        musician_availability: {
          select: { day_of_week: true, start_minute: true, end_minute: true },
          orderBy: [{ day_of_week: 'asc' }, { start_minute: 'asc' }],
        },
      },
    });
    return { slots: user.musician_availability, place: user.places };
  }

  async updateMine(userId: string, dto: UpdateAvailabilityDTO) {
    if (dto.slots.some((s) => s.end_minute <= s.start_minute)) {
      throw new BadRequestException('Cada franja tiene que terminar después de empezar');
    }
    if (dto.place_id) {
      const place = await this.prisma.places.findUnique({
        where: { place_id: dto.place_id },
        select: { place_id: true },
      });
      if (!place) throw new BadRequestException('Lugar no encontrado');
    }

    const slots = mergeSlots(
      dto.slots.map((s) => ({ day: s.day_of_week, start: s.start_minute, end: s.end_minute })),
    );
    await this.prisma.$transaction([
      this.prisma.musician_availability.deleteMany({ where: { user_id: userId } }),
      this.prisma.musician_availability.createMany({
        data: slots.map((s) => ({
          user_id: userId,
          day_of_week: s.day,
          start_minute: s.start,
          end_minute: s.end,
        })),
      }),
      ...(dto.place_id !== undefined
        ? [
            this.prisma.users.update({
              where: { user_id: userId },
              data: { place_id: dto.place_id },
              select: { user_id: true },
            }),
          ]
        : []),
    ]);
    return this.getMine(userId);
  }

  /** Disponibilidad, zona y compromisos ya tomados de un grupo de músicos (hora de pared). */
  async loadMembers(userIds: string[]): Promise<PlannerMember[]> {
    const now = wallClockNow();
    const [users, bookings, memberships, sos] = await Promise.all([
      this.prisma.users.findMany({
        where: { user_id: { in: userIds } },
        select: {
          user_id: true,
          places: { select: { lat: true, lng: true } },
          musician_availability: { select: { day_of_week: true, start_minute: true, end_minute: true } },
        },
      }),
      this.prisma.bookings.findMany({
        where: {
          user_id: { in: userIds },
          status: { in: ['pending', 'pending_payment', 'confirmed'] },
          ends_at: { gt: now },
        },
        select: { user_id: true, starts_at: true, ends_at: true },
      }),
      this.prisma.band_members.findMany({
        where: { user_id: { in: userIds }, left_at: null },
        select: { user_id: true, band_id: true },
      }),
      this.prisma.sos_requests.findMany({
        where: { accepted_user_id: { in: userIds }, status: 'filled', starts_at: { gt: new Date(Date.now() - DAY) } },
        select: { accepted_user_id: true, starts_at: true },
      }),
    ]);

    // Los ensayos de sus otras bandas están reservados a nombre de otro integrante
    const plans = await this.prisma.rehearsal_plans.findMany({
      where: {
        band_id: { in: [...new Set(memberships.map((m) => m.band_id))] },
        status: 'booked',
        bookings: { status: { in: ['pending_payment', 'confirmed'] }, ends_at: { gt: now } },
      },
      select: { band_id: true, bookings: { select: { starts_at: true, ends_at: true } } },
    });

    const busy = new Map<string, Interval[]>(userIds.map((id) => [id, []]));
    const add = (userId: string, start: Date, end: Date) =>
      busy.get(userId)?.push({ start: start.getTime(), end: end.getTime() });

    for (const b of bookings) add(b.user_id, b.starts_at, b.ends_at);
    for (const plan of plans) {
      for (const m of memberships) {
        if (m.band_id === plan.band_id && plan.bookings) {
          add(m.user_id, plan.bookings.starts_at, plan.bookings.ends_at);
        }
      }
    }
    for (const s of sos) {
      // Una fecha no tiene hora de fin: se reservan 4 horas desde que empieza
      const start = wallClockNow(s.starts_at);
      add(s.accepted_user_id!, start, new Date(start.getTime() + 4 * 3_600_000));
    }

    return users.map((u) => ({
      user_id: u.user_id,
      location: toPoint(u.places),
      slots: u.musician_availability.map((a) => ({
        day: a.day_of_week,
        start: a.start_minute,
        end: a.end_minute,
      })),
      busy: busy.get(u.user_id) ?? [],
    }));
  }
}
