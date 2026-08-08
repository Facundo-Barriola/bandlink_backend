import { IsIn, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';

export class CreateReportDTO {
  @IsString()
  @IsIn(['user', 'studio', 'band', 'event', 'booking', 'message'])
  target_type!: string;

  @IsUUID()
  target_id!: string;

  @IsString()
  @MaxLength(150)
  reason!: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  details?: string;
}
