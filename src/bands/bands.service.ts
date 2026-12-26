import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from 'src/prisma/prisma.service';
import { Prisma } from '../generated/prisma/client';
import { CreateBandDTO } from './dto/create-band.dto';
import { UpdateBandDTO } from './dto/update-band.dto';
import { CreateOpeningDTO } from './dto/create-band-opening.dto';
import { UpdateOpeningDTO } from './dto/update-opening.dto';
import { NotificationsService } from 'src/notifications/notifications.service';
import { DiscoverBandsDTO } from './dto/discover-bands.dto';
import { InviteBandDTO } from './dto/invite-band.dto';
import { ApplyOpeningDTO } from './dto/apply-opening.dto';
import { AddBandGenreDTO } from './dto/add-band-genre.dto';
import { UpdateBandMemberRoleDTO } from './dto/update-band-member-role.dto';
import { ChatGateway } from 'src/chat/chat.gateway';

const BAND_MEMBER_STATUS = {
  ACTIVE: 'Activo',
  INACTIVE: 'Inactivo',
} as const;

const BAND_MEMBER_ROLE = {
  OWNER: 'owner',
  ADMIN: 'admin',
  MEMBER: 'member',
} as const;

const BAND_INVITE_STATUS = {
  PENDING: 'Pendiente',
  ACCEPTED: 'Aceptada',
  REJECTED: 'Rechazada',
  CANCELLED: 'Cancelada',
} as const;

const BAND_OPENING_STATUS = {
  OPEN: 'Abierta',
  CLOSED: 'Cerrada',
} as const;

const OPENING_APPLICATION_STATUS = {
  PENDING: 'Pendiente',
  ACCEPTED: 'Aceptada',
  REJECTED: 'Rechazada',
  CANCELLED: 'Cancelada',
} as const;

@Injectable()
export class BandsService {
  constructor(private readonly prisma: PrismaService,
    private readonly notificationsService: NotificationsService,
    private readonly chatGateway: ChatGateway,
  ) { }

  /** Mantiene el chat de la banda al día con sus miembros. No frena la operación si falla. */
  private async syncBandChat(bandId: string) {
    try {
      await this.chatGateway.syncBand(bandId);
    } catch (error) {
      console.error('ERROR SYNC BAND CHAT =>', error);
    }
  }

  async createBand(userId: string, dto: CreateBandDTO) {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const band = await tx.bands.create({
          data: {
            owner_user_id: userId,
            name: dto.name,
            description: dto.description ?? null,
            place_id: dto.place_id ?? null,
          },
          select: {
            band_id: true,
            owner_user_id: true,
            name: true,
            description: true,
            place_id: true,
            is_active: true,
            created_at: true,
          },
        });

        await tx.band_members.create({
          data: {
            band_id: band.band_id,
            user_id: userId,
            role: 'owner',
            status: 'Activo',
            joined_at: new Date(),
          },
        });

        return band;
      });
    } catch (error) {
      if (
        error instanceof BadRequestException ||
        error instanceof ConflictException
      ) {
        throw error;
      }
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException('Ya existe una banda con ese nombre');
      }
      console.error('ERROR CREATE BAND =>', error);
      throw new InternalServerErrorException('Error al crear la banda');
    }
  }

  async getMyBands(userId: string) {
    try {
      return await this.prisma.bands.findMany({
        where: {
          OR: [
            { owner_user_id: userId },
            {
              band_members: {
                user_id: userId,
                left_at: null,
              },
            },
          ],
        },
        select: {
          band_id: true,
          owner_user_id: true,
          name: true,
          description: true,
          is_active: true,
          created_at: true,
          places: {
            select: {
              place_id: true,
              city: true,
              country: true,
            },
          },
        },
      });
    } catch (error) {
      console.error('ERROR GET MY BANDS =>', error);
      throw new InternalServerErrorException('Error al obtener las bandas');
    }
  }

  async getBandsByUser(userId: string) {
    try {
      return await this.prisma.bands.findMany({
        where: {
          OR: [
            { owner_user_id: userId },
            {
              band_members: {
                user_id: userId,
                left_at: null,
              },
            },
          ],
        },
        select: {
          band_id: true,
          owner_user_id: true,
          name: true,
          description: true,
          is_active: true,
          created_at: true,
          places: {
            select: {
              place_id: true,
              city: true,
              country: true,
            },
          },
        },
      });
    } catch (error) {
      console.error('ERROR GET BANDS BY USER =>', error);
      throw new InternalServerErrorException('Error al obtener las bandas del usuario');
    }
  }

  async getBand(bandId: string) {
    const band = await this.prisma.bands.findUnique({
      where: { band_id: bandId },
      select: {
        band_id: true,
        owner_user_id: true,
        name: true,
        description: true,
        spotify_url: true,
        is_active: true,
        created_at: true,
        updated_at: true,
        places: {
          select: {
            place_id: true,
            city: true,
            region: true,
            country: true,
          },
        },
        band_genres: {
          select: {
            band_genre_id: true,
            genres: {
              select: {
                genre_id: true,
                name: true,
              },
            },
          },
        },
      },
    });

    if (!band) {
      throw new NotFoundException('Banda no encontrada');
    }

    const members = await this.prisma.band_members.findMany({
      where: { band_id: bandId, left_at: null },
      select: {
        band_member_id: true,
        role: true,
        status: true,
        joined_at: true,
        description: true,
        users: {
          select: {
            user_id: true,
            username: true,
            display_name: true,
          },
        },
      },
    });

    return { ...band, members };
  }

  async updateBand(userId: string, bandId: string, dto: UpdateBandDTO) {
    try {
      await this.ensureOwner(userId, bandId);

      return await this.prisma.bands.update({
        where: { band_id: bandId },
        data: {
          ...(dto.name !== undefined && { name: dto.name }),
          ...(dto.description !== undefined && { description: dto.description }),
          ...(dto.place_id !== undefined && { place_id: dto.place_id }),
          ...(dto.spotify_url !== undefined && { spotify_url: dto.spotify_url }),
          ...(dto.is_active !== undefined && { is_active: dto.is_active }),
          updated_at: new Date(),
        },
        select: {
          band_id: true,
          owner_user_id: true,
          name: true,
          description: true,
          spotify_url: true,
          place_id: true,
          is_active: true,
          updated_at: true,
        },
      });
    } catch (error) {
      if (
        error instanceof ForbiddenException ||
        error instanceof NotFoundException ||
        error instanceof BadRequestException
      ) {
        throw error;
      }
      console.error('ERROR UPDATE BAND =>', error);
      throw new InternalServerErrorException('Error al actualizar la banda');
    }
  }

  async deleteBand(userId: string, bandId: string) {
    try {
      await this.ensureOwner(userId, bandId);

      await this.prisma.bands.delete({ where: { band_id: bandId } });

      return { message: 'Banda eliminada correctamente' };
    } catch (error) {
      if (
        error instanceof ForbiddenException ||
        error instanceof NotFoundException
      ) {
        throw error;
      }
      console.error('ERROR DELETE BAND =>', error);
      throw new InternalServerErrorException('Error al eliminar la banda');
    }
  }

  async getMembers(bandId: string) {
    await this.findBandOrFail(bandId);

    return this.prisma.band_members.findMany({
      where: { band_id: bandId, left_at: null },
      select: {
        band_member_id: true,
        role: true,
        status: true,
        joined_at: true,
        description: true,
        users: {
          select: {
            user_id: true,
            username: true,
            display_name: true,
          },
        },
      },
    });
  }

  async leaveBand(userId: string, bandId: string) {
    const member = await this.prisma.band_members.findFirst({
      where: { band_id: bandId, user_id: userId, left_at: null },
    });

    if (!member) {
      throw new NotFoundException('No eres miembro activo de esta banda');
    }

    if (member.role === 'owner') {
      throw new BadRequestException(
        'El dueño no puede abandonar la banda. Transferí la banda a otro integrante o disolvela.',
      );
    }

    await this.prisma.band_members.update({
      where: { band_member_id: member.band_member_id },
      data: { left_at: new Date(), status: 'Inactivo' },
    });
    await this.syncBandChat(bandId);

    return { message: 'Saliste de la banda correctamente' };
  }

  async kickMember(userId: string, bandId: string, memberId: string) {
    try {
      await this.ensureOwner(userId, bandId);

      const member = await this.prisma.band_members.findFirst({
        where: {
          band_member_id: memberId,
          band_id: bandId,
          left_at: null,
        },
      });

      if (!member) {
        throw new NotFoundException('Miembro no encontrado en esta banda');
      }

      if (member.user_id === userId) {
        throw new BadRequestException('No puedes expulsarte a ti mismo');
      }

      await this.prisma.band_members.update({
        where: { band_member_id: memberId },
        data: { left_at: new Date(), status: 'Inactivo' },
      });

      await this.notificationsService.createNotification(
        member.user_id,
        'band_member_kicked',
        { band_id: bandId },
      );
      await this.syncBandChat(bandId);

      return { message: 'Miembro expulsado correctamente' };
    } catch (error) {
      if (
        error instanceof ForbiddenException ||
        error instanceof NotFoundException ||
        error instanceof BadRequestException
      ) {
        throw error;
      }
      console.error('ERROR KICK MEMBER =>', error);
      throw new InternalServerErrorException('Error al expulsar al miembro');
    }
  }

  async createOpening(userId: string, bandId: string, dto: CreateOpeningDTO) {
    try {
      await this.ensureOwner(userId, bandId);

      const instrumentExists = await this.prisma.instrument.findUnique({
        where: { instrument_id: dto.instrument_id },
        select: { instrument_id: true },
      });

      if (!instrumentExists) {
        throw new BadRequestException('Instrumento no encontrado');
      }

      return await this.prisma.band_openings.create({
        data: {
          band_id: bandId,
          instrument_id: dto.instrument_id,
          description: dto.description ?? null,
          place_id: dto.place_id ?? null,
          status: 'Abierta',
        },
        select: {
          opening_id: true,
          band_id: true,
          instrument_id: true,
          description: true,
          place_id: true,
          status: true,
          created_at: true,
          instrument: {
            select: {
              instrument_id: true,
              name: true,
            },
          },
        },
      });
    } catch (error) {
      if (
        error instanceof ForbiddenException ||
        error instanceof NotFoundException ||
        error instanceof BadRequestException
      ) {
        throw error;
      }
      console.error('ERROR CREATE OPENING =>', error);
      throw new InternalServerErrorException('Error al crear la convocatoria');
    }
  }

  async getOpenings(bandId: string) {
    await this.findBandOrFail(bandId);

    return this.prisma.band_openings.findMany({
      where: { band_id: bandId },
      select: {
        opening_id: true,
        band_id: true,
        description: true,
        status: true,
        created_at: true,
        updated_at: true,
        instrument: {
          select: {
            instrument_id: true,
            name: true,
          },
        },
        places: {
          select: {
            place_id: true,
            city: true,
            country: true,
          },
        },
      },
      orderBy: { created_at: 'desc' },
    });
  }

  async updateOpening(
    userId: string,
    bandId: string,
    openingId: string,
    dto: UpdateOpeningDTO,
  ) {
    try {
      await this.ensureOwner(userId, bandId);

      const opening = await this.prisma.band_openings.findFirst({
        where: { opening_id: openingId, band_id: bandId },
        select: { opening_id: true },
      });

      if (!opening) {
        throw new NotFoundException('Convocatoria no encontrada en esta banda');
      }

      return await this.prisma.band_openings.update({
        where: { opening_id: openingId },
        data: {
          ...(dto.description !== undefined && { description: dto.description }),
          ...(dto.place_id !== undefined && { place_id: dto.place_id }),
          ...(dto.status !== undefined && { status: dto.status }),
          updated_at: new Date(),
        },
        select: {
          opening_id: true,
          band_id: true,
          description: true,
          status: true,
          updated_at: true,
          instrument: {
            select: {
              instrument_id: true,
              name: true,
            },
          },
        },
      });
    } catch (error) {
      if (
        error instanceof ForbiddenException ||
        error instanceof NotFoundException ||
        error instanceof BadRequestException
      ) {
        throw error;
      }
      console.error('ERROR UPDATE OPENING =>', error);
      throw new InternalServerErrorException(
        'Error al actualizar la convocatoria',
      );
    }
  }

  async deleteOpening(userId: string, bandId: string, openingId: string) {
    try {
      await this.ensureOwner(userId, bandId);

      const opening = await this.prisma.band_openings.findFirst({
        where: { opening_id: openingId, band_id: bandId },
        select: { opening_id: true },
      });

      if (!opening) {
        throw new NotFoundException('Convocatoria no encontrada en esta banda');
      }

      await this.prisma.band_openings.delete({
        where: { opening_id: openingId },
      });

      return { message: 'Convocatoria eliminada correctamente' };
    } catch (error) {
      if (
        error instanceof ForbiddenException ||
        error instanceof NotFoundException
      ) {
        throw error;
      }
      console.error('ERROR DELETE OPENING =>', error);
      throw new InternalServerErrorException(
        'Error al eliminar la convocatoria',
      );
    }
  }

  async discoverBands(query: DiscoverBandsDTO) {
    try {
      const page = query.page ?? 1;
      const limit = query.limit ?? 12;
      const skip = (page - 1) * limit;

      const where: Prisma.bandsWhereInput = {
        ...(query.is_active !== undefined && {
          is_active: query.is_active,
        }),
        ...(query.place_id && {
          place_id: query.place_id,
        }),
        ...(query.q && {
          OR: [
            {
              name: {
                contains: query.q,
                mode: 'insensitive',
              },
            },
            {
              description: {
                contains: query.q,
                mode: 'insensitive',
              },
            },
          ],
        }),
        ...(query.genre_id && {
          band_genres: {
            some: {
              genre_id: query.genre_id,
            },
          },
        }),
      };

      const [total, items] = await this.prisma.$transaction([
        this.prisma.bands.count({ where }),
        this.prisma.bands.findMany({
          where,
          select: {
            band_id: true,
            owner_user_id: true,
            name: true,
            description: true,
            is_active: true,
            created_at: true,
            places: {
              select: {
                place_id: true,
                city: true,
                region: true,
                country: true,
              },
            },
            band_genres: {
              select: {
                band_genre_id: true,
                genres: {
                  select: {
                    genre_id: true,
                    name: true,
                  },
                },
              },
            },
          },
          orderBy: {
            created_at: 'desc',
          },
          skip,
          take: limit,
        }),
      ]);

      return {
        page,
        limit,
        total,
        total_pages: Math.ceil(total / limit),
        items,
      };
    } catch (error) {
      console.error('ERROR DISCOVER BANDS =>', error);
      throw new InternalServerErrorException('Error al buscar bandas');
    }
  }

  async inviteUserToBand(
    userId: string,
    bandId: string,
    dto: InviteBandDTO,
  ) {
    try {
      await this.ensureBandManager(userId, bandId);

      if (userId === dto.to_user_id) {
        throw new BadRequestException('No puedes invitarte a tu propia banda');
      }

      const userToInvite = await this.prisma.users.findUnique({
        where: {
          user_id: dto.to_user_id,
        },
        select: {
          user_id: true,
          is_active: true,
          musician_profile: {
            select: {
              musician_id: true,
            },
          },
        },
      });

      if (!userToInvite || !userToInvite.is_active) {
        throw new NotFoundException('Usuario no encontrado o inactivo');
      }

      if (!userToInvite.musician_profile) {
        throw new BadRequestException('Solo puedes invitar usuarios con perfil de músico');
      }

      const existingMember = await this.prisma.band_members.findFirst({
        where: {
          band_id: bandId,
          user_id: dto.to_user_id,
          left_at: null,
          status: BAND_MEMBER_STATUS.ACTIVE,
        },
        select: {
          band_member_id: true,
        },
      });

      if (existingMember) {
        throw new ConflictException('El usuario ya es miembro activo de la banda');
      }

      const pendingInvite = await this.prisma.band_invite.findFirst({
        where: {
          band_id: bandId,
          to_user_id: dto.to_user_id,
          status: BAND_INVITE_STATUS.PENDING,
        },
        select: {
          invite_id: true,
        },
      });

      if (pendingInvite) {
        throw new ConflictException('El usuario ya tiene una invitación pendiente');
      }

      const invite = await this.prisma.band_invite.create({
        data: {
          band_id: bandId,
          from_user_id: userId,
          to_user_id: dto.to_user_id,
          message: dto.message ?? null,
          status: BAND_INVITE_STATUS.PENDING,
        },
        select: {
          invite_id: true,
          band_id: true,
          from_user_id: true,
          to_user_id: true,
          message: true,
          status: true,
          created_at: true,
          bands: {
            select: {
              band_id: true,
              name: true,
            },
          },
          users_band_invite_from_user_idTousers: {
            select: {
              user_id: true,
              username: true,
              display_name: true,
            },
          },
          users_band_invite_to_user_idTousers: {
            select: {
              user_id: true,
              username: true,
              display_name: true,
            },
          },
        },
      });

      this.notificationsService
        .createNotification(dto.to_user_id, 'band_invite_received', {
          invite_id: invite.invite_id,
          band_id: bandId,
          from_user_id: userId,
        })
        .catch(() => { });

      return invite;
    } catch (error) {
      if (
        error instanceof BadRequestException ||
        error instanceof ForbiddenException ||
        error instanceof NotFoundException ||
        error instanceof ConflictException
      ) {
        throw error;
      }

      console.error('ERROR INVITE USER TO BAND =>', error);
      throw new InternalServerErrorException('Error al invitar usuario a la banda');
    }
  }

  async getReceivedBandInvites(userId: string) {
    try {
      return await this.prisma.band_invite.findMany({
        where: {
          to_user_id: userId,
          status: BAND_INVITE_STATUS.PENDING,
        },
        select: {
          invite_id: true,
          band_id: true,
          from_user_id: true,
          to_user_id: true,
          message: true,
          status: true,
          created_at: true,
          responded_at: true,
          bands: {
            select: {
              band_id: true,
              name: true,
              description: true,
            },
          },
          users_band_invite_from_user_idTousers: {
            select: {
              user_id: true,
              username: true,
              display_name: true,
            },
          },
        },
        orderBy: {
          created_at: 'desc',
        },
      });
    } catch (error) {
      console.error('ERROR GET RECEIVED BAND INVITES =>', error);
      throw new InternalServerErrorException('Error al obtener invitaciones recibidas');
    }
  }

  async getBandInvites(userId: string, bandId: string) {
    try {
      await this.ensureBandManager(userId, bandId);

      return await this.prisma.band_invite.findMany({
        where: {
          band_id: bandId,
        },
        select: {
          invite_id: true,
          band_id: true,
          from_user_id: true,
          to_user_id: true,
          message: true,
          status: true,
          created_at: true,
          responded_at: true,
          users_band_invite_from_user_idTousers: {
            select: {
              user_id: true,
              username: true,
              display_name: true,
            },
          },
          users_band_invite_to_user_idTousers: {
            select: {
              user_id: true,
              username: true,
              display_name: true,
            },
          },
        },
        orderBy: {
          created_at: 'desc',
        },
      });
    } catch (error) {
      if (
        error instanceof ForbiddenException ||
        error instanceof NotFoundException
      ) {
        throw error;
      }

      console.error('ERROR GET BAND INVITES =>', error);
      throw new InternalServerErrorException('Error al obtener invitaciones de la banda');
    }
  }

  async acceptBandInvite(userId: string, inviteId: string) {
    try {
      const result = await this.prisma.$transaction(async (tx) => {
        const invite = await tx.band_invite.findUnique({
          where: {
            invite_id: inviteId,
          },
          select: {
            invite_id: true,
            band_id: true,
            from_user_id: true,
            to_user_id: true,
            status: true,
            bands: {
              select: {
                band_id: true,
                name: true,
              },
            },
          },
        });

        if (!invite) {
          throw new NotFoundException('Invitación no encontrada');
        }

        if (invite.to_user_id !== userId) {
          throw new ForbiddenException('No puedes aceptar esta invitación');
        }

        if (invite.status !== BAND_INVITE_STATUS.PENDING) {
          throw new BadRequestException('La invitación ya fue gestionada');
        }

        const existingMember = await tx.band_members.findFirst({
          where: {
            band_id: invite.band_id,
            user_id: userId,
          },
          select: {
            band_member_id: true,
            left_at: true,
            status: true,
          },
        });

        if (existingMember && !existingMember.left_at && existingMember.status === BAND_MEMBER_STATUS.ACTIVE) {
          throw new ConflictException('Ya eres miembro activo de esta banda');
        }

        if (existingMember) {
          await tx.band_members.update({
            where: {
              band_member_id: existingMember.band_member_id,
            },
            data: {
              role: BAND_MEMBER_ROLE.MEMBER,
              status: BAND_MEMBER_STATUS.ACTIVE,
              joined_at: new Date(),
              left_at: null,
            },
          });
        } else {
          await tx.band_members.create({
            data: {
              band_id: invite.band_id,
              user_id: userId,
              role: BAND_MEMBER_ROLE.MEMBER,
              status: BAND_MEMBER_STATUS.ACTIVE,
              joined_at: new Date(),
            },
          });
        }

        const updatedInvite = await tx.band_invite.update({
          where: {
            invite_id: inviteId,
          },
          data: {
            status: BAND_INVITE_STATUS.ACCEPTED,
            responded_at: new Date(),
          },
          select: {
            invite_id: true,
            band_id: true,
            from_user_id: true,
            to_user_id: true,
            status: true,
            responded_at: true,
            bands: {
              select: {
                band_id: true,
                name: true,
              },
            },
          },
        });

        await tx.band_invite.updateMany({
          where: {
            band_id: invite.band_id,
            to_user_id: userId,
            status: BAND_INVITE_STATUS.PENDING,
            invite_id: {
              not: inviteId,
            },
          },
          data: {
            status: BAND_INVITE_STATUS.CANCELLED,
            responded_at: new Date(),
          },
        });

        return updatedInvite;
      });
      await this.syncBandChat(result.band_id);

      this.notificationsService
        .createNotification(result.from_user_id, 'band_invite_accepted', {
          invite_id: result.invite_id,
          band_id: result.band_id,
          user_id: userId,
        })
        .catch(() => { });

      return result;
    } catch (error) {
      if (
        error instanceof BadRequestException ||
        error instanceof ForbiddenException ||
        error instanceof NotFoundException ||
        error instanceof ConflictException
      ) {
        throw error;
      }

      console.error('ERROR ACCEPT BAND INVITE =>', error);
      throw new InternalServerErrorException('Error al aceptar la invitación');
    }
  }

  async rejectBandInvite(userId: string, inviteId: string) {
    try {
      const invite = await this.prisma.band_invite.findUnique({
        where: {
          invite_id: inviteId,
        },
        select: {
          invite_id: true,
          band_id: true,
          from_user_id: true,
          to_user_id: true,
          status: true,
        },
      });

      if (!invite) {
        throw new NotFoundException('Invitación no encontrada');
      }

      if (invite.to_user_id !== userId) {
        throw new ForbiddenException('No puedes rechazar esta invitación');
      }

      if (invite.status !== BAND_INVITE_STATUS.PENDING) {
        throw new BadRequestException('La invitación ya fue gestionada');
      }

      const updated = await this.prisma.band_invite.update({
        where: {
          invite_id: inviteId,
        },
        data: {
          status: BAND_INVITE_STATUS.REJECTED,
          responded_at: new Date(),
        },
        select: {
          invite_id: true,
          band_id: true,
          from_user_id: true,
          to_user_id: true,
          status: true,
          responded_at: true,
        },
      });

      this.notificationsService
        .createNotification(invite.from_user_id, 'band_invite_rejected', {
          invite_id: invite.invite_id,
          band_id: invite.band_id,
          user_id: userId,
        })
        .catch(() => { });

      return updated;
    } catch (error) {
      if (
        error instanceof BadRequestException ||
        error instanceof ForbiddenException ||
        error instanceof NotFoundException
      ) {
        throw error;
      }

      console.error('ERROR REJECT BAND INVITE =>', error);
      throw new InternalServerErrorException('Error al rechazar la invitación');
    }
  }

  async cancelBandInvite(userId: string, inviteId: string) {
    try {
      const invite = await this.prisma.band_invite.findUnique({
        where: {
          invite_id: inviteId,
        },
        select: {
          invite_id: true,
          band_id: true,
          from_user_id: true,
          to_user_id: true,
          status: true,
        },
      });

      if (!invite) {
        throw new NotFoundException('Invitación no encontrada');
      }

      await this.ensureBandManager(userId, invite.band_id);

      if (invite.status !== BAND_INVITE_STATUS.PENDING) {
        throw new BadRequestException('Solo se pueden cancelar invitaciones pendientes');
      }

      await this.prisma.band_invite.update({
        where: {
          invite_id: inviteId,
        },
        data: {
          status: BAND_INVITE_STATUS.CANCELLED,
          responded_at: new Date(),
        },
      });

      return {
        message: 'Invitación cancelada correctamente',
      };
    } catch (error) {
      if (
        error instanceof BadRequestException ||
        error instanceof ForbiddenException ||
        error instanceof NotFoundException
      ) {
        throw error;
      }

      console.error('ERROR CANCEL BAND INVITE =>', error);
      throw new InternalServerErrorException('Error al cancelar la invitación');
    }
  }

  async addBandGenre(
    userId: string,
    bandId: string,
    dto: AddBandGenreDTO,
  ) {
    try {
      await this.ensureBandManager(userId, bandId);

      const genre = await this.prisma.genres.findUnique({
        where: {
          genre_id: dto.genre_id,
        },
        select: {
          genre_id: true,
          name: true,
        },
      });

      if (!genre) {
        throw new NotFoundException('Género no encontrado');
      }

      const existing = await this.prisma.band_genres.findFirst({
        where: {
          band_id: bandId,
          genre_id: dto.genre_id,
        },
        select: {
          band_genre_id: true,
        },
      });

      if (existing) {
        throw new ConflictException('La banda ya tiene asociado ese género');
      }

      return await this.prisma.band_genres.create({
        data: {
          band_id: bandId,
          genre_id: dto.genre_id,
        },
        select: {
          band_genre_id: true,
          band_id: true,
          genre_id: true,
          created_at: true,
          genres: {
            select: {
              genre_id: true,
              name: true,
            },
          },
        },
      });
    } catch (error) {
      if (
        error instanceof BadRequestException ||
        error instanceof ForbiddenException ||
        error instanceof NotFoundException ||
        error instanceof ConflictException
      ) {
        throw error;
      }

      console.error('ERROR ADD BAND GENRE =>', error);
      throw new InternalServerErrorException('Error al agregar género a la banda');
    }
  }

  async removeBandGenre(
    userId: string,
    bandId: string,
    genreId: string,
  ) {
    try {
      await this.ensureBandManager(userId, bandId);

      const bandGenre = await this.prisma.band_genres.findFirst({
        where: {
          band_id: bandId,
          genre_id: genreId,
        },
        select: {
          band_genre_id: true,
        },
      });

      if (!bandGenre) {
        throw new NotFoundException('La banda no tiene asociado ese género');
      }

      await this.prisma.band_genres.delete({
        where: {
          band_genre_id: bandGenre.band_genre_id,
        },
      });

      return {
        message: 'Género eliminado de la banda correctamente',
      };
    } catch (error) {
      if (
        error instanceof ForbiddenException ||
        error instanceof NotFoundException
      ) {
        throw error;
      }

      console.error('ERROR REMOVE BAND GENRE =>', error);
      throw new InternalServerErrorException('Error al quitar género de la banda');
    }
  }

  async applyToOpening(
    userId: string,
    openingId: string,
    dto: ApplyOpeningDTO,
  ) {
    try {
      const user = await this.prisma.users.findUnique({
        where: {
          user_id: userId,
        },
        select: {
          user_id: true,
          musician_profile: {
            select: {
              musician_id: true,
            },
          },
        },
      });

      if (!user?.musician_profile) {
        throw new BadRequestException('Solo los músicos pueden postularse a una convocatoria');
      }

      const opening = await this.prisma.band_openings.findUnique({
        where: {
          opening_id: openingId,
        },
        select: {
          opening_id: true,
          band_id: true,
          status: true,
          bands: {
            select: {
              band_id: true,
              name: true,
              owner_user_id: true,
            },
          },
          instrument: {
            select: {
              instrument_id: true,
              name: true,
            },
          },
        },
      });

      if (!opening) {
        throw new NotFoundException('Convocatoria no encontrada');
      }

      if (opening.status !== BAND_OPENING_STATUS.OPEN) {
        throw new BadRequestException('La convocatoria no está abierta');
      }

      const alreadyMember = await this.prisma.band_members.findFirst({
        where: {
          band_id: opening.band_id,
          user_id: userId,
          left_at: null,
          status: BAND_MEMBER_STATUS.ACTIVE,
        },
        select: {
          band_member_id: true,
        },
      });

      if (alreadyMember) {
        throw new BadRequestException('Ya eres miembro de esta banda');
      }

      const existingApplication = await this.prisma.opening_applications.findFirst({
        where: {
          opening_id: openingId,
          user_id: userId,
        },
        select: {
          application_id: true,
          status: true,
        },
      });

      if (existingApplication && existingApplication.status === OPENING_APPLICATION_STATUS.PENDING) {
        throw new ConflictException('Ya tienes una postulación pendiente para esta convocatoria');
      }

      if (existingApplication) {
        return await this.prisma.opening_applications.update({
          where: {
            application_id: existingApplication.application_id,
          },
          data: {
            message: dto.message ?? null,
            status: OPENING_APPLICATION_STATUS.PENDING,
            updated_at: new Date(),
          },
          select: {
            application_id: true,
            opening_id: true,
            user_id: true,
            message: true,
            status: true,
            created_at: true,
            updated_at: true,
            band_openings: {
              select: {
                opening_id: true,
                band_id: true,
                description: true,
                instrument: {
                  select: {
                    instrument_id: true,
                    name: true,
                  },
                },
                bands: {
                  select: {
                    band_id: true,
                    name: true,
                  },
                },
              },
            },
          },
        });
      }

      const application = await this.prisma.opening_applications.create({
        data: {
          opening_id: openingId,
          user_id: userId,
          message: dto.message ?? null,
          status: OPENING_APPLICATION_STATUS.PENDING,
        },
        select: {
          application_id: true,
          opening_id: true,
          user_id: true,
          message: true,
          status: true,
          created_at: true,
          updated_at: true,
          band_openings: {
            select: {
              opening_id: true,
              band_id: true,
              description: true,
              instrument: {
                select: {
                  instrument_id: true,
                  name: true,
                },
              },
              bands: {
                select: {
                  band_id: true,
                  name: true,
                  owner_user_id: true,
                },
              },
            },
          },
          users: {
            select: {
              user_id: true,
              username: true,
              display_name: true,
            },
          },
        },
      });

      this.notificationsService
        .createNotification(opening.bands.owner_user_id, 'opening_application_received', {
          application_id: application.application_id,
          opening_id: openingId,
          band_id: opening.band_id,
          user_id: userId,
        })
        .catch(() => { });

      return application;
    } catch (error) {
      if (
        error instanceof BadRequestException ||
        error instanceof NotFoundException ||
        error instanceof ConflictException
      ) {
        throw error;
      }

      console.error('ERROR APPLY TO OPENING =>', error);
      throw new InternalServerErrorException('Error al postularse a la convocatoria');
    }
  }

  async getOpeningApplications(
    userId: string,
    bandId: string,
    openingId: string,
  ) {
    try {
      await this.ensureBandManager(userId, bandId);

      const opening = await this.prisma.band_openings.findFirst({
        where: {
          opening_id: openingId,
          band_id: bandId,
        },
        select: {
          opening_id: true,
        },
      });

      if (!opening) {
        throw new NotFoundException('Convocatoria no encontrada en esta banda');
      }

      return await this.prisma.opening_applications.findMany({
        where: {
          opening_id: openingId,
        },
        select: {
          application_id: true,
          opening_id: true,
          user_id: true,
          message: true,
          status: true,
          created_at: true,
          updated_at: true,
          users: {
            select: {
              user_id: true,
              username: true,
              display_name: true,
              musician_profile: {
                select: {
                  musician_id: true,
                  years_experience: true,
                  skill_summary: true,
                },
              },
            },
          },
        },
        orderBy: {
          created_at: 'desc',
        },
      });
    } catch (error) {
      if (
        error instanceof ForbiddenException ||
        error instanceof NotFoundException
      ) {
        throw error;
      }

      console.error('ERROR GET OPENING APPLICATIONS =>', error);
      throw new InternalServerErrorException('Error al obtener postulaciones');
    }
  }

  async acceptOpeningApplication(userId: string, applicationId: string) {
    try {
      const result = await this.prisma.$transaction(async (tx) => {
        const application = await tx.opening_applications.findUnique({
          where: {
            application_id: applicationId,
          },
          select: {
            application_id: true,
            opening_id: true,
            user_id: true,
            status: true,
            band_openings: {
              select: {
                opening_id: true,
                band_id: true,
                status: true,
                bands: {
                  select: {
                    band_id: true,
                    name: true,
                    owner_user_id: true,
                  },
                },
              },
            },
          },
        });

        if (!application) {
          throw new NotFoundException('Postulación no encontrada');
        }

        const bandId = application.band_openings.band_id;

        const manager = await tx.band_members.findFirst({
          where: {
            band_id: bandId,
            user_id: userId,
            left_at: null,
            status: BAND_MEMBER_STATUS.ACTIVE,
            role: {
              in: [BAND_MEMBER_ROLE.OWNER, BAND_MEMBER_ROLE.ADMIN],
            },
          },
          select: {
            band_member_id: true,
          },
        });

        if (!manager && application.band_openings.bands.owner_user_id !== userId) {
          throw new ForbiddenException('No tienes permisos para gestionar esta postulación');
        }

        if (application.status !== OPENING_APPLICATION_STATUS.PENDING) {
          throw new BadRequestException('La postulación ya fue gestionada');
        }

        if (application.band_openings.status !== BAND_OPENING_STATUS.OPEN) {
          throw new BadRequestException('La convocatoria no está abierta');
        }

        const alreadyAccepted = await tx.opening_applications.findFirst({
          where: {
            opening_id: application.opening_id,
            status: OPENING_APPLICATION_STATUS.ACCEPTED,
            application_id: {
              not: applicationId,
            },
          },
          select: {
            application_id: true,
          },
        });

        if (alreadyAccepted) {
          throw new ConflictException('Esta convocatoria ya tiene una postulación aceptada');
        }

        const existingMember = await tx.band_members.findFirst({
          where: {
            band_id: bandId,
            user_id: application.user_id,
          },
          select: {
            band_member_id: true,
            left_at: true,
            status: true,
          },
        });

        if (existingMember && !existingMember.left_at && existingMember.status === BAND_MEMBER_STATUS.ACTIVE) {
          throw new ConflictException('El usuario ya es miembro activo de la banda');
        }

        if (existingMember) {
          await tx.band_members.update({
            where: {
              band_member_id: existingMember.band_member_id,
            },
            data: {
              role: BAND_MEMBER_ROLE.MEMBER,
              status: BAND_MEMBER_STATUS.ACTIVE,
              joined_at: new Date(),
              left_at: null,
            },
          });
        } else {
          await tx.band_members.create({
            data: {
              band_id: bandId,
              user_id: application.user_id,
              role: BAND_MEMBER_ROLE.MEMBER,
              status: BAND_MEMBER_STATUS.ACTIVE,
              joined_at: new Date(),
            },
          });
        }

        const updatedApplication = await tx.opening_applications.update({
          where: {
            application_id: applicationId,
          },
          data: {
            status: OPENING_APPLICATION_STATUS.ACCEPTED,
            updated_at: new Date(),
          },
          select: {
            application_id: true,
            opening_id: true,
            user_id: true,
            message: true,
            status: true,
            created_at: true,
            updated_at: true,
            band_openings: {
              select: {
                opening_id: true,
                band_id: true,
                bands: {
                  select: {
                    band_id: true,
                    name: true,
                  },
                },
              },
            },
          },
        });

        await tx.opening_applications.updateMany({
          where: {
            opening_id: application.opening_id,
            status: OPENING_APPLICATION_STATUS.PENDING,
            application_id: {
              not: applicationId,
            },
          },
          data: {
            status: OPENING_APPLICATION_STATUS.REJECTED,
            updated_at: new Date(),
          },
        });

        await tx.band_openings.update({
          where: {
            opening_id: application.opening_id,
          },
          data: {
            status: BAND_OPENING_STATUS.CLOSED,
            updated_at: new Date(),
          },
        });

        return updatedApplication;
      });
      await this.syncBandChat(result.band_openings.band_id);

      this.notificationsService
        .createNotification(result.user_id, 'opening_application_accepted', {
          application_id: result.application_id,
          opening_id: result.opening_id,
          band_id: result.band_openings.band_id,
        })
        .catch(() => { });

      return result;
    } catch (error) {
      if (
        error instanceof BadRequestException ||
        error instanceof ForbiddenException ||
        error instanceof NotFoundException ||
        error instanceof ConflictException
      ) {
        throw error;
      }

      console.error('ERROR ACCEPT OPENING APPLICATION =>', error);
      throw new InternalServerErrorException('Error al aceptar postulación');
    }
  }

  async rejectOpeningApplication(userId: string, applicationId: string) {
    try {
      const application = await this.prisma.opening_applications.findUnique({
        where: {
          application_id: applicationId,
        },
        select: {
          application_id: true,
          opening_id: true,
          user_id: true,
          status: true,
          band_openings: {
            select: {
              band_id: true,
              bands: {
                select: {
                  owner_user_id: true,
                },
              },
            },
          },
        },
      });

      if (!application) {
        throw new NotFoundException('Postulación no encontrada');
      }

      await this.ensureBandManager(
        userId,
        application.band_openings.band_id,
      );

      if (application.status !== OPENING_APPLICATION_STATUS.PENDING) {
        throw new BadRequestException('La postulación ya fue gestionada');
      }

      const updated = await this.prisma.opening_applications.update({
        where: {
          application_id: applicationId,
        },
        data: {
          status: OPENING_APPLICATION_STATUS.REJECTED,
          updated_at: new Date(),
        },
        select: {
          application_id: true,
          opening_id: true,
          user_id: true,
          message: true,
          status: true,
          created_at: true,
          updated_at: true,
        },
      });

      this.notificationsService
        .createNotification(application.user_id, 'opening_application_rejected', {
          application_id: application.application_id,
          opening_id: application.opening_id,
          band_id: application.band_openings.band_id,
        })
        .catch(() => { });

      return updated;
    } catch (error) {
      if (
        error instanceof BadRequestException ||
        error instanceof ForbiddenException ||
        error instanceof NotFoundException
      ) {
        throw error;
      }

      console.error('ERROR REJECT OPENING APPLICATION =>', error);
      throw new InternalServerErrorException('Error al rechazar postulación');
    }
  }

  async cancelOpeningApplication(userId: string, applicationId: string) {
    try {
      const application = await this.prisma.opening_applications.findUnique({
        where: {
          application_id: applicationId,
        },
        select: {
          application_id: true,
          user_id: true,
          status: true,
        },
      });

      if (!application) {
        throw new NotFoundException('Postulación no encontrada');
      }

      if (application.user_id !== userId) {
        throw new ForbiddenException('No puedes cancelar esta postulación');
      }

      if (application.status !== OPENING_APPLICATION_STATUS.PENDING) {
        throw new BadRequestException('Solo puedes cancelar postulaciones pendientes');
      }

      await this.prisma.opening_applications.update({
        where: {
          application_id: applicationId,
        },
        data: {
          status: OPENING_APPLICATION_STATUS.CANCELLED,
          updated_at: new Date(),
        },
      });

      return {
        message: 'Postulación cancelada correctamente',
      };
    } catch (error) {
      if (
        error instanceof BadRequestException ||
        error instanceof ForbiddenException ||
        error instanceof NotFoundException
      ) {
        throw error;
      }

      console.error('ERROR CANCEL OPENING APPLICATION =>', error);
      throw new InternalServerErrorException('Error al cancelar postulación');
    }
  }

  async updateMemberRole(
    userId: string,
    bandId: string,
    memberId: string,
    dto: UpdateBandMemberRoleDTO,
  ) {
    try {
      await this.ensureOwner(userId, bandId);

      const member = await this.prisma.band_members.findFirst({
        where: {
          band_member_id: memberId,
          band_id: bandId,
          left_at: null,
          status: BAND_MEMBER_STATUS.ACTIVE,
        },
        select: {
          band_member_id: true,
          user_id: true,
          role: true,
        },
      });

      if (!member) {
        throw new NotFoundException('Miembro no encontrado');
      }

      if (member.user_id === userId) {
        throw new BadRequestException('No puedes cambiar tu propio rol');
      }

      if (member.role === BAND_MEMBER_ROLE.OWNER) {
        throw new BadRequestException('No puedes modificar el rol del dueño de la banda');
      }

      const updated = await this.prisma.band_members.update({
        where: {
          band_member_id: memberId,
        },
        data: {
          role: dto.role,
        },
        select: {
          band_member_id: true,
          band_id: true,
          user_id: true,
          role: true,
          status: true,
          joined_at: true,
          users: {
            select: {
              user_id: true,
              username: true,
              display_name: true,
            },
          },
        },
      });

      this.notificationsService
        .createNotification(member.user_id, 'band_member_role_updated', {
          band_id: bandId,
          role: dto.role,
        })
        .catch(() => { });

      return updated;
    } catch (error) {
      if (
        error instanceof BadRequestException ||
        error instanceof ForbiddenException ||
        error instanceof NotFoundException
      ) {
        throw error;
      }

      console.error('ERROR UPDATE MEMBER ROLE =>', error);
      throw new InternalServerErrorException('Error al actualizar rol del miembro');
    }
  }

  /** Pasa la banda a otro integrante activo; el dueño anterior queda como miembro (CU19). */
  async transferOwnership(userId: string, bandId: string, memberId: string) {
    await this.ensureOwner(userId, bandId);

    const member = await this.prisma.band_members.findFirst({
      where: {
        band_member_id: memberId,
        band_id: bandId,
        left_at: null,
        status: BAND_MEMBER_STATUS.ACTIVE,
      },
      select: { band_member_id: true, user_id: true },
    });

    if (!member) {
      throw new NotFoundException('Miembro no encontrado');
    }

    if (member.user_id === userId) {
      throw new BadRequestException('Ya eres el dueño de la banda');
    }

    // El orden importa: hay un índice único que permite un solo dueño activo por banda
    await this.prisma.$transaction([
      this.prisma.band_members.updateMany({
        where: { band_id: bandId, role: BAND_MEMBER_ROLE.OWNER },
        data: { role: BAND_MEMBER_ROLE.MEMBER },
      }),
      this.prisma.band_members.update({
        where: { band_member_id: memberId },
        data: { role: BAND_MEMBER_ROLE.OWNER },
      }),
      this.prisma.bands.update({
        where: { band_id: bandId },
        data: { owner_user_id: member.user_id, updated_at: new Date() },
      }),
    ]);

    await this.notificationsService.createNotification(member.user_id, 'band_ownership_received', {
      band_id: bandId,
      from_user_id: userId,
    });

    return { message: 'Banda transferida correctamente' };
  }

  private async ensureBandManager(userId: string, bandId: string) {
    const band = await this.findBandOrFail(bandId);

    if (band.owner_user_id === userId) {
      return;
    }

    const member = await this.prisma.band_members.findFirst({
      where: {
        band_id: bandId,
        user_id: userId,
        left_at: null,
        status: BAND_MEMBER_STATUS.ACTIVE,
        role: {
          in: [BAND_MEMBER_ROLE.OWNER, BAND_MEMBER_ROLE.ADMIN],
        },
      },
      select: {
        band_member_id: true,
      },
    });

    if (!member) {
      throw new ForbiddenException('Solo el dueño o administrador de la banda puede realizar esta acción');
    }
  }

  private async ensureActiveBandMember(userId: string, bandId: string) {
    const member = await this.prisma.band_members.findFirst({
      where: {
        band_id: bandId,
        user_id: userId,
        left_at: null,
        status: BAND_MEMBER_STATUS.ACTIVE,
      },
      select: {
        band_member_id: true,
        role: true,
      },
    });

    if (!member) {
      throw new ForbiddenException('Debes ser miembro activo de la banda');
    }

    return member;
  }

  private async findBandOrFail(bandId: string) {
    const band = await this.prisma.bands.findUnique({
      where: { band_id: bandId },
      select: { band_id: true, owner_user_id: true },
    });

    if (!band) {
      throw new NotFoundException('Banda no encontrada');
    }

    return band;
  }

  private async ensureOwner(userId: string, bandId: string) {
    const band = await this.findBandOrFail(bandId);

    if (band.owner_user_id !== userId) {
      throw new ForbiddenException(
        'Solo el creador de la banda puede realizar esta acción',
      );
    }
  }
}