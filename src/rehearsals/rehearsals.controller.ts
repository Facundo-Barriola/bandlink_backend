import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Put, Req, UseGuards } from '@nestjs/common';
import { Request } from 'express';
import { JwtAuthGuard } from 'src/auth/jwt-auth.guard';
import { AvailabilityService } from './availability.service';
import { CreateRehearsalPlanDTO, RespondRehearsalDTO, UpdateAvailabilityDTO } from './dto/rehearsals.dto';
import { RehearsalsService } from './rehearsals.service';

type AuthenticatedRequest = Request & { user: any };

@Controller('rehearsals')
@UseGuards(JwtAuthGuard)
export class RehearsalsController {
  constructor(
    private readonly rehearsals: RehearsalsService,
    private readonly availability: AvailabilityService,
  ) {}

  @Get('availability')
  getAvailability(@Req() req: AuthenticatedRequest) {
    return this.availability.getMine(req.user.userId);
  }

  @Put('availability')
  updateAvailability(@Req() req: AuthenticatedRequest, @Body() dto: UpdateAvailabilityDTO) {
    return this.availability.updateMine(req.user.userId, dto);
  }

  @Get('bands/:bandId')
  getOverview(@Req() req: AuthenticatedRequest, @Param('bandId', ParseUUIDPipe) bandId: string) {
    return this.rehearsals.getOverview(req.user.userId, bandId);
  }

  @Post('bands/:bandId/plans')
  createPlan(
    @Req() req: AuthenticatedRequest,
    @Param('bandId', ParseUUIDPipe) bandId: string,
    @Body() dto: CreateRehearsalPlanDTO,
  ) {
    return this.rehearsals.createPlan(req.user.userId, bandId, dto);
  }

  @Put('plans/:planId/response')
  respond(
    @Req() req: AuthenticatedRequest,
    @Param('planId', ParseUUIDPipe) planId: string,
    @Body() dto: RespondRehearsalDTO,
  ) {
    return this.rehearsals.respond(req.user.userId, planId, dto.option_ids);
  }

  @Post('plans/:planId/close')
  closeNow(@Req() req: AuthenticatedRequest, @Param('planId', ParseUUIDPipe) planId: string) {
    return this.rehearsals.closeNow(req.user.userId, planId);
  }

  @Post('plans/:planId/cancel')
  cancel(@Req() req: AuthenticatedRequest, @Param('planId', ParseUUIDPipe) planId: string) {
    return this.rehearsals.cancelPlan(req.user.userId, planId);
  }
}
