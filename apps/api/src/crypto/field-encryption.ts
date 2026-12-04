import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

import { Inject, Injectable } from '@nestjs/common';

import { ENV, type Env } from '../config/env';
import type { EncryptionKeys } from './encryption-keys';

const ALGORITHM = 'aes-256-gcm';
const IV_BYTES = 12;
const TAG_BYTES = 16;
const STORED = /^v([1-9][0-9]{0,5}):([A-Za-z0-9+/]+={0,2})$/;

/**
 * Application-level encryption of sensitive columns (spec §14, ADR-0004): AES-256-GCM,
 * stored as `vN:<base64(iv | ciphertext | tag)>`. The AAD names the field and its owner, so a
 * value copied to another field or row does not decrypt.
 */
export function encryptField(keys: EncryptionKeys, plaintext: string, aad: string): string {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, keys.keys.get(keys.current)!, iv, {
    authTagLength: TAG_BYTES,
  });
  cipher.setAAD(Buffer.from(aad, 'utf8'));
  const body = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const sealed = Buffer.concat([iv, body, cipher.getAuthTag()]);
  return `v${keys.current}:${sealed.toString('base64')}`;
}

/** Throws on an unknown key version, a malformed value or a wrong tag (wrong key, AAD or data). */
export function decryptField(keys: EncryptionKeys, stored: string, aad: string): string {
  const match = STORED.exec(stored);
  if (!match) throw new Error('Encrypted value has an invalid format');
  const key = keys.keys.get(Number(match[1]));
  if (!key) throw new Error(`No encryption key for version v${match[1]}`);
  const sealed = Buffer.from(match[2]!, 'base64');
  if (sealed.length < IV_BYTES + TAG_BYTES) throw new Error('Encrypted value is truncated');
  const decipher = createDecipheriv(ALGORITHM, key, sealed.subarray(0, IV_BYTES), {
    authTagLength: TAG_BYTES,
  });
  decipher.setAAD(Buffer.from(aad, 'utf8'));
  decipher.setAuthTag(sealed.subarray(sealed.length - TAG_BYTES));
  const body = sealed.subarray(IV_BYTES, sealed.length - TAG_BYTES);
  return Buffer.concat([decipher.update(body), decipher.final()]).toString('utf8');
}

/** AAD of the TOTP secret fields (ADR-0004). */
export const totpAad = {
  pending: (userId: string) => `totp:pending:${userId}`,
  active: (userId: string) => `totp:active:${userId}`,
};

@Injectable()
export class FieldEncryption {
  constructor(@Inject(ENV) private readonly env: Env) {}

  encrypt(plaintext: string, aad: string): string {
    return encryptField(this.env.ENCRYPTION_KEYS, plaintext, aad);
  }

  decrypt(stored: string, aad: string): string {
    return decryptField(this.env.ENCRYPTION_KEYS, stored, aad);
  }
}
