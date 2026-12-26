import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { IsSpotifyUrl } from './spotify-url.util';

class Dto {
  @IsSpotifyUrl()
  spotify_url?: string | null;
}

const ID = '4Z8W4fKeB5YxbusRsdQVPb';
const CLEAN = `https://open.spotify.com/artist/${ID}`;
const parse = (spotify_url: unknown) => {
  const dto = plainToInstance(Dto, { spotify_url });
  return { value: dto.spotify_url, valid: validateSync(dto).length === 0 };
};

describe('IsSpotifyUrl', () => {
  it.each([
    CLEAN,
    `${CLEAN}?si=abc123`,
    `https://open.spotify.com/intl-es/artist/${ID}?si=1`,
    `open.spotify.com/artist/${ID}`,
    `spotify:artist:${ID}`,
    `  ${CLEAN}  `,
  ])('limpia %s', (link) => {
    expect(parse(link)).toEqual({ value: CLEAN, valid: true });
  });

  it('vacío borra el link', () => {
    expect(parse('')).toEqual({ value: null, valid: true });
  });

  it.each([
    `https://open.spotify.com.malo.com/artist/${ID}`,
    `https://malo.com/?u=https://open.spotify.com/artist/${ID}`,
    'javascript:alert(1)',
    'https://open.spotify.com/user/alguien',
    'https://open.spotify.com/artist/corto',
    123,
  ])('rechaza %s', (link) => {
    expect(parse(link).valid).toBe(false);
  });
});
