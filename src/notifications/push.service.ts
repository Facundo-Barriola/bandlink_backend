import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import * as admin from 'firebase-admin';

export interface PushMessage {
  title: string;
  body: string;
  data?: Record<string, string>;
}

@Injectable()
export class PushService implements OnModuleInit {
  private readonly logger = new Logger(PushService.name);
  private initialized = false;

  onModuleInit() {
    const serviceAccountJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;

    if (!serviceAccountJson) {
      this.logger.warn('FIREBASE_SERVICE_ACCOUNT_JSON no configurado — push notifications desactivadas');
      return;
    }

    if (admin.apps.length > 0) {
      this.initialized = true;
      return;
    }

    try {
      const serviceAccount = JSON.parse(serviceAccountJson) as admin.ServiceAccount;
      admin.initializeApp({ credential: admin.credential.cert(serviceAccount) });
      this.initialized = true;
    } catch (err) {
      this.logger.error('Error al inicializar Firebase Admin:', err);
    }
  }

  isAvailable(): boolean {
    return this.initialized;
  }

  async sendToTokens(
    tokens: string[],
    message: PushMessage,
  ): Promise<{ successCount: number; failedTokens: string[] }> {
    if (!this.initialized || tokens.length === 0) {
      return { successCount: 0, failedTokens: [] };
    }

    try {
      const response = await admin.messaging().sendEachForMulticast({
        tokens,
        notification: { title: message.title, body: message.body },
        data: message.data,
        android: {
          priority: 'high',
          notification: { sound: 'default' },
        },
        apns: {
          payload: { aps: { sound: 'default', badge: 1 } },
        },
      });

      const failedTokens: string[] = [];
      response.responses.forEach((resp, idx) => {
        if (!resp.success) {
          const code = resp.error?.code;
          if (
            code === 'messaging/invalid-registration-token' ||
            code === 'messaging/registration-token-not-registered'
          ) {
            failedTokens.push(tokens[idx]);
          }
        }
      });

      return { successCount: response.successCount, failedTokens };
    } catch (err) {
      this.logger.error('Error enviando push notifications:', err);
      return { successCount: 0, failedTokens: [] };
    }
  }
}