import { applyDecorators } from '@nestjs/common';
import { Transform } from 'class-transformer';
import { IsOptional, Matches } from 'class-validator';

const RESOURCE = '(artist|album|track|playlist)';
const ID = '([A-Za-z0-9]{22})';
const CANONICAL = new RegExp(`^https://open\\.spotify\\.com/${RESOURCE}/${ID}$`);
// Al compartir, Spotify agrega idioma (/intl-es/) y parámetros (?si=...)
const LINK = new RegExp(`^(?:https?://)?open\\.spotify\\.com/(?:intl-[a-z-]+/)?(?:embed/)?${RESOURCE}/${ID}/?(?:[?#].*)?$`, 'i');
const URI = new RegExp(`^spotify:${RESOURCE}:${ID}$`);

/** Devuelve el link limpio, null si está vacío, o el texto original si no es de Spotify. */
export function normalizeSpotifyUrl(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  const text = value.trim();
  if (!text) return null;
  const match = LINK.exec(text) ?? URI.exec(text);
  return match ? `https://open.spotify.com/${match[1].toLowerCase()}/${match[2]}` : text;
}

/** Campo opcional con un link de Spotify. Vacío o null lo borra. */
export const IsSpotifyUrl = () =>
  applyDecorators(
    Transform(({ value }) => normalizeSpotifyUrl(value)),
    IsOptional(),
    Matches(CANONICAL, {
      message: 'Pegá un link de Spotify de un artista, álbum, canción o playlist',
    }),
  );
