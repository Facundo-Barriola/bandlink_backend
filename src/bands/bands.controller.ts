import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { Request } from 'express';
import { JwtAuthGuard } from 'src/auth/jwt-auth.guard';
import { BandsService } from './bands.service';
import { CreateBandDTO } from './dto/create-band.dto';
import { UpdateBandDTO } from './dto/update-band.dto';
import { CreateOpeningDTO } from './dto/create-band-opening.dto';
import { UpdateOpeningDTO } from './dto/update-opening.dto';
import { Query } from '@nestjs/common';
import { DiscoverBandsDTO } from './dto/discover-bands.dto';
import { InviteBandDTO } from './dto/invite-band.dto';
import { ApplyOpeningDTO } from './dto/apply-opening.dto';
import { AddBandGenreDTO } from './dto/add-band-genre.dto';
import { UpdateBandMemberRoleDTO } from './dto/update-band-member-role.dto';

@Controller('bands')
export class BandsController {
  constructor(private readonly bandsService: BandsService) { }


  @Post()
  @UseGuards(JwtAuthGuard)
  createBand(@Req() req: Request & { user: any }, @Body() dto: CreateBandDTO) {
    return this.bandsService.createBand(req.user.userId, dto);
  }

  @Get('mine')
  @UseGuards(JwtAuthGuard)
  getMyBands(@Req() req: Request & { user: any }) {
    return this.bandsService.getMyBands(req.user.userId);
  }

  @Get()
  @UseGuards(JwtAuthGuard)
  discoverBands(@Query() query: DiscoverBandsDTO) {
    return this.bandsService.discoverBands(query);
  }
  @Get('invites/received')
  @UseGuards(JwtAuthGuard)
  getReceivedBandInvites(@Req() req: Request & { user: any }) {
    return this.bandsService.getReceivedBandInvites(req.user.userId);
  }

  @Get('user/:userId')
  @UseGuards(JwtAuthGuard)
  getBandsByUser(@Param('userId') userId: string) {
    return this.bandsService.getBandsByUser(userId);
  }

  @Get(':bandId')
  @UseGuards(JwtAuthGuard)
  getBand(@Param('bandId') bandId: string) {
    return this.bandsService.getBand(bandId);
  }

  @Get(':bandId/invites')
  @UseGuards(JwtAuthGuard)
  getBandInvites(
    @Req() req: Request & { user: any },
    @Param('bandId') bandId: string,
  ) {
    return this.bandsService.getBandInvites(req.user.userId, bandId);
  }

  @Post(':bandId/invites')
  @UseGuards(JwtAuthGuard)
  inviteUserToBand(
    @Req() req: Request & { user: any },
    @Param('bandId') bandId: string,
    @Body() dto: InviteBandDTO,
  ) {
    return this.bandsService.inviteUserToBand(
      req.user.userId,
      bandId,
      dto,
    );
  }

  @Patch('invites/:inviteId/accept')
  @UseGuards(JwtAuthGuard)
  acceptBandInvite(
    @Req() req: Request & { user: any },
    @Param('inviteId') inviteId: string,
  ) {
    return this.bandsService.acceptBandInvite(req.user.userId, inviteId);
  }

  @Patch('invites/:inviteId/reject')
  @UseGuards(JwtAuthGuard)
  rejectBandInvite(
    @Req() req: Request & { user: any },
    @Param('inviteId') inviteId: string,
  ) {
    return this.bandsService.rejectBandInvite(req.user.userId, inviteId);
  }

  @Delete('invites/:inviteId')
  @UseGuards(JwtAuthGuard)
  cancelBandInvite(
    @Req() req: Request & { user: any },
    @Param('inviteId') inviteId: string,
  ) {
    return this.bandsService.cancelBandInvite(req.user.userId, inviteId);
  }

  @Patch(':bandId')
  @UseGuards(JwtAuthGuard)
  updateBand(
    @Req() req: Request & { user: any },
    @Param('bandId') bandId: string,
    @Body() dto: UpdateBandDTO,
  ) {
    return this.bandsService.updateBand(req.user.userId, bandId, dto);
  }

  @Delete(':bandId')
  @UseGuards(JwtAuthGuard)
  deleteBand(
    @Req() req: Request & { user: any },
    @Param('bandId') bandId: string,
  ) {
    return this.bandsService.deleteBand(req.user.userId, bandId);
  }

  @Get(':bandId/members')
  @UseGuards(JwtAuthGuard)
  getMembers(@Param('bandId') bandId: string) {
    return this.bandsService.getMembers(bandId);
  }

  @Delete(':bandId/members/me')
  @UseGuards(JwtAuthGuard)
  leaveBand(
    @Req() req: Request & { user: any },
    @Param('bandId') bandId: string,
  ) {
    return this.bandsService.leaveBand(req.user.userId, bandId);
  }

  @Delete(':bandId/members/:memberId')
  @UseGuards(JwtAuthGuard)
  kickMember(
    @Req() req: Request & { user: any },
    @Param('bandId') bandId: string,
    @Param('memberId') memberId: string,
  ) {
    return this.bandsService.kickMember(req.user.userId, bandId, memberId);
  }

  @Post(':bandId/openings')
  @UseGuards(JwtAuthGuard)
  createOpening(
    @Req() req: Request & { user: any },
    @Param('bandId') bandId: string,
    @Body() dto: CreateOpeningDTO,
  ) {
    return this.bandsService.createOpening(req.user.userId, bandId, dto);
  }

  @Get(':bandId/openings')
  @UseGuards(JwtAuthGuard)
  getOpenings(@Param('bandId') bandId: string) {
    return this.bandsService.getOpenings(bandId);
  }

  @Patch(':bandId/openings/:openingId')
  @UseGuards(JwtAuthGuard)
  updateOpening(
    @Req() req: Request & { user: any },
    @Param('bandId') bandId: string,
    @Param('openingId') openingId: string,
    @Body() dto: UpdateOpeningDTO,
  ) {
    return this.bandsService.updateOpening(
      req.user.userId,
      bandId,
      openingId,
      dto,
    );
  }

  @Delete(':bandId/openings/:openingId')
  @UseGuards(JwtAuthGuard)
  deleteOpening(
    @Req() req: Request & { user: any },
    @Param('bandId') bandId: string,
    @Param('openingId') openingId: string,
  ) {
    return this.bandsService.deleteOpening(req.user.userId, bandId, openingId);
  }

  @Post('openings/:openingId/apply')
  @UseGuards(JwtAuthGuard)
  applyToOpening(
    @Req() req: Request & { user: any },
    @Param('openingId') openingId: string,
    @Body() dto: ApplyOpeningDTO,
  ) {
    return this.bandsService.applyToOpening(
      req.user.userId,
      openingId,
      dto,
    );
  }

  @Get(':bandId/openings/:openingId/applications')
  @UseGuards(JwtAuthGuard)
  getOpeningApplications(
    @Req() req: Request & { user: any },
    @Param('bandId') bandId: string,
    @Param('openingId') openingId: string,
  ) {
    return this.bandsService.getOpeningApplications(
      req.user.userId,
      bandId,
      openingId,
    );
  }

  @Patch('openings/applications/:applicationId/accept')
  @UseGuards(JwtAuthGuard)
  acceptOpeningApplication(
    @Req() req: Request & { user: any },
    @Param('applicationId') applicationId: string,
  ) {
    return this.bandsService.acceptOpeningApplication(
      req.user.userId,
      applicationId,
    );
  }

  @Patch('openings/applications/:applicationId/reject')
  @UseGuards(JwtAuthGuard)
  rejectOpeningApplication(
    @Req() req: Request & { user: any },
    @Param('applicationId') applicationId: string,
  ) {
    return this.bandsService.rejectOpeningApplication(
      req.user.userId,
      applicationId,
    );
  }

  @Delete('openings/applications/:applicationId')
  @UseGuards(JwtAuthGuard)
  cancelOpeningApplication(
    @Req() req: Request & { user: any },
    @Param('applicationId') applicationId: string,
  ) {
    return this.bandsService.cancelOpeningApplication(
      req.user.userId,
      applicationId,
    );
  }

  @Post(':bandId/members/:memberId/transfer-ownership')
  @UseGuards(JwtAuthGuard)
  transferOwnership(
    @Req() req: Request & { user: any },
    @Param('bandId') bandId: string,
    @Param('memberId') memberId: string,
  ) {
    return this.bandsService.transferOwnership(req.user.userId, bandId, memberId);
  }

  @Patch(':bandId/members/:memberId/role')
  @UseGuards(JwtAuthGuard)
  updateMemberRole(
    @Req() req: Request & { user: any },
    @Param('bandId') bandId: string,
    @Param('memberId') memberId: string,
    @Body() dto: UpdateBandMemberRoleDTO,
  ) {
    return this.bandsService.updateMemberRole(
      req.user.userId,
      bandId,
      memberId,
      dto,
    );
  }

  @Post(':bandId/genres')
  @UseGuards(JwtAuthGuard)
  addBandGenre(
    @Req() req: Request & { user: any },
    @Param('bandId') bandId: string,
    @Body() dto: AddBandGenreDTO,
  ) {
    return this.bandsService.addBandGenre(
      req.user.userId,
      bandId,
      dto,
    );
  }

  @Delete(':bandId/genres/:genreId')
  @UseGuards(JwtAuthGuard)
  removeBandGenre(
    @Req() req: Request & { user: any },
    @Param('bandId') bandId: string,
    @Param('genreId') genreId: string,
  ) {
    return this.bandsService.removeBandGenre(
      req.user.userId,
      bandId,
      genreId,
    );
  }
}