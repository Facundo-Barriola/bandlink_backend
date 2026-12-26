import { Controller, Get, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import { EventsService } from './events.service';
import { ListEventsDTO } from './dto/list-events.dto';

/** Eventos para visitantes sin cuenta. Nunca expone eventos privados. */
@Controller('public/events')
export class PublicEventsController {
  constructor(private readonly eventsService: EventsService) {}

  @Get()
  getEvents(@Query() query: ListEventsDTO) {
    return this.eventsService.getPublicEvents(query);
  }

  @Get(':eventId')
  getEvent(@Param('eventId', ParseUUIDPipe) eventId: string) {
    return this.eventsService.getPublicEventById(eventId);
  }
}
