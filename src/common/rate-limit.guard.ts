import {
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';

const RATE_LIMIT_KEY = 'rate-limit';

/** Máximo de `limit` pedidos por IP cada `minutes` minutos en este endpoint. */
export const RateLimit = (limit: number, minutes: number) =>
  SetMetadata(RATE_LIMIT_KEY, { limit, windowMs: minutes * 60_000 });

/**
 * Límite de intentos en memoria: alcanza para una sola instancia (el VPS actual).
 * Si algún día hay varias réplicas, hay que pasar los contadores a Redis.
 */
@Injectable()
export class RateLimitGuard implements CanActivate {
  private readonly hits = new Map<string, { count: number; resetAt: number }>();

  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const rule = this.reflector.get<{ limit: number; windowMs: number } | undefined>(
      RATE_LIMIT_KEY,
      context.getHandler(),
    );
    if (!rule) return true;

    const http = context.switchToHttp();
    const now = Date.now();
    if (this.hits.size > 10_000) this.removeExpired(now);

    const key = `${context.getHandler().name}:${http.getRequest().ip}`;
    const entry = this.hits.get(key);
    if (!entry || entry.resetAt <= now) {
      this.hits.set(key, { count: 1, resetAt: now + rule.windowMs });
      return true;
    }

    entry.count += 1;
    if (entry.count > rule.limit) {
      const seconds = Math.ceil((entry.resetAt - now) / 1000);
      http.getResponse().setHeader('Retry-After', String(seconds));
      throw new HttpException(
        `Demasiados intentos. Probá de nuevo en ${Math.ceil(seconds / 60)} min.`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    return true;
  }

  private removeExpired(now: number) {
    for (const [key, entry] of this.hits) if (entry.resetAt <= now) this.hits.delete(key);
  }
}
