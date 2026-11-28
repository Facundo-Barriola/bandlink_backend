import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from 'src/prisma/prisma.service';
import { NotificationsService } from 'src/notifications/notifications.service';
import { CreateDirectConversationDTO } from './dto/create-direct-conversation.dto';
import { SendMessageDTO } from './dto/send-message.dto';
import { EditMessageDTO } from './dto/edit-message.dto';
import { GetMessagesDTO } from './dto/get-messages.dto';

interface ConversationRow {
  conversation_id: string;
  conversation_type: string | null;
  updated_at: Date | null;
  last_message_id: string | null;
  last_message_body: string | null;
  last_message_sender_id: string | null;
  last_message_at: Date | null;
  unread_count: number;
}

@Injectable()
export class ChatService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  async createBandConversation(bandId: string, ownerUserId: string): Promise<string> {
    const conv = await this.prisma.conversations.create({
      data: {
        conversation_type: 'band',
        conversation_members: {
          create: { user_id: ownerUserId, role: 'owner', joined_at: new Date() },
        },
      },
      select: { conversation_id: true },
    });
    return conv.conversation_id;
  }

  async addMemberToConversation(conversationId: string, userId: string): Promise<void> {
    await this.prisma.conversation_members.upsert({
      where: {
        conversation_id_user_id: { conversation_id: conversationId, user_id: userId },
      },
      create: { conversation_id: conversationId, user_id: userId, role: 'member', joined_at: new Date() },
      update: { left_at: null, joined_at: new Date() },
    });
  }

  async createBookingConversation(
    bookingId: string,
    userId: string,
    studioOwnerUserId: string,
  ): Promise<string | null> {
    if (userId === studioOwnerUserId) return null;

    const conv = await this.prisma.conversations.create({
      data: {
        conversation_type: 'booking',
        conversation_members: {
          createMany: {
            data: [
              { user_id: userId, role: 'member', joined_at: new Date() },
              { user_id: studioOwnerUserId, role: 'member', joined_at: new Date() },
            ],
          },
        },
      },
      select: { conversation_id: true },
    });

    return conv.conversation_id;
  }


  async createDirectConversation(userId: string, dto: CreateDirectConversationDTO) {
    if (userId === dto.other_user_id) {
      throw new BadRequestException('No puedes crear una conversación contigo mismo');
    }

    const [id1, id2] = [userId, dto.other_user_id].sort();
    const friendship = await this.prisma.friendships.findFirst({
      where: { user_id1: id1, user_id2: id2 },
      select: { friendship_id: true },
    });
    if (!friendship) {
      throw new ForbiddenException('Solo puedes chatear con tus amigos');
    }

    const existing = await this.findDirectConversation(userId, dto.other_user_id);
    if (existing) return existing;

    return this.prisma.conversations.create({
      data: {
        conversation_type: 'direct',
        conversation_members: {
          createMany: {
            data: [
              { user_id: userId, role: 'member', joined_at: new Date() },
              { user_id: dto.other_user_id, role: 'member', joined_at: new Date() },
            ],
          },
        },
      },
      select: { conversation_id: true, conversation_type: true, created_at: true },
    });
  }

  async getMyConversations(userId: string) {
    const rows = await this.prisma.$queryRaw<ConversationRow[]>`
      SELECT
        c.conversation_id::text,
        c.conversation_type,
        c.updated_at,
        lm.message_id::text          AS last_message_id,
        lm.body                      AS last_message_body,
        lm.sender_user_id::text      AS last_message_sender_id,
        lm.created_at                AS last_message_at,
        COALESCE((
          SELECT COUNT(*)::int
          FROM chat.messages msg
          WHERE msg.conversation_id = c.conversation_id
            AND msg.deleted_at IS NULL
            AND msg.sender_user_id != ${userId}::uuid
            AND NOT EXISTS (
              SELECT 1 FROM chat.message_reads mr
              WHERE mr.message_id = msg.message_id AND mr.user_id = ${userId}::uuid
            )
        ), 0) AS unread_count
      FROM chat.conversations c
      INNER JOIN chat.conversation_members cm
        ON cm.conversation_id = c.conversation_id
       AND cm.user_id = ${userId}::uuid
       AND cm.left_at IS NULL
      LEFT JOIN LATERAL (
        SELECT message_id, body, sender_user_id, created_at
        FROM chat.messages
        WHERE conversation_id = c.conversation_id AND deleted_at IS NULL
        ORDER BY created_at DESC
        LIMIT 1
      ) lm ON true
      ORDER BY c.updated_at DESC NULLS LAST
      LIMIT 50
    `;

    if (rows.length === 0) return [];

    const conversationIds = rows.map((r) => r.conversation_id);
    const members = await this.prisma.conversation_members.findMany({
      where: { conversation_id: { in: conversationIds }, left_at: null, user_id: { not: userId } },
      select: {
        conversation_id: true,
        users: { select: { user_id: true, username: true, display_name: true } },
      },
    });

    const membersByConv = new Map<string, typeof members>();
    for (const m of members) {
      if (!membersByConv.has(m.conversation_id)) membersByConv.set(m.conversation_id, []);
      membersByConv.get(m.conversation_id)!.push(m);
    }

    return rows.map((r) => ({
      conversation_id: r.conversation_id,
      conversation_type: r.conversation_type,
      updated_at: r.updated_at,
      unread_count: Number(r.unread_count),
      last_message: r.last_message_id
        ? {
            message_id: r.last_message_id,
            body: r.last_message_body,
            sender_user_id: r.last_message_sender_id,
            created_at: r.last_message_at,
          }
        : null,
      members: (membersByConv.get(r.conversation_id) ?? []).map((m) => m.users),
    }));
  }

  async getMessages(userId: string, conversationId: string, dto: GetMessagesDTO) {
    await this.assertMembership(userId, conversationId);

    const limit = dto.limit ?? 30;
    const cursor = dto.before ? new Date(dto.before) : undefined;

    const messages = await this.prisma.messages.findMany({
      where: {
        conversation_id: conversationId,
        deleted_at: null,
        ...(cursor ? { created_at: { lt: cursor } } : {}),
      },
      orderBy: { created_at: 'desc' },
      take: limit,
      select: {
        message_id: true,
        sender_user_id: true,
        body: true,
        created_at: true,
        edited_at: true,
        users: { select: { user_id: true, username: true, display_name: true } },
      },
    });

    const reversed = messages.reverse();
    return {
      messages: reversed,
      has_more: messages.length === limit,
      next_cursor: reversed.length > 0 ? reversed[0].created_at.toISOString() : null,
    };
  }

  async sendMessage(userId: string, conversationId: string, dto: SendMessageDTO) {
    await this.assertMembership(userId, conversationId);

    const [message] = await this.prisma.$transaction([
      this.prisma.messages.create({
        data: { conversation_id: conversationId, sender_user_id: userId, body: dto.body },
        select: {
          message_id: true,
          conversation_id: true,
          sender_user_id: true,
          body: true,
          created_at: true,
        },
      }),
      this.prisma.conversations.update({
        where: { conversation_id: conversationId },
        data: { updated_at: new Date() },
      }),
    ]);

    this.notifyOtherMembers(userId, conversationId, dto.body).catch(() => {});

    return message;
  }

  async editMessage(
    userId: string,
    conversationId: string,
    messageId: string,
    dto: EditMessageDTO,
  ) {
    const message = await this.prisma.messages.findFirst({
      where: { message_id: messageId, conversation_id: conversationId, deleted_at: null },
      select: { message_id: true, sender_user_id: true },
    });

    if (!message) throw new NotFoundException('Mensaje no encontrado');
    if (message.sender_user_id !== userId) throw new ForbiddenException('No puedes editar este mensaje');

    return this.prisma.messages.update({
      where: { message_id: messageId },
      data: { body: dto.body, edited_at: new Date() },
      select: { message_id: true, body: true, edited_at: true, sender_user_id: true, conversation_id: true },
    });
  }

  async deleteMessage(userId: string, conversationId: string, messageId: string) {
    const message = await this.prisma.messages.findFirst({
      where: { message_id: messageId, conversation_id: conversationId, deleted_at: null },
      select: { message_id: true, sender_user_id: true },
    });

    if (!message) throw new NotFoundException('Mensaje no encontrado');
    if (message.sender_user_id !== userId) throw new ForbiddenException('No puedes eliminar este mensaje');

    await this.prisma.messages.update({
      where: { message_id: messageId },
      data: { deleted_at: new Date() },
    });

    return { message: 'Mensaje eliminado' };
  }

  async markConversationAsRead(userId: string, conversationId: string) {
    await this.assertMembership(userId, conversationId);

    const unread = await this.prisma.messages.findMany({
      where: {
        conversation_id: conversationId,
        sender_user_id: { not: userId },
        deleted_at: null,
        message_reads: { none: { user_id: userId } },
      },
      select: { message_id: true },
    });

    // Abrir el chat también da por leídas sus notificaciones de "nuevo mensaje"
    await this.notifications
      .markReadByPayload(userId, 'new_message', 'conversation_id', conversationId)
      .catch(() => {});

    if (unread.length === 0) return { message: 'No hay mensajes sin leer' };

    await this.prisma.message_reads.createMany({
      data: unread.map((m) => ({ message_id: m.message_id, user_id: userId, read_at: new Date() })),
      skipDuplicates: true,
    });

    return { message: `${unread.length} mensajes marcados como leídos` };
  }

  async assertMembership(userId: string, conversationId: string): Promise<void> {
    const member = await this.prisma.conversation_members.findFirst({
      where: { conversation_id: conversationId, user_id: userId, left_at: null },
      select: { user_id: true },
    });
    if (!member) throw new ForbiddenException('No eres miembro de esta conversación');
  }

  private async findDirectConversation(userId1: string, userId2: string) {
    const rows = await this.prisma.$queryRaw<{ conversation_id: string }[]>`
      SELECT c.conversation_id::text
      FROM chat.conversations c
      WHERE c.conversation_type = 'direct'
        AND EXISTS (
          SELECT 1 FROM chat.conversation_members a
          WHERE a.conversation_id = c.conversation_id
            AND a.user_id = ${userId1}::uuid AND a.left_at IS NULL
        )
        AND EXISTS (
          SELECT 1 FROM chat.conversation_members b
          WHERE b.conversation_id = c.conversation_id
            AND b.user_id = ${userId2}::uuid AND b.left_at IS NULL
        )
      LIMIT 1
    `;
    return rows[0] ?? null;
  }

  private async notifyOtherMembers(
    senderId: string,
    conversationId: string,
    body: string,
  ): Promise<void> {
    const [members, sender] = await Promise.all([
      this.prisma.conversation_members.findMany({
        where: { conversation_id: conversationId, left_at: null, user_id: { not: senderId } },
        select: { user_id: true },
      }),
      this.prisma.users.findUnique({
        where: { user_id: senderId },
        select: { username: true, display_name: true },
      }),
    ]);

    const senderName = sender?.display_name ?? sender?.username ?? 'Alguien';
    const preview = body.length > 80 ? `${body.slice(0, 77)}...` : body;

    await Promise.all(
      members.map((m) =>
        this.notifications.createNotification(m.user_id, 'new_message', {
          conversation_id: conversationId,
          sender_user_id: senderId,
          sender_name: senderName,
          preview,
        }, 'conversation_id'),
      ),
    );
  }
}