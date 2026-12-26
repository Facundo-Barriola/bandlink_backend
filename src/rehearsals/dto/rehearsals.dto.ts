import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsUUID,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';

export class AvailabilitySlotDTO {
  @IsInt()
  @Min(0)
  @Max(6)
  day_of_week!: number;

  @IsInt()
  @Min(0)
  @Max(1410)
  start_minute!: number;

  @IsInt()
  @Min(30)
  @Max(1440)
  end_minute!: number;
}

export class UpdateAvailabilityDTO {
  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => AvailabilitySlotDTO)
  slots!: AvailabilitySlotDTO[];

  /** Zona donde se mueve. null la borra; sin enviar, no cambia. */
  @IsOptional()
  @IsUUID()
  place_id?: string | null;
}

export class CreateRehearsalPlanDTO {
  @IsIn([60, 90, 120, 150, 180, 240])
  duration_minutes!: number;

  @IsIn([7, 14])
  days!: number;

  @IsOptional()
  @IsNumber()
  @Min(1)
  max_hourly_price?: number;
}

export class RespondRehearsalDTO {
  /** Opciones que le sirven. Vacío = ninguna. */
  @IsArray()
  @ArrayMaxSize(10)
  @ArrayUnique()
  @IsUUID(undefined, { each: true })
  option_ids!: string[];
}
