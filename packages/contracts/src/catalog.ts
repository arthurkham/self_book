import { z } from 'zod';

/** How a service price is shown (spec §4). `ON_REQUEST` has no amount. */
export const PriceTypeSchema = z.enum(['FIXED', 'FROM', 'ON_REQUEST']);
export type PriceType = z.infer<typeof PriceTypeSchema>;

/** Names: Polish is required, English optional (falls back to Polish on the landing). */
const name = (max: number) =>
  z.object({
    pl: z.string().trim().min(1).max(max),
    en: z.string().trim().max(max).default(''),
  });
const optionalText = (max: number) =>
  z
    .object({
      pl: z.string().trim().max(max).default(''),
      en: z.string().trim().max(max).default(''),
    })
    .prefault({});

export const SERVICE_DURATION_MIN = { min: 5, max: 600 } as const;
export const SERVICE_BUFFER_MIN = { min: 0, max: 240 } as const;
/** Upper bound for prices in minor units (1 000 000.00 in the salon currency). */
export const SERVICE_PRICE_MAX_MINOR = 100_000_000;

// ---------- Categories ----------

export const ServiceCategoryInputSchema = z.object({ name: name(80) });
export type ServiceCategoryInput = z.output<typeof ServiceCategoryInputSchema>;

export const ServiceCategorySchema = z.object({
  id: z.uuid(),
  name: z.object({ pl: z.string(), en: z.string() }),
  sortOrder: z.number().int(),
});
export type ServiceCategory = z.infer<typeof ServiceCategorySchema>;

// ---------- Services ----------

export const ServiceInputSchema = z
  .object({
    categoryId: z.uuid().nullable().default(null),
    name: name(120),
    description: optionalText(1000),
    durationMin: z.number().int().min(SERVICE_DURATION_MIN.min).max(SERVICE_DURATION_MIN.max),
    bufferAfterMin: z
      .number()
      .int()
      .min(SERVICE_BUFFER_MIN.min)
      .max(SERVICE_BUFFER_MIN.max)
      .default(0),
    priceType: PriceTypeSchema,
    /** Integer minor units (grosze). Null exactly when `priceType` is `ON_REQUEST`. */
    priceMinor: z.number().int().min(0).max(SERVICE_PRICE_MAX_MINOR).nullable(),
    isActive: z.boolean().default(true),
  })
  .superRefine((s, ctx) => {
    if (s.priceType === 'ON_REQUEST' && s.priceMinor !== null) {
      ctx.addIssue({
        code: 'custom',
        path: ['priceMinor'],
        message: 'Must be empty for ON_REQUEST',
      });
    }
    if (s.priceType !== 'ON_REQUEST' && s.priceMinor === null) {
      ctx.addIssue({ code: 'custom', path: ['priceMinor'], message: 'Required' });
    }
  });
export type ServiceInputValues = z.input<typeof ServiceInputSchema>;
export type ServiceInput = z.output<typeof ServiceInputSchema>;

/** A service as the admin sees it, including hidden and archived ones. */
export const ServiceSchema = z.object({
  id: z.uuid(),
  categoryId: z.uuid().nullable(),
  name: z.object({ pl: z.string(), en: z.string() }),
  description: z.object({ pl: z.string(), en: z.string() }),
  durationMin: z.number().int(),
  bufferAfterMin: z.number().int(),
  priceType: PriceTypeSchema,
  priceMinor: z.number().int().nullable(),
  isActive: z.boolean(),
  sortOrder: z.number().int(),
  archivedAt: z.iso.datetime({ offset: true }).nullable(),
});
export type Service = z.infer<typeof ServiceSchema>;

/** `GET /api/admin/catalog`: everything the services screen needs in one request. */
export const AdminCatalogSchema = z.object({
  categories: z.array(ServiceCategorySchema),
  services: z.array(ServiceSchema),
});
export type AdminCatalog = z.infer<typeof AdminCatalogSchema>;

/** New order of a list: ids top to bottom. */
export const ReorderSchema = z.object({
  ids: z.array(z.uuid()).min(1).max(500),
});
export type Reorder = z.infer<typeof ReorderSchema>;

// ---------- Public (landing) ----------

export const PublicServiceSchema = ServiceSchema.pick({
  id: true,
  name: true,
  description: true,
  durationMin: true,
  priceType: true,
  priceMinor: true,
});
export type PublicService = z.infer<typeof PublicServiceSchema>;

/**
 * `GET /api/catalog/public`: active, non-archived services grouped by category in display
 * order. Services without a category form the last group (`category: null`). Empty
 * categories are left out.
 */
export const PublicCatalogSchema = z.object({
  groups: z.array(
    z.object({
      category: ServiceCategorySchema.pick({ id: true, name: true }).nullable(),
      services: z.array(PublicServiceSchema),
    }),
  ),
});
export type PublicCatalog = z.infer<typeof PublicCatalogSchema>;

/** Error codes clients branch on. */
export const CatalogErrorCode = {
  CategoryNotEmpty: 'CATEGORY_NOT_EMPTY',
} as const;
