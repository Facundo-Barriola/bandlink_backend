# BandLink – Backend

API de BandLink (red social para músicos): NestJS 11, Prisma 7, PostgreSQL + PostGIS, Redis y Socket.io.

## Desarrollo

Requiere Node 22, pnpm 10, Docker y un Redis local.

```bash
pnpm install
docker compose -f infra/docker-compose.yml up -d   # PostgreSQL + PostGIS
pnpm prisma migrate deploy
pnpm prisma generate
pnpm seed                                          # instrumentos y géneros, una sola vez
pnpm start:dev                                     # http://localhost:3001
```

Las variables del `.env` están documentadas en `infra/prod/env.prod.example`.

## Tests

```bash
pnpm test        # unitarios
pnpm test:e2e    # punta a punta; necesita E2E_DATABASE_URL
```

Los e2e escriben datos de prueba: `E2E_DATABASE_URL` tiene que apuntar a una base descartable y ya migrada.
Sin esa variable se saltean.

## Convención de horarios

Las reservas, reglas y bloqueos guardan la hora local como si fuera UTC (18:00 en Buenos Aires → `18:00Z`).
Para compararlos con "ahora" usar siempre `wallClockNow()` (`src/common/wall-clock.util.ts`), nunca `new Date()`.
Los eventos sí guardan el instante real.

## Ensayo inteligente y SOS músico

- `src/rehearsals`: cruza la disponibilidad semanal de la banda con las salas libres, propone hasta 5 turnos y, al cerrar la votación, reserva el ganador a nombre de quien lo propuso. La reserva queda confirmada y se paga en la sala.
- `src/sos`: pedido urgente de un reemplazo. El primero que acepta entra al chat de la banda hasta 24 h después de la fecha.

## Administradores

Los reportes se revisan en `/moderacion`. El rol se asigna a mano; el usuario tiene que volver a iniciar sesión:

```sql
INSERT INTO auth.user_roles (user_id, role)
SELECT user_id, 'ADMIN' FROM auth.users WHERE email = 'admin@ejemplo.com';
```

## Deploy

Ver `infra/prod/DEPLOY.md`.
