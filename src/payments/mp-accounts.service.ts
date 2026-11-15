import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
  Logger,
} from '@nestjs/common';
import { PrismaService } from 'src/prisma/prisma.service';
import { decryptSecret, encryptSecret, signValue, verifySignature } from 'src/common/crypto.util';

const PROVIDER = 'mercadopago';
const AUTH_URL = 'https://auth.mercadopago.com/authorization';
const TOKEN_URL = 'https://api.mercadopago.com/oauth/token';
const STATE_TTL_MS = 15 * 60 * 1000;
/** Renovamos el token si vence en menos de este margen. */
const REFRESH_MARGIN_MS = 3 * 24 * 60 * 60 * 1000;

export interface SellerCredentials {
  accessToken: string;
  mpUserId: string;
}

interface MpTokenResponse {
  access_token: string;
  refresh_token?: string;
  expires_in?: number;
  scope?: string;
  user_id: number | string;
  message?: string;
  error?: string;
}

/**
 * Cuentas de Mercado Pago de las salas (modo marketplace / Split de pagos 1:1).
 * Cada dueño de sala conecta su cuenta por OAuth y los pagos de sus reservas
 * se acreditan directamente ahí; BandLink retiene una comisión (marketplace_fee).
 */
@Injectable()
export class MpAccountsService {
  private readonly logger = new Logger(MpAccountsService.name);

  constructor(private readonly prisma: PrismaService) {}

  // ── Configuración ────────────────────────────────────────────────────────

  get feePercent(): number {
    const raw = Number(process.env.MP_MARKETPLACE_FEE_PERCENT ?? '5');
    return Number.isFinite(raw) && raw >= 0 && raw < 100 ? raw : 5;
  }

  calculateFee(amount: number): number {
    return Math.round(amount * this.feePercent) / 100;
  }

  private env(name: string) {
    const v = process.env[name];
    if (!v) throw new InternalServerErrorException(`Falta configurar ${name}`);
    return v.replace(/\/$/, '');
  }

  private redirectUri() {
    return `${this.env('BACKEND_PUBLIC_URL')}/payments/mp/oauth/callback`;
  }

  // ── OAuth: conectar cuenta ───────────────────────────────────────────────

  async getConnectUrl(userId: string) {
    const studio = await this.prisma.studios.findFirst({
      where: { owner_user_id: userId },
      select: { studio_id: true },
    });
    if (!studio) {
      throw new ForbiddenException('Solo los dueños de salas pueden conectar Mercado Pago');
    }

    const payload = `${userId}.${Date.now()}`;
    const state = `${payload}.${signValue(payload)}`;
    const params = new URLSearchParams({
      client_id: this.env('MP_CLIENT_ID'),
      response_type: 'code',
      platform_id: 'mp',
      state,
      redirect_uri: this.redirectUri(),
    });
    return { url: `${AUTH_URL}?${params.toString()}` };
  }

  /** Valida el `state` firmado y devuelve el userId de BandLink que inició la conexión. */
  private parseState(state: string): string {
    const parts = (state ?? '').split('.');
    if (parts.length !== 3) throw new BadRequestException('state inválido');
    const [userId, ts, sig] = parts;
    if (!verifySignature(`${userId}.${ts}`, sig)) throw new BadRequestException('state inválido');
    if (Date.now() - Number(ts) > STATE_TTL_MS) throw new BadRequestException('La conexión expiró, intentá de nuevo');
    return userId;
  }

  async handleOAuthCallback(code: string, state: string) {
    const userId = this.parseState(state);
    if (!code) throw new BadRequestException('Mercado Pago no devolvió el código de autorización');

    const token = await this.requestToken({
      grant_type: 'authorization_code',
      code,
      redirect_uri: this.redirectUri(),
    });

    const mpUserId = String(token.user_id);

    const takenByOther = await this.prisma.oauth_accounts.findFirst({
      where: { provider: PROVIDER, provider_user_id: mpUserId, NOT: { user_id: userId } },
      select: { oauth_account_id: true },
    });
    if (takenByOther) {
      throw new ConflictException('Esa cuenta de Mercado Pago ya está conectada a otro usuario de BandLink');
    }

    const data = {
      provider_user_id: mpUserId,
      access_token: encryptSecret(token.access_token),
      refresh_token: token.refresh_token ? encryptSecret(token.refresh_token) : null,
      token_expires_at: token.expires_in ? new Date(Date.now() + token.expires_in * 1000) : null,
      scopes: token.scope ?? null,
      updated_at: new Date(),
    };

    await this.prisma.oauth_accounts.upsert({
      where: { user_id_provider: { user_id: userId, provider: PROVIDER } },
      create: { user_id: userId, provider: PROVIDER, ...data },
      update: data,
    });

    return { userId, mpUserId };
  }

  private async requestToken(body: Record<string, string>): Promise<MpTokenResponse> {
    const response = await fetch(TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        client_id: this.env('MP_CLIENT_ID'),
        client_secret: this.env('MP_CLIENT_SECRET'),
        ...(process.env.MP_OAUTH_TEST_TOKEN === 'true' ? { test_token: 'true' } : {}),
        ...body,
      }),
    });
    const data = (await response.json()) as MpTokenResponse;
    if (!response.ok || !data?.access_token) {
      this.logger.error(`OAuth Mercado Pago rechazado: ${JSON.stringify(data)}`);
      throw new BadRequestException(data?.message || data?.error || 'Mercado Pago rechazó la autorización');
    }
    return data;
  }

  // ── Estado / desconexión ─────────────────────────────────────────────────

  async getStatus(userId: string) {
    const account = await this.prisma.oauth_accounts.findUnique({
      where: { user_id_provider: { user_id: userId, provider: PROVIDER } },
      select: { provider_user_id: true, created_at: true, updated_at: true, token_expires_at: true },
    });
    return {
      connected: !!account,
      mp_user_id: account?.provider_user_id ?? null,
      connected_at: account?.created_at ?? null,
      token_expires_at: account?.token_expires_at ?? null,
      fee_percent: this.feePercent,
    };
  }

  async disconnect(userId: string) {
    await this.prisma.oauth_accounts.deleteMany({ where: { user_id: userId, provider: PROVIDER } });
    return { message: 'Cuenta de Mercado Pago desconectada' };
  }

  async isStudioOnlinePaymentEnabled(studioId: string) {
    const studio = await this.prisma.studios.findUnique({
      where: { studio_id: studioId },
      select: { owner_user_id: true },
    });
    if (!studio) return { enabled: false, fee_percent: this.feePercent };
    const account = await this.prisma.oauth_accounts.findUnique({
      where: { user_id_provider: { user_id: studio.owner_user_id, provider: PROVIDER } },
      select: { oauth_account_id: true },
    });
    return {
      enabled: !!account || process.env.MP_ALLOW_PLATFORM_COLLECTION === 'true',
      seller_connected: !!account,
      fee_percent: this.feePercent,
    };
  }

  // ── Tokens para operar en nombre de la sala ─────────────────────────────

  /** Credenciales vigentes de la sala (dueño); renueva el token si está por vencer. */
  async getSellerCredentials(ownerUserId: string): Promise<SellerCredentials | null> {
    const account = await this.prisma.oauth_accounts.findUnique({
      where: { user_id_provider: { user_id: ownerUserId, provider: PROVIDER } },
    });
    if (!account?.access_token) return null;
    return this.ensureFresh(account);
  }

  /** Token de la cuenta que cobró un pago (para webhooks y reembolsos). */
  async getCredentialsByMpUserId(mpUserId: string): Promise<SellerCredentials | null> {
    const account = await this.prisma.oauth_accounts.findFirst({
      where: { provider: PROVIDER, provider_user_id: mpUserId },
    });
    if (!account?.access_token) return null;
    return this.ensureFresh(account);
  }

  private async ensureFresh(account: {
    oauth_account_id: string;
    provider_user_id: string;
    access_token: string | null;
    refresh_token: string | null;
    token_expires_at: Date | null;
  }): Promise<SellerCredentials | null> {
    try {
      const expiresSoon =
        !!account.token_expires_at && account.token_expires_at.getTime() - Date.now() < REFRESH_MARGIN_MS;

      if (expiresSoon && account.refresh_token) {
        const token = await this.requestToken({
          grant_type: 'refresh_token',
          refresh_token: decryptSecret(account.refresh_token),
        });
        await this.prisma.oauth_accounts.update({
          where: { oauth_account_id: account.oauth_account_id },
          data: {
            access_token: encryptSecret(token.access_token),
            refresh_token: token.refresh_token ? encryptSecret(token.refresh_token) : account.refresh_token,
            token_expires_at: token.expires_in ? new Date(Date.now() + token.expires_in * 1000) : null,
            updated_at: new Date(),
          },
        });
        return { accessToken: token.access_token, mpUserId: account.provider_user_id };
      }

      return { accessToken: decryptSecret(account.access_token!), mpUserId: account.provider_user_id };
    } catch (error) {
      this.logger.error('No se pudieron obtener las credenciales de la sala', error as Error);
      return null;
    }
  }
}
