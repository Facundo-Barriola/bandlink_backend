import { Module } from '@nestjs/common';
import { AuthModule } from 'src/auth/auth.module';
import { BookingsController } from './bookings.controller';
import { BookingsService } from './bookings.service';
import { PaymentsModule } from 'src/payments/payments.module';

@Module({
    imports: [AuthModule, PaymentsModule],
    controllers:[BookingsController],
    providers:[BookingsService],
    exports:[BookingsService]
})
export class BookingsModule {}