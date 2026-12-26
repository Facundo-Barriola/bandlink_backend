import { Injectable } from '@nestjs/common';
import { PrismaService } from 'src/prisma/prisma.service';

@Injectable()
export class DiscoveryService {
  constructor(private readonly prisma: PrismaService) {}

  async getSuggestedEvents(userId: string) {
    const [userGenres, attending] = await Promise.all([
      this.prisma.musician_genre.findMany({
        where: { user_id: userId },
        select: { genre_id: true },
      }),
      this.prisma.event_attendees.findMany({
        where: { user_id: userId },
        select: { event_id: true },
      }),
    ]);

    const genreIds = userGenres.map((g) => g.genre_id);
    const attendingIds = attending.map((a) => a.event_id);

    const bandIds: string[] = [];
    if (genreIds.length > 0) {
      const bandGenres = await this.prisma.band_genres.findMany({
        where: { genre_id: { in: genreIds } },
        select: { band_id: true },
        distinct: ['band_id'],
      });
      bandIds.push(...bandGenres.map((b) => b.band_id));
    }

    const orFilters: object[] = [];
    if (bandIds.length > 0) orFilters.push({ host_band_id: { in: bandIds } });
    if (genreIds.length > 0) {
      orFilters.push({
        users: { musician_genre: { some: { genre_id: { in: genreIds } } } },
      });
    }

    return this.prisma.events.findMany({
      where: {
        is_cancelled: false,
        visibility: 'public',
        starts_at: { gt: new Date() },
        ...(attendingIds.length > 0 ? { event_id: { notIn: attendingIds } } : {}),
        ...(orFilters.length > 0 ? { OR: orFilters } : {}),
      },
      select: {
        event_id: true,
        title: true,
        description: true,
        starts_at: true,
        ends_at: true,
        visibility: true,
        place_id: true,
        users: { select: { user_id: true, username: true, display_name: true } },
        bands: { select: { band_id: true, name: true } },
      },
      orderBy: { starts_at: 'asc' },
      take: 20,
    });
  }

  async getSuggestedMusicians(userId: string) {
    const [userGenres, friendships, blocks] = await Promise.all([
      this.prisma.musician_genre.findMany({
        where: { user_id: userId },
        select: { genre_id: true },
      }),
      this.prisma.friendships.findMany({
        where: { OR: [{ user_id1: userId }, { user_id2: userId }] },
        select: { user_id1: true, user_id2: true },
      }),
      this.prisma.blocks.findMany({
        where: { OR: [{ blocker_user_id: userId }, { blocked_user_id: userId }] },
        select: { blocker_user_id: true, blocked_user_id: true },
      }),
    ]);

    const genreIds = userGenres.map((g) => g.genre_id);
    const friendIds = friendships.map((f) =>
      f.user_id1 === userId ? f.user_id2 : f.user_id1,
    );
    const blockedIds = blocks.map((b) =>
      b.blocker_user_id === userId ? b.blocked_user_id : b.blocker_user_id,
    );
    const excludeIds = [...new Set([userId, ...friendIds, ...blockedIds])];

    if (genreIds.length === 0) {
      return this.prisma.musician_profile.findMany({
        where: { users: { user_id: { notIn: excludeIds }, is_active: true } },
        select: this.musicianSelect(),
        take: 20,
      });
    }

    const ranked = await this.prisma.musician_genre.groupBy({
      by: ['user_id'],
      where: { genre_id: { in: genreIds }, user_id: { notIn: excludeIds } },
      _count: { genre_id: true },
      orderBy: { _count: { genre_id: 'desc' } },
      take: 20,
    });

    if (ranked.length === 0) return [];

    const candidateIds = ranked.map((r) => r.user_id);
    const sharedCount = new Map(ranked.map((r) => [r.user_id, r._count.genre_id]));

    const profiles = await this.prisma.musician_profile.findMany({
      where: { user_id: { in: candidateIds }, users: { is_active: true } },
      select: this.musicianSelect(),
    });

    return profiles
      .map((p) => ({ ...p, shared_genres: sharedCount.get(p.users.user_id) ?? 0 }))
      .sort((a, b) => b.shared_genres - a.shared_genres);
  }

  async getSuggestedBands(userId: string) {
    const [userInstruments, memberships] = await Promise.all([
      this.prisma.musician_instrument.findMany({
        where: { user_id: userId },
        select: { instrument_id: true },
      }),
      this.prisma.band_members.findMany({
        where: { user_id: userId, left_at: null },
        select: { band_id: true },
      }),
    ]);

    const instrumentIds = userInstruments.map((i) => i.instrument_id);
    const memberBandIds = memberships.map((m) => m.band_id);

    const openingFilter =
      instrumentIds.length > 0
        ? { status: 'Abierta', instrument_id: { in: instrumentIds } }
        : { status: 'Abierta' };

    return this.prisma.bands.findMany({
      where: {
        is_active: true,
        ...(memberBandIds.length > 0 ? { band_id: { notIn: memberBandIds } } : {}),
        band_openings: { some: openingFilter },
      },
      select: {
        band_id: true,
        name: true,
        description: true,
        place_id: true,
        band_genres: {
          select: { genres: { select: { genre_id: true, name: true } } },
        },
        band_openings: {
          where: openingFilter,
          select: {
            opening_id: true,
            description: true,
            instrument: { select: { instrument_id: true, name: true } },
          },
        },
      },
      take: 20,
    });
  }

  private musicianSelect() {
    return {
      musician_id: true,
      years_experience: true,
      skill_summary: true,
      users: {
        select: {
          user_id: true,
          username: true,
          display_name: true,
          musician_genre: { select: { genres: { select: { genre_id: true, name: true } } } },
          musician_instrument: {
            select: {
              instrument: { select: { instrument_id: true, name: true } },
              level: true,
              is_primary: true,
            },
          },
        },
      },
    } as const;
  }
}