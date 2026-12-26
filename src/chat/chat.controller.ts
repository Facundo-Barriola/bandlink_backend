import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { Request } from 'express';
import { JwtAuthGuard } from 'src/auth/jwt-auth.guard';
import { ChatService } from './chat.service';
import { ChatGateway } from './chat.gateway';
import { CreateDirectConversationDTO } from './dto/create-direct-conversation.dto';
import { SendMessageDTO } from './dto/send-message.dto';
import { EditMessageDTO } from './dto/edit-message.dto';
import { GetMessagesDTO } from './dto/get-messages.dto';

@Controller('chat')
@UseGuards(JwtAuthGuard)
export class ChatController {
  constructor(
    private readonly chatService: ChatService,
    private readonly chatGateway: ChatGateway,
  ) {}

  @Get('conversations')
  getMyConversations(@Req() req: Request & { user: any }) {
    return this.chatService.getMyConversations(req.user.userId);
  }

  @Post('conversations/direct')
  createDirectConversation(
    @Req() req: Request & { user: any },
    @Body() dto: CreateDirectConversationDTO,
  ) {
    return this.chatService.createDirectConversation(req.user.userId, dto);
  }

  @Post('conversations/band/:bandId')
  openBandConversation(
    @Req() req: Request & { user: any },
    @Param('bandId', ParseUUIDPipe) bandId: string,
  ) {
    return this.chatService.openBandConversation(req.user.userId, bandId);
  }

  @Post('conversations/booking/:bookingId')
  openBookingConversation(
    @Req() req: Request & { user: any },
    @Param('bookingId', ParseUUIDPipe) bookingId: string,
  ) {
    return this.chatService.openBookingConversation(req.user.userId, bookingId);
  }

  @Get('conversations/:conversationId/messages')
  getMessages(
    @Req() req: Request & { user: any },
    @Param('conversationId', ParseUUIDPipe) conversationId: string,
    @Query() dto: GetMessagesDTO,
  ) {
    return this.chatService.getMessages(req.user.userId, conversationId, dto);
  }

  @Post('conversations/:conversationId/messages')
  async sendMessage(
    @Req() req: Request & { user: any },
    @Param('conversationId', ParseUUIDPipe) conversationId: string,
    @Body() dto: SendMessageDTO,
  ) {
    const message = await this.chatService.sendMessage(req.user.userId, conversationId, dto);
    this.chatGateway.broadcastNewMessage(conversationId, message);
    return message;
  }

  @Patch('conversations/:conversationId/messages/:messageId')
  async editMessage(
    @Req() req: Request & { user: any },
    @Param('conversationId', ParseUUIDPipe) conversationId: string,
    @Param('messageId', ParseUUIDPipe) messageId: string,
    @Body() dto: EditMessageDTO,
  ) {
    const message = await this.chatService.editMessage(req.user.userId, conversationId, messageId, dto);
    this.chatGateway.broadcastMessageEdited(conversationId, message);
    return message;
  }

  @Delete('conversations/:conversationId/messages/:messageId')
  async deleteMessage(
    @Req() req: Request & { user: any },
    @Param('conversationId', ParseUUIDPipe) conversationId: string,
    @Param('messageId', ParseUUIDPipe) messageId: string,
  ) {
    const result = await this.chatService.deleteMessage(req.user.userId, conversationId, messageId);
    this.chatGateway.broadcastMessageDeleted(conversationId, messageId);
    return result;
  }

  @Post('conversations/:conversationId/read')
  markAsRead(
    @Req() req: Request & { user: any },
    @Param('conversationId', ParseUUIDPipe) conversationId: string,
  ) {
    return this.chatService.markConversationAsRead(req.user.userId, conversationId);
  }
}