import { Module } from '@nestjs/common';
import { EventsService } from './events.service';
import { EventsController } from './events.controller';
import { PublicEventsController } from './public-events.controller';
import { AuthModule } from 'src/auth/auth.module';

@Module({
    imports: [AuthModule],
    controllers:[EventsController, PublicEventsController],
    providers:[EventsService],
    exports:[EventsService]
})
export class EventssModule {}