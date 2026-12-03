import { z } from 'zod';

/** A single invalid input field: dotted path (e.g. `items.0.serviceId`) and message. */
export const FieldErrorSchema = z.object({
  path: z.string(),
  message: z.string(),
});
export type FieldError = z.infer<typeof FieldErrorSchema>;

/**
 * Error body returned by the API for every failed request (spec §16).
 * `fields` is present for `VALIDATION_ERROR` only; `details` only for codes that document it.
 */
export const ApiErrorSchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    requestId: z.string(),
    fields: z.array(FieldErrorSchema).optional(),
    /** Extra data of some codes, e.g. the warnings of `NEEDS_CONFIRMATION`. */
    details: z.unknown().optional(),
  }),
});
export type ApiError = z.infer<typeof ApiErrorSchema>;
