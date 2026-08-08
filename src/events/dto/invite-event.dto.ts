import { ArrayMinSize, ArrayUnique, IsArray, IsUUID } from 'class-validator';

export class InviteEventDTO {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayUnique()
  @IsUUID('4', { each: true })
  to_user_ids!: string[];
}
