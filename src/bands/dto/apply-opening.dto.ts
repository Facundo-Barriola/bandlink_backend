import { IsOptional, IsString, MaxLength } from 'class-validator';

export class ApplyOpeningDTO {
    @IsOptional()
    @IsString()
    @MaxLength(500)
    message?: string;
}