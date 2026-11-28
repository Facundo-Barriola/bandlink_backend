-- Se descartó la integración con Passline: se elimina la tabla de eventos externos
DROP TABLE IF EXISTS "events"."external_events";

-- Lugares que esa integración pudo haber geocodificado (caché propia, sin uso)
DELETE FROM "geo"."places" p
WHERE p.provider = 'venue-geocode'
  AND NOT EXISTS (SELECT 1 FROM "events"."events" e WHERE e.place_id = p.place_id)
  AND NOT EXISTS (SELECT 1 FROM "studios"."studios" s WHERE s.place_id = p.place_id);
