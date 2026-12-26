-- Vincula los chats con su banda o reserva (RE07, CU56)
ALTER TABLE "chat"."conversations"
  ADD COLUMN "band_id" UUID,
  ADD COLUMN "booking_id" UUID;

CREATE UNIQUE INDEX "uq_conversations_band_id" ON "chat"."conversations"("band_id");
CREATE UNIQUE INDEX "uq_conversations_booking_id" ON "chat"."conversations"("booking_id");

ALTER TABLE "chat"."conversations" ADD CONSTRAINT "fk_conversations_band_id"
  FOREIGN KEY ("band_id") REFERENCES "bands"."bands"("band_id") ON DELETE CASCADE ON UPDATE NO ACTION;
ALTER TABLE "chat"."conversations" ADD CONSTRAINT "fk_conversations_booking_id"
  FOREIGN KEY ("booking_id") REFERENCES "bookings"."bookings"("booking_id") ON DELETE CASCADE ON UPDATE NO ACTION;
