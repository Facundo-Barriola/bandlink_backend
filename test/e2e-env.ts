// Se ejecuta antes de importar la app (setupFiles): fija un entorno sin servicios reales
process.env.DATABASE_URL = process.env.E2E_DATABASE_URL ?? 'postgresql://sin-base:x@127.0.0.1:1/x';
process.env.JWT_SECRET = 'secreto-e2e';
process.env.MP_ACCESS_TOKEN = 'token-e2e';
process.env.APP_TIMEZONE = 'America/Argentina/Buenos_Aires';
process.env.BOOKING_FREE_CANCELLATION_HOURS = '24';
// Vacías y no borradas: dotenv solo completa las que no existen
process.env.RESEND_API_KEY = '';
process.env.MP_WEBHOOK_SECRET = '';
process.env.FIREBASE_SERVICE_ACCOUNT_JSON = '';
