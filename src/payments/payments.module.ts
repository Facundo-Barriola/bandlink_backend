import { Module } from '@nestjs/common';
import { AuthModule } from 'src/auth/auth.module';
import { PaymentsController } from './payments.controller';
import { PaymentsService } from './payments.service';
import { MpAccountsService } from './mp-accounts.service';

@Module({
    imports: [AuthModule],
    controllers: [PaymentsController],
    providers: [PaymentsService, MpAccountsService],
    exports: [PaymentsService, MpAccountsService],
})
export class PaymentsModule {}