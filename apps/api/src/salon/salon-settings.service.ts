import { Inject, Injectable } from '@nestjs/common';
import {
  type PublicSalon,
  PublicSalonSchema,
  type SalonSettings,
  SalonSettingsSchema,
  type SalonSettingsUpdate,
} from '@selfbook/contracts';
import { eq } from 'drizzle-orm';

import { validationException } from '../common/validation';
import { DB, type Database } from '../db/db.module';
import { salonSettings, users } from '../db/schema';

/** Field error message when the public email equals the admin's login email (spec §9.3). */
export const LOGIN_EMAIL_ERROR = 'LOGIN_EMAIL';

const ROW_ID = 1;

/**
 * Reads and writes the single salon settings document. Every read goes through the Zod
 * schema, so missing fields get their defaults. A stored document that no longer validates
 * (e.g. a broken manual edit) fails loudly instead of being silently "fixed".
 */
@Injectable()
export class SalonSettingsService {
  constructor(@Inject(DB) private readonly db: Database) {}

  async get(): Promise<SalonSettings> {
    const [row] = await this.db
      .select({ data: salonSettings.data })
      .from(salonSettings)
      .where(eq(salonSettings.id, ROW_ID))
      .limit(1);
    return SalonSettingsSchema.parse(row?.data ?? {});
  }

  async getPublic(): Promise<PublicSalon> {
    return PublicSalonSchema.parse(await this.get());
  }

  /**
   * Replaces all editable fields; `timezone` and `currency` keep their stored values. The public
   * contact email may not be the SUPER_ADMIN's login email (spec §2.2, §9.3).
   */
  async update(input: SalonSettingsUpdate, userId: string): Promise<SalonSettings> {
    await this.assertNotLoginEmail(input.email);
    const current = await this.get();
    const next = SalonSettingsSchema.parse({
      ...input,
      timezone: current.timezone,
      currency: current.currency,
    });
    await this.db
      .insert(salonSettings)
      .values({ id: ROW_ID, data: next, updatedByUserId: userId })
      .onConflictDoUpdate({
        target: salonSettings.id,
        set: { data: next, updatedAt: new Date(), updatedByUserId: userId },
      });
    return next;
  }

  private async assertNotLoginEmail(email: string | undefined): Promise<void> {
    const publicEmail = email?.trim().toLowerCase();
    if (!publicEmail) return;
    const [admin] = await this.db
      .select({ email: users.email })
      .from(users)
      .where(eq(users.isSuperAdmin, true))
      .limit(1);
    if (admin && admin.email === publicEmail) {
      throw validationException([{ message: LOGIN_EMAIL_ERROR, path: ['email'] }]);
    }
  }
}
