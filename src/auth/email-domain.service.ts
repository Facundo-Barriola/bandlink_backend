import { Injectable } from '@nestjs/common';
import { Resolver } from 'node:dns/promises';

/** Códigos DNS que indican con certeza que el registro no existe. */
const NOT_FOUND = ['ENOTFOUND', 'ENODATA'];

/**
 * Comprueba que el dominio de un mail pueda recibir correo. No garantiza que exista
 * la casilla: eso se confirma con el link de verificación.
 */
@Injectable()
export class EmailDomainService {
  private readonly resolver = new Resolver({ timeout: 3000, tries: 2 });

  async canReceiveMail(email: string): Promise<boolean> {
    const domain = email.slice(email.lastIndexOf('@') + 1);
    try {
      const records = await this.resolver.resolveMx(domain);
      // Un MX vacío (RFC 7505) declara que el dominio no acepta correo
      return records.some((r) => r.exchange !== '' && r.exchange !== '.');
    } catch (error) {
      if (!this.isNotFound(error)) return true; // falla del DNS: no bloqueamos el registro
    }

    // Sin MX, el correo se entrega a la dirección del propio dominio (RFC 5321)
    const lookups = await Promise.allSettled([
      this.resolver.resolve4(domain),
      this.resolver.resolve6(domain),
    ]);
    return lookups.some((l) => l.status === 'fulfilled' || !this.isNotFound(l.reason));
  }

  private isNotFound(error: unknown) {
    return NOT_FOUND.includes((error as NodeJS.ErrnoException)?.code ?? '');
  }
}
