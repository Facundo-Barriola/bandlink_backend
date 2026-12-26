import { Module } from '@nestjs/common';
import { AuthModule } from 'src/auth/auth.module';
import { GeoModule } from 'src/geo/geo.module';
import { AccountController } from './account.controller';
import { AccountService } from './account.service';

@Module({
  imports: [AuthModule, GeoModule],
  controllers: [AccountController],
  providers: [AccountService],
})
export class AccountModule {}
