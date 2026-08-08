import { Type } from 'class-transformer';
import { IsBoolean, IsInt, IsOptional, IsString, IsUUID, Max, Min } from 'class-validator';

export class DiscoverBandsDTO {
    @IsOptional()
    @IsString()
    q?: string;

    @IsOptional()
    @IsUUID()
    genre_id?: string;

    @IsOptional()
    @IsUUID()
    place_id?: string;

    @IsOptional()
    @Type(() => Boolean)
    @IsBoolean()
    is_active?: boolean;

    @IsOptional()
    @Type(() => Number)
    @IsInt()
    @Min(1)
    page?: number = 1;

    @IsOptional()
    @Type(() => Number)
    @IsInt()
    @Min(1)
    @Max(50)
    limit?: number = 12;
}