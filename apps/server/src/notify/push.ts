import crypto from 'node:crypto';
import https from 'node:https';
import { Store, PushSubscriptionData } from '../store';
import { encryptPayload, generateVapidKeys, vapidAuthorization, VapidKeys } from './web-push';

// Push services want a contact for the sender. Set AGY_PUSH_CONTACT to use your own.
const CONTACT = process.env.AGY_PUSH_CONTACT || 'mailto:agy-mobile@example.com';

export class PushNotificationService {
  private store: Store;
  private vapidKeys: VapidKeys;

  constructor(store: Store) {
    this.store = store;
    this.vapidKeys = this.loadOrGenerateVapidKeys();
  }

  private loadOrGenerateVapidKeys(): VapidKeys {
    // Subscriptions are tied to this key, so it has to survive restarts
    const saved = this.store.getSetting('vapid_keys');
    if (saved) return JSON.parse(saved) as VapidKeys;
    const keys = generateVapidKeys();
    this.store.setSetting('vapid_keys', JSON.stringify(keys));
    return keys;
  }

  public getPublicKey(): string {
    return this.vapidKeys.publicKey;
  }

  public registerSubscription(subscription: {
    endpoint: string;
    keys: { p256dh: string; auth: string };
  }): void {
    const id = 'sub_' + crypto.randomBytes(6).toString('hex');
    this.store.savePushSubscription({
      id,
      endpoint: subscription.endpoint,
      p256dh: subscription.keys.p256dh,
      auth: subscription.keys.auth,
      createdAt: Date.now(),
    });
    console.log(`\x1b[32m🔔 [PUSH]\x1b[0m Registered new mobile device subscription: ${subscription.endpoint.slice(0, 40)}...`);
  }

  public unregisterSubscription(endpoint: string): void {
    this.store.removePushSubscription(endpoint);
    console.log(`\x1b[33m🔔 [PUSH]\x1b[0m Removed subscription: ${endpoint.slice(0, 40)}...`);
  }

  /**
   * Broadcast a notification to all registered mobile devices.
   */
  public async notifyAll(payload: {
    title: string;
    body: string;
    sessionId?: string;
    tag?: string;
  }): Promise<void> {
    const subs = this.store.listPushSubscriptions();
    if (subs.length === 0) return;

    console.log(`\x1b[35m🔔 [PUSH DISPATCH]\x1b[0m Sending notification to ${subs.length} device(s): "${payload.title}"`);

    const jsonPayload = JSON.stringify({
      title: payload.title,
      body: payload.body,
      sessionId: payload.sessionId,
      tag: payload.tag || 'agy-alert',
    });

    await Promise.all(
      subs.map((sub) =>
        this.sendToSubscription(sub, jsonPayload).catch((err) => {
          console.error('[PUSH] Not delivered:', err?.message || err);
        })
      )
    );
  }

  private sendToSubscription(sub: PushSubscriptionData, payload: string): Promise<void> {
    return new Promise((resolve, reject) => {
      const url = new URL(sub.endpoint);
      if (url.protocol !== 'https:') throw new Error('Push endpoint is not HTTPS.');
      const body = encryptPayload(payload, sub.p256dh, sub.auth);

      const req = https.request(
        url,
        {
          method: 'POST',
          timeout: 15_000,
          headers: {
            Authorization: vapidAuthorization(sub.endpoint, this.vapidKeys, CONTACT),
            'Content-Encoding': 'aes128gcm',
            'Content-Type': 'application/octet-stream',
            'Content-Length': body.length,
            TTL: '3600',
            Urgency: 'high',
          },
        },
        (res) => {
          const status = res.statusCode ?? 0;
          let reply = '';
          res.on('data', (chunk) => (reply += chunk));
          res.on('end', () => {
            if (status >= 200 && status < 300) return resolve();
            if (status === 404 || status === 410) {
              this.store.removePushSubscription(sub.endpoint); // the device unsubscribed
              return resolve();
            }
            reject(new Error(`${url.host} answered ${status} ${reply.slice(0, 200)}`));
          });
          res.on('error', reject);
        }
      );
      req.on('timeout', () => req.destroy(new Error(`${url.host} timed out`)));
      req.on('error', reject);
      req.end(body);
    });
  }
}
