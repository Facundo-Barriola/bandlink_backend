import { ConflictException, Injectable } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { unlink } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { PrismaService } from 'src/prisma/prisma.service';
import { NotificationsService } from 'src/notifications/notifications.service';
import { RedisLocationService } from 'src/geo/redis-location.service';
import { wallClockNow } from 'src/common/wall-clock.util';

const BAND_MEMBER_ACTIVE = 'Activo';
const ACTIVE_BOOKING_STATUSES = ['hold', 'pending', 'pending_payment', 'confirmed'];

/**
 * Baja de cuenta (CU03 y CU06). Borra los datos personales y el contenido propio.
 * Las reservas y los pagos se conservan sin datos que identifiquen a la persona,
 * porque también pertenecen a la otra parte: por eso el usuario se anonimiza en
 * lugar de borrar la fila.
 */
@Injectable()
export class AccountService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly redisLocation: RedisLocationService,
  ) {}

  async deleteAccount(userId: string) {
    const activeBooking = await this.prisma.bookings.findFirst({
      where: {
        status: { in: ACTIVE_BOOKING_STATUSES },
        ends_at: { gt: wallClockNow() },
        OR: [{ user_id: userId }, { rehearsal_rooms: { studios: { owner_user_id: userId } } }],
      },
      select: { booking_id: true },
    });
    if (activeBooking) {
      throw new ConflictException(
        'Tenés reservas activas. Cancelalas desde Reservas antes de eliminar la cuenta.',
      );
    }

    const { files, cancelledEvents } = await this.prisma.$transaction(
      async (tx) => {
        const user = await tx.users.findUniqueOrThrow({
          where: { user_id: userId },
          select: {
            profile_picture_url: true,
            studios: { select: { studio_id: true, profile_picture_url: true } },
          },
        });

        // Bandas propias: pasan al integrante más antiguo; sin otros integrantes, se disuelven
        const ownedBands = await tx.bands.findMany({
          where: { owner_user_id: userId },
          select: { band_id: true },
        });
        for (const { band_id } of ownedBands) {
          const heir = await tx.band_members.findFirst({
            where: { band_id, left_at: null, status: BAND_MEMBER_ACTIVE, user_id: { not: userId } },
            orderBy: { joined_at: 'asc' },
            select: { band_member_id: true, user_id: true },
          });
          if (!heir) {
            await tx.bands.delete({ where: { band_id } });
            continue;
          }
          await tx.band_members.deleteMany({ where: { band_id, user_id: userId } });
          await tx.band_members.update({
            where: { band_member_id: heir.band_member_id },
            data: { role: 'owner' },
          });
          await tx.bands.update({ where: { band_id }, data: { owner_user_id: heir.user_id } });
        }

        // Eventos futuros: se cancelan y se avisa a los asistentes
        const futureEvents = await tx.events.findMany({
          where: { host_user_id: userId, is_cancelled: { not: true }, starts_at: { gt: new Date() } },
          select: {
            event_id: true,
            event_attendees: {
              where: { status: { not: 'declined' }, user_id: { not: userId } },
              select: { user_id: true },
            },
          },
        });
        await tx.events.updateMany({
          where: { event_id: { in: futureEvents.map((e) => e.event_id) } },
          data: { is_cancelled: true, cancel_reason: 'El organizador eliminó su cuenta' },
        });

        // Archivos subidos, salvo los que forman parte del perfil de una banda
        const media = await tx.media.findMany({
          where: {
            uploaded_by: userId,
            band_media: { none: {} },
            post_media: { none: {} },
            message_attachments: { none: {} },
          },
          select: { media_id: true, storage_key: true },
        });
        await tx.media.deleteMany({ where: { media_id: { in: media.map((m) => m.media_id) } } });

        const own = { where: { user_id: userId } };
        const either = <A extends string, B extends string>(a: A, b: B) =>
          ({ where: { OR: [{ [a]: userId }, { [b]: userId }] } }) as any;
        await tx.musician_profile.deleteMany(own);
        await tx.musician_instrument.deleteMany(own);
        await tx.musician_genre.deleteMany(own);
        await tx.musician_availability.deleteMany(own);
        await tx.rehearsal_responses.deleteMany(own);
        await tx.sos_requests.updateMany({
          where: { created_by: userId, status: { in: ['open', 'filled'] } },
          data: { status: 'cancelled' },
        });
        await tx.sos_requests.updateMany({
          where: { accepted_user_id: userId, status: 'filled' },
          data: { status: 'open', accepted_user_id: null, accepted_at: null },
        });
        await tx.band_members.deleteMany(own);
        await tx.opening_applications.deleteMany(own);
        await tx.band_invite.deleteMany(either('from_user_id', 'to_user_id'));
        await tx.event_attendees.deleteMany(own);
        await tx.event_invites.deleteMany(either('from_user_id', 'to_user_id'));
        await tx.friendships.deleteMany(either('user_id1', 'user_id2'));
        await tx.friend_requests.deleteMany(either('from_user_id', 'to_user_id'));
        await tx.blocks.deleteMany(either('blocker_user_id', 'blocked_user_id'));
        await tx.follows.deleteMany({
          where: {
            OR: [{ follower_user_id: userId }, { target_type: 'user', target_id: userId }],
          },
        });
        await tx.messages.deleteMany({ where: { sender_user_id: userId } });
        await tx.conversation_members.deleteMany(own);
        await tx.studio_reviews.deleteMany(own);
        await tx.user_reviews.deleteMany(either('user_reviewed_id', 'user_reviewer_id'));
        await tx.notifications.deleteMany(own);
        await tx.push_subscriptions.deleteMany(own);
        await tx.email_outbox.deleteMany(own);
        await tx.oauth_accounts.deleteMany(own);
        await tx.email_verification_tokens.deleteMany(own);
        await tx.password_reset_tokens.deleteMany(own);
        await tx.user_roles.deleteMany(own);
        await tx.sessions.deleteMany(own);

        const studioIds = user.studios.map((s) => s.studio_id);
        await tx.rehearsal_rooms.updateMany({
          where: { studio_id: { in: studioIds } },
          data: { is_active: false },
        });
        await tx.studios.updateMany({
          where: { studio_id: { in: studioIds } },
          data: {
            is_active: false,
            name: 'Sala eliminada',
            description: null,
            phone: null,
            place_id: null,
            profile_picture_url: null,
          },
        });

        await tx.users.update({
          where: { user_id: userId },
          data: {
            email: `${userId}@eliminado.invalid`,
            username: `eliminado_${userId.replace(/-/g, '')}`,
            display_name: 'Usuario eliminado',
            // No es un hash de bcrypt: ninguna contraseña puede coincidir
            password_hash: randomBytes(32).toString('hex'),
            bio: null,
            phone: null,
            birthdate: null,
            place_id: null,
            profile_picture_url: null,
            profile_visibility: 'private',
            is_active: false,
            email_verified: false,
          },
        });

        const pictures = [user.profile_picture_url, ...user.studios.map((s) => s.profile_picture_url)];
        return {
          files: [...media.map((m) => m.storage_key), ...pictures],
          cancelledEvents: futureEvents,
        };
      },
      { timeout: 30_000 },
    );

    // Lo que no está en la base va después de confirmar la transacción
    await Promise.all(
      files
        .filter((f): f is string => !!f)
        .map((f) => unlink(join(process.cwd(), 'uploads', 'media', basename(f))).catch(() => {})),
    );
    this.redisLocation.removeUserLocation(userId).catch(() => {});
    for (const event of cancelledEvents) {
      for (const { user_id } of event.event_attendees) {
        await this.notifications.createNotification(user_id, 'event_cancelled', {
          event_id: event.event_id,
        });
      }
    }

    return { message: 'Cuenta eliminada correctamente' };
  }
}
