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

  app.useStaticAssets(join(process.cwd(), 'uploads'), { prefix: '/uploads' });

  app.useWebSocketAdapter(new IoAdapter(app));
  
  app.enableCors({
    origin: (origin, callback) => {
      // Permite requests sin origin (Postman, curl, etc.) y cualquier origen en dev
      const allowed = [
        'http://localhost:3000',
        'http://192.168.56.1:3000',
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
