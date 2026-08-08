import { IsUUID } from 'class-validator';

export class CreateDirectConversationDTO {
  @IsUUID()
  other_user_id!: string;
}