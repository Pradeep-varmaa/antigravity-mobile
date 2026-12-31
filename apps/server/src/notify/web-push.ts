import crypto from 'node:crypto';

// Web Push message encryption (RFC 8291, aes128gcm) and VAPID signing (RFC 8292).

export interface VapidKeys {
  publicKey: string; // base64url, uncompressed P-256 point
  privateKey: string; // base64url, 32-byte scalar
}

const RECORD_SIZE = 4096;

export function generateVapidKeys(): VapidKeys {
  const ecdh = crypto.createECDH('prime256v1');
  ecdh.generateKeys();
  // The scalar can come out shorter than 32 bytes; JWK import needs the full length
  const privateKey = Buffer.alloc(32);
  const raw = ecdh.getPrivateKey();
  raw.copy(privateKey, 32 - raw.length);
  return {
    publicKey: ecdh.getPublicKey('base64url'),
    privateKey: privateKey.toString('base64url'),
  };
}

/** `fixed` exists only so the RFC test vector can be reproduced. */
export function encryptPayload(
  payload: string,
  clientPublicKey: string,
  clientAuth: string,
  fixed?: { privateKey: Buffer; salt: Buffer }
): Buffer {
  const clientKey = Buffer.from(clientPublicKey, 'base64url');
  const auth = Buffer.from(clientAuth, 'base64url');

  const ecdh = crypto.createECDH('prime256v1');
  if (fixed) ecdh.setPrivateKey(fixed.privateKey);
  else ecdh.generateKeys();
  const serverKey = ecdh.getPublicKey();
  const salt = fixed?.salt ?? crypto.randomBytes(16);

  const hkdf = (secret: Buffer, saltBytes: Buffer, info: Buffer, length: number) =>
    Buffer.from(crypto.hkdfSync('sha256', secret, saltBytes, info, length));

  const keyInfo = Buffer.concat([Buffer.from('WebPush: info\0'), clientKey, serverKey]);
  const secret = hkdf(ecdh.computeSecret(clientKey), auth, keyInfo, 32);
  const contentKey = hkdf(secret, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16);
  const nonce = hkdf(secret, salt, Buffer.from('Content-Encoding: nonce\0'), 12);

  const cipher = crypto.createCipheriv('aes-128-gcm', contentKey, nonce);
  const encrypted = Buffer.concat([
    cipher.update(Buffer.concat([Buffer.from(payload, 'utf8'), Buffer.from([2])])), // 2 = last record
    cipher.final(),
    cipher.getAuthTag(),
  ]);

  const header = Buffer.alloc(21);
  salt.copy(header, 0);
  header.writeUInt32BE(RECORD_SIZE, 16);
  header.writeUInt8(serverKey.length, 20);
  return Buffer.concat([header, serverKey, encrypted]);
}

export function vapidAuthorization(endpoint: string, keys: VapidKeys, contact: string): string {
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const unsigned = `${encode({ typ: 'JWT', alg: 'ES256' })}.${encode({
    aud: new URL(endpoint).origin,
    exp: Math.floor(Date.now() / 1000) + 12 * 60 * 60,
    sub: contact,
  })}`;

  const point = Buffer.from(keys.publicKey, 'base64url');
  const key = crypto.createPrivateKey({
    format: 'jwk',
    key: {
      kty: 'EC',
      crv: 'P-256',
      x: point.subarray(1, 33).toString('base64url'),
      y: point.subarray(33, 65).toString('base64url'),
      d: keys.privateKey,
    },
  });
  const signature = crypto
    .sign('sha256', Buffer.from(unsigned), { key, dsaEncoding: 'ieee-p1363' })
    .toString('base64url');
  return `vapid t=${unsigned}.${signature}, k=${keys.publicKey}`;
}
