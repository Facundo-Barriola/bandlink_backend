import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from 'crypto';

/**
 * Cifrado simétrico (AES-256-GCM) para guardar secretos en la base,
 * como los tokens de Mercado Pago de cada sala.
 * La clave sale de MP_TOKEN_ENC_KEY (cualquier texto largo y aleatorio).
 */
function key(): Buffer {
  const secret = process.env.MP_TOKEN_ENC_KEY;
  if (!secret || secret.length < 16) {
    throw new Error('Falta configurar MP_TOKEN_ENC_KEY (mínimo 16 caracteres)');
  }
  return createHash('sha256').update(secret).digest();
}

export function encryptSecret(plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(), iv);
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return ['v1', iv.toString('base64'), tag.toString('base64'), data.toString('base64')].join(':');
}

export function decryptSecret(payload: string): string {
  const [version, iv, tag, data] = payload.split(':');
  if (version !== 'v1' || !iv || !tag || !data) {
    throw new Error('Formato de secreto cifrado inválido');
  }
  const decipher = createDecipheriv('aes-256-gcm', key(), Buffer.from(iv, 'base64'));
  decipher.setAuthTag(Buffer.from(tag, 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(data, 'base64')), decipher.final()]).toString('utf8');
}

/** Firma HMAC para el parámetro `state` del OAuth (evita CSRF y suplantación). */
export function signValue(value: string): string {
  return createHmac('sha256', key()).update(value).digest('base64url');
}

export function verifySignature(value: string, signature: string): boolean {
  const expected = Buffer.from(signValue(value));
  const given = Buffer.from(signature);
  return expected.length === given.length && timingSafeEqual(expected, given);
}
