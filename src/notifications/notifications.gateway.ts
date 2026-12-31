import {
  OnGatewayConnection,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { Injectable, Logger } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Server, Socket } from 'socket.io';
import { PrismaService } from 'src/prisma/prisma.service';

/**
 * Canal en tiempo real de notificaciones (RE09).
 * Cada usuario autenticado entra a la sala `user:<id>` y recibe el evento
 * `notification` cada vez que se le crea una.
 */
@Injectable()
@WebSocketGateway({
  namespace: '/notifications',
  cors: { origin: '*', credentials: true },
})
export class NotificationsGateway implements OnGatewayConnection {
  @WebSocketServer()
  server!: Server;

  private readonly logger = new Logger(NotificationsGateway.name);

  constructor(
    private readonly jwtService: JwtService,
    private readonly prisma: PrismaService,
  ) {}

  async handleConnection(client: Socket) {
    try {
      const raw =
        (client.handshake.auth?.token as string) ||
        (client.handshake.query?.token as string) ||
        '';
      const token = raw.replace(/^Bearer\s+/i, '');
      if (!token) throw new Error('Sin token');

      const payload = this.jwtService.verify<{ sub: string; sid: string }>(token);

      const session = await this.prisma.sessions.findUnique({
        where: { session_id: payload.sid },
        select: {
          user_id: true,
          revoked_at: true,
          expires_at: true,
          users: { select: { is_active: true } },
        },
      });

      if (
        !session ||
        session.user_id !== payload.sub ||
        session.revoked_at ||
        !session.expires_at ||
        session.expires_at < new Date() ||
        !session.users.is_active
      ) {
        throw new Error('Sesión inválida');
      }

      client.data.userId = payload.sub;
      await client.join(`user:${payload.sub}`);
    } catch {
      client.emit('error', { message: 'No autorizado' });
      client.disconnect();
    }
  }

  emitToUser(userId: string, event: string, data: unknown) {
    if (!this.server) return;
    this.server.to(`user:${userId}`).emit(event, data);
  }

  /**
   * Avisa que alguien apareció, se movió o dejó el mapa. No lleva datos: cada cliente
   * vuelve a consultar /geo/nearby, que aplica radio y privacidad.
   */
  emitMapUpdated() {
    this.server?.emit('map_updated');
  }
}
