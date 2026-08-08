import { Controller, Get, Req, UseGuards } from '@nestjs/common';
import { Request } from 'express';
import { JwtAuthGuard } from 'src/auth/jwt-auth.guard';
import { DiscoveryService } from './discovery.service';

@Controller('discovery')
@UseGuards(JwtAuthGuard)
export class DiscoveryController {
  constructor(private readonly discoveryService: DiscoveryService) {}

  @Get('events')
  getSuggestedEvents(@Req() req: Request & { user: any }) {
    return this.discoveryService.getSuggestedEvents(req.user.userId);
  }

  @Get('musicians')
  getSuggestedMusicians(@Req() req: Request & { user: any }) {
    return this.discoveryService.getSuggestedMusicians(req.user.userId);
  }

  @Get('bands')
  getSuggestedBands(@Req() req: Request & { user: any }) {
    return this.discoveryService.getSuggestedBands(req.user.userId);
  }
}