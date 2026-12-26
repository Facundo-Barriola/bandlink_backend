import {
  Injectable,
  InternalServerErrorException,
  NotFoundException,
  ForbiddenException,
  Logger,
} from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from 'src/prisma/prisma.service';
import { PushService } from './push.service';
import { RegisterPushDTO } from './dto/register-push.dto';
import { NotificationsGateway } from './notifications.gateway';


const PUSH_TITLES: Record<string, string> = {
  friend_request: 'Nueva solicitud de amistad',
  friend_request_accepted: 'Solicitud aceptada',
  new_follower: 'Nuevo seguidor',
  booking_confirmed: 'Reserva confirmada',
  booking_cancelled: 'Reserva cancelada',
  payment_approved: 'Pago aprobado',
  payment_rejected: 'Pago rechazado',
  band_invite: 'Invitación a banda',
  event_reminder: 'Recordatorio de evento',
  new_message: 'Nuevo mensaje',
  booking_reminder: 'Recordatorio de reserva',
  payment_refunded: 'Reembolso realizado',
  band_ownership_received: 'Ahora sos dueño de la banda',
  event_published: 'Nuevo evento',
  rehearsal_plan_created: 'Votá cuándo ensayar',
  rehearsal_booked: 'Ensayo reservado',
  rehearsal_failed: 'No se pudo reservar el ensayo',
  sos_received: 'SOS músico',
  sos_accepted: 'Encontramos reemplazo',
  sos_withdrawn: 'Tu reemplazo se bajó',
  event_suggested: 'Un evento que te puede interesar',
};

const NOTIFICATION_SELECT = {
  notification_id: true,
  notification_type: true,
  payload: true,
  read_at: true,
  created_at: true,
} satisfies Prisma.notificationsSelect;

/** Claves del payload que identifican a la persona que generó la notificación. */
type BookingCtx = {
  booking_id: string;
  starts_at: Date | null;
  rehearsal_rooms: { name: string | null; studios: { studio_id: string; name: string | null } | null } | null;
};

const USER_KEYS = ['from_user_id', 'by_user_id', 'follower_user_id', 'sender_user_id', 'user_id'];

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(private readonly prisma: PrismaService,
    private readonly push: PushService,
    private readonly gateway: NotificationsGateway,
  ) {}

  /**
   * @param groupBy clave del payload (ej. 'conversation_id'). Si ya hay una notificación
   *   SIN LEER del mismo tipo con el mismo valor, se actualiza (y se suma `count`) en vez
   *   de crear otra. Evita una notificación por cada mensaje de un chat.
   */
  async createNotification(
    userId: string,
    type: string,
    payload: Prisma.InputJsonValue = {},
    groupBy?: string,
  ): Promise<void> {
    try {
      const groupValue =
        groupBy && payload && typeof payload === 'object' && !Array.isArray(payload)
          ? (payload as Record<string, unknown>)[groupBy]
          : undefined;

      const existing =
        typeof groupValue === 'string'
          ? await this.prisma.notifications.findFirst({
              where: {
                user_id: userId,
                notification_type: type,
                read_at: null,
                payload: { path: [groupBy!], equals: groupValue },
              },
              select: { notification_id: true, payload: true },
              orderBy: { created_at: 'desc' },
            })
          : null;

      const created = existing
        ? await this.prisma.notifications.update({
            where: { notification_id: existing.notification_id },
            data: {
              payload: {
                ...(payload as Record<string, unknown>),
                count: Number((existing.payload as Record<string, unknown> | null)?.count ?? 1) + 1,
              } as Prisma.InputJsonValue,
              created_at: new Date(),
            },
            select: NOTIFICATION_SELECT,
          })
        : await this.prisma.notifications.create({
            data: {
              user_id: userId,
              notification_type: type,
              payload,
            },
            select: NOTIFICATION_SELECT,
          });
      // Tiempo real: se la mandamos ya enriquecida al usuario si está conectado
      const [enriched] = await this.enrich([created]);
      this.gateway.emitToUser(userId, 'notification', enriched);
    } catch (error) {
      console.error('ERROR CREATE NOTIFICATION =>', error);
    }
    this.sendPushToUser(userId, type, payload).catch(() => {});
  }

  async getMyNotifications(userId: string) {
    const rows = await this.prisma.notifications.findMany({
      where: {
        user_id: userId,
        created_at: {
          gte: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000),
        },
      },
      select: NOTIFICATION_SELECT,
      orderBy: { created_at: 'desc' },
      take: 50,
    });
    return this.enrich(rows);
  }

  /**
   * Los payloads solo guardan ids. Para mostrar textos como "Juan aceptó tu
   * solicitud" resolvemos en lote los nombres de usuarios, eventos, bandas y salas.
   */
  private async enrich<T extends { payload: Prisma.JsonValue | null }>(rows: T[]) {
    const userIds = new Set<string>();
    const eventIds = new Set<string>();
    const bandIds = new Set<string>();
    const studioIds = new Set<string>();
    const bookingIds = new Set<string>();

    const str = (v: unknown) => (typeof v === 'string' && v.length > 0 ? v : null);

    for (const r of rows) {
      const p = (r.payload ?? {}) as Record<string, unknown>;
      for (const k of USER_KEYS) { const v = str(p[k]); if (v) userIds.add(v); }
      const ev = str(p.event_id); if (ev) eventIds.add(ev);
      const bd = str(p.band_id); if (bd) bandIds.add(bd);
      const st = str(p.studio_id); if (st) studioIds.add(st);
      const bk = str(p.booking_id); if (bk) bookingIds.add(bk);
    }

    try {
      const [users, events, bands, studios, bookings] = await Promise.all([
        userIds.size
          ? this.prisma.users.findMany({ where: { user_id: { in: [...userIds] } }, select: { user_id: true, display_name: true, username: true } })
          : [],
        eventIds.size
          ? this.prisma.events.findMany({ where: { event_id: { in: [...eventIds] } }, select: { event_id: true, title: true } })
          : [],
        bandIds.size
          ? this.prisma.bands.findMany({ where: { band_id: { in: [...bandIds] } }, select: { band_id: true, name: true } })
          : [],
        studioIds.size
          ? this.prisma.studios.findMany({ where: { studio_id: { in: [...studioIds] } }, select: { studio_id: true, name: true } })
          : [],
        bookingIds.size
          ? this.prisma.bookings.findMany({
              where: { booking_id: { in: [...bookingIds] } },
              select: {
                booking_id: true,
                starts_at: true,
                rehearsal_rooms: { select: { name: true, studios: { select: { studio_id: true, name: true } } } },
              },
            })
          : [],
      ]);

      const userName = new Map<string, string>(users.map((u) => [u.user_id, u.display_name || u.username] as [string, string]));
      const eventTitle = new Map<string, string>(events.map((e) => [e.event_id, e.title] as [string, string]));
      const bandName = new Map<string, string>(bands.map((b) => [b.band_id, b.name] as [string, string]));
      const studioName = new Map<string, string>(studios.map((s) => [s.studio_id, s.name] as [string, string]));
      const bookingInfo = new Map<string, BookingCtx>(bookings.map((b) => [b.booking_id, b] as [string, BookingCtx]));

      return rows.map((r) => {
        const p = (r.payload ?? {}) as Record<string, unknown>;
        const actorId = USER_KEYS.map((k) => str(p[k])).find(Boolean) ?? null;
        const booking = str(p.booking_id) ? bookingInfo.get(str(p.booking_id)!) : undefined;
        return {
          ...r,
          context: {
            actor_name: actorId ? userName.get(actorId) ?? null : null,
            event_title: (str(p.event_id) && eventTitle.get(str(p.event_id)!)) || str(p.event_title),
            band_name: str(p.band_id) ? bandName.get(str(p.band_id)!) ?? null : null,
            studio_name:
              (str(p.studio_id) && studioName.get(str(p.studio_id)!)) ||
              booking?.rehearsal_rooms?.studios?.name ||
              str(p.studio_name),
            studio_id: str(p.studio_id) ?? booking?.rehearsal_rooms?.studios?.studio_id ?? null,
            room_name: booking?.rehearsal_rooms?.name ?? str(p.room_name),
            starts_at: booking?.starts_at?.toISOString() ?? str(p.starts_at),
          },
        };
      });
    } catch (error) {
      console.error('ERROR ENRICH NOTIFICATIONS =>', error);
      return rows.map((r) => ({ ...r, context: {} }));
    }
  }

  async markAsRead(userId: string, notificationId: string) {
    const notif = await this.prisma.notifications.findUnique({
      where: { notification_id: notificationId },
      select: { notification_id: true, user_id: true, read_at: true },
    });

    if (!notif) {
      throw new NotFoundException('Notificación no encontrada');
    }

    if (notif.user_id !== userId) {
      throw new ForbiddenException('No tienes acceso a esta notificación');
    }

    if (notif.read_at) {
      return { message: 'La notificación ya estaba marcada como leída' };
    }

    await this.prisma.notifications.update({
      where: { notification_id: notificationId },
      data: { read_at: new Date() },
    });

    return { message: 'Notificación marcada como leída' };
  }

  async markAllAsRead(userId: string) {
    const result = await this.prisma.notifications.updateMany({
      where: { user_id: userId, read_at: null },
      data: { read_at: new Date() },
    });

    return { message: `${result.count} notificaciones marcadas como leídas` };
  }

  /** Marca como leídas las notificaciones de un tipo asociadas a un valor del payload. */
  async markReadByPayload(userId: string, type: string, key: string, value: string) {
    await this.prisma.notifications.updateMany({
      where: {
        user_id: userId,
        notification_type: type,
        read_at: null,
        payload: { path: [key], equals: value },
      },
      data: { read_at: new Date() },
    });
  }

  async getUnreadCount(userId: string) {
    // Misma ventana que getMyNotifications: si no, el badge cuenta notificaciones que no se ven
    const count = await this.prisma.notifications.count({
      where: {
        user_id: userId,
        read_at: null,
        created_at: { gte: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000) },
      },
    });

    return { unread_count: count };
  }

    async registerPushToken(userId: string, dto: RegisterPushDTO) {
    await this.prisma.push_subscriptions.upsert({
      where: { platform_token: { platform: dto.platform, token: dto.token } },
      create: {
        user_id: userId,
        platform: dto.platform,
        token: dto.token,
        device_id: dto.device_id,
        is_active: true,
        last_seen_at: new Date(),
      },
      update: {
        user_id: userId,
        device_id: dto.device_id,
        is_active: true,
        last_seen_at: new Date(),
      },
    });

    return { message: 'Token registrado correctamente' };
  }

    async unregisterPushToken(userId: string, deviceId: string) {
    const subscription = await this.prisma.push_subscriptions.findFirst({
      where: { device_id: deviceId, user_id: userId, is_active: true },
      select: { subscription_id: true },
    });

    if (!subscription) throw new NotFoundException('Dispositivo no encontrado');

    await this.prisma.push_subscriptions.update({
      where: { subscription_id: subscription.subscription_id },
      data: { is_active: false },
    });

    return { message: 'Token desregistrado correctamente' };
  }

    private async sendPushToUser(
    userId: string,
    type: string,
    payload: Prisma.InputJsonValue,
  ): Promise<void> {
    if (!this.push.isAvailable()) return;

    const subscriptions = await this.prisma.push_subscriptions.findMany({
      where: { user_id: userId, is_active: true },
      select: { token: true },
    });

    const tokens = subscriptions.map((s) => s.token).filter((t): t is string => !!t);
    if (tokens.length === 0) return;

    const title = PUSH_TITLES[type] ?? 'BandLink';
    const body = this.buildPushBody(type, payload);

    const { failedTokens } = await this.push.sendToTokens(tokens, {
      title,
      body,
      data: {
        type,
        ...(typeof payload === 'object' && !Array.isArray(payload)
          ? (payload as Record<string, string>)
          : {}),
      },
    });

    if (failedTokens.length > 0) {
      await this.prisma.push_subscriptions.updateMany({
        where: { token: { in: failedTokens } },
        data: { is_active: false },
      });
    }
  }

    private buildPushBody(type: string, payload: Prisma.InputJsonValue): string {
    const p = (
      typeof payload === 'object' && !Array.isArray(payload) ? payload : {}
    ) as Record<string, unknown>;

    switch (type) {
      case 'friend_request':         return 'Alguien te envió una solicitud de amistad';
      case 'friend_request_accepted':return 'Tu solicitud de amistad fue aceptada';
      case 'new_follower':           return 'Alguien empezó a seguirte';
      case 'booking_confirmed':      return 'Tu reserva fue confirmada';
      case 'booking_cancelled':      return 'Tu reserva fue cancelada';
      case 'payment_approved':       return 'Tu pago fue aprobado';
      case 'payment_rejected':       return 'Tu pago fue rechazado';
      case 'band_invite':
        return p['band_name']
          ? `Te invitaron a unirte a ${p['band_name']}`
          : 'Te invitaron a unirte a una banda';
      case 'event_reminder':
        return p['event_title']
          ? `El evento "${p['event_title']}" está por comenzar`
          : 'Un evento está por comenzar';
      case 'booking_reminder':
        return p['studio_name']
          ? `Tu ensayo en ${p['studio_name']} empieza en 1 hora`
          : 'Tu reserva empieza en 1 hora';
      default: return 'Tenés una nueva notificación';
    }
  }
}