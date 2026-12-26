import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { PrismaService } from 'src/prisma/prisma.service';

export const ADMIN_ROLE = 'ADMIN';

/** Usar siempre después de JwtAuthGuard. El rol se asigna a mano en la base (ver README). */
@Injectable()
export class AdminGuard implements CanActivate {
  constructor(private readonly prisma: PrismaService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const userId: string | undefined = context.switchToHttp().getRequest().user?.userId;
    const role =
      userId &&
      (await this.prisma.user_roles.findFirst({
        where: { user_id: userId, role: ADMIN_ROLE },
        select: { user_role_id: true },
      }));
    if (!role) throw new ForbiddenException('Solo para administradores');
    return true;
  }
}
