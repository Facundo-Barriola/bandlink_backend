import {
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from 'src/prisma/prisma.service';
import { UpdateMeDTO } from './dto/update-me.dto';
import { Prisma } from '../generated/prisma/client';
import { unlink } from 'fs/promises';
import { join } from 'path';

@Injectable()
export class UsersService {
  constructor(private readonly prisma: PrismaService) {}

  async getMe(userId: string) {
    const user = await this.prisma.users.findUnique({
      where: {
        user_id: userId,
      },
      select: {
        user_id: true,
        email: true,
        username: true,
        display_name: true,
        bio: true,
        phone: true,
        birthdate: true,
        place_id: true,
        profile_visibility: true,
        profile_picture_url: true,
        is_active: true,
        email_verified: true,
        created_at: true,
        updated_at: true,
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
        user_roles: {
          select: {
            role: true,
          },
        },
      },
    });

    if (!user) {
      throw new NotFoundException('Usuario no encontrado');
    }

    return user;
  }

  async updateMe(userId: string, dto: UpdateMeDTO) {
    try {
      const existingUser = await this.prisma.users.findUnique({
        where: {
          user_id: userId,
        },
        select: {
          user_id: true,
        },
      });

      if (!existingUser) {
        throw new NotFoundException('Usuario no encontrado');
      }

      const updatedUser = await this.prisma.users.update({
        where: {
          user_id: userId,
        },
        data: {
          ...(dto.display_name !== undefined && { display_name: dto.display_name }),
          ...(dto.bio !== undefined && { bio: dto.bio }),
          ...(dto.phone !== undefined && { phone: dto.phone }),
          ...(dto.birthdate !== undefined && { birthdate: new Date(dto.birthdate) }),
          ...(dto.place_id !== undefined && { place_id: dto.place_id }),
          ...(dto.profile_visibility !== undefined && {
            profile_visibility: dto.profile_visibility,
          }),
          updated_at: new Date(),
        },
        select: {
          user_id: true,
          email: true,
          username: true,
          display_name: true,
          bio: true,
          phone: true,
          birthdate: true,
          place_id: true,
          profile_visibility: true,
          is_active: true,
          email_verified: true,
          updated_at: true,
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
          user_roles: {
            select: {
              role: true,
            },
          },
        },
      });

      return updatedUser;
    } catch (error) {
      if (error instanceof NotFoundException) {
        throw error;
      }

      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2003'
      ) {
        throw new InternalServerErrorException('La ubicación seleccionada no es válida');
      }

      console.error('ERROR UPDATE ME =>', error);
      throw new InternalServerErrorException(
        'Error al actualizar la información del usuario',
      );
    }
  }

  /** Foto del usuario; si no tiene y es dueño de una sala, la de su sala. */
  async getAvatarUrl(userId: string): Promise<string | null> {
    const user = await this.prisma.users.findUnique({
      where: { user_id: userId },
      select: { profile_picture_url: true },
    });
    if (!user) return null;
    if (user.profile_picture_url) return user.profile_picture_url;

    const studio = await this.prisma.studios.findFirst({
      where: { owner_user_id: userId, profile_picture_url: { not: null } },
      select: { profile_picture_url: true },
      orderBy: { created_at: 'asc' },
    });
    return studio?.profile_picture_url ?? null;
  }

  async updateAvatar(userId: string, file: Express.Multer.File) {
    const user = await this.prisma.users.findUnique({
      where: { user_id: userId },
      select: { profile_picture_url: true },
    });

    if (!user) {
      throw new NotFoundException('Usuario no encontrado');
    }

    if (user.profile_picture_url) {
      const oldKey = user.profile_picture_url.split('/uploads/media/')[1];
      if (oldKey) {
        const oldPath = join(process.cwd(), 'uploads', 'media', oldKey);
        await unlink(oldPath).catch(() => {});
      }
    }

    const newUrl = `/uploads/media/${file.filename}`;

    const updated = await this.prisma.users.update({
      where: { user_id: userId },
      data: { profile_picture_url: newUrl, updated_at: new Date() },
      select: { user_id: true, profile_picture_url: true },
    });

    return { message: 'Foto de perfil actualizada', profile_picture_url: updated.profile_picture_url };
  }
}