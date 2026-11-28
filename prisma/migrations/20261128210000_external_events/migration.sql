-- Eventos de plataformas externas (Passline) para mostrar en el mapa
CREATE TABLE "events"."external_events" (
    "external_event_id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "source" TEXT NOT NULL,
    "source_event_id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "image_url" TEXT,
    "category" TEXT,
    "starts_at" TIMESTAMPTZ(6) NOT NULL,
    "ends_at" TIMESTAMPTZ(6),
    "venue_name" TEXT,
    "city" TEXT,
    "region" TEXT,
    "price_min" DECIMAL(12,2),
    "sold_out" BOOLEAN NOT NULL DEFAULT false,
    "place_id" UUID,
    "is_approximate" BOOLEAN NOT NULL DEFAULT false,
    "fetched_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),

    CONSTRAINT "external_events_pkey" PRIMARY KEY ("external_event_id")
);

CREATE UNIQUE INDEX "uq_external_events_source_id" ON "events"."external_events"("source", "source_event_id");
CREATE INDEX "ix_external_events_starts_at" ON "events"."external_events"("starts_at");

ALTER TABLE "events"."external_events"
  ADD CONSTRAINT "external_events_place_id_fkey" FOREIGN KEY ("place_id")
  REFERENCES "geo"."places"("place_id") ON DELETE SET NULL ON UPDATE NO ACTION;
