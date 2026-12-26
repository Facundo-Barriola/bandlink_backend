import { Module } from '@nestjs/common';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { PrismaModule } from './prisma/prisma.module';
import { AuthModule } from './auth/auth.module';
import { MusiciansModule } from './musicos/musicians.module';
import { StudiosModule } from './studios/studios.module';
import { UsersModule } from './users/users.module';
import { MediaModule } from './media/media.module';
import { EventssModule } from './events/events.module';
import { BookingsModule } from './bookings/bookings.module';
import { PaymentsModule } from './payments/payments.module';
import { BandsModule } from './bands/bands.module';
import { SocialModule } from './social/social.module';
import { NotificationsModule } from './notifications/notifications.module';
import { GeoModule } from './geo/geo.module';
import { ReviewsModule } from './reviews/reviews.module';
import { DiscoveryModule } from './discovery/discovery.module';
import {RemindersModule} from './reminders/reminders.module';
import { ChatModule } from './chat/chat.module';
import { AccountModule } from './account/account.module';
import { RehearsalsModule } from './rehearsals/rehearsals.module';
import { SosModule } from './sos/sos.module';
import { ScheduleModule } from '@nestjs/schedule';
@Module({
  imports: [
    // Sin esto los @Cron de recordatorios nunca se ejecutan
    ScheduleModule.forRoot(),
    PrismaModule, 
    AuthModule, 
    MusiciansModule, 
    StudiosModule, 
    UsersModule, 
    MediaModule, 
    EventssModule, 
    BookingsModule, 
    PaymentsModule, 
    BandsModule, 
    SocialModule, 
    NotificationsModule,
    GeoModule,
    ReviewsModule,
    DiscoveryModule,
    RemindersModule,
    ChatModule,
    AccountModule,
    RehearsalsModule,
    SosModule,
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
