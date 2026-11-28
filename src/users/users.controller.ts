import {
    Controller, Get, Patch, Body, Req, Res, Param, ParseUUIDPipe, UseGuards,
    UseInterceptors, UploadedFile, BadRequestException,
} from '@nestjs/common';
import { Request } from 'express';
import type { Response } from 'express';
import { JwtAuthGuard } from 'src/auth/jwt-auth.guard';
import { FileInterceptor } from '@nestjs/platform-express';
import { diskStorage } from 'multer';
import { extname, join } from 'path';
import { mkdirSync } from 'fs';
import { randomUUID } from 'crypto';
import { UsersService } from './users.service';
import { UpdateMeDTO } from './dto/update-me.dto';

const avatarStorage = diskStorage({
    destination: (_req, _file, cb) => {
        const uploadPath = join(process.cwd(), 'uploads', 'media');
        mkdirSync(uploadPath, { recursive: true });
        cb(null, uploadPath);
    },
    filename: (_req, file, cb) => {
        const safeExt = extname(file.originalname || '');
        cb(null, `${randomUUID()}${safeExt}`);
    },
});

const ALLOWED_IMAGE_TYPES = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp'];

@Controller('users')
export class UsersController {
    constructor(private readonly usersService: UsersService) { }

    /**
     * Foto de perfil pública de cualquier usuario (para <img src>, sin token).
     * Redirige a /uploads/... o responde 404 si no tiene foto (el front muestra la inicial).
     */
    @Get(':userId/avatar')
    async getAvatar(
        @Param('userId', ParseUUIDPipe) userId: string,
        @Res() res: Response,
    ) {
        const url = await this.usersService.getAvatarUrl(userId);
        // Cache corto: el navegador no repite el pedido en cada render y un cambio de foto se ve en minutos
        res.setHeader('Cache-Control', 'public, max-age=300');
        if (!url) return res.status(404).end();
        return res.redirect(302, url);
    }

    @Get('me')
    @UseGuards(JwtAuthGuard)
    getMe(@Req() req: Request & { user: any }) {
        return this.usersService.getMe(req.user.userId);
    }

    @Patch('me')
    @UseGuards(JwtAuthGuard)
    updateMe(
        @Req() req: Request & { user: any },
        @Body() dto: UpdateMeDTO,
    ) {
        return this.usersService.updateMe(req.user.userId, dto);
    }

    @Patch('me/avatar')
    @UseGuards(JwtAuthGuard)
    @UseInterceptors(FileInterceptor('file', { storage: avatarStorage }))
    updateAvatar(
        @Req() req: Request & { user: any },
        @UploadedFile() file: Express.Multer.File,
    ) {
        if (!file) throw new BadRequestException('Debes enviar un archivo');
        if (!ALLOWED_IMAGE_TYPES.includes(file.mimetype)) {
            throw new BadRequestException('Solo se permiten imágenes (jpeg, png, webp)');
        }
        return this.usersService.updateAvatar(req.user.userId, file);
    }
}