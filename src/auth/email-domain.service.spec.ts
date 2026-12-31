import { EmailDomainService } from './email-domain.service';

const dnsError = (code: string) => Object.assign(new Error(code), { code });

function build(mx: unknown, a: unknown = dnsError('ENODATA')) {
  const answer = (v: unknown) => async () => {
    if (v instanceof Error) throw v;
    return v;
  };
  const service = new EmailDomainService();
  (service as any).resolver = { resolveMx: answer(mx), resolve4: answer(a), resolve6: answer(dnsError('ENODATA')) };
  return service.canReceiveMail('alguien@dominio.com');
}

describe('EmailDomainService', () => {
  it('acepta un dominio con MX', async () => {
    expect(await build([{ exchange: 'mx.dominio.com', priority: 10 }])).toBe(true);
  });
  it('rechaza un dominio inexistente', async () => {
    expect(await build(dnsError('ENOTFOUND'), dnsError('ENOTFOUND'))).toBe(false);
  });
  it('rechaza un dominio que declara no recibir correo', async () => {
    expect(await build([{ exchange: '', priority: 0 }])).toBe(false);
  });
  it('acepta un dominio sin MX pero con dirección', async () => {
    expect(await build(dnsError('ENODATA'), ['1.2.3.4'])).toBe(true);
  });
  it('no bloquea el registro si falla el DNS', async () => {
    expect(await build(dnsError('ETIMEOUT'))).toBe(true);
  });
});
