import { Type } from 'class-transformer';
import { IsDate, IsIn, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';

/** De menor a mayor: se avisa a quienes tengan el nivel pedido o más. */
export const LEVELS = ['Principiante', 'Intermedio', 'Avanzado', 'Profesional'];

export class CreateSosDTO {
  @IsUUID()
  instrument_id!: string;

  @IsOptional()
  @IsIn(LEVELS)
  min_level?: string;

  @Type(() => Date)
  @IsDate()
  starts_at!: Date;

  @IsOptional()
  @IsUUID()
  place_id?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  message?: string;
}
