import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  type AdminCatalog,
  CatalogErrorCode,
  type PublicCatalog,
  type Service,
  type ServiceCategory,
  type ServiceCategoryInput,
  type ServiceInput,
} from '@selfbook/contracts';
import { and, asc, count, eq, inArray, isNull, max } from 'drizzle-orm';

import { DB, type Database } from '../db/db.module';
import { serviceCategories, services } from '../db/schema';

type ServiceRow = typeof services.$inferSelect;
type CategoryRow = typeof serviceCategories.$inferSelect;

/** What the booking module needs to know about a bookable service. */
export type BookableService = Pick<
  ServiceRow,
  'id' | 'name' | 'durationMin' | 'bufferAfterMin' | 'priceType' | 'priceMinor'
>;

function toService(r: ServiceRow): Service {
  return {
    id: r.id,
    categoryId: r.categoryId,
    name: r.name,
    description: r.description,
    durationMin: r.durationMin,
    bufferAfterMin: r.bufferAfterMin,
    priceType: r.priceType,
    priceMinor: r.priceMinor,
    isActive: r.isActive,
    sortOrder: r.sortOrder,
    archivedAt: r.archivedAt?.toISOString() ?? null,
  };
}

function toCategory(r: CategoryRow): ServiceCategory {
  return { id: r.id, name: r.name, sortOrder: r.sortOrder };
}

const notFound = (what: string) =>
  new NotFoundException({ code: 'NOT_FOUND', message: `${what} not found` });

/** Catalog/Landing module: services and their categories (spec §4). */
@Injectable()
export class CatalogService {
  constructor(@Inject(DB) private readonly db: Database) {}

  // ---------- Read ----------

  async adminCatalog(): Promise<AdminCatalog> {
    const [categories, rows] = await Promise.all([
      this.db
        .select()
        .from(serviceCategories)
        .orderBy(asc(serviceCategories.sortOrder), asc(serviceCategories.createdAt)),
      this.db.select().from(services).orderBy(asc(services.sortOrder), asc(services.createdAt)),
    ]);
    return { categories: categories.map(toCategory), services: rows.map(toService) };
  }

  /**
   * A service guests can book (active, not archived); 404 otherwise. Used by the booking
   * module for slot availability and for the snapshot stored with each booking. The admin
   * (`includeHidden`, ticket 14) may also book a hidden service, never an archived one.
   */
  async bookableService(
    id: string,
    opts: { includeHidden?: boolean } = {},
  ): Promise<BookableService> {
    const [row] = await this.db
      .select({
        id: services.id,
        name: services.name,
        durationMin: services.durationMin,
        bufferAfterMin: services.bufferAfterMin,
        priceType: services.priceType,
        priceMinor: services.priceMinor,
      })
      .from(services)
      .where(
        and(
          eq(services.id, id),
          opts.includeHidden ? undefined : eq(services.isActive, true),
          isNull(services.archivedAt),
        ),
      )
      .limit(1);
    if (!row) throw notFound('Service');
    return row;
  }

  /** Active, non-archived services grouped by category; uncategorized last; empty groups dropped. */
  async publicCatalog(): Promise<PublicCatalog> {
    const { categories, services: all } = await this.adminCatalog();
    const visible = all.filter((s) => s.isActive && s.archivedAt === null);
    const pick = (s: Service) => ({
      id: s.id,
      name: s.name,
      description: s.description,
      durationMin: s.durationMin,
      priceType: s.priceType,
      priceMinor: s.priceMinor,
    });
    const groups: PublicCatalog['groups'] = categories.map((c) => ({
      category: { id: c.id, name: c.name },
      services: visible.filter((s) => s.categoryId === c.id).map(pick),
    }));
    groups.push({
      category: null,
      services: visible.filter((s) => s.categoryId === null).map(pick),
    });
    return { groups: groups.filter((g) => g.services.length > 0) };
  }

  // ---------- Services ----------

  async createService(input: ServiceInput): Promise<Service> {
    await this.assertCategoryExists(input.categoryId);
    const [row] = await this.db
      .insert(services)
      .values({ ...input, sortOrder: await this.nextServiceOrder() })
      .returning();
    return toService(row!);
  }

  async updateService(id: string, input: ServiceInput): Promise<Service> {
    await this.assertCategoryExists(input.categoryId);
    const [row] = await this.db.update(services).set(input).where(eq(services.id, id)).returning();
    if (!row) throw notFound('Service');
    return toService(row);
  }

  /** Archiving hides the service everywhere but keeps it for booking history. */
  async archiveService(id: string): Promise<Service> {
    const [row] = await this.db
      .update(services)
      .set({ archivedAt: new Date() })
      .where(eq(services.id, id))
      .returning();
    if (!row) throw notFound('Service');
    return toService(row);
  }

  /** Restored services go to the end of the list. */
  async unarchiveService(id: string): Promise<Service> {
    const [row] = await this.db
      .update(services)
      .set({ archivedAt: null, sortOrder: await this.nextServiceOrder() })
      .where(eq(services.id, id))
      .returning();
    if (!row) throw notFound('Service');
    return toService(row);
  }

  /** Sets the display order of the given services: the first id gets the lowest position. */
  async reorderServices(ids: string[]): Promise<void> {
    await this.reorder(services, ids, 'Service');
  }

  // ---------- Categories ----------

  async createCategory(input: ServiceCategoryInput): Promise<ServiceCategory> {
    const [{ value } = { value: null }] = await this.db
      .select({ value: max(serviceCategories.sortOrder) })
      .from(serviceCategories);
    const [row] = await this.db
      .insert(serviceCategories)
      .values({ name: input.name, sortOrder: (value ?? -1) + 1 })
      .returning();
    return toCategory(row!);
  }

  async updateCategory(id: string, input: ServiceCategoryInput): Promise<ServiceCategory> {
    const [row] = await this.db
      .update(serviceCategories)
      .set({ name: input.name })
      .where(eq(serviceCategories.id, id))
      .returning();
    if (!row) throw notFound('Category');
    return toCategory(row);
  }

  async reorderCategories(ids: string[]): Promise<void> {
    await this.reorder(serviceCategories, ids, 'Category');
  }

  /**
   * Deleting a category that still has services needs explicit confirmation
   * (`moveServices`): its services, archived ones included, become uncategorized.
   */
  async deleteCategory(id: string, moveServices: boolean): Promise<void> {
    await this.db.transaction(async (tx) => {
      const [category] = await tx
        .select({ id: serviceCategories.id })
        .from(serviceCategories)
        .where(eq(serviceCategories.id, id))
        .for('update');
      if (!category) throw notFound('Category');

      const [{ n } = { n: 0 }] = await tx
        .select({ n: count() })
        .from(services)
        .where(and(eq(services.categoryId, id), isNull(services.archivedAt)));
      if (n > 0 && !moveServices) {
        throw new ConflictException({
          code: CatalogErrorCode.CategoryNotEmpty,
          message: `Category has ${n} service(s); confirm moving them to "no category"`,
        });
      }
      await tx.update(services).set({ categoryId: null }).where(eq(services.categoryId, id));
      await tx.delete(serviceCategories).where(eq(serviceCategories.id, id));
    });
  }

  // ---------- Helpers ----------

  private async assertCategoryExists(categoryId: string | null): Promise<void> {
    if (categoryId === null) return;
    const [row] = await this.db
      .select({ id: serviceCategories.id })
      .from(serviceCategories)
      .where(eq(serviceCategories.id, categoryId));
    if (!row) {
      throw new BadRequestException({
        code: 'VALIDATION_ERROR',
        message: 'Validation failed',
        fields: [{ path: 'categoryId', message: 'Category does not exist' }],
      });
    }
  }

  private async nextServiceOrder(): Promise<number> {
    const [{ value } = { value: null }] = await this.db
      .select({ value: max(services.sortOrder) })
      .from(services);
    return (value ?? -1) + 1;
  }

  private async reorder(
    table: typeof services | typeof serviceCategories,
    ids: string[],
    what: string,
  ): Promise<void> {
    if (new Set(ids).size !== ids.length) {
      throw new BadRequestException({ code: 'VALIDATION_ERROR', message: 'Duplicate ids' });
    }
    await this.db.transaction(async (tx) => {
      const found = await tx.select({ id: table.id }).from(table).where(inArray(table.id, ids));
      if (found.length !== ids.length) throw notFound(what);
      // Lists are short (tens of rows): one UPDATE per row inside the transaction.
      for (const [position, id] of ids.entries()) {
        await tx.update(table).set({ sortOrder: position }).where(eq(table.id, id));
      }
    });
  }
}
