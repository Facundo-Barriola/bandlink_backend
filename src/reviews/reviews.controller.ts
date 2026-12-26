import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { Request } from 'express';
import { JwtAuthGuard } from 'src/auth/jwt-auth.guard';
import { ReviewsService } from './reviews.service';
import { CreateStudioReviewDTO } from './dto/create-studio-review.dto';
import { CreateUserReviewDTO } from './dto/create-user-review.dto';
import { UpdateReviewDTO } from './dto/update-review.dto';
import { CreateReportDTO } from './dto/create-report.dto';
import { ListReportsDTO, ModerateReportDTO } from './dto/moderate-report.dto';
import { AdminGuard } from 'src/auth/admin.guard';

@Controller('reviews')
export class ReviewsController {
  constructor(private readonly reviewsService: ReviewsService) {}

  @Post('studios/:studioId')
  @UseGuards(JwtAuthGuard)
  createStudioReview(
    @Req() req: Request & { user: any },
    @Param('studioId') studioId: string,
    @Body() dto: CreateStudioReviewDTO,
  ) {
    return this.reviewsService.createStudioReview(
      req.user.userId,
      studioId,
      dto,
    );
  }

  @Get('studios/:studioId')
  getStudioReviews(@Param('studioId') studioId: string) {
    return this.reviewsService.getStudioReviews(studioId);
  }

  @Patch('studios/reviews/:studioReviewId')
  @UseGuards(JwtAuthGuard)
  updateStudioReview(
    @Req() req: Request & { user: any },
    @Param('studioReviewId') studioReviewId: string,
    @Body() dto: UpdateReviewDTO,
  ) {
    return this.reviewsService.updateStudioReview(
      req.user.userId,
      studioReviewId,
      dto,
    );
  }

  @Delete('studios/reviews/:studioReviewId')
  @UseGuards(JwtAuthGuard)
  deleteStudioReview(
    @Req() req: Request & { user: any },
    @Param('studioReviewId') studioReviewId: string,
  ) {
    return this.reviewsService.deleteStudioReview(
      req.user.userId,
      studioReviewId,
    );
  }

  @Post('users/:reviewedUserId')
  @UseGuards(JwtAuthGuard)
  createUserReview(
    @Req() req: Request & { user: any },
    @Param('reviewedUserId') reviewedUserId: string,
    @Body() dto: CreateUserReviewDTO,
  ) {
    return this.reviewsService.createUserReview(
      req.user.userId,
      reviewedUserId,
      dto,
    );
  }

  @Get('users/:reviewedUserId')
  getUserReviews(@Param('reviewedUserId') reviewedUserId: string) {
    return this.reviewsService.getUserReviews(reviewedUserId);
  }

  @Patch('users/reviews/:userReviewId')
  @UseGuards(JwtAuthGuard)
  updateUserReview(
    @Req() req: Request & { user: any },
    @Param('userReviewId') userReviewId: string,
    @Body() dto: UpdateReviewDTO,
  ) {
    return this.reviewsService.updateUserReview(
      req.user.userId,
      userReviewId,
      dto,
    );
  }

  @Delete('users/reviews/:userReviewId')
  @UseGuards(JwtAuthGuard)
  deleteUserReview(
    @Req() req: Request & { user: any },
    @Param('userReviewId') userReviewId: string,
  ) {
    return this.reviewsService.deleteUserReview(
      req.user.userId,
      userReviewId,
    );
  }

  @Post('reports')
  @UseGuards(JwtAuthGuard)
  createReport(
    @Req() req: Request & { user: any },
    @Body() dto: CreateReportDTO,
  ) {
    return this.reviewsService.createReport(req.user.userId, dto);
  }

  @Get('reports')
  @UseGuards(JwtAuthGuard, AdminGuard)
  getReports(@Query() query: ListReportsDTO) {
    return this.reviewsService.getReports(query.status);
  }

  @Patch('reports/:reportId')
  @UseGuards(JwtAuthGuard, AdminGuard)
  moderateReport(
    @Req() req: Request & { user: any },
    @Param('reportId', ParseUUIDPipe) reportId: string,
    @Body() dto: ModerateReportDTO,
  ) {
    return this.reviewsService.moderateReport(req.user.userId, reportId, dto.status);
  }

  @Get('reports/mine')
  @UseGuards(JwtAuthGuard)
  getMyReports(@Req() req: Request & { user: any }) {
    return this.reviewsService.getMyReports(req.user.userId);
  }
}
