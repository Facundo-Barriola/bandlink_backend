import { Module } from '@nestjs/common';
import { AuthModule } from 'src/auth/auth.module';
import { BookingsModule } from 'src/bookings/bookings.module';
import { AvailabilityService } from './availability.service';
import { RehearsalsController } from './rehearsals.controller';
import { RehearsalsService } from './rehearsals.service';

@Module({
  imports: [AuthModule, BookingsModule],
  controllers: [RehearsalsController],
  providers: [RehearsalsService, AvailabilityService],
  exports: [AvailabilityService],
})
export class RehearsalsModule {}
