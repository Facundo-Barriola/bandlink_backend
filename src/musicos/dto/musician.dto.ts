import { IsInt,IsOptional,IsString, MaxLength, Min } from 'class-validator';

export class CreateMusicianDTO  {
    
    @IsInt()
    @Min(0)
    @IsOptional()
    experience!: number;

    @IsString()
    @MaxLength(500)
    @IsOptional()
    summary!: string;
}