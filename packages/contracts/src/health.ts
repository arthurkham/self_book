import { z } from 'zod';

/** Overall system status reported by `GET /api/health/system` (spec §17). */
export const HealthStatusSchema = z.enum(['ok', 'degraded', 'down']);
export type HealthStatus = z.infer<typeof HealthStatusSchema>;

/** Public response: overall status only. Per-module details are admin-only (added with auth). */
export const HealthSystemResponseSchema = z.object({
  status: HealthStatusSchema,
});
export type HealthSystemResponse = z.infer<typeof HealthSystemResponseSchema>;

export const HealthLiveResponseSchema = z.object({
  status: z.literal('ok'),
});
export type HealthLiveResponse = z.infer<typeof HealthLiveResponseSchema>;
