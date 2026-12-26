import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from 'src/prisma/prisma.service';
import { wallClockNow } from 'src/common/wall-clock.util';
import { NotificationsService } from 'src/notifications/notifications.service';
import { Prisma } from 'src/generated/prisma/client';
import { CreateStudioReviewDTO } from './dto/create-studio-review.dto';
import { CreateUserReviewDTO } from './dto/create-user-review.dto';
import { UpdateReviewDTO } from './dto/update-review.dto';
import { CreateReportDTO } from './dto/create-report.dto';

@Injectable()
export class ReviewsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notificationsService: NotificationsService,
  ) {}

  async createStudioReview(
    userId: string,
    studioId: string,
    dto: CreateStudioReviewDTO,
  ) {
    try {
      const review = await this.prisma.$transaction(async (tx) => {
        const studio = await tx.studios.findUnique({
          where: { studio_id: studioId },
          select: {
            studio_id: true,
            owner_user_id: true,
            name: true,
            is_active: true,
          },
        });

        if (!studio) {
          throw new NotFoundException('Sala de ensayo no encontrada');
        }

        if (studio.owner_user_id === userId) {
          throw new BadRequestException('No puedes calificar tu propia sala de ensayo');
        }

        const hasCompletedBooking = await this.hasCompletedBookingAtStudio(
          tx,
          userId,
          studioId,
        );

        if (!hasCompletedBooking) {
          throw new ForbiddenException(
            'Solo puedes calificar una sala de ensayo después de haber completado una reserva',
          );
        }

        const existingReview = await tx.studio_reviews.findUnique({
          where: {
            studio_id_user_id: {
              studio_id: studioId,
              user_id: userId,
            },
          },
          select: { studio_review_id: true },
        });

        if (existingReview) {
          throw new ConflictException(
            'Ya calificaste esta sala de ensayo. Puedes editar tu calificación existente',
          );
        }

        return tx.studio_reviews.create({
          data: {
            studio_id: studioId,
            user_id: userId,
            rating: dto.rating,
            comment: dto.comment?.trim() || null,
          },
          select: this.studioReviewSelect(),
        });
      });

      this.notificationsService
        .createNotification(review.studios.owner_user_id, 'studio_review_created', {
          studio_review_id: review.studio_review_id,
          studio_id: review.studio_id,
          rating: review.rating,
        })
        .catch(() => {});

      return review;
    } catch (error) {
      if (this.isKnownHttpError(error)) {
        throw error;
      }

      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException('Ya existe una calificación para esta sala');
      }

      console.error('ERROR CREATE STUDIO REVIEW =>', error);
      throw new InternalServerErrorException('Error al crear la calificación de la sala');
    }
  }

  async getStudioReviews(studioId: string) {
    try {
      const studio = await this.prisma.studios.findUnique({
        where: { studio_id: studioId },
        select: { studio_id: true, name: true },
      });

      if (!studio) {
        throw new NotFoundException('Sala de ensayo no encontrada');
      }

      const [reviews, summary] = await this.prisma.$transaction([
        this.prisma.studio_reviews.findMany({
          where: { studio_id: studioId },
          select: this.studioReviewSelect(),
          orderBy: { created_at: 'desc' },
        }),
        this.prisma.studio_reviews.aggregate({
          where: { studio_id: studioId },
          _avg: { rating: true },
          _count: { studio_review_id: true },
        }),
      ]);

      return {
        studio,
        average_rating: summary._avg.rating ?? 0,
        total_reviews: summary._count.studio_review_id,
        items: reviews,
      };
    } catch (error) {
      if (this.isKnownHttpError(error)) {
        throw error;
      }

      console.error('ERROR GET STUDIO REVIEWS =>', error);
      throw new InternalServerErrorException('Error al obtener las calificaciones de la sala');
    }
  }

  async updateStudioReview(
    userId: string,
    studioReviewId: string,
    dto: UpdateReviewDTO,
  ) {
    try {
      const review = await this.prisma.studio_reviews.findUnique({
        where: { studio_review_id: studioReviewId },
        select: {
          studio_review_id: true,
          user_id: true,
        },
      });

      if (!review) {
        throw new NotFoundException('Calificación no encontrada');
      }

      if (review.user_id !== userId) {
        throw new ForbiddenException('No puedes editar esta calificación');
      }

      const data: Prisma.studio_reviewsUpdateInput = {};

      if (dto.rating !== undefined) {
        data.rating = dto.rating;
      }

      if (dto.comment !== undefined) {
        data.comment = dto.comment.trim() || null;
      }

      if (Object.keys(data).length === 0) {
        throw new BadRequestException('No se enviaron datos para actualizar');
      }

      return await this.prisma.studio_reviews.update({
        where: { studio_review_id: studioReviewId },
        data,
        select: this.studioReviewSelect(),
      });
    } catch (error) {
      if (this.isKnownHttpError(error)) {
        throw error;
      }

      console.error('ERROR UPDATE STUDIO REVIEW =>', error);
      throw new InternalServerErrorException('Error al editar la calificación de la sala');
    }
  }

  async deleteStudioReview(userId: string, studioReviewId: string) {
    try {
      const review = await this.prisma.studio_reviews.findUnique({
        where: { studio_review_id: studioReviewId },
        select: {
          studio_review_id: true,
          user_id: true,
        },
      });

      if (!review) {
        throw new NotFoundException('Calificación no encontrada');
      }

      if (review.user_id !== userId) {
        throw new ForbiddenException('No puedes eliminar esta calificación');
      }

      await this.prisma.studio_reviews.delete({
        where: { studio_review_id: studioReviewId },
      });

      return { message: 'Calificación eliminada correctamente' };
    } catch (error) {
      if (this.isKnownHttpError(error)) {
        throw error;
      }

      console.error('ERROR DELETE STUDIO REVIEW =>', error);
      throw new InternalServerErrorException('Error al eliminar la calificación de la sala');
    }
  }

  async createUserReview(
    userId: string,
    reviewedUserId: string,
    dto: CreateUserReviewDTO,
  ) {
    try {
      const review = await this.prisma.$transaction(async (tx) => {
        if (userId === reviewedUserId) {
          throw new BadRequestException('No puedes calificarte a ti mismo');
        }

        const reviewedUser = await tx.users.findUnique({
          where: { user_id: reviewedUserId },
          select: {
            user_id: true,
            username: true,
            display_name: true,
            is_active: true,
            musician_profile: {
              select: { musician_id: true },
            },
          },
        });

        if (!reviewedUser || reviewedUser.is_active === false) {
          throw new NotFoundException('Usuario a calificar no encontrado');
        }

        if (!reviewedUser.musician_profile) {
          throw new BadRequestException('Solo se pueden calificar usuarios con perfil de músico');
        }

        const reviewer = await tx.users.findUnique({
          where: { user_id: userId },
          select: { user_id: true, is_active: true },
        });

        if (!reviewer || reviewer.is_active === false) {
          throw new NotFoundException('Usuario calificador no encontrado');
        }

        const hasInteraction = await this.hasUserInteraction(tx, userId, reviewedUserId);

        if (!hasInteraction) {
          throw new ForbiddenException(
            'Solo puedes calificar a un músico con el que tuviste una interacción previa',
          );
        }

        const existingReview = await tx.user_reviews.findUnique({
          where: {
            user_reviewed_id_user_reviewer_id: {
              user_reviewed_id: reviewedUserId,
              user_reviewer_id: userId,
            },
          },
          select: { user_review_id: true },
        });

        if (existingReview) {
          throw new ConflictException(
            'Ya calificaste a este usuario. Puedes editar tu calificación existente',
          );
        }

        return tx.user_reviews.create({
          data: {
            user_reviewed_id: reviewedUserId,
            user_reviewer_id: userId,
            rating: dto.rating,
            comment: dto.comment?.trim() || null,
          },
          select: this.userReviewSelect(),
        });
      });

      this.notificationsService
        .createNotification(review.user_reviewed_id, 'user_review_created', {
          user_review_id: review.user_review_id,
          rating: review.rating,
        })
        .catch(() => {});

      return review;
    } catch (error) {
      if (this.isKnownHttpError(error)) {
        throw error;
      }

      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException('Ya existe una calificación para este usuario');
      }

      console.error('ERROR CREATE USER REVIEW =>', error);
      throw new InternalServerErrorException('Error al crear la calificación del usuario');
    }
  }

  async getUserReviews(reviewedUserId: string) {
    try {
      const user = await this.prisma.users.findUnique({
        where: { user_id: reviewedUserId },
        select: {
          user_id: true,
          username: true,
          display_name: true,
          musician_profile: {
            select: { musician_id: true },
          },
        },
      });

      if (!user) {
        throw new NotFoundException('Usuario no encontrado');
      }

      const [reviews, summary] = await this.prisma.$transaction([
        this.prisma.user_reviews.findMany({
          where: { user_reviewed_id: reviewedUserId },
          select: this.userReviewSelect(),
          orderBy: { created_at: 'desc' },
        }),
        this.prisma.user_reviews.aggregate({
          where: { user_reviewed_id: reviewedUserId },
          _avg: { rating: true },
          _count: { user_review_id: true },
        }),
      ]);

      return {
        user,
        average_rating: summary._avg.rating ?? 0,
        total_reviews: summary._count.user_review_id,
        items: reviews,
      };
    } catch (error) {
      if (this.isKnownHttpError(error)) {
        throw error;
      }

      console.error('ERROR GET USER REVIEWS =>', error);
      throw new InternalServerErrorException('Error al obtener las calificaciones del usuario');
    }
  }

  async updateUserReview(
    userId: string,
    userReviewId: string,
    dto: UpdateReviewDTO,
  ) {
    try {
      const review = await this.prisma.user_reviews.findUnique({
        where: { user_review_id: userReviewId },
        select: {
          user_review_id: true,
          user_reviewer_id: true,
        },
      });

      if (!review) {
        throw new NotFoundException('Calificación no encontrada');
      }

      if (review.user_reviewer_id !== userId) {
        throw new ForbiddenException('No puedes editar esta calificación');
      }

      const data: Prisma.user_reviewsUpdateInput = {};

      if (dto.rating !== undefined) {
        data.rating = dto.rating;
      }

      if (dto.comment !== undefined) {
        data.comment = dto.comment.trim() || null;
      }

      if (Object.keys(data).length === 0) {
        throw new BadRequestException('No se enviaron datos para actualizar');
      }

      return await this.prisma.user_reviews.update({
        where: { user_review_id: userReviewId },
        data,
        select: this.userReviewSelect(),
      });
    } catch (error) {
      if (this.isKnownHttpError(error)) {
        throw error;
      }

      console.error('ERROR UPDATE USER REVIEW =>', error);
      throw new InternalServerErrorException('Error al editar la calificación del usuario');
    }
  }

  async deleteUserReview(userId: string, userReviewId: string) {
    try {
      const review = await this.prisma.user_reviews.findUnique({
        where: { user_review_id: userReviewId },
        select: {
          user_review_id: true,
          user_reviewer_id: true,
        },
      });

      if (!review) {
        throw new NotFoundException('Calificación no encontrada');
      }

      if (review.user_reviewer_id !== userId) {
        throw new ForbiddenException('No puedes eliminar esta calificación');
      }

      await this.prisma.user_reviews.delete({
        where: { user_review_id: userReviewId },
      });

      return { message: 'Calificación eliminada correctamente' };
    } catch (error) {
      if (this.isKnownHttpError(error)) {
        throw error;
      }

      console.error('ERROR DELETE USER REVIEW =>', error);
      throw new InternalServerErrorException('Error al eliminar la calificación del usuario');
    }
  }

  async createReport(userId: string, dto: CreateReportDTO) {
    try {
      return await this.prisma.$transaction(async (tx) => {
        await this.ensureReportTargetExists(tx, userId, dto.target_type, dto.target_id);

        return tx.reports.create({
          data: {
            reporter_user_id: userId,
            target_type: dto.target_type,
            target_id: dto.target_id,
            reason: dto.reason.trim(),
            details: dto.details?.trim() || null,
            status: 'pending',
          },
          select: this.reportSelect(),
        });
      });
    } catch (error) {
      if (this.isKnownHttpError(error)) {
        throw error;
      }

      console.error('ERROR CREATE REPORT =>', error);
      throw new InternalServerErrorException('Error al crear el reporte');
    }
  }

  /** Cola de moderación (CU21). Solo administradores. */
  async getReports(status = 'pending') {
    return this.prisma.reports.findMany({
      where: { status },
      select: this.reportSelect(),
      orderBy: { created_at: status === 'pending' ? 'asc' : 'desc' },
      take: 100,
    });
  }

  async moderateReport(adminUserId: string, reportId: string, status: string) {
    const { count } = await this.prisma.reports.updateMany({
      where: { report_id: reportId, status: 'pending' },
      data: { status, resolved_at: new Date(), resolved_by: adminUserId },
    });
    if (count === 0) throw new NotFoundException('El reporte no existe o ya fue gestionado');

    return { message: 'Reporte actualizado correctamente' };
  }

  async getMyReports(userId: string) {
    try {
      const reports = await this.prisma.reports.findMany({
        where: { reporter_user_id: userId },
        select: this.reportSelect(),
        orderBy: { created_at: 'desc' },
      });

      return {
        user_id: userId,
        total: reports.length,
        items: reports,
      };
    } catch (error) {
      console.error('ERROR GET MY REPORTS =>', error);
      throw new InternalServerErrorException('Error al obtener tus reportes');
    }
  }

  private studioReviewSelect() {
    return {
      studio_review_id: true,
      studio_id: true,
      user_id: true,
      rating: true,
      comment: true,
      created_at: true,
      studios: {
        select: {
          studio_id: true,
          name: true,
          owner_user_id: true,
        },
      },
      users: {
        select: {
          user_id: true,
          username: true,
          display_name: true,
        },
      },
    } satisfies Prisma.studio_reviewsSelect;
  }

  private userReviewSelect() {
    return {
      user_review_id: true,
      user_reviewed_id: true,
      user_reviewer_id: true,
      rating: true,
      comment: true,
      created_at: true,
      users_user_reviews_user_reviewed_idTousers: {
        select: {
          user_id: true,
          username: true,
          display_name: true,
        },
      },
      users_user_reviews_user_reviewer_idTousers: {
        select: {
          user_id: true,
          username: true,
          display_name: true,
        },
      },
    } satisfies Prisma.user_reviewsSelect;
  }

  private reportSelect() {
    return {
      report_id: true,
      reporter_user_id: true,
      target_type: true,
      target_id: true,
      reason: true,
      details: true,
      status: true,
      created_at: true,
      resolved_at: true,
      resolved_by: true,
      users_reports_reporter_user_idTousers: {
        select: {
          user_id: true,
          username: true,
          display_name: true,
        },
      },
    } satisfies Prisma.reportsSelect;
  }

  private async hasCompletedBookingAtStudio(
    tx: Prisma.TransactionClient,
    userId: string,
    studioId: string,
  ) {
    const booking = await tx.bookings.findFirst({
      where: {
        user_id: userId,
        ends_at: {
          lte: wallClockNow(),
        },
        status: {
          in: ['completed', 'confirmed'],
        },
        rehearsal_rooms: {
          studio_id: studioId,
        },
      },
      select: { booking_id: true },
    });

    return Boolean(booking);
  }

  private async hasUserInteraction(
    tx: Prisma.TransactionClient,
    userId: string,
    reviewedUserId: string,
  ) {
    const [id1, id2] = [userId, reviewedUserId].sort();

    const friendship = await tx.friendships.findFirst({
      where: {
        user_id1: id1,
        user_id2: id2,
      },
      select: { friendship_id: true },
    });

    if (friendship) {
      return true;
    }

    const userBandMemberships = await tx.band_members.findMany({
      where: {
        user_id: userId,
        left_at: null,
        status: {
          in: ['Activo', 'ACTIVE', 'active'],
        },
      },
      select: { band_id: true },
    });

    const userBandIds = userBandMemberships.map((member) => member.band_id);

    if (userBandIds.length) {
      const sameBand = await tx.band_members.findFirst({
        where: {
          user_id: reviewedUserId,
          band_id: {
            in: userBandIds,
          },
          left_at: null,
          status: {
            in: ['Activo', 'ACTIVE', 'active'],
          },
        },
        select: { band_member_id: true },
      });

      if (sameBand) {
        return true;
      }
    }

    const sameEvent = await tx.event_attendees.findFirst({
      where: {
        user_id: userId,
        status: {
          in: ['attending', 'confirmed', 'Asiste', 'ASISTE'],
        },
        events: {
          event_attendees: {
            some: {
              user_id: reviewedUserId,
              status: {
                in: ['attending', 'confirmed', 'Asiste', 'ASISTE'],
              },
            },
          },
        },
      },
      select: { event_attendee_id: true },
    });

    if (sameEvent) {
      return true;
    }

    const bookingInteraction = await tx.bookings.findFirst({
      where: {
        user_id: reviewedUserId,
        ends_at: {
          lte: wallClockNow(),
        },
        status: {
          in: ['completed', 'confirmed'],
        },
        rehearsal_rooms: {
          studios: {
            owner_user_id: userId,
          },
        },
      },
      select: { booking_id: true },
    });

    if (bookingInteraction) {
      return true;
    }

    const reverseBookingInteraction = await tx.bookings.findFirst({
      where: {
        user_id: userId,
        ends_at: {
          lte: wallClockNow(),
        },
        status: {
          in: ['completed', 'confirmed'],
        },
        rehearsal_rooms: {
          studios: {
            owner_user_id: reviewedUserId,
          },
        },
      },
      select: { booking_id: true },
    });

    return Boolean(reverseBookingInteraction);
  }

  private async ensureReportTargetExists(
    tx: Prisma.TransactionClient,
    reporterUserId: string,
    targetType: string,
    targetId: string,
  ) {
    if (targetType === 'user') {
      if (reporterUserId === targetId) {
        throw new BadRequestException('No puedes reportarte a ti mismo');
      }

      const user = await tx.users.findUnique({
        where: { user_id: targetId },
        select: { user_id: true },
      });

      if (!user) {
        throw new NotFoundException('Usuario reportado no encontrado');
      }

      return;
    }

    if (targetType === 'studio') {
      const studio = await tx.studios.findUnique({
        where: { studio_id: targetId },
        select: { studio_id: true },
      });

      if (!studio) {
        throw new NotFoundException('Sala de ensayo reportada no encontrada');
      }

      return;
    }

    if (targetType === 'band') {
      const band = await tx.bands.findUnique({
        where: { band_id: targetId },
        select: { band_id: true },
      });

      if (!band) {
        throw new NotFoundException('Banda reportada no encontrada');
      }

      return;
    }

    if (targetType === 'event') {
      const event = await tx.events.findUnique({
        where: { event_id: targetId },
        select: { event_id: true },
      });

      if (!event) {
        throw new NotFoundException('Evento reportado no encontrado');
      }

      return;
    }

    if (targetType === 'booking') {
      const booking = await tx.bookings.findUnique({
        where: { booking_id: targetId },
        select: {
          booking_id: true,
          user_id: true,
          rehearsal_rooms: {
            select: {
              studios: {
                select: { owner_user_id: true },
              },
            },
          },
        },
      });

      if (!booking) {
        throw new NotFoundException('Reserva reportada no encontrada');
      }

      const isBookingUser = booking.user_id === reporterUserId;
      const isStudioOwner =
        booking.rehearsal_rooms.studios.owner_user_id === reporterUserId;

      if (!isBookingUser && !isStudioOwner) {
        throw new ForbiddenException('No puedes reportar una reserva en la que no participaste');
      }

      return;
    }

    if (targetType === 'message') {
      const message = await tx.messages.findUnique({
        where: { message_id: targetId },
        select: {
          message_id: true,
          conversations: {
            select: {
              conversation_members: {
                where: { user_id: reporterUserId, left_at: null },
                select: { user_id: true },
              },
            },
          },
        },
      });

      if (!message) {
        throw new NotFoundException('Mensaje reportado no encontrado');
      }

      if (!message.conversations.conversation_members.length) {
        throw new ForbiddenException('No puedes reportar un mensaje de una conversación ajena');
      }
    }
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
