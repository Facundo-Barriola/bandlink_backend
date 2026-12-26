import 'dotenv/config';
import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { IoAdapter } from '@nestjs/platform-socket.io';
import { AppModule } from './app.module';
import { NestExpressApplication } from '@nestjs/platform-express';
import { join } from 'path';

// Prisma devuelve campos bigint como BigInt de JS, que JSON.stringify no soporta.
// Convertimos a number (los tamaños de archivo nunca superan Number.MAX_SAFE_INTEGER).
(BigInt.prototype as any).toJSON = function () {
  return Number(this);
};

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);

  // En producción el único salto es Caddy: así req.ip es la IP real del cliente
  if (process.env.NODE_ENV === 'production') app.set('trust proxy', 1);

  app.useStaticAssets(join(process.cwd(), 'uploads'), { prefix: '/uploads' });

  app.useWebSocketAdapter(new IoAdapter(app));
  
  app.enableCors({
    origin: (origin, callback) => {
      // Permite requests sin origin (Postman, curl, etc.) y cualquier origen en dev
      // En producción se agregan los dominios de CORS_ORIGINS (separados por coma) o FRONTEND_URL.
      const allowed = [
        'http://localhost:3000',
        'http://192.168.56.1:3000',
        ...(process.env.CORS_ORIGINS ?? process.env.FRONTEND_URL ?? '')
          .split(',')
          .map((o) => o.trim().replace(/\/$/, ''))
          .filter(Boolean),
      ];
      if (!origin || allowed.includes(origin)) {
        callback(null, true);
      } else {
        callback(new Error(`CORS bloqueado para: ${origin}`));
      }
    },
    credentials: true,
  });


  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
      forbidNonWhitelisted: true,
    }),
  );
  
  await app.listen(process.env.PORT ?? 3001);
}
bootstrap();
