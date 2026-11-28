# ── Build ─────────────────────────────────────────────────────────────────────
FROM node:22-alpine AS build
WORKDIR /app
RUN corepack enable && corepack prepare pnpm@10 --activate

COPY package.json pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile

COPY . .
# prisma generate no se conecta a la base, pero prisma.config.ts lee la variable
ARG DATABASE_URL=postgresql://build:build@localhost:5432/build
RUN pnpm prisma generate && pnpm build

# ── Runtime ───────────────────────────────────────────────────────────────────
FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
RUN corepack enable && corepack prepare pnpm@10 --activate

# node_modules completo: el CLI de prisma (devDependency) se usa para migrar al arrancar
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/prisma ./prisma
# El seed (pnpm seed) importa el cliente generado desde src/generated
COPY --from=build /app/src/generated ./src/generated
COPY --from=build /app/prisma.config.ts /app/package.json ./
RUN mkdir -p uploads

EXPOSE 3001
# Aplica migraciones pendientes y levanta la API
CMD ["sh", "-c", "pnpm prisma migrate deploy && node dist/src/main.js"]
