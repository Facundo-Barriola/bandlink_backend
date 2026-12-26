import { IsBoolean, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import { IsSpotifyUrl } from 'src/common/spotify-url.util';

export class UpdateBandDTO {
  @IsOptional()
  @IsString()
  @MaxLength(120)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string;

  @IsOptional()
  @IsUUID()
  place_id?: string;

  @IsOptional()
  @IsBoolean()
  is_active?: boolean;

  @IsSpotifyUrl()
  spotify_url?: string | null;
}