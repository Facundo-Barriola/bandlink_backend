import { Module } from '@nestjs/common';
import { AuthModule } from 'src/auth/auth.module';
import { ChatModule } from 'src/chat/chat.module';
import { RehearsalsModule } from 'src/rehearsals/rehearsals.module';
import { SosController } from './sos.controller';
import { SosService } from './sos.service';

@Module({
  imports: [AuthModule, ChatModule, RehearsalsModule],
  controllers: [SosController],
  providers: [SosService],
})
export class SosModule {}
