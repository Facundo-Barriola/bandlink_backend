import { IsUUID } from 'class-validator';

export class AddBandGenreDTO {
    @IsUUID()
    genre_id!: string;
}