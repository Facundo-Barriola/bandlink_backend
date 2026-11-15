-- Marketplace de Mercado Pago: cada sala cobra en su propia cuenta (OAuth)

-- El user_id de Mercado Pago es numérico, no UUID
ALTER TABLE "auth"."oauth_accounts" ALTER COLUMN "provider_user_id" SET DATA TYPE TEXT;

-- Qué cuenta cobró cada pago y cuánto retuvo BandLink de comisión
ALTER TABLE "payments"."payments"
  ADD COLUMN "mp_collector_id" TEXT,
  ADD COLUMN "marketplace_fee" DECIMAL(12,2);
