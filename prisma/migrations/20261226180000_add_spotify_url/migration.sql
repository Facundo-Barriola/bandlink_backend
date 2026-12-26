-- Link de Spotify que se muestra como reproductor en el perfil
ALTER TABLE "music"."musician_profile" ADD COLUMN "spotify_url" TEXT;
ALTER TABLE "bands"."bands" ADD COLUMN "spotify_url" TEXT;
