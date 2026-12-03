/**
 * `ENCRYPTION_KEYS=v1:<base64 32 bytes>[,v2:…]` (spec §14, ADR-0004). The highest version
 * encrypts; the version prefix of a stored value selects the key that decrypts it.
 */
export interface EncryptionKeys {
  current: number;
  keys: ReadonlyMap<number, Buffer>;
}

const ENTRY = /^v([1-9][0-9]{0,5}):([A-Za-z0-9+/]+={0,2})$/;
export const KEY_BYTES = 32;

/** Parses and validates the variable; throws a message safe to show (never a key). */
export function parseEncryptionKeys(raw: string): EncryptionKeys {
  const keys = new Map<number, Buffer>();
  const entries = raw.split(',').map((e) => e.trim());
  for (const entry of entries) {
    const match = ENTRY.exec(entry);
    if (!match) throw new Error('every entry must look like v<N>:<base64 key>');
    const version = Number(match[1]);
    if (keys.has(version)) throw new Error(`version v${version} appears twice`);
    const key = Buffer.from(match[2]!, 'base64');
    // Buffer.from silently skips invalid input: compare the round trip to catch it.
    if (key.toString('base64') !== match[2]) throw new Error(`v${version} is not valid base64`);
    if (key.length !== KEY_BYTES) throw new Error(`v${version} must decode to ${KEY_BYTES} bytes`);
    keys.set(version, key);
  }
  return { current: Math.max(...keys.keys()), keys };
}
