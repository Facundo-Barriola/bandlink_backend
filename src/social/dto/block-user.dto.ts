import { IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';

export class BlockUserDTO {
  @IsUUID()
  blocked_user_id!: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}
