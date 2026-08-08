import { Type } from 'class-transformer';
import { IsNumber, IsOptional, Max, Min, IsEnum } from 'class-validator';

export type NearbyType = 'musicians' | 'studios' | 'events' | 'all';


export class NearbySearchDTO {
  @IsNumber()
  @Min(-90)
  @Max(90)
  @Type(() => Number)
  lat!: number;

  @IsNumber()
  @Min(-180)
  @Max(180)
  @Type(() => Number)
  lng!: number;

  @IsNumber()
  @Min(0.1)
  @Max(30)
  @Type(() => Number)
  radius_km!: number;

  @IsEnum(['musicians', 'studios', 'events', 'all'])
  type?: NearbyType = 'all';
}