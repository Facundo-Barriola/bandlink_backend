import {
    BadRequestException,
    ForbiddenException,
    Injectable,
    InternalServerErrorException,
    NotFoundException,
    ConflictException
} from "@nestjs/common";
import { PrismaService } from "src/prisma/prisma.service";
import { CreateBookingHoldDTO } from "./dto/create-booking-hold.dto";
import { Prisma, rehearsal_rooms } from "src/generated/prisma/client";
import { GetStudioBookingHistoryDTO } from "./dto/get-studio-booking-history.dto";
import { NotificationsService } from "src/notifications/notifications.service";
import { RescheduleBookingDTO } from './dto/reschedule-booking.dto';
import { GetMyBookingHistoryDTO } from './dto/get-my-booking-history.dto';
import { PaymentsService } from 'src/payments/payments.service';
import { wallClockNow } from 'src/common/wall-clock.util';
import { isWithinFreeCancellation } from 'src/common/cancellation-policy.util';

@Injectable()
export class BookingsService {
    constructor(
        private readonly prisma: PrismaService,
        private readonly notificationsService: NotificationsService,
        private readonly paymentsService: PaymentsService,
    ) { }

    async createBookingHold(
        userId: string,
        roomId: string,
        dto: CreateBookingHoldDTO,
    ) {
        try {
            return await this.prisma.$transaction(async (tx) => {
                await this.ensureMusicianProfileExists(tx, userId);
                await this.expireOldHolds(10);
                const room = await tx.rehearsal_rooms.findUnique({
                    where: {
                        room_id: roomId,
                    },
                    select: {
                        room_id: true,
                        studio_id: true,
                        is_active: true,
                        min_booking_minutes: true,
                        base_hourly_price: true,
                    },
                });

                if (!room) {
                    throw new NotFoundException('Sala no encontrada');
                }

                if (!room.is_active) {
                    throw new BadRequestException('La sala no está activa');
                }

                const normalized = this.normalizeBookingWindowInput({
                    starts_at: dto.starts_at,
                    ends_at: dto.ends_at,
                    notes: dto.notes,
                });

                if (
                    room.min_booking_minutes &&
                    normalized.duration_minutes < room.min_booking_minutes
                ) {
                    throw new BadRequestException(
                        `La duración mínima de reserva para esta sala es de ${room.min_booking_minutes} minutos`,
                    );
                }

                if (!room.base_hourly_price) {
                    throw new BadRequestException(
                        'La sala no tiene un precio por hora configurado',
                    );
                }

                await this.ensureBookingWindowAvailable(
                    tx,
                    roomId,
                    normalized.starts_at,
                    normalized.ends_at,
                );

                const totalAmount = this.calculateBookingAmount(
                    room.base_hourly_price,
                    normalized.duration_minutes,
                );

                const booking = await tx.bookings.create({
                    data: {
                        room_id: roomId,
                        user_id: userId,
                        starts_at: normalized.starts_at,
                        ends_at: normalized.ends_at,
                        status: 'hold',
                        total_amount: totalAmount,
                        notes: normalized.notes,
                    },
                    select: {
                        booking_id: true,
                        room_id: true,
                        user_id: true,
                        starts_at: true,
                        ends_at: true,
                        status: true,
                        total_amount: true,
                        notes: true,
                        cancelled_at: true,
                        cancellation_reasons: true,
                        created_at: true,
                        updated_at: true,
                    },
                });

                await tx.booking_status_history.create({
                    data: {
                        booking_id: booking.booking_id,
                        status: 'hold',
                        changed_at: new Date(),
                        changed_by: userId,
                        note: 'Hold creado',
                    },
                });

                return booking;
            });
        } catch (error) {
            if (
                error instanceof NotFoundException ||
                error instanceof ForbiddenException ||
                error instanceof BadRequestException ||
                error instanceof ConflictException
            ) {
                throw error;
            }

            console.error('ERROR CREATE BOOKING HOLD =>', error);
            throw new InternalServerErrorException(
                'Error al crear el hold de la reserva',
            );
        }
    }


    /**
     * Reserva ya confirmada, a pagar en la sala. La usa el ensayo inteligente dentro de
     * su propia transacción. Lanza ConflictException si el turno ya no está libre.
     */
    async createConfirmedBooking(
        tx: Prisma.TransactionClient,
        input: { userId: string; roomId: string; startsAt: Date; endsAt: Date; notes: string },
    ) {
        const room = await tx.rehearsal_rooms.findUnique({
            where: { room_id: input.roomId },
            select: { is_active: true, base_hourly_price: true },
        });
        if (!room?.is_active || !room.base_hourly_price) {
            throw new ConflictException('La sala ya no está disponible');
        }

        const window = this.normalizeBookingWindowInput({
            starts_at: input.startsAt,
            ends_at: input.endsAt,
            notes: input.notes,
        });
        await this.ensureBookingWindowAvailable(tx, input.roomId, window.starts_at, window.ends_at);

        return tx.bookings.create({
            data: {
                room_id: input.roomId,
                user_id: input.userId,
                starts_at: window.starts_at,
                ends_at: window.ends_at,
                status: 'confirmed',
                total_amount: this.calculateBookingAmount(room.base_hourly_price, window.duration_minutes),
                notes: window.notes,
                booking_status_history: {
                    create: {
                        status: 'confirmed',
                        changed_at: new Date(),
                        changed_by: input.userId,
                        note: 'Reservada por votación de la banda',
                    },
                },
            },
            select: { booking_id: true },
        });
    }

    async confirmBooking(
        userId: string,
        bookingId: string,
    ) {
        try {
            return await this.prisma.$transaction(async (tx) => {
                const booking = await this.getBookingOrThrow(tx, bookingId);

                if (booking.user_id !== userId) {
                    throw new ForbiddenException(
                        'No tienes permisos para confirmar esta reserva',
                    );
                }

                if (booking.status !== 'hold') {
                    throw new BadRequestException(
                        'Solo se pueden confirmar reservas en estado hold',
                    );
                }

                if (!this.isHoldStillActive(booking.created_at)) {
                    await tx.bookings.update({
                        where: {
                            booking_id: bookingId,
                        },
                        data: {
                            status: 'expired',
                            updated_at: new Date(),
                        },
                    });

                    await tx.booking_status_history.create({
                        data: {
                            booking_id: bookingId,
                            status: 'expired',
                            changed_at: new Date(),
                            changed_by: userId,
                            note: 'El hold expiró antes de confirmar',
                        },
                    });

                    throw new ConflictException(
                        'El hold de la reserva expiró. Debes generar uno nuevo',
                    );
                }

                await this.ensureBookingWindowAvailable(
                    tx,
                    booking.room_id,
                    booking.starts_at,
                    booking.ends_at,
                    booking.booking_id,
                );

                const updated = await tx.bookings.update({
                    where: {
                        booking_id: bookingId,
                    },
                    data: {
                        status: 'confirmed',
                        updated_at: new Date(),
                    },
                    select: {
                        booking_id: true,
                        room_id: true,
                        user_id: true,
                        starts_at: true,
                        ends_at: true,
                        status: true,
                        total_amount: true,
                        notes: true,
                        cancelled_at: true,
                        cancellation_reasons: true,
                        created_at: true,
                        updated_at: true,
                    },
                });

                await tx.booking_status_history.create({
                    data: {
                        booking_id: bookingId,
                        status: 'confirmed',
                        changed_at: new Date(),
                        changed_by: userId,
                        note: 'Reserva confirmada',
                    },
                });

                this.notificationsService
                    .createNotification(userId!, 'booking_confirmed', { booking_id: bookingId })
                    .catch(() => { });

                return updated;
            });

        } catch (error) {
            if (
                error instanceof NotFoundException ||
                error instanceof ForbiddenException ||
                error instanceof BadRequestException ||
                error instanceof ConflictException
            ) {
                throw error;
            }

            console.error('ERROR CONFIRM BOOKING =>', error);
            throw new InternalServerErrorException(
                'Error al confirmar la reserva',
            );
        }
    }

    async cancelBooking(
        userId: string,
        bookingId: string,
        reason?: string,
    ) {
        try {
            const { updated, cancelledByStudio } = await this.prisma.$transaction(async (tx) => {
                const booking = await this.getBookingOrThrow(tx, bookingId);

                const isBookingOwner = booking.user_id === userId;
                const isStudioOwner =
                    booking.rehearsal_rooms.studios.owner_user_id === userId;

                if (!isBookingOwner && !isStudioOwner) {
                    throw new ForbiddenException(
                        'No tienes permisos para cancelar esta reserva',
                    );
                }

                if (
                    booking.status === 'cancelled_by_user' ||
                    booking.status === 'cancelled_by_studio' ||
                    booking.status === 'expired' ||
                    booking.status === 'completed'
                ) {
                    throw new BadRequestException(
                        'La reserva ya no puede cancelarse',
                    );
                }

                const newStatus = isStudioOwner
                    ? 'cancelled_by_studio'
                    : 'cancelled_by_user';

                const updated = await tx.bookings.update({
                    where: {
                        booking_id: bookingId,
                    },
                    data: {
                        status: newStatus,
                        cancelled_at: new Date(),
                        cancellation_reasons: reason?.trim() || null,
                        updated_at: new Date(),
                    },
                    select: {
                        booking_id: true,
                        room_id: true,
                        user_id: true,
                        starts_at: true,
                        ends_at: true,
                        status: true,
                        total_amount: true,
                        notes: true,
                        cancelled_at: true,
                        cancellation_reasons: true,
                        created_at: true,
                        updated_at: true,
                    },
                });

                await tx.booking_status_history.create({
                    data: {
                        booking_id: bookingId,
                        status: newStatus,
                        changed_at: new Date(),
                        changed_by: userId,
                        note: reason?.trim() || 'Reserva cancelada',
                    },
                });

                const notifyUserId = isStudioOwner
                    ? booking.user_id
                    : booking.rehearsal_rooms.studios.owner_user_id;

                await this.notificationsService.createNotification(
                    notifyUserId,
                    isStudioOwner ? 'booking_cancelled_by_studio' : 'booking_cancelled_by_user',
                    { booking_id: bookingId },
                );

                return { updated, cancelledByStudio: isStudioOwner };
            });

            // La sala siempre reembolsa; el músico, solo si cancela con la anticipación mínima.
            // El reembolso va fuera de la transacción: llama a Mercado Pago. Si falla, la
            // reserva queda cancelada igual y la sala puede reintentarlo desde Reservas.
            const refund = await this.paymentsService.refundCancelledBooking(
                bookingId,
                cancelledByStudio || isWithinFreeCancellation(updated.starts_at),
            );

            return { ...updated, refund };
        } catch (error) {
            if (
                error instanceof NotFoundException ||
                error instanceof ForbiddenException ||
                error instanceof BadRequestException
            ) {
                throw error;
            }

            console.error('ERROR CANCEL BOOKING =>', error);
            throw new InternalServerErrorException(
                'Error al cancelar la reserva',
            );
        }
    }

    async getMyActiveBookings(userId: string, limit = 5) {
        try {
            await this.ensureMusicianProfileExists(this.prisma, userId);

            const bookings = await this.prisma.bookings.findMany({
                where: {
                    user_id: userId,
                    ends_at: {
                        gt: wallClockNow(),
                    },
                    status: {
                        in: ['hold', 'pending', 'pending_payment', 'confirmed'],
                    },
                },
                select: {
                    booking_id: true,
                    room_id: true,
                    user_id: true,
                    starts_at: true,
                    ends_at: true,
                    status: true,
                    total_amount: true,
                    notes: true,
                    cancelled_at: true,
                    cancellation_reasons: true,
                    created_at: true,
                    updated_at: true,
                    rehearsal_rooms: {
                        select: {
                            room_id: true,
                            name: true,
                            studio_id: true,
                            studios: {
                                select: {
                                    studio_id: true,
                                    name: true,
                                },
                            },
                        },
                    },
                },
                orderBy: [
                    {
                        starts_at: 'asc',
                    },
                    {
                        created_at: 'desc',
                    },
                ],
                take: limit,
            });

            return {
                user_id: userId,
                total: bookings.length,
                items: bookings,
            };
        } catch (error) {
            if (
                error instanceof NotFoundException ||
                error instanceof ForbiddenException ||
                error instanceof BadRequestException
            ) {
                throw error;
            }

            console.error('ERROR GET MY ACTIVE BOOKINGS =>', error);
            throw new InternalServerErrorException(
                'Error al obtener las reservas activas del músico',
            );
        }
    }

    async getStudioBookingHistory(
        userId: string,
        studioId: string,
        query: GetStudioBookingHistoryDTO,
    ) {
        try {
            return await this.prisma.$transaction(async (tx) => {
                await this.getOwnedStudioOrThrow(tx, userId, studioId);

                if (query.roomId) {
                    await this.ensureRoomBelongsToStudio(tx, studioId, query.roomId);
                }

                let dateFilter: Prisma.bookingsWhereInput = {};

                if (query.date) {
                    const dayStart = new Date(`${query.date}T00:00:00.000Z`);
                    const dayEnd = new Date(`${query.date}T23:59:59.999Z`);

                    if (isNaN(dayStart.getTime())) {
                        throw new BadRequestException('Fecha inválida');
                    }

                    dateFilter = {
                        starts_at: {
                            lt: dayEnd,
                        },
                        ends_at: {
                            gt: dayStart,
                        },
                    };
                }

                const where: Prisma.bookingsWhereInput = {
                    rehearsal_rooms: {
                        studio_id: studioId,
                    },
                    ...(query.roomId && { room_id: query.roomId }),
                    ...dateFilter,
                };

                const bookings = await tx.bookings.findMany({
                    where,
                    select: {
                        booking_id: true,
                        room_id: true,
                        user_id: true,
                        starts_at: true,
                        ends_at: true,
                        status: true,
                        total_amount: true,
                        notes: true,
                        cancelled_at: true,
                        cancellation_reasons: true,
                        created_at: true,
                        updated_at: true,
                        rehearsal_rooms: {
                            select: {
                                room_id: true,
                                name: true,
                                studio_id: true,
                            },
                        },
                        users: {
                            select: {
                                user_id: true,
                                username: true,
                                display_name: true,
                                email: true,
                            },
                        },
                    },
                    orderBy: [
                        {
                            starts_at: 'desc',
                        },
                        {
                            created_at: 'desc',
                        },
                    ],
                });

                return {
                    studio_id: studioId,
                    filters: {
                        room_id: query.roomId ?? null,
                        date: query.date ?? null,
                    },
                    total: bookings.length,
                    items: bookings,
                };
            });
        } catch (error) {
            if (
                error instanceof NotFoundException ||
                error instanceof ForbiddenException ||
                error instanceof BadRequestException
            ) {
                throw error;
            }

            console.error('ERROR GET STUDIO BOOKING HISTORY =>', error);
            throw new InternalServerErrorException(
                'Error al obtener el historial de reservas del estudio',
            );
        }
    }

    async getStudioActiveBookings(userId: string, studioId: string) {
        try {
            return await this.prisma.$transaction(async (tx) => {
                await this.getOwnedStudioOrThrow(tx, userId, studioId);

                const bookings = await tx.bookings.findMany({
                    where: {
                        rehearsal_rooms: {
                            studio_id: studioId,
                        },
                        ends_at: {
                            gt: wallClockNow(),
                        },
                        status: {
                            in: ['hold', 'pending', 'pending_payment', 'confirmed'],
                        },
                    },
                    select: {
                        booking_id: true,
                        room_id: true,
                        user_id: true,
                        starts_at: true,
                        ends_at: true,
                        status: true,
                        total_amount: true,
                        notes: true,
                        cancelled_at: true,
                        cancellation_reasons: true,
                        created_at: true,
                        updated_at: true,
                        rehearsal_rooms: {
                            select: {
                                room_id: true,
                                name: true,
                                studio_id: true,
                            },
                        },
                        users: {
                            select: {
                                user_id: true,
                                username: true,
                                display_name: true,
                                email: true,
                            },
                        },
                    },
                    orderBy: [
                        {
                            starts_at: 'asc',
                        },
                        {
                            created_at: 'desc',
                        },
                    ],
                });

                return {
                    studio_id: studioId,
                    total: bookings.length,
                    items: bookings,
                };
            });
        } catch (error) {
            if (
                error instanceof NotFoundException ||
                error instanceof ForbiddenException ||
                error instanceof BadRequestException
            ) {
                throw error;
            }

            console.error('ERROR GET STUDIO ACTIVE BOOKINGS =>', error);
            throw new InternalServerErrorException(
                'Error al obtener las reservas activas del estudio',
            );
        }
    }

    async getBookingById(userId: string, bookingId: string) {
        try {
            const booking = await this.prisma.bookings.findUnique({
                where: {
                    booking_id: bookingId,
                },
                select: {
                    booking_id: true,
                    room_id: true,
                    user_id: true,
                    starts_at: true,
                    ends_at: true,
                    status: true,
                    total_amount: true,
                    notes: true,
                    cancelled_at: true,
                    cancellation_reasons: true,
                    created_at: true,
                    updated_at: true,
                    rehearsal_rooms: {
                        select: {
                            room_id: true,
                            name: true,
                            studio_id: true,
                            studios: {
                                select: {
                                    studio_id: true,
                                    owner_user_id: true,
                                    name: true,
                                },
                            },
                        },
                    },
                    users: {
                        select: {
                            user_id: true,
                            username: true,
                            display_name: true,
                            email: true,
                        },
                    },
                },
            });

            if (!booking) {
                throw new NotFoundException('Reserva no encontrada');
            }

            const isBookingOwner = booking.user_id === userId;
            const isStudioOwner =
                booking.rehearsal_rooms.studios.owner_user_id === userId;

            if (!isBookingOwner && !isStudioOwner) {
                throw new ForbiddenException(
                    'No tienes permisos para ver esta reserva',
                );
            }

            return booking;
        } catch (error) {
            if (
                error instanceof NotFoundException ||
                error instanceof ForbiddenException ||
                error instanceof BadRequestException
            ) {
                throw error;
            }

            console.error('ERROR GET BOOKING BY ID =>', error);
            throw new InternalServerErrorException(
                'Error al obtener la reserva',
            );
        }
    }

    async expireOldHolds(ttlMinutes = 10) {
        try {
            return await this.prisma.$transaction(async (tx) => {
                const cutoffDate = this.getBookingHoldCutoffDate(ttlMinutes);

                const expiredCandidates = await tx.bookings.findMany({
                    where: {
                        status: 'hold',
                        created_at: {
                            lt: cutoffDate,
                        },
                    },
                    select: {
                        booking_id: true,
                    },
                });

                if (!expiredCandidates.length) {
                    return {
                        expired_count: 0,
                        items: [],
                    };
                }

                const bookingIds = expiredCandidates.map((booking) => booking.booking_id);
                const now = new Date();

                await tx.bookings.updateMany({
                    where: {
                        booking_id: {
                            in: bookingIds,
                        },
                    },
                    data: {
                        status: 'expired',
                        updated_at: now,
                    },
                });

                await tx.booking_status_history.createMany({
                    data: bookingIds.map((bookingId) => ({
                        booking_id: bookingId,
                        status: 'expired',
                        changed_at: now,
                        changed_by: null,
                        note: 'Hold expirado automáticamente',
                    })),
                });

                return {
                    expired_count: bookingIds.length,
                    items: bookingIds,
                };
            });
        } catch (error) {
            console.error('ERROR EXPIRE OLD HOLDS =>', error);
            throw new InternalServerErrorException(
                'Error al expirar holds vencidos',
            );
        }
    }
    async rescheduleBooking(
        userId: string,
        bookingId: string,
        dto: RescheduleBookingDTO,
    ) {
        let notifyUserId: string | null = null;

        try {
            const updated = await this.prisma.$transaction(async (tx) => {
                const booking = await this.getBookingOrThrow(tx, bookingId);

                if (booking.user_id !== userId) {
                    throw new ForbiddenException(
                        'Solo el músico que realizó la reserva puede editarla',
                    );
                }

                const currentStatus = booking.status ?? '';

                if (
                    [
                        'cancelled_by_user',
                        'cancelled_by_studio',
                        'expired',
                        'completed',
                    ].includes(currentStatus)
                ) {
                    throw new BadRequestException(
                        'La reserva ya no puede ser editada',
                    );
                }

                if (currentStatus === 'hold' && !this.isHoldStillActive(booking.created_at)) {
                    await tx.bookings.update({
                        where: {
                            booking_id: bookingId,
                        },
                        data: {
                            status: 'expired',
                            updated_at: new Date(),
                        },
                    });

                    await tx.booking_status_history.create({
                        data: {
                            booking_id: bookingId,
                            status: 'expired',
                            changed_at: new Date(),
                            changed_by: userId,
                            note: 'El hold expiró antes de editar la reserva',
                        },
                    });

                    throw new ConflictException(
                        'El hold de la reserva expiró. Debes generar uno nuevo',
                    );
                }

                const nextRoomId = dto.room_id ?? booking.room_id;

                const room = await tx.rehearsal_rooms.findUnique({
                    where: {
                        room_id: nextRoomId,
                    },
                    select: {
                        room_id: true,
                        studio_id: true,
                        is_active: true,
                        min_booking_minutes: true,
                        base_hourly_price: true,
                        studios: {
                            select: {
                                studio_id: true,
                                owner_user_id: true,
                            },
                        },
                    },
                });

                if (!room) {
                    throw new NotFoundException('Sala no encontrada');
                }

                if (!room.is_active) {
                    throw new BadRequestException('La sala no está activa');
                }

                if (room.studio_id !== booking.rehearsal_rooms.studio_id) {
                    throw new BadRequestException(
                        'No puedes mover la reserva a una sala de otro estudio',
                    );
                }

                const normalized = this.normalizeBookingWindowInput({
                    starts_at: dto.starts_at,
                    ends_at: dto.ends_at,
                    notes: dto.notes,
                });

                if (
                    room.min_booking_minutes &&
                    normalized.duration_minutes < room.min_booking_minutes
                ) {
                    throw new BadRequestException(
                        `La duración mínima de reserva para esta sala es de ${room.min_booking_minutes} minutos`,
                    );
                }

                if (!room.base_hourly_price) {
                    throw new BadRequestException(
                        'La sala no tiene un precio por hora configurado',
                    );
                }

                await this.ensureBookingWindowAvailable(
                    tx,
                    nextRoomId,
                    normalized.starts_at,
                    normalized.ends_at,
                    bookingId,
                );

                const totalAmount = this.calculateBookingAmount(
                    room.base_hourly_price,
                    normalized.duration_minutes,
                );

                const approvedPayment = await tx.payments.findFirst({
                    where: {
                        booking_id: bookingId,
                        status: 'approved',
                    },
                    select: {
                        payment_id: true,
                    },
                });

                const currentAmount = booking.total_amount
                    ? booking.total_amount.toFixed(2)
                    : '0.00';

                const nextAmount = totalAmount.toFixed(2);

                if (approvedPayment && currentAmount !== nextAmount) {
                    throw new BadRequestException(
                        'La reserva ya tiene un pago aprobado. No se puede cambiar la duración o el precio',
                    );
                }

                notifyUserId = room.studios.owner_user_id;

                const result = await tx.bookings.update({
                    where: {
                        booking_id: bookingId,
                    },
                    data: {
                        room_id: nextRoomId,
                        starts_at: normalized.starts_at,
                        ends_at: normalized.ends_at,
                        total_amount: totalAmount,
                        notes: dto.notes !== undefined ? normalized.notes : booking.notes,
                        updated_at: new Date(),
                    },
                    select: {
                        booking_id: true,
                        room_id: true,
                        user_id: true,
                        starts_at: true,
                        ends_at: true,
                        status: true,
                        total_amount: true,
                        notes: true,
                        cancelled_at: true,
                        cancellation_reasons: true,
                        created_at: true,
                        updated_at: true,
                        rehearsal_rooms: {
                            select: {
                                room_id: true,
                                name: true,
                                studio_id: true,
                                studios: {
                                    select: {
                                        studio_id: true,
                                        name: true,
                                        owner_user_id: true,
                                    },
                                },
                            },
                        },
                    },
                });

                await tx.booking_status_history.create({
                    data: {
                        booking_id: bookingId,
                        status: booking.status,
                        changed_at: new Date(),
                        changed_by: userId,
                        note: 'Reserva reprogramada',
                    },
                });

                return result;
            });

            if (notifyUserId) {
                this.notificationsService
                    .createNotification(notifyUserId, 'booking_rescheduled', {
                        booking_id: bookingId,
                    })
                    .catch(() => { });
            }

            return updated;
        } catch (error) {
            if (
                error instanceof NotFoundException ||
                error instanceof ForbiddenException ||
                error instanceof BadRequestException ||
                error instanceof ConflictException
            ) {
                throw error;
            }

            console.error('ERROR RESCHEDULE BOOKING =>', error);
            throw new InternalServerErrorException(
                'Error al reprogramar la reserva',
            );
        }
    }

    async getMyBookingHistory(
        userId: string,
        query: GetMyBookingHistoryDTO,
    ) {
        try {
            await this.ensureMusicianProfileExists(this.prisma, userId);

            const where: Prisma.bookingsWhereInput = {
                user_id: userId,
            };

            if (query.roomId) {
                where.room_id = query.roomId;
            }

            if (query.status) {
                where.status = query.status;
            }

            if (query.dateFrom || query.dateTo) {
                const startsAtFilter: Prisma.DateTimeFilter = {};

                if (query.dateFrom) {
                    const dateFrom = new Date(`${query.dateFrom}T00:00:00.000Z`);

                    if (isNaN(dateFrom.getTime())) {
                        throw new BadRequestException('dateFrom inválida');
                    }

                    startsAtFilter.gte = dateFrom;
                }

                if (query.dateTo) {
                    const dateTo = new Date(`${query.dateTo}T23:59:59.999Z`);

                    if (isNaN(dateTo.getTime())) {
                        throw new BadRequestException('dateTo inválida');
                    }

                    startsAtFilter.lte = dateTo;
                }

                if (
                    startsAtFilter.gte &&
                    startsAtFilter.lte &&
                    startsAtFilter.gte > startsAtFilter.lte
                ) {
                    throw new BadRequestException(
                        'dateFrom no puede ser mayor que dateTo',
                    );
                }

                where.starts_at = startsAtFilter;
            }

            const limit = query.limit ?? 20;

            const bookings = await this.prisma.bookings.findMany({
                where,
                select: {
                    booking_id: true,
                    room_id: true,
                    user_id: true,
                    starts_at: true,
                    ends_at: true,
                    status: true,
                    total_amount: true,
                    notes: true,
                    cancelled_at: true,
                    cancellation_reasons: true,
                    created_at: true,
                    updated_at: true,
                    rehearsal_rooms: {
                        select: {
                            room_id: true,
                            name: true,
                            studio_id: true,
                            studios: {
                                select: {
                                    studio_id: true,
                                    name: true,
                                },
                            },
                        },
                    },
                    payments: {
                        select: {
                            payment_id: true,
                            provider: true,
                            amount: true,
                            currency: true,
                            status: true,
                            status_detail: true,
                            approved_at: true,
                            created_at: true,
                        },
                        orderBy: {
                            created_at: 'desc',
                        },
                        take: 1,
                    },
                },
                orderBy: [
                    {
                        starts_at: 'desc',
                    },
                    {
                        created_at: 'desc',
                    },
                ],
                take: limit,
            });

            return {
                user_id: userId,
                filters: {
                    room_id: query.roomId ?? null,
                    status: query.status ?? null,
                    date_from: query.dateFrom ?? null,
                    date_to: query.dateTo ?? null,
                },
                total: bookings.length,
                items: bookings,
            };
        } catch (error) {
            if (
                error instanceof NotFoundException ||
                error instanceof ForbiddenException ||
                error instanceof BadRequestException
            ) {
                throw error;
            }

            console.error('ERROR GET MY BOOKING HISTORY =>', error);
            throw new InternalServerErrorException(
                'Error al obtener el historial de reservas del músico',
            );
        }
    }

    async getBookingStatusHistory(userId: string, bookingId: string) {
        try {
            return await this.prisma.$transaction(async (tx) => {
                const booking = await this.getBookingOrThrow(tx, bookingId);

                const isBookingOwner = booking.user_id === userId;
                const isStudioOwner =
                    booking.rehearsal_rooms.studios.owner_user_id === userId;

                if (!isBookingOwner && !isStudioOwner) {
                    throw new ForbiddenException(
                        'No tienes permisos para ver el historial de esta reserva',
                    );
                }

                const history = await tx.booking_status_history.findMany({
                    where: {
                        booking_id: bookingId,
                    },
                    select: {
                        history_id: true,
                        booking_id: true,
                        status: true,
                        changed_at: true,
                        changed_by: true,
                        note: true,
                        users: {
                            select: {
                                user_id: true,
                                username: true,
                                display_name: true,
                                email: true,
                            },
                        },
                    },
                    orderBy: {
                        changed_at: 'asc',
                    },
                });

                return {
                    booking_id: bookingId,
                    total: history.length,
                    items: history,
                };
            });
        } catch (error) {
            if (
                error instanceof NotFoundException ||
                error instanceof ForbiddenException ||
                error instanceof BadRequestException
            ) {
                throw error;
            }

            console.error('ERROR GET BOOKING STATUS HISTORY =>', error);
            throw new InternalServerErrorException(
                'Error al obtener el historial de estados de la reserva',
            );
        }
    }
    async completeBooking(userId: string, bookingId: string) {
        let notifyUserId: string | null = null;

        try {
            const updated = await this.prisma.$transaction(async (tx) => {
                const booking = await this.getBookingOrThrow(tx, bookingId);

                const isStudioOwner =
                    booking.rehearsal_rooms.studios.owner_user_id === userId;

                if (!isStudioOwner) {
                    throw new ForbiddenException(
                        'Solo el dueño del estudio puede marcar la reserva como completada',
                    );
                }

                if (booking.status !== 'confirmed') {
                    throw new BadRequestException(
                        'Solo se pueden completar reservas confirmadas',
                    );
                }

                if (booking.ends_at.getTime() > wallClockNow().getTime()) {
                    throw new BadRequestException(
                        'No se puede completar una reserva antes de su horario de finalización',
                    );
                }

                notifyUserId = booking.user_id;

                const result = await tx.bookings.update({
                    where: {
                        booking_id: bookingId,
                    },
                    data: {
                        status: 'completed',
                        updated_at: new Date(),
                    },
                    select: {
                        booking_id: true,
                        room_id: true,
                        user_id: true,
                        starts_at: true,
                        ends_at: true,
                        status: true,
                        total_amount: true,
                        notes: true,
                        cancelled_at: true,
                        cancellation_reasons: true,
                        created_at: true,
                        updated_at: true,
                        rehearsal_rooms: {
                            select: {
                                room_id: true,
                                name: true,
                                studio_id: true,
                                studios: {
                                    select: {
                                        studio_id: true,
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
                                email: true,
                            },
                        },
                    },
                });

                await tx.booking_status_history.create({
                    data: {
                        booking_id: bookingId,
                        status: 'completed',
                        changed_at: new Date(),
                        changed_by: userId,
                        note: 'Reserva marcada como completada',
                    },
                });

                return result;
            });

            if (notifyUserId) {
                this.notificationsService
                    .createNotification(notifyUserId, 'booking_completed', {
                        booking_id: bookingId,
                    })
                    .catch(() => { });
            }

            return updated;
        } catch (error) {
            if (
                error instanceof NotFoundException ||
                error instanceof ForbiddenException ||
                error instanceof BadRequestException
            ) {
                throw error;
            }

            console.error('ERROR COMPLETE BOOKING =>', error);
            throw new InternalServerErrorException(
                'Error al marcar la reserva como completada',
            );
        }
    }
    
    private async getOwnedStudioOrThrow(
        tx: Prisma.TransactionClient,
        userId: string,
        studioId: string,
    ) {
        const studio = await tx.studios.findUnique({
            where: {
                studio_id: studioId,
            },
            select: {
                studio_id: true,
                owner_user_id: true,
            },
        });

        if (!studio) {
            throw new NotFoundException('Estudio no encontrado');
        }

        if (studio.owner_user_id !== userId) {
            throw new ForbiddenException(
                'No tienes permisos para administrar este estudio',
            );
        }

        return studio;
    }
    private async ensureRoomBelongsToStudio(
        tx: Prisma.TransactionClient,
        studioId: string,
        roomId: string,
    ) {
        const room = await tx.rehearsal_rooms.findUnique({
            where: {
                room_id: roomId,
            },
            select: {
                room_id: true,
                studio_id: true,
            },
        });

        if (!room) {
            throw new NotFoundException('Sala no encontrada');
        }

        if (room.studio_id !== studioId) {
            throw new BadRequestException(
                'La sala no pertenece al estudio indicado',
            );
        }

        return room;
    }
    private async ensureMusicianProfileExists(
        db: Prisma.TransactionClient | PrismaService,
        userId: string,
    ) {
        const musician = await db.musician_profile.findUnique({
            where: {
                user_id: userId,
            },
            select: {
                musician_id: true,
            },
        });

        if (!musician) {
            throw new ForbiddenException(
                'Solo un usuario con perfil de músico puede reservar salas',
            );
        }

        return musician;
    }

    private normalizeBookingWindowInput(input: {
        starts_at?: Date;
        ends_at?: Date;
        notes?: string;
    }) {
        if (!input.starts_at || !input.ends_at) {
            throw new BadRequestException(
                'Debes indicar fecha y hora de inicio y fin',
            );
        }

        const startsAt = new Date(input.starts_at);
        const endsAt = new Date(input.ends_at);

        if (isNaN(startsAt.getTime()) || isNaN(endsAt.getTime())) {
            throw new BadRequestException('Las fechas de la reserva son inválidas');
        }

        if (startsAt.getTime() >= endsAt.getTime()) {
            throw new BadRequestException(
                'La fecha/hora de inicio debe ser menor a la de fin',
            );
        }

        if (startsAt.getTime() <= wallClockNow().getTime()) {
            throw new BadRequestException(
                'La reserva debe realizarse para una fecha futura',
            );
        }

        const durationMinutes = Math.round(
            (endsAt.getTime() - startsAt.getTime()) / 60000,
        );

        return {
            starts_at: startsAt,
            ends_at: endsAt,
            duration_minutes: durationMinutes,
            notes: input.notes?.trim() || null,
        };
    }

    private calculateBookingAmount(
        hourlyPrice: NonNullable<rehearsal_rooms['base_hourly_price']>,
        durationMinutes: number,
    ) {
        return hourlyPrice.mul(durationMinutes).div(60);
    }

    private async getBookingOrThrow(
        tx: Prisma.TransactionClient,
        bookingId: string,
    ) {
        const booking = await tx.bookings.findUnique({
            where: {
                booking_id: bookingId,
            },
            select: {
                booking_id: true,
                room_id: true,
                user_id: true,
                starts_at: true,
                ends_at: true,
                status: true,
                total_amount: true,
                notes: true,
                cancelled_at: true,
                cancellation_reasons: true,
                created_at: true,
                updated_at: true,
                rehearsal_rooms: {
                    select: {
                        room_id: true,
                        studio_id: true,
                        studios: {
                            select: {
                                studio_id: true,
                                owner_user_id: true,
                            },
                        },
                    },
                },
            },
        });

        if (!booking) {
            throw new NotFoundException('Reserva no encontrada');
        }

        return booking;
    }

    private async ensureBookingWindowAvailable(
        tx: Prisma.TransactionClient,
        roomId: string,
        startsAt: Date,
        endsAt: Date,
        ignoreBookingId?: string,
    ) {
        // Serializa las reservas de una misma sala: sin esto, dos pedidos simultáneos
        // ven el turno libre y lo reservan los dos
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${roomId}))`;

        const overlappingBlock = await tx.room_blocks.findFirst({
            where: {
                room_id: roomId,
                starts_at: {
                    lt: endsAt,
                },
                ends_at: {
                    gt: startsAt,
                },
            },
            select: {
                block_id: true,
            },
        });

        if (overlappingBlock) {
            throw new ConflictException(
                'El horario seleccionado está bloqueado para esa sala',
            );
        }

        const holdCutoff = this.getBookingHoldCutoffDate();

        const overlappingBooking = await tx.bookings.findFirst({
            where: {
                room_id: roomId,
                starts_at: {
                    lt: endsAt,
                },
                ends_at: {
                    gt: startsAt,
                },
                ...(ignoreBookingId && {
                    NOT: {
                        booking_id: ignoreBookingId,
                    },
                }),
                OR: [
                    {
                        status: {
                            in: ['pending', 'pending_payment', 'confirmed'],
                        },
                    },
                    {
                        status: 'hold',
                        created_at: {
                            gte: holdCutoff,
                        },
                    },
                ],
            },
            select: {
                booking_id: true,
                status: true,
                created_at: true,
            },
        });

        if (overlappingBooking) {
            throw new ConflictException(
                'El horario seleccionado ya no está disponible',
            );
        }
    }

    private getBookingHoldCutoffDate(ttlMinutes = 10) {
        return new Date(Date.now() - ttlMinutes * 60 * 1000);
    }

    private isHoldStillActive(createdAt: Date, ttlMinutes = 10) {
        const expiresAt = new Date(createdAt.getTime() + ttlMinutes * 60 * 1000);
        return expiresAt.getTime() > Date.now();
    }
}