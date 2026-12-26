import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Req, UseGuards } from '@nestjs/common';
import { Request } from 'express';
import { JwtAuthGuard } from 'src/auth/jwt-auth.guard';
import { CreateSosDTO } from './dto/create-sos.dto';
import { SosService } from './sos.service';

type AuthenticatedRequest = Request & { user: any };

@Controller('sos')
@UseGuards(JwtAuthGuard)
export class SosController {
  constructor(private readonly sos: SosService) {}

  @Get()
  listForMe(@Req() req: AuthenticatedRequest) {
    return this.sos.listForMusician(req.user.userId);
  }

  @Get('bands/:bandId')
  listByBand(@Req() req: AuthenticatedRequest, @Param('bandId', ParseUUIDPipe) bandId: string) {
    return this.sos.listByBand(req.user.userId, bandId);
  }

  @Post('bands/:bandId')
  create(
    @Req() req: AuthenticatedRequest,
    @Param('bandId', ParseUUIDPipe) bandId: string,
    @Body() dto: CreateSosDTO,
  ) {
    return this.sos.create(req.user.userId, bandId, dto);
  }

  @Post(':sosId/accept')
  accept(@Req() req: AuthenticatedRequest, @Param('sosId', ParseUUIDPipe) sosId: string) {
    return this.sos.accept(req.user.userId, sosId);
  }

  @Post(':sosId/withdraw')
  withdraw(@Req() req: AuthenticatedRequest, @Param('sosId', ParseUUIDPipe) sosId: string) {
    return this.sos.withdraw(req.user.userId, sosId);
  }

  @Post(':sosId/release')
  release(@Req() req: AuthenticatedRequest, @Param('sosId', ParseUUIDPipe) sosId: string) {
    return this.sos.release(req.user.userId, sosId);
  }

  @Post(':sosId/cancel')
  cancel(@Req() req: AuthenticatedRequest, @Param('sosId', ParseUUIDPipe) sosId: string) {
    return this.sos.cancel(req.user.userId, sosId);
  }
}
