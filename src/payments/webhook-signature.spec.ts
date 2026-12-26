import { createHmac } from 'crypto';
import { PaymentsService } from './payments.service';

describe('Firma del webhook de Mercado Pago', () => {
  const service = new PaymentsService({} as any, {} as any, {} as any);
  const sign = (manifest: string) => createHmac('sha256', 'secreto').update(manifest).digest('hex');

  beforeEach(() => { process.env.MP_WEBHOOK_SECRET = 'secreto'; });
  afterEach(() => { delete process.env.MP_WEBHOOK_SECRET; });

  it('acepta una firma correcta', () => {
    const v1 = sign('id:123;request-id:req-1;ts:1700;');
    expect(service.isWebhookSignatureValid(`ts=1700,v1=${v1}`, 'req-1', '123')).toBe(true);
  });

  it('rechaza si cambia el id del pago', () => {
    const v1 = sign('id:123;request-id:req-1;ts:1700;');
    expect(service.isWebhookSignatureValid(`ts=1700,v1=${v1}`, 'req-1', '999')).toBe(false);
  });

  it('rechaza avisos sin firma o con formato inválido', () => {
    expect(service.isWebhookSignatureValid(undefined, 'req-1', '123')).toBe(false);
    expect(service.isWebhookSignatureValid('cualquier cosa', 'req-1', '123')).toBe(false);
  });

  it('sin secreto configurado no valida', () => {
    delete process.env.MP_WEBHOOK_SECRET;
    expect(service.isWebhookSignatureValid(undefined, undefined, undefined)).toBe(true);
  });
});
