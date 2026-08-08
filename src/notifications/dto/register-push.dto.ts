import { IsIn, IsString, IsUUID, MinLength } from 'class-validator';

export class RegisterPushDTO {
  @IsIn(['fcm', 'apns', 'expo', 'web'])
  platform!: string;

  @IsString()
  @MinLength(10)
  token!: string;

  @IsUUID()
  device_id!: string;
}