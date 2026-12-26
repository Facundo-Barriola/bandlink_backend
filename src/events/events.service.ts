import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
  ConflictException
} from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from 'src/prisma/prisma.service';
import { CreateEventDTO } from './dto/create-event.dto';
import { UpdateEventDTO } from './dto/update-event.dto';
import { CancelEventDTO } from './dto/cancel-event.dto';
import { SearchEventsDTO } from './dto/search-events.dto';
import { NotificationsService } from 'src/notifications/notifications.service';
import { ListEventsDTO } from './dto/list-events.dto';
import { InviteEventDTO } from './dto/invite-event.dto';
import { EventBandAttendanceDTO } from './dto/event-band-attendance.dto';

const EVENT_STATUS_ATTENDING = 'attending';
const EVENT_STATUS_SAVED = 'saved';
const EVENT_STATUS_DECLINED = 'declined';
const INVITE_STATUS_PENDING = 'pending';
const INVITE_STATUS_ACCEPTED = 'accepted';
const INVITE_STATUS_REJECTED = 'rejected';
const ACTIVE_MEMBER_STATUSES = ['ACTIVE', 'Activo', 'active'];
const BAND_MANAGER_ROLES = ['owner', 'admin'];
/** Tope de avisos por evento publicado, para no generar miles de notificaciones de una vez. */
const MAX_EVENT_ANNOUNCEMENTS = 500;

@Injectable()
export class EventsService {
  constructor(private readonly prisma: PrismaService,
    private readonly notificationsService: NotificationsService,
  ) { }

  async createEvent(userId: string, dto: CreateEventDTO) {
    try {
      const event = await this.prisma.$transaction(async (tx) => {
        await this.ensureDatesAreValid(dto.starts_at, dto.ends_at);
        await this.ensurePlaceExists(tx, dto.place_id);
        await this.ensureUserExists(tx, userId);

        if (dto.host_band_id) {
          await this.ensureBandMembership(tx, userId, dto.host_band_id);
        }

        return tx.events.create({
          data: {
            host_user_id: userId,
            host_band_id: dto.host_band_id ?? null,
            title: dto.title,
            description: dto.description ?? null,
            starts_at: dto.starts_at ?? null,
            ends_at: dto.ends_at ?? null,
            timezone: dto.timezone ?? null,
            capacity: dto.capacity ?? null,
            visibility: dto.visibility ?? 'public',
            place_id: dto.place_id ?? null,
          },
          select: this.eventSelect(),
        });
      });

      if (event.visibility === 'public') {
        this.announceEvent(event).catch((e) => console.error('ERROR ANNOUNCE EVENT =>', e));
      }

      return event;
    } catch (error) {
      if (
        error instanceof BadRequestException ||
        error instanceof NotFoundException ||
        error instanceof ForbiddenException
      ) {
        throw error;
      }

      console.error('ERROR CREATE EVENT =>', error);
      throw new InternalServerErrorException('Error al crear el evento');
    }
  }

  /**
   * Avisa de un evento público nuevo a los seguidores del organizador o la banda (CU46)
   * y a los músicos que comparten géneros con ellos (CU36).
   */
  private async announceEvent(event: {
    event_id: string;
    host_user_id: string;
    host_band_id: string | null;
  }) {
    const bandId = event.host_band_id;
    const [follows, members, hostGenres, bandGenres] = await Promise.all([
      this.prisma.follows.findMany({
        where: {
          users: { is_active: true },
          OR: [
            { target_type: 'user', target_id: event.host_user_id },
            ...(bandId ? [{ target_type: 'band', target_id: bandId }] : []),
          ],
        },
        select: { follower_user_id: true },
        take: MAX_EVENT_ANNOUNCEMENTS,
      }),
      bandId
        ? this.prisma.band_members.findMany({
            where: { band_id: bandId, left_at: null },
            select: { user_id: true },
          })
        : [],
      this.prisma.musician_genre.findMany({
        where: { user_id: event.host_user_id },
        select: { genre_id: true },
      }),
      bandId
        ? this.prisma.band_genres.findMany({
            where: { band_id: bandId },
            select: { genre_id: true },
          })
        : [],
    ]);

    const organizers = [event.host_user_id, ...members.map((m) => m.user_id)];
    const followers = [...new Set(follows.map((f) => f.follower_user_id))].filter(
      (id) => !organizers.includes(id),
    );

    // Los géneros de la banda mandan; si no cargó ninguno, los del organizador
    const genreIds = (bandGenres.length > 0 ? bandGenres : hostGenres).map((g) => g.genre_id);
    const interested =
      genreIds.length > 0 && followers.length < MAX_EVENT_ANNOUNCEMENTS
        ? await this.prisma.users.findMany({
            where: {
              is_active: true,
              user_id: { notIn: [...organizers, ...followers] },
              musician_genre: { some: { genre_id: { in: genreIds } } },
            },
            select: { user_id: true },
            take: MAX_EVENT_ANNOUNCEMENTS - followers.length,
          })
        : [];

    const payload = { event_id: event.event_id, ...(bandId && { band_id: bandId }) };
    await this.notifyUsers(followers, 'event_published', {
      ...payload,
      from_user_id: event.host_user_id,
    });
    await this.notifyUsers(interested.map((u) => u.user_id), 'event_suggested', payload);
  }

  /** Listado para visitantes sin cuenta (CU13): solo eventos públicos vigentes. */
  async getPublicEvents(query: ListEventsDTO) {
    return this.prisma.events.findMany({
      where: {
        ...this.baseEventsWhere({ ...query, visibility: undefined, include_cancelled: undefined }),
        starts_at: { gte: query.from ?? new Date(), ...(query.to && { lte: query.to }) },
        visibility: 'public',
      },
      select: this.publicEventSelect(),
      orderBy: { starts_at: 'asc' },
      take: Math.min(query.limit ?? 20, 50),
      skip: query.offset ?? 0,
    });
  }

  async getPublicEventById(eventId: string) {
    const event = await this.prisma.events.findFirst({
      where: { event_id: eventId, visibility: 'public' },
      select: this.publicEventSelect(),
    });
    // Mismo error si no existe o si es privado: no revelamos cuáles existen
    if (!event) throw new NotFoundException('Evento no encontrado');

    const attendingCount = await this.prisma.event_attendees.count({
      where: { event_id: eventId, status: EVENT_STATUS_ATTENDING },
    });
    return {
      ...event,
      attending_count: attendingCount,
      available_capacity:
        event.capacity != null ? Math.max(event.capacity - attendingCount, 0) : null,
    };
  }

  private publicEventSelect() {
    const { _count, ...select } = this.eventSelect();
    return { ...select, _count: { select: { event_attendees: true } } };
  }

  async getEvents(userId: string, query: ListEventsDTO) {
    try {
      const myBandIds = await this.getActiveBandIds(userId);

      return await this.prisma.events.findMany({
        where: this.visibleEventsWhere(userId, myBandIds, query),
        select: this.eventSelect(),
        orderBy: [
          { starts_at: 'asc' },
          { created_at: 'desc' },
        ],
        take: query.limit ?? 20,
        skip: query.offset ?? 0,
      });
    } catch (error) {
      if (this.isKnownHttpError(error)) {
        throw error;
      }

      console.error('ERROR GET EVENTS =>', error);
      throw new InternalServerErrorException('Error al obtener eventos');
    }
  }

  async getMyEvents(userId: string, query: ListEventsDTO) {
    try {
      const myBandIds = await this.getActiveBandIds(userId);

      return await this.prisma.events.findMany({
        where: {
          ...this.baseEventsWhere(query),
          OR: [
            { host_user_id: userId },
            ...(myBandIds.length > 0 ? [{ host_band_id: { in: myBandIds } }] : []),
          ],
        },
        select: this.eventSelect(),
        orderBy: [
          { starts_at: 'asc' },
          { created_at: 'desc' },
        ],
        take: query.limit ?? 20,
        skip: query.offset ?? 0,
      });
    } catch (error) {
      console.error('ERROR GET MY EVENTS =>', error);
      throw new InternalServerErrorException('Error al obtener tus eventos');
    }
  }

  async getSavedEvents(userId: string, query: ListEventsDTO) {
    try {
      const saved = await this.prisma.event_attendees.findMany({
        where: {
          user_id: userId,
          status: EVENT_STATUS_SAVED,
          events: this.baseEventsWhere(query),
        },
        select: {
          event_attendee_id: true,
          status: true,
          created_at: true,
          events: {
            select: this.eventSelect(),
          },
        },
        orderBy: { created_at: 'desc' },
        take: query.limit ?? 20,
        skip: query.offset ?? 0,
      });

      return saved.map((item) => ({
        event_attendee_id: item.event_attendee_id,
        status: item.status,
        saved_at: item.created_at,
        event: item.events,
      }));
    } catch (error) {
      console.error('ERROR GET SAVED EVENTS =>', error);
      throw new InternalServerErrorException('Error al obtener eventos guardados');
    }
  }
  async getEventById(userId: string, eventId: string) {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const event = await this.getVisibleEventOrThrow(tx, userId, eventId);
        return this.getEventWithUserState(tx, userId, event.event_id);
      });
    } catch (error) {
      if (this.isKnownHttpError(error)) {
        throw error;
      }

      console.error('ERROR GET EVENT BY ID =>', error);
      throw new InternalServerErrorException('Error al obtener el evento');
    }
  }
  async updateEvent(userId: string, eventId: string, dto: UpdateEventDTO) {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const event = await this.getOwnedEventOrThrow(tx, userId, eventId);

        if (event.is_cancelled) {
          throw new BadRequestException('No puedes editar un evento cancelado');
        }

        const nextStartsAt = dto.starts_at ?? event.starts_at ?? undefined;
        const nextEndsAt = dto.ends_at ?? event.ends_at ?? undefined;

        await this.ensureDatesAreValid(nextStartsAt, nextEndsAt);
        await this.ensurePlaceExists(tx, dto.place_id);

        if (dto.host_band_id !== undefined) {
          if (dto.host_band_id) {
            await this.ensureBandMembership(tx, userId, dto.host_band_id);
          }
        }

        return tx.events.update({
          where: {
            event_id: eventId,
          },
          data: {
            ...(dto.host_band_id !== undefined && {
              host_band_id: dto.host_band_id,
            }),
            ...(dto.title !== undefined && { title: dto.title }),
            ...(dto.description !== undefined && {
              description: dto.description,
            }),
            ...(dto.starts_at !== undefined && { starts_at: dto.starts_at }),
            ...(dto.ends_at !== undefined && { ends_at: dto.ends_at }),
            ...(dto.timezone !== undefined && { timezone: dto.timezone }),
            ...(dto.capacity !== undefined && { capacity: dto.capacity }),
            ...(dto.visibility !== undefined && { visibility: dto.visibility }),
            ...(dto.place_id !== undefined && { place_id: dto.place_id }),
            updated_at: new Date(),
          },
          select: this.eventSelect(),
        });
      });
    } catch (error) {
      if (
        error instanceof BadRequestException ||
        error instanceof NotFoundException ||
        error instanceof ForbiddenException
      ) {
        throw error;
      }

      console.error('ERROR UPDATE EVENT =>', error);
      throw new InternalServerErrorException(
        'Error al actualizar la información del evento',
      );
    }
  }

  async cancelEvent(userId: string, eventId: string, dto: CancelEventDTO) {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const event = await this.getOwnedEventOrThrow(tx, userId, eventId);

        if (event.is_cancelled) {
          throw new BadRequestException('El evento ya se encuentra cancelado');
        }

        const cancelledEvent = await tx.events.update({
          where: {
            event_id: eventId,
          },
          data: {
            is_cancelled: true,
            cancel_reason: dto.cancel_reason ?? null,
            updated_at: new Date(),
          },
          select: this.eventSelect(),
        });

        const attendees = await this.prisma.event_attendees.findMany({
          where: { event_id: eventId, status: { not: 'declined' } },
          select: { user_id: true },
        });

        await Promise.allSettled(
          attendees.map((a) =>
            this.notificationsService.createNotification(
              a.user_id,
              'event_cancelled',
              { event_id: eventId },
            ),
          ),
        );

        return {
          message: 'Evento cancelado correctamente',
          event: cancelledEvent,
        };
      });



    } catch (error) {
      if (
        error instanceof BadRequestException ||
        error instanceof NotFoundException ||
        error instanceof ForbiddenException
      ) {
        throw error;
      }

      console.error('ERROR CANCEL EVENT =>', error);
      throw new InternalServerErrorException('Error al cancelar el evento');
    }
  }

  async attendEvent(userId: string, eventId: string) {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const event = await this.getVisibleEventOrThrow(tx, userId, eventId);
        await this.ensureEventCanReceiveAttendance(tx, event, userId);

        const attendee = await tx.event_attendees.upsert({
          where: {
            event_id_user_id: {
              event_id: eventId,
              user_id: userId,
            },
          },
          create: {
            event_id: eventId,
            user_id: userId,
            status: EVENT_STATUS_ATTENDING,
          },
          update: {
            status: EVENT_STATUS_ATTENDING,
            updated_at: new Date(),
          },
          select: this.attendeeSelect(),
        });

        const invite = await tx.event_invites.findFirst({
          where: {
            event_id: eventId,
            to_user_id: userId,
            status: INVITE_STATUS_PENDING,
          },
          select: { invite_id: true },
        });

        if (invite) {
          await tx.event_invites.update({
            where: { invite_id: invite.invite_id },
            data: {
              status: INVITE_STATUS_ACCEPTED,
              responded_at: new Date(),
            },
          });
        }

        if (event.host_user_id !== userId) {
          await this.notificationsService.createNotification(
            event.host_user_id,
            'event_attendance_confirmed',
            { event_id: eventId, user_id: userId },
          );
        }

        return {
          message: 'Asistencia confirmada correctamente',
          attendee,
        };
      });
    } catch (error) {
      if (this.isKnownHttpError(error)) {
        throw error;
      }

      console.error('ERROR ATTEND EVENT =>', error);
      throw new InternalServerErrorException('Error al confirmar asistencia');
    }
  }

  async leaveEvent(userId: string, eventId: string) {
    try {
      return await this.prisma.$transaction(async (tx) => {
        await this.getVisibleEventOrThrow(tx, userId, eventId);

        const attendee = await tx.event_attendees.findUnique({
          where: {
            event_id_user_id: {
              event_id: eventId,
              user_id: userId,
            },
          },
          select: {
            event_attendee_id: true,
            status: true,
          },
        });

        if (!attendee || attendee.status !== EVENT_STATUS_ATTENDING) {
          throw new BadRequestException('No tienes asistencia confirmada en este evento');
        }

        await tx.event_attendees.update({
          where: {
            event_attendee_id: attendee.event_attendee_id,
          },
          data: {
            status: EVENT_STATUS_DECLINED,
            updated_at: new Date(),
          },
        });

        return { message: 'Asistencia cancelada correctamente' };
      });
    } catch (error) {
      if (this.isKnownHttpError(error)) {
        throw error;
      }

      console.error('ERROR LEAVE EVENT =>', error);
      throw new InternalServerErrorException('Error al cancelar asistencia');
    }
  }

  async saveEvent(userId: string, eventId: string) {
    try {
      return await this.prisma.$transaction(async (tx) => {
        await this.getVisibleEventOrThrow(tx, userId, eventId);

        const attendee = await tx.event_attendees.findUnique({
          where: {
            event_id_user_id: {
              event_id: eventId,
              user_id: userId,
            },
          },
          select: {
            event_attendee_id: true,
            status: true,
          },
        });

        if (attendee?.status === EVENT_STATUS_ATTENDING) {
          return { message: 'El evento ya está confirmado en tu agenda' };
        }

        if (attendee?.status === EVENT_STATUS_SAVED) {
          return { message: 'El evento ya estaba guardado' };
        }

        const saved = await tx.event_attendees.upsert({
          where: {
            event_id_user_id: {
              event_id: eventId,
              user_id: userId,
            },
          },
          create: {
            event_id: eventId,
            user_id: userId,
            status: EVENT_STATUS_SAVED,
          },
          update: {
            status: EVENT_STATUS_SAVED,
            updated_at: new Date(),
          },
          select: this.attendeeSelect(),
        });

        return {
          message: 'Evento guardado correctamente',
          saved,
        };
      });
    } catch (error) {
      if (this.isKnownHttpError(error)) {
        throw error;
      }

      console.error('ERROR SAVE EVENT =>', error);
      throw new InternalServerErrorException('Error al guardar el evento');
    }
  }

  async unsaveEvent(userId: string, eventId: string) {
    try {
      return await this.prisma.$transaction(async (tx) => {
        await this.getVisibleEventOrThrow(tx, userId, eventId);

        const attendee = await tx.event_attendees.findUnique({
          where: {
            event_id_user_id: {
              event_id: eventId,
              user_id: userId,
            },
          },
          select: {
            event_attendee_id: true,
            status: true,
          },
        });

        if (!attendee || attendee.status !== EVENT_STATUS_SAVED) {
          throw new BadRequestException('El evento no se encuentra guardado');
        }

        await tx.event_attendees.delete({
          where: {
            event_attendee_id: attendee.event_attendee_id,
          },
        });

        return { message: 'Evento quitado de guardados correctamente' };
      });
    } catch (error) {
      if (this.isKnownHttpError(error)) {
        throw error;
      }

      console.error('ERROR UNSAVE EVENT =>', error);
      throw new InternalServerErrorException('Error al quitar el evento de guardados');
    }
  }

  async getAttendees(userId: string, eventId: string) {
    try {
      return await this.prisma.$transaction(async (tx) => {
        await this.getVisibleEventOrThrow(tx, userId, eventId);

        return tx.event_attendees.findMany({
          where: {
            event_id: eventId,
            status: EVENT_STATUS_ATTENDING,
          },
          select: this.attendeeSelect(),
          orderBy: { created_at: 'asc' },
        });
      });
    } catch (error) {
      if (this.isKnownHttpError(error)) {
        throw error;
      }

      console.error('ERROR GET ATTENDEES =>', error);
      throw new InternalServerErrorException('Error al obtener asistentes');
    }
  }

  async inviteUsers(userId: string, eventId: string, dto: InviteEventDTO) {
    try {
      const createdInvites = await this.prisma.$transaction(async (tx) => {
        const event = await this.getManagedEventOrThrow(tx, userId, eventId);

        if (event.is_cancelled) {
          throw new BadRequestException('No puedes invitar usuarios a un evento cancelado');
        }

        const uniqueUserIds = [...new Set(dto.to_user_ids)].filter((id) => id !== userId);

        if (uniqueUserIds.length === 0) {
          throw new BadRequestException('Debes invitar al menos a un usuario distinto a ti');
        }

        const activeUsers = await tx.users.findMany({
          where: {
            user_id: { in: uniqueUserIds },
            is_active: true,
          },
          select: { user_id: true },
        });

        if (activeUsers.length !== uniqueUserIds.length) {
          throw new BadRequestException('Uno o más usuarios invitados no existen o están inactivos');
        }

        await tx.event_invites.createMany({
          data: uniqueUserIds.map((toUserId) => ({
            event_id: eventId,
            from_user_id: userId,
            to_user_id: toUserId,
            status: INVITE_STATUS_PENDING,
          })),
          skipDuplicates: true,
        });

        return tx.event_invites.findMany({
          where: {
            event_id: eventId,
            to_user_id: { in: uniqueUserIds },
          },
          select: this.inviteSelect(),
          orderBy: { created_at: 'desc' },
        });
      });

      await this.notifyUsers(
        createdInvites
          .filter((invite) => invite.status === INVITE_STATUS_PENDING)
          .map((invite) => invite.to_user_id),
        'event_invite_received',
        { event_id: eventId },
      );

      return {
        message: 'Invitaciones procesadas correctamente',
        invites: createdInvites,
      };
    } catch (error) {
      if (this.isKnownHttpError(error)) {
        throw error;
      }

      console.error('ERROR INVITE USERS TO EVENT =>', error);
      throw new InternalServerErrorException('Error al invitar usuarios al evento');
    }
  }

  async getReceivedInvites(userId: string) {
    try {
      return this.prisma.event_invites.findMany({
        where: {
          to_user_id: userId,
          status: INVITE_STATUS_PENDING,
          events: {
            is_cancelled: { not: true },
          },
        },
        select: this.inviteSelect(),
        orderBy: { created_at: 'desc' },
      });
    } catch (error) {
      console.error('ERROR GET RECEIVED EVENT INVITES =>', error);
      throw new InternalServerErrorException('Error al obtener invitaciones recibidas');
    }
  }

  async acceptInvite(userId: string, inviteId: string) {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const invite = await this.getInviteForUserOrThrow(tx, userId, inviteId);

        if (invite.status === INVITE_STATUS_ACCEPTED) {
          throw new BadRequestException('La invitación ya fue aceptada');
        }

        if (invite.status === INVITE_STATUS_REJECTED) {
          throw new BadRequestException('La invitación ya fue rechazada');
        }

        await this.ensureEventCanReceiveAttendance(tx, invite.events, userId);

        const acceptedInvite = await tx.event_invites.update({
          where: { invite_id: inviteId },
          data: {
            status: INVITE_STATUS_ACCEPTED,
            responded_at: new Date(),
          },
          select: this.inviteSelect(),
        });

        const attendee = await tx.event_attendees.upsert({
          where: {
            event_id_user_id: {
              event_id: invite.event_id,
              user_id: userId,
            },
          },
          create: {
            event_id: invite.event_id,
            user_id: userId,
            status: EVENT_STATUS_ATTENDING,
          },
          update: {
            status: EVENT_STATUS_ATTENDING,
            updated_at: new Date(),
          },
          select: this.attendeeSelect(),
        });

        if (invite.events.host_user_id !== userId) {
          await this.notificationsService.createNotification(
            invite.events.host_user_id,
            'event_invite_accepted',
            { event_id: invite.event_id, user_id: userId },
          );
        }

        return {
          message: 'Invitación aceptada correctamente',
          invite: acceptedInvite,
          attendee,
        };
      });
    } catch (error) {
      if (this.isKnownHttpError(error)) {
        throw error;
      }

      console.error('ERROR ACCEPT EVENT INVITE =>', error);
      throw new InternalServerErrorException('Error al aceptar la invitación');
    }
  }

  async rejectInvite(userId: string, inviteId: string) {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const invite = await this.getInviteForUserOrThrow(tx, userId, inviteId);

        if (invite.status === INVITE_STATUS_ACCEPTED) {
          throw new BadRequestException('No puedes rechazar una invitación ya aceptada');
        }

        if (invite.status === INVITE_STATUS_REJECTED) {
          throw new BadRequestException('La invitación ya fue rechazada');
        }

        const rejectedInvite = await tx.event_invites.update({
          where: { invite_id: inviteId },
          data: {
            status: INVITE_STATUS_REJECTED,
            responded_at: new Date(),
          },
          select: this.inviteSelect(),
        });

        const attendee = await tx.event_attendees.findUnique({
          where: {
            event_id_user_id: {
              event_id: invite.event_id,
              user_id: userId,
            },
          },
          select: {
            event_attendee_id: true,
            status: true,
          },
        });

        if (attendee?.status === EVENT_STATUS_SAVED) {
          await tx.event_attendees.delete({
            where: { event_attendee_id: attendee.event_attendee_id },
          });
        }

        if (invite.events.host_user_id !== userId) {
          await this.notificationsService.createNotification(
            invite.events.host_user_id,
            'event_invite_rejected',
            { event_id: invite.event_id, user_id: userId },
          );
        }

        return {
          message: 'Invitación rechazada correctamente',
          invite: rejectedInvite,
        };
      });
    } catch (error) {
      if (this.isKnownHttpError(error)) {
        throw error;
      }

      console.error('ERROR REJECT EVENT INVITE =>', error);
      throw new InternalServerErrorException('Error al rechazar la invitación');
    }
  }

  async setBandAttendance(
    userId: string,
    eventId: string,
    bandId: string,
    dto: EventBandAttendanceDTO,
  ) {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const event = await this.getVisibleEventOrThrow(tx, userId, eventId);

        if (event.is_cancelled) {
          throw new BadRequestException('No puedes confirmar una banda en un evento cancelado');
        }

        await this.ensureBandManager(tx, userId, bandId);

        const attendance = await tx.event_band_attendance.upsert({
          where: {
            event_id_band_id: {
              event_id: eventId,
              band_id: bandId,
            },
          },
          create: {
            event_id: eventId,
            band_id: bandId,
            status: dto.status,
          },
          update: {
            status: dto.status,
          },
          select: {
            event_id: true,
            band_id: true,
            status: true,
            created_at: true,
            bands: {
              select: {
                band_id: true,
                name: true,
                description: true,
              },
            },
          },
        });

        if (event.host_user_id !== userId) {
          await this.notificationsService.createNotification(
            event.host_user_id,
            dto.status === EVENT_STATUS_ATTENDING
              ? 'event_band_attendance_confirmed'
              : 'event_band_attendance_declined',
            { event_id: eventId, band_id: bandId },
          );
        }

        return {
          message: 'Asistencia de banda actualizada correctamente',
          attendance,
        };
      });
    } catch (error) {
      if (this.isKnownHttpError(error)) {
        throw error;
      }

      console.error('ERROR SET BAND ATTENDANCE =>', error);
      throw new InternalServerErrorException('Error al actualizar asistencia de banda');
    }
  }

  async getShareInfo(userId: string, eventId: string) {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const event = await this.getVisibleEventOrThrow(tx, userId, eventId);

        return {
          event_id: event.event_id,
          title: event.title,
          description: event.description,
          starts_at: event.starts_at,
          ends_at: event.ends_at,
          visibility: event.visibility,
          share_url: `${process.env.FRONTEND_URL ?? 'http://localhost:3000'}/eventos/${event.event_id}`,
          place: event.places,
          host: event.users,
          band: event.bands,
        };
      });
    } catch (error) {
      if (this.isKnownHttpError(error)) {
        throw error;
      }

      console.error('ERROR GET SHARE INFO =>', error);
      throw new InternalServerErrorException('Error al obtener información para compartir');
    }
  }


  async searchEventsByName(userId: string, query: SearchEventsDTO) {
    const search = query.name.trim();

    if (!search) {
      throw new BadRequestException('Debes enviar un nombre para buscar eventos');
    }

    return this.prisma.events.findMany({
      where: {
        is_cancelled: false,
        title: {
          contains: search,
          mode: 'insensitive',
        },
        OR: [
          {
            visibility: 'public',
          },
          {
            visibility: null,
          },
          {
            host_user_id: userId,
          },
        ],
      },
      select: this.eventSelect(),
      orderBy: [
        {
          starts_at: 'asc',
        },
        {
          created_at: 'desc',
        },
      ],
      take: query.limit ?? 20,
      skip: query.offset ?? 0,
    });
  }

  private eventSelect() {
    return {
      event_id: true,
      host_user_id: true,
      host_band_id: true,
      title: true,
      description: true,
      starts_at: true,
      ends_at: true,
      timezone: true,
      capacity: true,
      visibility: true,
      place_id: true,
      is_cancelled: true,
      cancel_reason: true,
      created_at: true,
      updated_at: true,
      users: {
        select: {
          user_id: true,
          username: true,
          display_name: true,
        },
      },
      bands: {
        select: {
          band_id: true,
          name: true,
          description: true,
        },
      },
      places: {
        select: {
          place_id: true,
          name: true,
          address_line1: true,
          city: true,
          region: true,
          country: true,
          lat: true,
          lng: true,
        },
      },
      event_band_attendance: {
        where: { status: EVENT_STATUS_ATTENDING },
        select: {
          band_id: true,
          status: true,
          bands: { select: { band_id: true, name: true } },
        },
      },
      _count: {
        select: {
          event_attendees: true,
          event_invites: true,
          event_media: true,
        },
      },
    } satisfies Prisma.eventsSelect;
  }
  private async ensureBandManager(
    tx: Prisma.TransactionClient,
    userId: string,
    bandId: string,
  ) {
    const isManager = await this.isBandManager(tx, userId, bandId);

    if (!isManager) {
      throw new ForbiddenException('No tienes permisos para administrar la asistencia de esta banda');
    }
  }

  private async ensureDatesAreValid(
    startsAt?: Date | null,
    endsAt?: Date | null,
  ) {
    if (startsAt && endsAt && endsAt <= startsAt) {
      throw new BadRequestException(
        'La fecha de fin debe ser posterior a la fecha de inicio',
      );
    }
  }

  private async ensurePlaceExists(
    tx: Prisma.TransactionClient,
    placeId?: string,
  ) {
    if (!placeId) {
      return;
    }

    const place = await tx.places.findUnique({
      where: {
        place_id: placeId,
      },
      select: {
        place_id: true,
      },
    });

    if (!place) {
      throw new NotFoundException('Lugar no encontrado');
    }
  }

  private async ensureUserExists(
    tx: Prisma.TransactionClient,
    userId: string,
  ) {
    const user = await tx.users.findUnique({
      where: {
        user_id: userId,
      },
      select: {
        user_id: true,
        is_active: true,
      },
    });

    if (!user || user.is_active === false) {
      throw new NotFoundException('Usuario no encontrado');
    }
  }

  private async ensureBandMembership(
    tx: Prisma.TransactionClient,
    userId: string,
    bandId: string,
  ) {
    const membership = await tx.band_members.findFirst({
      where: {
        band_id: bandId,
        user_id: userId,
        status: { in: ACTIVE_MEMBER_STATUSES },
        left_at: null,
      },
      select: {
        band_member_id: true,
      },
    });

    if (!membership) {
      throw new ForbiddenException(
        'No tienes permisos para publicar eventos en nombre de esta banda',
      );
    }
  }

  private async getOwnedEventOrThrow(
    tx: Prisma.TransactionClient,
    userId: string,
    eventId: string,
  ) {
    const event = await tx.events.findUnique({
      where: {
        event_id: eventId,
      },
      select: {
        event_id: true,
        host_user_id: true,
        host_band_id: true,
        starts_at: true,
        ends_at: true,
        is_cancelled: true,
      },
    });

    if (!event) {
      throw new NotFoundException('Evento no encontrado');
    }

    if (event.host_user_id !== userId) {
      throw new ForbiddenException(
        'No tienes permisos para administrar este evento',
      );
    }

    return event;
  }

  private async getVisibleEventOrThrow(
    tx: Prisma.TransactionClient,
    userId: string,
    eventId: string,
  ) {
    const event = await tx.events.findUnique({
      where: { event_id: eventId },
      select: this.eventSelect(),
    });

    if (!event) {
      throw new NotFoundException('Evento no encontrado');
    }

    const canView = await this.canViewEvent(tx, userId, event);

    if (!canView) {
      throw new ForbiddenException('No tienes permisos para ver este evento');
    }

    return event;
  }

  private async getEventWithUserState(
    tx: Prisma.TransactionClient,
    userId: string,
    eventId: string,
  ) {
    const event = await tx.events.findUnique({
      where: { event_id: eventId },
      select: this.eventSelect(),
    });

    if (!event) {
      throw new NotFoundException('Evento no encontrado');
    }

    const attendee = await tx.event_attendees.findUnique({
      where: {
        event_id_user_id: {
          event_id: eventId,
          user_id: userId,
        },
      },
      select: {
        event_attendee_id: true,
        status: true,
      },
    });

    const invite = await tx.event_invites.findFirst({
      where: {
        event_id: eventId,
        to_user_id: userId,
      },
      select: {
        invite_id: true,
        status: true,
      },
      orderBy: { created_at: 'desc' },
    });

    const attendingCount = await tx.event_attendees.count({
      where: {
        event_id: eventId,
        status: EVENT_STATUS_ATTENDING,
      },
    });

    return {
      ...event,
      user_state: {
        attendance_status: attendee?.status ?? null,
        invite_status: invite?.status ?? null,
        invite_id: invite?.invite_id ?? null,
      },
      attending_count: attendingCount,
      available_capacity:
        event.capacity !== null && event.capacity !== undefined
          ? Math.max(event.capacity - attendingCount, 0)
          : null,
    };
  }

  private async canViewEvent(
    tx: Prisma.TransactionClient,
    userId: string,
    event: { event_id: string; host_user_id: string; host_band_id: string | null; visibility: string | null },
  ) {
    if (event.visibility === 'public' || event.visibility === null) {
      return true;
    }

    if (event.host_user_id === userId) {
      return true;
    }

    if (event.host_band_id) {
      const membership = await tx.band_members.findFirst({
        where: {
          band_id: event.host_band_id,
          user_id: userId,
          left_at: null,
          OR: [
            { status: { in: ACTIVE_MEMBER_STATUSES } },
            { status: null },
          ],
        },
        select: { band_member_id: true },
      });

      if (membership) {
        return true;
      }
    }

    const invite = await tx.event_invites.findFirst({
      where: {
        event_id: event.event_id,
        to_user_id: userId,
        status: { not: INVITE_STATUS_REJECTED },
      },
      select: { invite_id: true },
    });

    if (invite) {
      return true;
    }

    const attendee = await tx.event_attendees.findUnique({
      where: {
        event_id_user_id: {
          event_id: event.event_id,
          user_id: userId,
        },
      },
      select: { status: true },
    });

    if (attendee && attendee.status !== EVENT_STATUS_DECLINED) {
      return true;
    }

    return false;
  }

  private async notifyUsers(
    userIds: string[],
    type: string,
    payload: Record<string, any>,
  ) {
    const uniqueUserIds = [...new Set(userIds)];

    await Promise.allSettled(
      uniqueUserIds.map((userId) =>
        this.notificationsService.createNotification(userId, type, payload),
      ),
    );
  }


  private async getActiveBandIds(userId: string) {
    const memberships = await this.prisma.band_members.findMany({
      where: {
        user_id: userId,
        left_at: null,
        OR: [
          { status: { in: ACTIVE_MEMBER_STATUSES } },
          { status: null },
        ],
      },
      select: { band_id: true },
    });

    return memberships.map((membership) => membership.band_id);
  }

  private baseEventsWhere(query?: ListEventsDTO): Prisma.eventsWhereInput {
    const dateFilter: Prisma.DateTimeNullableFilter = {};

    if (query?.from) {
      dateFilter.gte = query.from;
    }

    if (query?.to) {
      dateFilter.lte = query.to;
    }

    return {
      ...(query?.include_cancelled !== 'true' && { is_cancelled: { not: true } }),
      ...(query?.search?.trim() && {
        title: {
          contains: query.search.trim(),
          mode: 'insensitive',
        },
      }),
      ...(query?.visibility && { visibility: query.visibility }),
      ...(Object.keys(dateFilter).length > 0 && { starts_at: dateFilter }),
    };
  }

  private visibleEventsWhere(
    userId: string,
    myBandIds: string[],
    query?: ListEventsDTO,
  ): Prisma.eventsWhereInput {
    return {
      ...this.baseEventsWhere(query),
      OR: [
        { visibility: 'public' },
        { visibility: null },
        { host_user_id: userId },
        { event_attendees: { some: { user_id: userId, status: { not: EVENT_STATUS_DECLINED } } } },
        { event_invites: { some: { to_user_id: userId, status: { not: INVITE_STATUS_REJECTED } } } },
        ...(myBandIds.length > 0
          ? [
            { host_band_id: { in: myBandIds } },
            {
              event_band_attendance: {
                some: {
                  band_id: { in: myBandIds },
                  status: { not: EVENT_STATUS_DECLINED },
                },
              },
            },
          ]
          : []),
      ],
    };
  }

  private isKnownHttpError(error: unknown) {
    return (
      error instanceof BadRequestException ||
      error instanceof NotFoundException ||
      error instanceof ForbiddenException ||
      error instanceof ConflictException
    );
  }

  private inviteSelect() {
    return {
      invite_id: true,
      event_id: true,
      from_user_id: true,
      to_user_id: true,
      status: true,
      created_at: true,
      responded_at: true,
      events: {
        select: this.eventSelect(),
      },
      users_event_invites_from_user_idTousers: {
        select: {
          user_id: true,
          username: true,
          display_name: true,
        },
      },
      users_event_invites_to_user_idTousers: {
        select: {
          user_id: true,
          username: true,
          display_name: true,
        },
      },
    } satisfies Prisma.event_invitesSelect;
  }

  private async getManagedEventOrThrow(
    tx: Prisma.TransactionClient,
    userId: string,
    eventId: string,
  ) {
    const event = await tx.events.findUnique({
      where: {
        event_id: eventId,
      },
      select: {
        event_id: true,
        host_user_id: true,
        host_band_id: true,
        starts_at: true,
        ends_at: true,
        is_cancelled: true,
        capacity: true,
      },
    });

    if (!event) {
      throw new NotFoundException('Evento no encontrado');
    }

    if (event.host_user_id === userId) {
      return event;
    }

    if (event.host_band_id) {
      const isManager = await this.isBandManager(tx, userId, event.host_band_id);

      if (isManager) {
        return event;
      }
    }

    throw new ForbiddenException('No tienes permisos para administrar este evento');
  }


  private async isBandManager(
    tx: Prisma.TransactionClient,
    userId: string,
    bandId: string,
  ) {
    const band = await tx.bands.findUnique({
      where: { band_id: bandId },
      select: { band_id: true, owner_user_id: true, is_active: true },
    });

    if (!band || band.is_active === false) {
      throw new NotFoundException('Banda no encontrada');
    }

    if (band.owner_user_id === userId) {
      return true;
    }

    const membership = await tx.band_members.findFirst({
      where: {
        band_id: bandId,
        user_id: userId,
        left_at: null,
        role: { in: BAND_MANAGER_ROLES },
        OR: [
          { status: { in: ACTIVE_MEMBER_STATUSES } },
          { status: null },
        ],
      },
      select: { band_member_id: true },
    });

    return Boolean(membership);
  }



  private async getInviteForUserOrThrow(
    tx: Prisma.TransactionClient,
    userId: string,
    inviteId: string,
  ) {
    const invite = await tx.event_invites.findUnique({
      where: { invite_id: inviteId },
      select: {
        invite_id: true,
        event_id: true,
        from_user_id: true,
        to_user_id: true,
        status: true,
        events: {
          select: {
            event_id: true,
            host_user_id: true,
            host_band_id: true,
            starts_at: true,
            ends_at: true,
            capacity: true,
            is_cancelled: true,
          },
        },
      },
    });

    if (!invite) {
      throw new NotFoundException('Invitación no encontrada');
    }

    if (invite.to_user_id !== userId) {
      throw new ForbiddenException('No tienes permisos para responder esta invitación');
    }

    if (invite.events.is_cancelled) {
      throw new BadRequestException('No puedes responder una invitación de un evento cancelado');
    }

    return invite;
  }

  private async ensureEventCanReceiveAttendance(
    tx: Prisma.TransactionClient,
    event: { event_id: string; starts_at: Date | null; ends_at: Date | null; capacity: number | null; is_cancelled: boolean | null },
    userId: string,
  ) {
    if (event.is_cancelled) {
      throw new BadRequestException('No puedes confirmar asistencia a un evento cancelado');
    }

    const now = new Date();

    if (event.ends_at && event.ends_at <= now) {
      throw new BadRequestException('No puedes confirmar asistencia a un evento finalizado');
    }

    const currentAttendee = await tx.event_attendees.findUnique({
      where: {
        event_id_user_id: {
          event_id: event.event_id,
          user_id: userId,
        },
      },
      select: { status: true },
    });

    if (currentAttendee?.status === EVENT_STATUS_ATTENDING) {
      return;
    }

    const attendingCount = await tx.event_attendees.count({
      where: {
        event_id: event.event_id,
        status: EVENT_STATUS_ATTENDING,
      },
    });

    if (event.capacity !== null && event.capacity !== undefined && attendingCount >= event.capacity) {
      throw new BadRequestException('El evento alcanzó su capacidad máxima');
    }
  }


  private attendeeSelect() {
    return {
      event_attendee_id: true,
      event_id: true,
      user_id: true,
      status: true,
      created_at: true,
      updated_at: true,
      users: {
        select: {
          user_id: true,
          username: true,
          display_name: true,
        },
      },
    } satisfies Prisma.event_attendeesSelect;
  }

}