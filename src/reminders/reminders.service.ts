import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { PrismaService } from 'src/prisma/prisma.service';
import { wallClockNow } from 'src/common/wall-clock.util';
import { NotificationsService } from 'src/notifications/notifications.service';

@Injectable()
export class RemindersService {
  private readonly logger = new Logger(RemindersService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  // Se ejecuta cada 5 minutos y avisa a los usuarios de eventos que empiezan en ~1 hora
  @Cron(CronExpression.EVERY_5_MINUTES)
  async sendEventReminders() {
    const now = new Date();
    const windowStart = new Date(now.getTime() + 55 * 60 * 1000);
    const windowEnd   = new Date(now.getTime() + 65 * 60 * 1000);

    const events = await this.prisma.events.findMany({
      where: {
        is_cancelled: false,
        starts_at: { gte: windowStart, lte: windowEnd },
      },
      select: {
        event_id: true,
        title: true,
        starts_at: true,           
        event_attendees: {
          select: { user_id: true },
        },
      },
    });

    for (const event of events) {
      for (const attendee of event.event_attendees) {
        const alreadySent = await this.prisma.notifications.findFirst({
          where: {
            user_id: attendee.user_id,
            notification_type: 'event_reminder',
            created_at: { gte: new Date(now.getTime() - 2 * 60 * 60 * 1000) },
            payload: { path: ['event_id'], equals: event.event_id },
          },
          select: { notification_id: true },
        });

        if (alreadySent) continue;

        await this.notifications.createNotification(
          attendee.user_id,
          'event_reminder',
          {
            event_id: event.event_id,
            event_title: event.title,
            starts_at: event.starts_at ? event.starts_at.toISOString() : null,
          },
        );
      }
    }

    if (events.length > 0) {
      this.logger.log(`Recordatorios de eventos enviados: ${events.length} evento(s) próximos`);
    }
  }

  // Se ejecuta cada 5 minutos y avisa cuando falta ~1 hora para una reserva confirmada
  @Cron(CronExpression.EVERY_5_MINUTES)
  async sendBookingReminders() {
    const now = new Date();
    // Las reservas se guardan en hora de pared: hay que comparar con la misma convención
    const wallNow = wallClockNow(now);
    const windowStart = new Date(wallNow.getTime() + 55 * 60 * 1000);
    const windowEnd   = new Date(wallNow.getTime() + 65 * 60 * 1000);

    const bookings = await this.prisma.bookings.findMany({
      where: {
        status: 'confirmed',
        // El campo en el schema de bookings es starts_at, no start_time
        starts_at: { gte: windowStart, lte: windowEnd },
      },
      select: {
        booking_id: true,
        starts_at: true,           // DateTime (no nullable) en el schema
        user_id: true,
        rehearsal_plans: { select: { band_id: true } },
        rehearsal_rooms: {
          select: {
            name: true,
            studios: { select: { name: true } },
          },
        },
      },
    });

    for (const booking of bookings) {
      // Un ensayo reservado por votación es de toda la banda, no solo de quien figura en la reserva
      const bandId = booking.rehearsal_plans?.band_id;
      const members = bandId
        ? await this.prisma.band_members.findMany({
            where: { band_id: bandId, left_at: null },
            select: { user_id: true },
          })
        : [];

      for (const userId of new Set([booking.user_id, ...members.map((m) => m.user_id)])) {
        const alreadySent = await this.prisma.notifications.findFirst({
          where: {
            user_id: userId,
            notification_type: 'booking_reminder',
            created_at: { gte: new Date(now.getTime() - 2 * 60 * 60 * 1000) },
            payload: { path: ['booking_id'], equals: booking.booking_id },
          },
          select: { notification_id: true },
        });

        if (alreadySent) continue;

        await this.notifications.createNotification(userId, 'booking_reminder', {
          booking_id: booking.booking_id,
          studio_name: booking.rehearsal_rooms?.studios?.name ?? 'tu sala',
          room_name: booking.rehearsal_rooms?.name ?? '',
          starts_at: booking.starts_at.toISOString(),
        });
      }
    }

    if (bookings.length > 0) {
      this.logger.log(`Recordatorios de reservas enviados: ${bookings.length} reserva(s) próximas`);
    }
  }
}
