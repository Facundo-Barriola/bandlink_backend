# Deploy de BandLink en un VPS de Hostinger

Arquitectura (todo con Docker Compose en un solo VPS):

```
Internet ──► Caddy (80/443, HTTPS automático)
              ├── APP_DOMAIN ──► frontend (Next.js, :3000)
              └── API_DOMAIN ──► backend  (NestJS + Socket.io, :3001)
                                   ├── db    (PostgreSQL 16 + PostGIS)
                                   └── redis (Redis 7)
```

## 1. Contratar y preparar el VPS
1. Plan **KVM 2** o superior (2 vCPU / 8 GB): el build de Next.js consume bastante RAM. Con KVM 1, agregá swap (paso 3).
2. Sistema operativo: plantilla **Ubuntu 24.04 with Docker** (ya trae Docker y Compose).
3. Anotá la IP pública y entrá por SSH: `ssh root@IP_DEL_VPS`.

## 2. DNS
En el panel de tu dominio creá dos registros **A** apuntando a la IP del VPS:
- `bandlink.tudominio.com`
- `api.bandlink.tudominio.com`

Esperá a que propaguen (`ping api.bandlink.tudominio.com` tiene que responder con la IP del VPS) **antes** de levantar Caddy, si no falla el certificado.

## 3. Swap (solo si el VPS tiene ≤ 4 GB de RAM)
```bash
fallocate -l 4G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile
echo '/swapfile none swap sw 0 0' >> /etc/fstab
```

## 4. Firewall
```bash
ufw allow OpenSSH && ufw allow 80 && ufw allow 443 && ufw enable
```

## 5. Clonar los repos (uno al lado del otro)
```bash
mkdir -p ~/bandlink && cd ~/bandlink
git clone https://github.com/<usuario>/bandlink-backend.git
git clone https://github.com/<usuario>/bandlink-frontend.git
```

## 6. Variables
```bash
cd ~/bandlink/bandlink-backend/infra/prod
cp env.prod.example .env.prod
nano .env.prod
```
Secretos: `openssl rand -hex 32` para `JWT_SECRET`, `POSTGRES_PASSWORD`, `REDIS_PASSWORD` y `MP_TOKEN_ENC_KEY`
(si ya tenés cuentas de MP conectadas en local, usá la **misma** `MP_TOKEN_ENC_KEY`).

## 7. Levantar
```bash
docker compose -f docker-compose.prod.yml --env-file .env.prod up -d --build
docker compose -f docker-compose.prod.yml logs -f backend
```
El backend aplica las migraciones (`prisma migrate deploy`) cada vez que arranca.

Datos iniciales (catálogos de instrumentos, géneros, etc.), **una sola vez**:
```bash
docker compose -f docker-compose.prod.yml exec backend pnpm seed
```

## 8. Configuraciones externas
- **Mercado Pago** → en tu app de MP:
  - Redirect URL de OAuth: `https://API_DOMAIN/payments/mp/oauth/callback`
  - Webhook / notificaciones: `https://API_DOMAIN/payments/webhooks/mercadopago`
  - Clave secreta del webhook: copiarla en `MP_WEBHOOK_SECRET`. Después hacé un pago de prueba: si la reserva
    no se confirma y el log muestra 401 en el webhook, la clave no coincide.
- **Mapbox** → en el token público, restringir URLs a `https://APP_DOMAIN`.
- **Resend** → verificar el dominio del remitente de `MAIL_FROM`.
- **Firebase** → agregar `APP_DOMAIN` en *Authentication → Authorized domains* si usás push web.

## 9. Actualizar después de cambios
```bash
cd ~/bandlink/bandlink-backend && git pull
cd ~/bandlink/bandlink-frontend && git pull
cd ~/bandlink/bandlink-backend/infra/prod
docker compose -f docker-compose.prod.yml --env-file .env.prod up -d --build
```

O desde GitHub: *Actions → Deploy → Run workflow* (secrets `VPS_HOST`, `VPS_USER` y `VPS_SSH_KEY`).

## 10. Backups de la base
```bash
docker compose -f docker-compose.prod.yml exec -T db pg_dump -U bandlink bandlink | gzip > ~/backup-$(date +%F).sql.gz
```
Restaurar: `gunzip -c backup.sql.gz | docker compose -f docker-compose.prod.yml exec -T db psql -U bandlink bandlink`

Para automatizarlo: `crontab -e` →
`0 4 * * * cd ~/bandlink/bandlink-backend/infra/prod && docker compose -f docker-compose.prod.yml exec -T db pg_dump -U bandlink bandlink | gzip > ~/backups/bandlink-$(date +\%F).sql.gz`

## Problemas comunes
| Síntoma | Causa probable |
|---|---|
| Caddy no saca certificado | El DNS todavía no apunta al VPS o los puertos 80/443 están cerrados |
| `CORS bloqueado` en la consola | `APP_DOMAIN` mal escrito en `.env.prod` (sin `https://`, sin `/` final) |
| El front pega a `localhost:3001` | Cambiaste `API_DOMAIN` y no reconstruiste el frontend (`--build`) |
| El build del frontend se corta (killed) | Falta RAM: agregá swap (paso 3) |
| Imágenes subidas desaparecen | No borres el volumen `uploads` (`docker compose down -v` lo borra) |
