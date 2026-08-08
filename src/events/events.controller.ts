import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
  Delete
} from '@nestjs/common';
import { Request } from 'express';
import { JwtAuthGuard } from 'src/auth/jwt-auth.guard';
import { EventsService } from './events.service';
import { CreateEventDTO } from './dto/create-event.dto';
import { UpdateEventDTO } from './dto/update-event.dto';
import { CancelEventDTO } from './dto/cancel-event.dto';
import { SearchEventsDTO } from './dto/search-events.dto';
import { ListEventsDTO } from './dto/list-events.dto';
import { EventBandAttendanceDTO } from './dto/event-band-attendance.dto';
import { InviteEventDTO } from './dto/invite-event.dto';
type AuthenticatedRequest = Request & { user: any };
@Controller('events')
export class EventsController {
  constructor(private readonly eventsService: EventsService) { }

  @Post()
  @UseGuards(JwtAuthGuard)
  createEvent(
    @Req() req: Request & { user: any },
    @Body() dto: CreateEventDTO,
  ) {
    return this.eventsService.createEvent(req.user.userId, dto);
  }

  @Get()
  @UseGuards(JwtAuthGuard)
  getEvents(@Req() req: AuthenticatedRequest, @Query() query: ListEventsDTO) {
    return this.eventsService.getEvents(req.user.userId, query);
  }

  @Get('mine')
  @UseGuards(JwtAuthGuard)
  getMyEvents(@Req() req: AuthenticatedRequest, @Query() query: ListEventsDTO) {
    return this.eventsService.getMyEvents(req.user.userId, query);
  }

  @Get('saved')
  @UseGuards(JwtAuthGuard)
  getSavedEvents(@Req() req: AuthenticatedRequest, @Query() query: ListEventsDTO) {
    return this.eventsService.getSavedEvents(req.user.userId, query);
  }

  @Get('invites/received')
  @UseGuards(JwtAuthGuard)
  getReceivedInvites(@Req() req: AuthenticatedRequest) {
    return this.eventsService.getReceivedInvites(req.user.userId);
  }

  @Patch('invites/:inviteId/accept')
  @UseGuards(JwtAuthGuard)
  acceptInvite(@Req() req: AuthenticatedRequest, @Param('inviteId') inviteId: string) {
    return this.eventsService.acceptInvite(req.user.userId, inviteId);
  }

  @Patch('invites/:inviteId/reject')
  @UseGuards(JwtAuthGuard)
  rejectInvite(@Req() req: AuthenticatedRequest, @Param('inviteId') inviteId: string) {
    return this.eventsService.rejectInvite(req.user.userId, inviteId);
  }

  @Get('search')
  @UseGuards(JwtAuthGuard)
  searchEventsByName(
    @Req() req: AuthenticatedRequest,
    @Query() query: SearchEventsDTO,
  ) {
    return this.eventsService.searchEventsByName(req.user.userId, query);
  }

  @Get(':eventId')
  @UseGuards(JwtAuthGuard)
  getEventById(@Req() req: AuthenticatedRequest, @Param('eventId') eventId: string) {
    return this.eventsService.getEventById(req.user.userId, eventId);
  }

  @Patch(':eventId')
  @UseGuards(JwtAuthGuard)
  updateEvent(
    @Req() req: Request & { user: any },
    @Param('eventId') eventId: string,
    @Body() dto: UpdateEventDTO,
  ) {
    return this.eventsService.updateEvent(req.user.userId, eventId, dto);
  }

  @Patch(':eventId/cancel')
  @UseGuards(JwtAuthGuard)
  cancelEvent(
    @Req() req: Request & { user: any },
    @Param('eventId') eventId: string,
    @Body() dto: CancelEventDTO,
  ) {
    return this.eventsService.cancelEvent(req.user.userId, eventId, dto);
  }

  @Post(':eventId/attend')
  @UseGuards(JwtAuthGuard)
  attendEvent(@Req() req: AuthenticatedRequest, @Param('eventId') eventId: string) {
    return this.eventsService.attendEvent(req.user.userId, eventId);
  }

  @Delete(':eventId/attend')
  @UseGuards(JwtAuthGuard)
  leaveEvent(@Req() req: AuthenticatedRequest, @Param('eventId') eventId: string) {
    return this.eventsService.leaveEvent(req.user.userId, eventId);
  }

  @Post(':eventId/save')
  @UseGuards(JwtAuthGuard)
  saveEvent(@Req() req: AuthenticatedRequest, @Param('eventId') eventId: string) {
    return this.eventsService.saveEvent(req.user.userId, eventId);
  }

  @Delete(':eventId/save')
  @UseGuards(JwtAuthGuard)
  unsaveEvent(@Req() req: AuthenticatedRequest, @Param('eventId') eventId: string) {
    return this.eventsService.unsaveEvent(req.user.userId, eventId);
  }

  @Get(':eventId/attendees')
  @UseGuards(JwtAuthGuard)
  getAttendees(@Req() req: AuthenticatedRequest, @Param('eventId') eventId: string) {
    return this.eventsService.getAttendees(req.user.userId, eventId);
  }

  @Post(':eventId/invites')
  @UseGuards(JwtAuthGuard)
  inviteUsers(
    @Req() req: AuthenticatedRequest,
    @Param('eventId') eventId: string,
    @Body() dto: InviteEventDTO,
  ) {
    return this.eventsService.inviteUsers(req.user.userId, eventId, dto);
  }

  @Patch(':eventId/bands/:bandId/attendance')
  @UseGuards(JwtAuthGuard)
  setBandAttendance(
    @Req() req: AuthenticatedRequest,
    @Param('eventId') eventId: string,
    @Param('bandId') bandId: string,
    @Body() dto: EventBandAttendanceDTO,
  ) {
    return this.eventsService.setBandAttendance(req.user.userId, eventId, bandId, dto);
  }

  @Get(':eventId/share')
  @UseGuards(JwtAuthGuard)
  getShareInfo(@Req() req: AuthenticatedRequest, @Param('eventId') eventId: string) {
    return this.eventsService.getShareInfo(req.user.userId, eventId);
  }



}