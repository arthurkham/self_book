import { randomBytes } from 'node:crypto';

import { Injectable } from '@nestjs/common';
import { hash, verify } from '@node-rs/argon2';

/**
 * Argon2id with the OWASP baseline parameters: 19 MiB memory, 2 iterations, 1 lane.
 * The library's default algorithm is Argon2id; the unit test pins it.
 */
const ARGON2_OPTIONS = { memoryCost: 19_456, timeCost: 2, parallelism: 1 } as const;

@Injectable()
export class PasswordService {
  private dummyHash: Promise<string> | undefined;

  hash(password: string): Promise<string> {
    return hash(password, ARGON2_OPTIONS);
  }

  async verify(passwordHash: string, password: string): Promise<boolean> {
    try {
      return await verify(passwordHash, password);
    } catch {
      // A malformed stored hash must never let anyone in.
      return false;
    }
  }

  /**
   * Checks a password typed at login or as the "current" one (spec §2.2): new passwords are
   * stored NFC-normalized; a hash made before normalization existed still matches the raw input.
   */
  async verifyTyped(passwordHash: string, password: string): Promise<boolean> {
    const nfc = password.normalize('NFC');
    if (await this.verify(passwordHash, nfc)) return true;
    return nfc !== password && this.verify(passwordHash, password);
  }

  /**
   * Burns the same time as a refused real check when the user does not exist (as many Argon2
   * verifications for the same input), so response timing does not reveal registered emails.
   */
  async verifyAgainstDummy(password: string): Promise<false> {
    this.dummyHash ??= this.hash(randomBytes(32).toString('hex'));
    await this.verifyTyped(await this.dummyHash, password);
    return false;
  }
}
