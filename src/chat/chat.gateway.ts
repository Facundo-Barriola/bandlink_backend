import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  OnGatewayDisconnect,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
  WsException,
} from '@nestjs/websockets';
import { Injectable, Logger } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Server, Socket } from 'socket.io';
import { PrismaService } from 'src/prisma/prisma.service';
import { ChatService } from './chat.service';

@Injectable()
@WebSocketGateway({
  namespace: '/chat',
  cors: { origin: '*', credentials: true },
})
export class ChatGateway implements OnGatewayConnection, OnGatewayDisconnect {
  @WebSocketServer()
  server!: Server;

  private readonly logger = new Logger(ChatGateway.name);

  constructor(
    private readonly chatService: ChatService,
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
      this.logger.log(`WS conectado: ${client.id} (user: ${payload.sub})`);
    } catch {
      client.emit('error', { message: 'No autorizado' });
      client.disconnect();
    }
  }

  handleDisconnect(client: Socket) {
    this.logger.log(`WS desconectado: ${client.id}`);
  }

  @SubscribeMessage('join_conversation')
  async handleJoin(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: { conversationId: string },
  ) {
    try {
      await this.chatService.assertMembership(client.data.userId, data.conversationId);
      await client.join(`conv:${data.conversationId}`);
      return { event: 'joined', conversationId: data.conversationId };
    } catch {
      throw new WsException('No eres miembro de esta conversación');
    }
  }

  @SubscribeMessage('leave_conversation')
  async handleLeave(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: { conversationId: string },
  ) {
    await client.leave(`conv:${data.conversationId}`);
    return { event: 'left', conversationId: data.conversationId };
  }

  @SubscribeMessage('send_message')
  async handleSendMessage(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: { conversationId: string; body: string },
  ) {
    try {
      const message = await this.chatService.sendMessage(
        client.data.userId,
        data.conversationId,
        { body: data.body },
      );
      this.broadcastNewMessage(data.conversationId, message);
      return { event: 'message_sent', data: message };
    } catch (error: any) {
      throw new WsException(error?.message ?? 'Error al enviar el mensaje');
    }
  }

  @SubscribeMessage('mark_read')
  async handleMarkRead(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: { conversationId: string },
  ) {
    try {
      const result = await this.chatService.markConversationAsRead(
        client.data.userId,
        data.conversationId,
      );
      return { event: 'marked_read', ...result };
    } catch (error: any) {
      throw new WsException(error?.message ?? 'Error al marcar como leído');
    }
  }

  /** Actualiza los participantes del chat de una banda y desconecta a los que ya no están. */
  async syncBand(bandId: string) {
    const result = await this.chatService.syncBandConversation(bandId);
    for (const userId of result?.removedUserIds ?? []) {
      await this.evictUser(result!.conversationId, userId);
    }
  }

  /** Saca de la sala a alguien que dejó de participar, aunque tenga el chat abierto. */
  async evictUser(conversationId: string, userId: string) {
    const room = `conv:${conversationId}`;
    const sockets = await this.server.in(room).fetchSockets();
    for (const s of sockets) if (s.data.userId === userId) s.leave(room);
  }

  broadcastNewMessage(conversationId: string, message: object) {
    this.server.to(`conv:${conversationId}`).emit('new_message', message);
  }

  broadcastMessageEdited(conversationId: string, message: object) {
    this.server.to(`conv:${conversationId}`).emit('message_edited', message);
  }

  broadcastMessageDeleted(conversationId: string, messageId: string) {
    this.server
      .to(`conv:${conversationId}`)
      .emit('message_deleted', { conversationId, messageId });
  }
}