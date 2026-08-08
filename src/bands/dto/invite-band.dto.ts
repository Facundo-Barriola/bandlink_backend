import { IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';

export class InviteBandDTO {
    @IsUUID()
    to_user_id!: string;

    @IsOptional()
    @IsString()
    @MaxLength(500)
    message?: string;
}