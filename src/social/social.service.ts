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
import { SendFriendRequestDTO } from './dto/send-friend-request.dto';
import { FollowDTO } from './dto/follow.dto';
import { BlockUserDTO } from './dto/block-user.dto';
import { NotificationsService } from 'src/notifications/notifications.service';

const FRIEND_REQUEST_STATUS = {
  PENDING: 'Pendiente',
  ACCEPTED: 'Aceptada',
  REJECTED: 'Rechazada',
} as const;

const FOLLOW_TARGET_TYPES = ['user', 'band', 'event'] as const;

type FollowTargetType = (typeof FOLLOW_TARGET_TYPES)[number];

type FriendRequestRow = {
  request_id: string;
  from_user_id: string;
  to_user_id: string;
  message: string | null;
  status: string | null;
  created_at: Date;
  responded_at: Date | null;
  direction: 'sent' | 'received';
  other_user_id: string;
  other_username: string;
  other_display_name: string | null;
};

@Injectable()
export class SocialService {
  constructor(private readonly prisma: PrismaService,
    private readonly notificationsService: NotificationsService
  ) { }


  async sendFriendRequest(userId: string, dto: SendFriendRequestDTO) {
    if (userId === dto.to_user_id) {
      throw new BadRequestException(
        'No puedes enviarte una solicitud de amistad a ti mismo',
      );
    }

    try {
      const result = await this.prisma.$transaction(async (tx) => {
        await this.ensureUserExists(tx, dto.to_user_id);
        await this.ensureUsersAreNotBlocked(tx, userId, dto.to_user_id);

        const existingPending = await tx.friend_requests.findFirst({
          where: {
            OR: [
              { from_user_id: userId, to_user_id: dto.to_user_id },
              { from_user_id: dto.to_user_id, to_user_id: userId },
            ],
            status: FRIEND_REQUEST_STATUS.PENDING,
          },
          select: { request_id: true },
        });

        if (existingPending) {
          throw new ConflictException(
            'Ya existe una solicitud de amistad pendiente entre estos usuarios',
          );
        }

        const [id1, id2] = [userId, dto.to_user_id].sort();
        const alreadyFriends = await tx.friendships.findUnique({
          where: { user_id1_user_id2: { user_id1: id1, user_id2: id2 } },
          select: { friendship_id: true },
        });

        if (alreadyFriends) {
          throw new ConflictException('Ya son amigos');
        }

        const directRequest = await tx.friend_requests.findFirst({
          where: {
            from_user_id: userId,
            to_user_id: dto.to_user_id,
          },
          select: {
            request_id: true,
            status: true,
          },
        });

        if (directRequest) {
          if (directRequest.status === FRIEND_REQUEST_STATUS.REJECTED) {
            return tx.friend_requests.update({
              where: { request_id: directRequest.request_id },
              data: {
                message: dto.message ?? null,
                status: FRIEND_REQUEST_STATUS.PENDING,
                responded_at: null,
              },
              select: {
                request_id: true,
                to_user_id: true,
                message: true,
                status: true,
                created_at: true,
              },
            });
          }

          throw new ConflictException(
            'Ya existe una solicitud previa entre estos usuarios',
          );
        }

        return tx.friend_requests.create({
          data: {
            from_user_id: userId,
            to_user_id: dto.to_user_id,
            message: dto.message ?? null,
            status: FRIEND_REQUEST_STATUS.PENDING,
          },
          select: {
            request_id: true,
            to_user_id: true,
            message: true,
            status: true,
            created_at: true,
          },
        });
      });

      this.notificationsService
        .createNotification(dto.to_user_id, 'friend_request_received', {
          request_id: result.request_id,
          from_user_id: userId,
        })
        .catch(() => { });

      return result;
    } catch (error) {
      if (this.isKnownHttpError(error)) {
        throw error;
      }

      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException('Ya existe una solicitud de amistad');
      }

      console.error('ERROR SEND FRIEND REQUEST =>', error);
      throw new InternalServerErrorException(
        'Error al enviar la solicitud de amistad',
      );
    }
  }
  async getReceivedRequests(userId: string) {
    return this.prisma.friend_requests.findMany({
      where: { to_user_id: userId, status: FRIEND_REQUEST_STATUS.PENDING, archived_by_to_user: false },
      select: {
        request_id: true,
        message: true,
        status: true,
        created_at: true,
        users_friend_requests_from_user_idTousers: {
          select: { user_id: true, username: true, display_name: true },
        },
      },
      orderBy: { created_at: 'desc' },
    });
  }

  async getArchivedRequests(userId: string): Promise<FriendRequestRow[]> {
    const requests = await this.prisma.friend_requests.findMany({
      where: {
        OR: [
          {
            from_user_id: userId,
            archived_by_from_user: true,
          },
          {
            to_user_id: userId,
            archived_by_to_user: true,
          },
        ],
      },
      select: {
        request_id: true,
        from_user_id: true,
        to_user_id: true,
        message: true,
        status: true,
        created_at: true,
        responded_at: true,
        users_friend_requests_from_user_idTousers: {
          select: {
            user_id: true,
            username: true,
            display_name: true,
          },
        },
        users_friend_requests_to_user_idTousers: {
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

    return requests.map((request) => {
      const isSent = request.from_user_id === userId;

      const otherUser = isSent
        ? request.users_friend_requests_to_user_idTousers
        : request.users_friend_requests_from_user_idTousers;

      return {
        request_id: request.request_id,
        from_user_id: request.from_user_id,
        to_user_id: request.to_user_id,
        message: request.message,
        status: request.status,
        created_at: request.created_at,
        responded_at: request.responded_at,
        direction: isSent ? 'sent' : 'received',
        other_user_id: otherUser.user_id,
        other_username: otherUser.username,
        other_display_name: otherUser.display_name,
      };
    });
  }

  // Solicitudes ya gestionadas (aceptadas/rechazadas) que el usuario no archivó — CU23
  async getHandledRequests(userId: string): Promise<FriendRequestRow[]> {
    const requests = await this.prisma.friend_requests.findMany({
      where: {
        status: { not: FRIEND_REQUEST_STATUS.PENDING },
        OR: [
          { from_user_id: userId, archived_by_from_user: false },
          { to_user_id: userId, archived_by_to_user: false },
        ],
      },
      select: {
        request_id: true,
        from_user_id: true,
        to_user_id: true,
        message: true,
        status: true,
        created_at: true,
        responded_at: true,
        users_friend_requests_from_user_idTousers: {
          select: { user_id: true, username: true, display_name: true },
        },
        users_friend_requests_to_user_idTousers: {
          select: { user_id: true, username: true, display_name: true },
        },
      },
      orderBy: { responded_at: 'desc' },
    });

    return requests.map((request) => {
      const isSent = request.from_user_id === userId;
      const otherUser = isSent
        ? request.users_friend_requests_to_user_idTousers
        : request.users_friend_requests_from_user_idTousers;

      return {
        request_id: request.request_id,
        from_user_id: request.from_user_id,
        to_user_id: request.to_user_id,
        message: request.message,
        status: request.status,
        created_at: request.created_at,
        responded_at: request.responded_at,
        direction: isSent ? 'sent' : 'received',
        other_user_id: otherUser.user_id,
        other_username: otherUser.username,
        other_display_name: otherUser.display_name,
      };
    });
  }

  async archiveRequest(userId: string, requestId: string) {
    const request = await this.getRequestOrThrow(this.prisma, requestId);

    if (request.from_user_id !== userId && request.to_user_id !== userId) {
      throw new ForbiddenException('No puedes archivar esta solicitud');
    }

    const alreadyArchived =
      request.from_user_id === userId
        ? request.archived_by_from_user
        : request.archived_by_to_user;
    if (alreadyArchived) {
      throw new BadRequestException('La solicitud ya fue archivada previamente');
    }

    const data =
      request.from_user_id === userId
        ? { archived_by_from_user: true }
        : { archived_by_to_user: true };

    await this.prisma.friend_requests.update({
      where: {
        request_id: requestId,
      },
      data,
    });

    return {
      message: 'Solicitud archivada correctamente',
    };
  }

  async acceptRequest(userId: string, requestId: string) {
    try {
      const accepted = await this.prisma.$transaction(async (tx) => {
        const request = await this.getRequestOrThrow(tx, requestId);

        if (request.to_user_id !== userId) {
          throw new ForbiddenException('No puedes responder esta solicitud');
        }

        if (request.status !== FRIEND_REQUEST_STATUS.PENDING) {
          throw new BadRequestException('La solicitud ya fue respondida');
        }

        await this.ensureUsersAreNotBlocked(tx, userId, request.from_user_id);

        await tx.friend_requests.update({
          where: { request_id: requestId },
          data: {
            status: FRIEND_REQUEST_STATUS.ACCEPTED,
            responded_at: new Date(),
          },
        });

        const [id1, id2] = [request.from_user_id, userId].sort();
        await tx.friendships.upsert({
          where: { user_id1_user_id2: { user_id1: id1, user_id2: id2 } },
          update: {},
          create: { user_id1: id1, user_id2: id2 },
        });

        return {
          request_id: request.request_id,
          from_user_id: request.from_user_id,
          message: 'Solicitud de amistad aceptada',
        };
      });

      this.notificationsService
        .createNotification(accepted.from_user_id, 'friend_request_accepted', {
          request_id: accepted.request_id,
          by_user_id: userId,
        })
        .catch(() => { });

      return { message: accepted.message };
    } catch (error) {
      if (this.isKnownHttpError(error)) {
        throw error;
      }

      console.error('ERROR ACCEPT FRIEND REQUEST =>', error);
      throw new InternalServerErrorException('Error al aceptar la solicitud');
    }
  }

  async getSentRequests(userId: string): Promise<FriendRequestRow[]> {
    const requests = await this.prisma.friend_requests.findMany({
      where: {
        from_user_id: userId,
        status: FRIEND_REQUEST_STATUS.PENDING,
        archived_by_from_user: false,
      },
      select: {
        request_id: true,
        from_user_id: true,
        to_user_id: true,
        message: true,
        status: true,
        created_at: true,
        responded_at: true,
        users_friend_requests_to_user_idTousers: {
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

    return requests.map((request) => ({
      request_id: request.request_id,
      from_user_id: request.from_user_id,
      to_user_id: request.to_user_id,
      message: request.message,
      status: request.status,
      created_at: request.created_at,
      responded_at: request.responded_at,
      direction: 'sent',
      other_user_id: request.users_friend_requests_to_user_idTousers.user_id,
      other_username: request.users_friend_requests_to_user_idTousers.username,
      other_display_name: request.users_friend_requests_to_user_idTousers.display_name,
    }));
  }

  async rejectRequest(userId: string, requestId: string) {
    try {
      const rejected = await this.prisma.$transaction(async (tx) => {
        const request = await this.getRequestOrThrow(tx, requestId);

        if (request.to_user_id !== userId) {
          throw new ForbiddenException('No puedes responder esta solicitud');
        }

        if (request.status !== FRIEND_REQUEST_STATUS.PENDING) {
          throw new BadRequestException('La solicitud ya fue respondida');
        }

        await tx.friend_requests.update({
          where: { request_id: requestId },
          data: {
            status: FRIEND_REQUEST_STATUS.REJECTED,
            responded_at: new Date(),
          },
        });

        return {
          request_id: request.request_id,
          from_user_id: request.from_user_id,
        };
      });

      this.notificationsService
        .createNotification(rejected.from_user_id, 'friend_request_rejected', {
          request_id: rejected.request_id,
          by_user_id: userId,
        })
        .catch(() => { });

      return { message: 'Solicitud de amistad rechazada' };
    } catch (error) {
      if (this.isKnownHttpError(error)) {
        throw error;
      }

      console.error('ERROR REJECT FRIEND REQUEST =>', error);
      throw new InternalServerErrorException('Error al rechazar la solicitud');
    }
  }

  async cancelRequest(userId: string, requestId: string) {
    const request = await this.getRequestOrThrow(this.prisma, requestId);

    if (request.from_user_id !== userId) {
      throw new ForbiddenException('No puedes cancelar esta solicitud');
    }

    if (request.status !== FRIEND_REQUEST_STATUS.PENDING) {
      throw new BadRequestException('La solicitud ya fue respondida y no puede cancelarse');
    }

    await this.prisma.friend_requests.delete({ where: { request_id: requestId } });

    return { message: 'Solicitud de amistad cancelada' };
  }

  async getMyFriends(userId: string) {
    const friendships = await this.prisma.friendships.findMany({
      where: {
        OR: [{ user_id1: userId }, { user_id2: userId }],
      },
      select: {
        friendship_id: true,
        created_at: true,
        users_friendships_user_id1Tousers: {
          select: { user_id: true, username: true, display_name: true },
        },
        users_friendships_user_id2Tousers: {
          select: { user_id: true, username: true, display_name: true },
        },
      },
    });

    return friendships.map((f) => {
      const friend =
        f.users_friendships_user_id1Tousers.user_id === userId
          ? f.users_friendships_user_id2Tousers
          : f.users_friendships_user_id1Tousers;
      return { friendship_id: f.friendship_id, friend, created_at: f.created_at };
    });
  }

  async removeFriendship(userId: string, friendshipId: string) {
    const friendship = await this.prisma.friendships.findUnique({
      where: { friendship_id: friendshipId },
      select: { friendship_id: true, user_id1: true, user_id2: true },
    });

    if (!friendship) {
      throw new NotFoundException('Amistad no encontrada');
    }

    if (friendship.user_id1 !== userId && friendship.user_id2 !== userId) {
      throw new ForbiddenException('No puedes eliminar esta amistad');
    }

    await this.prisma.friendships.delete({ where: { friendship_id: friendshipId } });

    return { message: 'Amistad eliminada correctamente' };
  }

  async follow(userId: string, dto: FollowDTO) {
    if (dto.target_type === 'user' && dto.target_id === userId) {
      throw new BadRequestException('No puedes seguirte a ti mismo');
    }

    try {
      const target = await this.ensureFollowTargetExists(
        this.prisma,
        dto.target_type,
        dto.target_id,
      );

      if (dto.target_type === 'user') {
        await this.ensureUsersAreNotBlocked(this.prisma, userId, dto.target_id);
      }

      await this.prisma.follows.create({
        data: {
          follower_user_id: userId,
          target_type: dto.target_type,
          target_id: dto.target_id,
        },
      });

      if (target.notify_user_id && target.notify_user_id !== userId) {
        this.notificationsService
          .createNotification(target.notify_user_id, 'new_follower', {
            follower_user_id: userId,
            target_type: dto.target_type,
            target_id: dto.target_id,
          })
          .catch(() => { });
      }

      return { message: 'Ahora sigues a este usuario/entidad' };
    } catch (error) {
      if (this.isKnownHttpError(error)) {
        throw error;
      }

      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException('Ya sigues a este usuario/entidad');
      }

      console.error('ERROR FOLLOW =>', error);
      throw new InternalServerErrorException('Error al seguir al usuario/entidad');
    }
  }

  async unfollow(userId: string, targetType: string, targetId: string) {
    const existing = await this.prisma.follows.findUnique({
      where: {
        follower_user_id_target_type_target_id: {
          follower_user_id: userId,
          target_type: targetType,
          target_id: targetId,
        },
      },
      select: { follower_user_id: true },
    });

    if (!existing) {
      throw new NotFoundException('No sigues a este usuario/entidad');
    }

    await this.prisma.follows.delete({
      where: {
        follower_user_id_target_type_target_id: {
          follower_user_id: userId,
          target_type: targetType,
          target_id: targetId,
        },
      },
    });

    return { message: 'Dejaste de seguir a este usuario/entidad' };
  }

  async getMyFollows(userId: string) {
    return this.prisma.follows.findMany({
      where: { follower_user_id: userId },
      select: {
        target_type: true,
        target_id: true,
        created_at: true,
      },
      orderBy: { created_at: 'desc' },
    });
  }

  async getFollowers(targetType: string, targetId: string) {
    this.ensureValidTargetType(targetType);
    await this.ensureFollowTargetExists(this.prisma, targetType, targetId);

    return this.prisma.follows.findMany({
      where: {
        target_type: targetType,
        target_id: targetId,
      },
      select: {
        created_at: true,
        users: {
          select: {
            user_id: true,
            username: true,
            display_name: true,
          },
        },
      },
      orderBy: { created_at: 'desc' },
    });
  }

  async getFollowersCount(targetType: string, targetId: string) {
    this.ensureValidTargetType(targetType);
    await this.ensureFollowTargetExists(this.prisma, targetType, targetId);

    const count = await this.prisma.follows.count({
      where: {
        target_type: targetType,
        target_id: targetId,
      },
    });

    return {
      target_type: targetType,
      target_id: targetId,
      followers_count: count,
    };
  }

  async blockUser(userId: string, dto: BlockUserDTO) {
    if (userId === dto.blocked_user_id) {
      throw new BadRequestException('No puedes bloquearte a ti mismo');
    }

    try {
      return await this.prisma.$transaction(async (tx) => {
        await this.ensureUserExists(tx, dto.blocked_user_id);

        const [id1, id2] = [userId, dto.blocked_user_id].sort();

        await tx.friendships.deleteMany({
          where: {
            user_id1: id1,
            user_id2: id2,
          },
        });

        await tx.friend_requests.deleteMany({
          where: {
            OR: [
              { from_user_id: userId, to_user_id: dto.blocked_user_id },
              { from_user_id: dto.blocked_user_id, to_user_id: userId },
            ],
            status: FRIEND_REQUEST_STATUS.PENDING,
          },
        });

        await tx.follows.deleteMany({
          where: {
            OR: [
              {
                follower_user_id: userId,
                target_type: 'user',
                target_id: dto.blocked_user_id,
              },
              {
                follower_user_id: dto.blocked_user_id,
                target_type: 'user',
                target_id: userId,
              },
            ],
          },
        });

        const block = await tx.blocks.create({
          data: {
            blocker_user_id: userId,
            blocked_user_id: dto.blocked_user_id,
            reason: dto.reason ?? null,
          },
          select: {
            block_id: true,
            blocker_user_id: true,
            blocked_user_id: true,
            reason: true,
            created_at: true,
          },
        });

        return {
          message: 'Usuario bloqueado correctamente',
          block,
        };
      });
    } catch (error) {
      if (this.isKnownHttpError(error)) {
        throw error;
      }

      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException('Ya bloqueaste a este usuario');
      }

      console.error('ERROR BLOCK USER =>', error);
      throw new InternalServerErrorException('Error al bloquear el usuario');
    }
  }

  async getMyBlocks(userId: string) {
    return this.prisma.blocks.findMany({
      where: { blocker_user_id: userId },
      select: {
        block_id: true,
        reason: true,
        created_at: true,
        users_blocks_blocked_user_idTousers: {
          select: {
            user_id: true,
            username: true,
            display_name: true,
          },
        },
      },
      orderBy: { created_at: 'desc' },
    });
  }

  async unblockUser(userId: string, blockedUserId: string) {
    const block = await this.prisma.blocks.findUnique({
      where: {
        blocker_user_id_blocked_user_id: {
          blocker_user_id: userId,
          blocked_user_id: blockedUserId,
        },
      },
      select: { block_id: true },
    });

    if (!block) {
      throw new NotFoundException('Bloqueo no encontrado');
    }

    await this.prisma.blocks.delete({
      where: {
        blocker_user_id_blocked_user_id: {
          blocker_user_id: userId,
          blocked_user_id: blockedUserId,
        },
      },
    });

    return { message: 'Usuario desbloqueado correctamente' };
  }

  async getUserSocialStatus(userId: string, targetUserId: string) {
    if (userId === targetUserId) {
      return {
        user_id: targetUserId,
        is_me: true,
        are_friends: false,
        friendship_id: null,
        request_status: null,
        request_direction: null,
        request_id: null,
        is_following: false,
        is_blocked_by_me: false,
        has_blocked_me: false,
      };
    }

    await this.ensureUserExists(this.prisma, targetUserId);

    const [id1, id2] = [userId, targetUserId].sort();

    const [friendship, request, follow, blockedByMe, hasBlockedMe] =
      await Promise.all([
        this.prisma.friendships.findUnique({
          where: { user_id1_user_id2: { user_id1: id1, user_id2: id2 } },
          select: { friendship_id: true },
        }),
        this.prisma.friend_requests.findFirst({
          where: {
            OR: [
              { from_user_id: userId, to_user_id: targetUserId },
              { from_user_id: targetUserId, to_user_id: userId },
            ],
          },
          select: {
            request_id: true,
            from_user_id: true,
            to_user_id: true,
            status: true,
            created_at: true,
            responded_at: true,
          },
          orderBy: { created_at: 'desc' },
        }),
        this.prisma.follows.findUnique({
          where: {
            follower_user_id_target_type_target_id: {
              follower_user_id: userId,
              target_type: 'user',
              target_id: targetUserId,
            },
          },
          select: { follower_user_id: true },
        }),
        this.prisma.blocks.findUnique({
          where: {
            blocker_user_id_blocked_user_id: {
              blocker_user_id: userId,
              blocked_user_id: targetUserId,
            },
          },
          select: { block_id: true },
        }),
        this.prisma.blocks.findUnique({
          where: {
            blocker_user_id_blocked_user_id: {
              blocker_user_id: targetUserId,
              blocked_user_id: userId,
            },
          },
          select: { block_id: true },
        }),
      ]);

    let requestDirection: 'sent' | 'received' | null = null;

    if (request) {
      requestDirection = request.from_user_id === userId ? 'sent' : 'received';
    }

    return {
      user_id: targetUserId,
      is_me: false,
      are_friends: Boolean(friendship),
      friendship_id: friendship?.friendship_id ?? null,
      request_status: request?.status ?? null,
      request_direction: requestDirection,
      request_id: request?.request_id ?? null,
      is_following: Boolean(follow),
      is_blocked_by_me: Boolean(blockedByMe),
      has_blocked_me: Boolean(hasBlockedMe),
    };
  }

  private async getRequestOrThrow(
    client: any,
    requestId: string,
  ) {
    const req = await client.friend_requests.findUnique({
      where: { request_id: requestId },
      select: {
        request_id: true,
        from_user_id: true,
        to_user_id: true,
        status: true,
        archived_by_from_user: true,
        archived_by_to_user: true,
      },
    });

    if (!req) {
      throw new NotFoundException('Solicitud de amistad no encontrada');
    }

    return req;
  }

  private async ensureUserExists(
    client: Prisma.TransactionClient | PrismaService,
    userId: string,
  ) {
    const user = await client.users.findUnique({
      where: { user_id: userId },
      select: { user_id: true, is_active: true },
    });

    if (!user || user.is_active === false) {
      throw new NotFoundException('Usuario no encontrado');
    }

    return user;
  }

  private async ensureUsersAreNotBlocked(
    client: Prisma.TransactionClient | PrismaService,
    userId: string,
    targetUserId: string,
  ) {
    const block = await client.blocks.findFirst({
      where: {
        OR: [
          { blocker_user_id: userId, blocked_user_id: targetUserId },
          { blocker_user_id: targetUserId, blocked_user_id: userId },
        ],
      },
      select: {
        blocker_user_id: true,
        blocked_user_id: true,
      },
    });

    if (!block) {
      return;
    }

    if (block.blocker_user_id === userId) {
      throw new ForbiddenException('Bloqueaste a este usuario');
    }

    throw new ForbiddenException('Este usuario te bloqueó');
  }

  private ensureValidTargetType(targetType: string): asserts targetType is FollowTargetType {
    if (!FOLLOW_TARGET_TYPES.includes(targetType as FollowTargetType)) {
      throw new BadRequestException('Tipo de entidad inválido para seguimiento');
    }
  }

  private async ensureFollowTargetExists(
    client: Prisma.TransactionClient | PrismaService,
    targetType: string,
    targetId: string,
  ): Promise<{ notify_user_id: string | null }> {
    this.ensureValidTargetType(targetType);

    if (targetType === 'user') {
      const user = await client.users.findUnique({
        where: { user_id: targetId },
        select: { user_id: true, is_active: true },
      });

      if (!user || user.is_active === false) {
        throw new NotFoundException('Usuario a seguir no encontrado');
      }

      return { notify_user_id: user.user_id };
    }

    if (targetType === 'band') {
      const band = await client.bands.findUnique({
        where: { band_id: targetId },
        select: {
          band_id: true,
          owner_user_id: true,
          is_active: true,
        },
      });

      if (!band || band.is_active === false) {
        throw new NotFoundException('Banda a seguir no encontrada');
      }

      return { notify_user_id: band.owner_user_id };
    }

    const event = await client.events.findUnique({
      where: { event_id: targetId },
      select: {
        event_id: true,
        host_user_id: true,
        is_cancelled: true,
      },
    });

    if (!event || event.is_cancelled === true) {
      throw new NotFoundException('Evento a seguir no encontrado');
    }

    return { notify_user_id: event.host_user_id };
  }

  private isKnownHttpError(error: unknown) {
    return (
      error instanceof BadRequestException ||
      error instanceof ConflictException ||
      error instanceof ForbiddenException ||
      error instanceof NotFoundException
    );
  }
}