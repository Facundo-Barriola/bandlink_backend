-- Disponibilidad semanal del músico (minutos desde las 00:00, hora local)
CREATE TABLE "music"."musician_availability" (
  "availability_id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "user_id" UUID NOT NULL,
  "day_of_week" SMALLINT NOT NULL,
  "start_minute" SMALLINT NOT NULL,
  "end_minute" SMALLINT NOT NULL,
  CONSTRAINT "musician_availability_pkey" PRIMARY KEY ("availability_id"),
  CONSTRAINT "fk_musician_availability_user_id" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("user_id") ON DELETE CASCADE ON UPDATE NO ACTION
);
CREATE INDEX "ix_musician_availability_user_id" ON "music"."musician_availability"("user_id");

-- Ensayo inteligente: propuesta de turnos que vota la banda
CREATE TABLE "bands"."rehearsal_plans" (
  "plan_id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "band_id" UUID NOT NULL,
  "created_by" UUID NOT NULL,
  "duration_minutes" INTEGER NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'voting',
  "closes_at" TIMESTAMPTZ(6) NOT NULL,
  "booking_id" UUID,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "closed_at" TIMESTAMPTZ(6),
  CONSTRAINT "rehearsal_plans_pkey" PRIMARY KEY ("plan_id"),
  CONSTRAINT "fk_rehearsal_plans_band_id" FOREIGN KEY ("band_id") REFERENCES "bands"."bands"("band_id") ON DELETE CASCADE ON UPDATE NO ACTION,
  CONSTRAINT "fk_rehearsal_plans_created_by" FOREIGN KEY ("created_by") REFERENCES "auth"."users"("user_id") ON DELETE CASCADE ON UPDATE NO ACTION,
  CONSTRAINT "fk_rehearsal_plans_booking_id" FOREIGN KEY ("booking_id") REFERENCES "bookings"."bookings"("booking_id") ON DELETE SET NULL ON UPDATE NO ACTION
);
CREATE UNIQUE INDEX "uq_rehearsal_plans_booking_id" ON "bands"."rehearsal_plans"("booking_id");
CREATE INDEX "ix_rehearsal_plans_band_id_created_at" ON "bands"."rehearsal_plans"("band_id", "created_at");
CREATE INDEX "ix_rehearsal_plans_status_closes_at" ON "bands"."rehearsal_plans"("status", "closes_at");

CREATE TABLE "bands"."rehearsal_options" (
  "option_id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "plan_id" UUID NOT NULL,
  "room_id" UUID NOT NULL,
  "position" INTEGER NOT NULL,
  "starts_at" TIMESTAMPTZ(6) NOT NULL,
  "ends_at" TIMESTAMPTZ(6) NOT NULL,
  "price" DECIMAL(12,2) NOT NULL,
  "avg_distance_km" DOUBLE PRECISION,
  "available_user_ids" UUID[] NOT NULL,
  CONSTRAINT "rehearsal_options_pkey" PRIMARY KEY ("option_id"),
  CONSTRAINT "fk_rehearsal_options_plan_id" FOREIGN KEY ("plan_id") REFERENCES "bands"."rehearsal_plans"("plan_id") ON DELETE CASCADE ON UPDATE NO ACTION,
  CONSTRAINT "fk_rehearsal_options_room_id" FOREIGN KEY ("room_id") REFERENCES "studios"."rehearsal_rooms"("room_id") ON DELETE CASCADE ON UPDATE NO ACTION
);
CREATE INDEX "ix_rehearsal_options_plan_id" ON "bands"."rehearsal_options"("plan_id");

-- Una respuesta por integrante: las opciones que le sirven (vacío = ninguna)
CREATE TABLE "bands"."rehearsal_responses" (
  "plan_id" UUID NOT NULL,
  "user_id" UUID NOT NULL,
  "option_ids" UUID[] NOT NULL,
  "responded_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "rehearsal_responses_pkey" PRIMARY KEY ("plan_id", "user_id"),
  CONSTRAINT "fk_rehearsal_responses_plan_id" FOREIGN KEY ("plan_id") REFERENCES "bands"."rehearsal_plans"("plan_id") ON DELETE CASCADE ON UPDATE NO ACTION,
  CONSTRAINT "fk_rehearsal_responses_user_id" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("user_id") ON DELETE CASCADE ON UPDATE NO ACTION
);

-- SOS músico: reemplazo urgente para una fecha
CREATE TABLE "bands"."sos_requests" (
  "sos_id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "band_id" UUID NOT NULL,
  "created_by" UUID NOT NULL,
  "instrument_id" UUID NOT NULL,
  "min_level" TEXT,
  "starts_at" TIMESTAMPTZ(6) NOT NULL,
  "place_id" UUID,
  "message" TEXT,
  "status" TEXT NOT NULL DEFAULT 'open',
  "accepted_user_id" UUID,
  "accepted_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "sos_requests_pkey" PRIMARY KEY ("sos_id"),
  CONSTRAINT "fk_sos_requests_band_id" FOREIGN KEY ("band_id") REFERENCES "bands"."bands"("band_id") ON DELETE CASCADE ON UPDATE NO ACTION,
  CONSTRAINT "fk_sos_requests_created_by" FOREIGN KEY ("created_by") REFERENCES "auth"."users"("user_id") ON DELETE CASCADE ON UPDATE NO ACTION,
  CONSTRAINT "fk_sos_requests_accepted_user_id" FOREIGN KEY ("accepted_user_id") REFERENCES "auth"."users"("user_id") ON DELETE SET NULL ON UPDATE NO ACTION,
  CONSTRAINT "fk_sos_requests_instrument_id" FOREIGN KEY ("instrument_id") REFERENCES "music"."instrument"("instrument_id") ON DELETE CASCADE ON UPDATE NO ACTION,
  CONSTRAINT "fk_sos_requests_place_id" FOREIGN KEY ("place_id") REFERENCES "geo"."places"("place_id") ON DELETE SET NULL ON UPDATE NO ACTION
);
CREATE INDEX "ix_sos_requests_status_starts_at" ON "bands"."sos_requests"("status", "starts_at");
CREATE INDEX "ix_sos_requests_band_id" ON "bands"."sos_requests"("band_id");
CREATE INDEX "ix_sos_requests_accepted_user_id" ON "bands"."sos_requests"("accepted_user_id");
