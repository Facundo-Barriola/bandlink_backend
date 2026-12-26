import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { ChatGateway } from 'src/chat/chat.gateway';
import { ChatService } from 'src/chat/chat.service';
import { distanceKm, toPoint } from 'src/common/distance.util';
import { wallClockNow } from 'src/common/wall-clock.util';
import { Prisma } from 'src/generated/prisma/client';
import { NotificationsService } from 'src/notifications/notifications.service';
import { PrismaService } from 'src/prisma/prisma.service';
import { AvailabilityService } from 'src/rehearsals/availability.service';
import { PlannerMember } from 'src/rehearsals/rehearsal-planner';
import { CreateSosDTO, LEVELS } from './dto/create-sos.dto';

const HOUR = 3_600_000;
const BAND_MEMBER_ACTIVE = 'Activo';
const MAX_OPEN_PER_BAND = 3;
const MAX_DISTANCE_KM = 50;
const MAX_ALERTS = 100;
/** El reemplazo sigue en el chat de la banda un día más, para coordinar lo que quede. */
export const SOS_CHAT_GRACE_MS = 24 * HOUR;

const SOS_SELECT = {
  sos_id: true,
  band_id: true,
  created_by: true,
  instrument_id: true,
  min_level: true,
  starts_at: true,
  message: true,
  status: true,
  accepted_user_id: true,
  created_at: true,
  bands: { select: { band_id: true, name: true, owner_user_id: true } },
  instrument: { select: { name: true } },
  places: { select: { name: true, address_line1: true, city: true, lat: true, lng: true } },
  accepted_user: { select: { user_id: true, username: true, display_name: true } },
} satisfies Prisma.sos_requestsSelect;

type Sos = Prisma.sos_requestsGetPayload<{ select: typeof SOS_SELECT }>;

/** SOS músico: a una banda le falta alguien para una fecha y el primero que acepta la cubre. */
@Injectable()
export class SosService {
  private readonly logger = new Logger(SosService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly availability: AvailabilityService,
    private readonly notifications: NotificationsService,
    private readonly chat: ChatService,
    private readonly chatGateway: ChatGateway,
  ) {}

  async create(userId: string, bandId: string, dto: CreateSosDTO) {
    await this.assertManager(userId, bandId);

    const inTime = dto.starts_at.getTime() - Date.now();
    if (inTime <= 0) throw new BadRequestException('La fecha tiene que ser futura');
    if (inTime > 60 * 24 * HOUR) {
      throw new BadRequestException('El SOS es para fechas cercanas (hasta 60 días)');
    }
    const [instrument, place, open] = await Promise.all([
      this.prisma.instrument.findUnique({
        where: { instrument_id: dto.instrument_id },
        select: { instrument_id: true },
      }),
      dto.place_id
        ? this.prisma.places.findUnique({ where: { place_id: dto.place_id }, select: { place_id: true } })
        : null,
      this.prisma.sos_requests.count({ where: { band_id: bandId, status: 'open' } }),
    ]);
    if (!instrument) throw new BadRequestException('Instrumento no encontrado');
    if (dto.place_id && !place) throw new BadRequestException('Lugar no encontrado');
    if (open >= MAX_OPEN_PER_BAND) {
      throw new ConflictException(`La banda ya tiene ${MAX_OPEN_PER_BAND} SOS abiertos`);
    }

    const sos = await this.prisma.sos_requests.create({
      data: { ...dto, message: dto.message?.trim() || null, band_id: bandId, created_by: userId },
      select: SOS_SELECT,
    });
    return { sos: this.present(sos), notified: await this.alertCandidates(sos) };
  }

  async listByBand(userId: string, bandId: string) {
    await this.assertManager(userId, bandId);
    const list = await this.prisma.sos_requests.findMany({
      where: { band_id: bandId, status: { in: ['open', 'filled'] } },
      select: SOS_SELECT,
      orderBy: { starts_at: 'asc' },
    });
    return list.map((s) => this.present(s));
  }

  /** Los que puede cubrir según sus instrumentos, y los que ya aceptó. */
  async listForMusician(userId: string) {
    const [instruments, myBands, blockedIds, [me], open, accepted] = await Promise.all([
      this.prisma.musician_instrument.findMany({
        where: { user_id: userId },
        select: { instrument_id: true, level: true },
      }),
      this.prisma.band_members.findMany({
        where: { user_id: userId, left_at: null },
        select: { band_id: true },
      }),
      this.getBlockedIds(userId),
      this.availability.loadMembers([userId]),
      this.prisma.sos_requests.findMany({
        where: { status: 'open', starts_at: { gt: new Date() } },
        select: SOS_SELECT,
        orderBy: { starts_at: 'asc' },
        take: 200,
      }),
      this.prisma.sos_requests.findMany({
        where: { accepted_user_id: userId, status: 'filled' },
        select: SOS_SELECT,
        orderBy: { starts_at: 'asc' },
      }),
    ]);

    const levels = new Map(instruments.map((i) => [i.instrument_id, i.level]));
    const bandIds = myBands.map((b) => b.band_id);
    return {
      open: open
        .filter(
          (s) =>
            levels.has(s.instrument_id) &&
            this.meetsLevel(levels.get(s.instrument_id), s.min_level) &&
            !bandIds.includes(s.band_id) &&
            !blockedIds.includes(s.created_by),
        )
        .map((s) => ({ ...this.present(s), distance_km: this.distance(me, s) })),
      accepted: accepted.map((s) => this.present(s)),
    };
  }

  async accept(userId: string, sosId: string) {
    const sos = await this.getSos(sosId);
    const [instrument, membership, blockedIds] = await Promise.all([
      this.prisma.musician_instrument.findFirst({
        where: { user_id: userId, instrument_id: sos.instrument_id },
        select: { level: true },
      }),
      this.prisma.band_members.findFirst({
        where: { band_id: sos.band_id, user_id: userId, left_at: null },
        select: { band_member_id: true },
      }),
      this.getBlockedIds(userId),
    ]);
    if (membership) throw new BadRequestException('Ya sos parte de esta banda');
    if (blockedIds.includes(sos.created_by)) throw new NotFoundException('SOS no encontrado');
    if (!instrument || !this.meetsLevel(instrument.level, sos.min_level)) {
      throw new ForbiddenException('Tu perfil no tiene el instrumento o el nivel que piden');
    }

    // Una sola sentencia condicionada: si aceptan dos a la vez, entra uno solo
    const { count } = await this.prisma.sos_requests.updateMany({
      where: { sos_id: sosId, status: 'open', starts_at: { gt: new Date() } },
      data: { status: 'filled', accepted_user_id: userId, accepted_at: new Date() },
    });
    if (count === 0) throw new ConflictException('Este SOS ya lo cubrió otra persona o se cerró');

    const conversationId = await this.chat.ensureBandConversation(sos.band_id);
    await this.notifications.createNotification(sos.created_by, 'sos_accepted', {
      band_id: sos.band_id,
      user_id: userId,
    });
    return { conversation_id: conversationId };
  }

  /** El que aceptó se baja: se vuelve a buscar, sin avisarle de nuevo a él. */
  async withdraw(userId: string, sosId: string) {
    const sos = await this.getSos(sosId);
    if (sos.accepted_user_id !== userId) throw new ForbiddenException('No aceptaste este SOS');
    await this.reopen(sos, userId);
    await this.notifications.createNotification(sos.created_by, 'sos_withdrawn', {
      band_id: sos.band_id,
      user_id: userId,
    });
    return { message: 'Te bajaste del SOS' };
  }

  /** La banda libera al reemplazo y busca otro. */
  async release(userId: string, sosId: string) {
    const sos = await this.getSos(sosId);
    await this.assertManager(userId, sos.band_id);
    const releasedId = sos.accepted_user_id;
    if (!releasedId) throw new BadRequestException('Todavía nadie aceptó este SOS');
    await this.reopen(sos, releasedId);
    await this.notifications.createNotification(releasedId, 'sos_released', { band_id: sos.band_id });
    return { message: 'Volvimos a buscar un reemplazo' };
  }

  async cancel(userId: string, sosId: string) {
    const sos = await this.getSos(sosId);
    await this.assertManager(userId, sos.band_id);
    const { count } = await this.prisma.sos_requests.updateMany({
      where: { sos_id: sosId, status: { in: ['open', 'filled'] } },
      data: { status: 'cancelled' },
    });
    if (count === 0) throw new BadRequestException('Este SOS ya está cerrado');

    if (sos.accepted_user_id) {
      await this.chatGateway.syncBand(sos.band_id);
      await this.notifications.createNotification(sos.accepted_user_id, 'sos_cancelled', {
        band_id: sos.band_id,
      });
    }
    return { message: 'SOS cancelado' };
  }

  @Cron(CronExpression.EVERY_5_MINUTES)
  async closePastRequests() {
    await this.prisma.sos_requests.updateMany({
      where: { status: 'open', starts_at: { lte: new Date() } },
      data: { status: 'expired' },
    });

    const finished = await this.prisma.sos_requests.findMany({
      where: { status: 'filled', starts_at: { lte: new Date(Date.now() - SOS_CHAT_GRACE_MS) } },
      select: { sos_id: true, band_id: true },
      take: 100,
    });
    for (const { sos_id, band_id } of finished) {
      await this.prisma.sos_requests.update({ where: { sos_id }, data: { status: 'done' } });
      await this.chatGateway
        .syncBand(band_id)
        .catch((e) => this.logger.error(`No se pudo actualizar el chat de la banda ${band_id}`, e));
    }
  }

  private async reopen(sos: Sos, excludedUserId: string) {
    const { count } = await this.prisma.sos_requests.updateMany({
      where: {
        sos_id: sos.sos_id,
        status: 'filled',
        accepted_user_id: excludedUserId,
        starts_at: { gt: new Date() },
      },
      data: { status: 'open', accepted_user_id: null, accepted_at: null },
    });
    if (count === 0) throw new BadRequestException('Este SOS ya está cerrado');
    await this.chatGateway.syncBand(sos.band_id);
    await this.alertCandidates(sos, [excludedUserId]);
  }

  /**
   * Avisa a quienes tocan el instrumento con el nivel pedido. Descarta a los que
   * sabemos que no pueden (horario u otra fecha) o que están lejos; si no cargaron
   * esos datos, igual les avisa. Primero van los que comparten géneros con la banda.
   */
  private async alertCandidates(sos: Sos, excludedIds: string[] = []): Promise<number> {
    const [members, blockedIds, bandGenres, creatorGenres] = await Promise.all([
      this.prisma.band_members.findMany({
        where: { band_id: sos.band_id, left_at: null },
        select: { user_id: true },
      }),
      this.getBlockedIds(sos.created_by),
      this.prisma.band_genres.findMany({ where: { band_id: sos.band_id }, select: { genre_id: true } }),
      this.prisma.musician_genre.findMany({
        where: { user_id: sos.created_by },
        select: { genre_id: true },
      }),
    ]);

    const musicians = await this.prisma.users.findMany({
      where: {
        is_active: true,
        user_id: { notIn: [...members.map((m) => m.user_id), ...blockedIds, ...excludedIds] },
        musician_instrument: {
          some: {
            instrument_id: sos.instrument_id,
            ...(sos.min_level && { level: { in: LEVELS.slice(LEVELS.indexOf(sos.min_level)) } }),
          },
        },
      },
      select: { user_id: true, musician_genre: { select: { genre_id: true } } },
      take: 1000,
    });

    const genres = (bandGenres.length > 0 ? bandGenres : creatorGenres).map((g) => g.genre_id);
    const shared = new Map(
      musicians.map((m) => [
        m.user_id,
        m.musician_genre.filter((g) => genres.includes(g.genre_id)).length,
      ]),
    );
    const chosen = (await this.availability.loadMembers(musicians.map((m) => m.user_id)))
      .filter((m) => this.canCover(m, sos))
      .sort((a, b) => (shared.get(b.user_id) ?? 0) - (shared.get(a.user_id) ?? 0))
      .slice(0, MAX_ALERTS);

    await Promise.all(
      chosen.map((m) =>
        this.notifications.createNotification(m.user_id, 'sos_received', {
          band_id: sos.band_id,
          sos_id: sos.sos_id,
          instrument: sos.instrument.name,
          event_starts_at: sos.starts_at.toISOString(),
        }),
      ),
    );
    return chosen.length;
  }

  private canCover(member: PlannerMember, sos: Sos): boolean {
    const start = wallClockNow(sos.starts_at);
    const at = start.getTime();
    if (member.busy.some((b) => b.start < at + HOUR && b.end > at)) return false;

    if (member.slots.length > 0) {
      const minute = start.getUTCHours() * 60 + start.getUTCMinutes();
      const free = member.slots.some(
        (s) => s.day === start.getUTCDay() && s.start <= minute && s.end > minute,
      );
      if (!free) return false;
    }
    const distance = this.distance(member, sos);
    return distance === null || distance <= MAX_DISTANCE_KM;
  }

  private distance(member: PlannerMember | undefined, sos: Sos): number | null {
    const place = toPoint(sos.places);
    return member?.location && place
      ? Math.round(distanceKm(member.location, place) * 10) / 10
      : null;
  }

  private meetsLevel(level: string | null | undefined, minimum: string | null) {
    return !minimum || LEVELS.indexOf(level ?? '') >= LEVELS.indexOf(minimum);
  }

  private present({ created_by, places, ...sos }: Sos) {
    return {
      ...sos,
      place: places ? { name: places.name, address: places.address_line1, city: places.city } : null,
    };
  }

  private async getSos(sosId: string): Promise<Sos> {
    const sos = await this.prisma.sos_requests.findUnique({
      where: { sos_id: sosId },
      select: SOS_SELECT,
    });
    if (!sos) throw new NotFoundException('SOS no encontrado');
    return sos;
  }

  private async getBlockedIds(userId: string): Promise<string[]> {
    const blocks = await this.prisma.blocks.findMany({
      where: { OR: [{ blocker_user_id: userId }, { blocked_user_id: userId }] },
      select: { blocker_user_id: true, blocked_user_id: true },
    });
    return blocks.map((b) => (b.blocker_user_id === userId ? b.blocked_user_id : b.blocker_user_id));
  }

  private async assertManager(userId: string, bandId: string) {
    const member = await this.prisma.band_members.findFirst({
      where: {
        band_id: bandId,
        user_id: userId,
        left_at: null,
        status: BAND_MEMBER_ACTIVE,
        role: { in: ['owner', 'admin'] },
      },
      select: { band_member_id: true },
    });
    if (!member) throw new ForbiddenException('Solo el dueño o un administrador de la banda');
  }
}
