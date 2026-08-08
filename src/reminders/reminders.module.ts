import { Module } from '@nestjs/common';
import { RemindersService } from './reminders.service';
import { PrismaModule } from 'src/prisma/prisma.module';
import { NotificationsModule } from 'src/notifications/notifications.module';

@Module({
  imports: [PrismaModule, NotificationsModule],
  providers: [RemindersService],
})
export class RemindersModule {}
