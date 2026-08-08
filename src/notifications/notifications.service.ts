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
};

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(private readonly prisma: PrismaService,
    private readonly push: PushService,
  ) {}

  async createNotification(
    userId: string,
    type: string,
    payload: Prisma.InputJsonValue = {},
  ): Promise<void> {
    try {
      await this.prisma.notifications.create({
        data: {
          user_id: userId,
          notification_type: type,
          payload,
        },
      });
    } catch (error) {
      console.error('ERROR CREATE NOTIFICATION =>', error);
    }
    this.sendPushToUser(userId, type, payload).catch(() => {});
  }

  async getMyNotifications(userId: string) {
    return this.prisma.notifications.findMany({
      where: {
        user_id: userId,
        created_at: {
          gte: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000),
        },
      },
      select: {
        notification_id: true,
        notification_type: true,
        payload: true,
        read_at: true,
        created_at: true,
      },
      orderBy: { created_at: 'desc' },
      take: 50,
    });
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

  async getUnreadCount(userId: string) {
    const count = await this.prisma.notifications.count({
      where: { user_id: userId, read_at: null },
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