import { Inject, Injectable } from '@nestjs/common';
import {
  type PublicSalon,
  PublicSalonSchema,
  type SalonSettings,
  SalonSettingsSchema,
  type SalonSettingsUpdate,
} from '@selfbook/contracts';
import { eq } from 'drizzle-orm';

import { DB, type Database } from '../db/db.module';
import { salonSettings } from '../db/schema';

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

  /** Replaces all editable fields; `timezone` and `currency` keep their stored values. */
  async update(input: SalonSettingsUpdate, userId: string): Promise<SalonSettings> {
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
}
