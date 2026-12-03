import { BadRequestException, StandardSchemaValidationPipe } from '@nestjs/common';
import type { FieldError } from '@selfbook/contracts';

/** Minimal shape of a Standard Schema issue (`@standard-schema/spec`). */
interface SchemaIssue {
  readonly message: string;
  readonly path?: ReadonlyArray<PropertyKey | { readonly key: PropertyKey }> | undefined;
}

/** Flattens a Standard Schema issue path into a dotted string, e.g. `items.0.serviceId`. */
export function issuePath(issue: SchemaIssue): string {
  return (issue.path ?? [])
    .map((segment) => (typeof segment === 'object' ? segment.key : segment))
    .map(String)
    .join('.');
}

/** Maps schema issues to the API error shape: `400 VALIDATION_ERROR` with per-field messages. */
export function validationException(issues: readonly SchemaIssue[]): BadRequestException {
  const fields: FieldError[] = issues.map((issue) => ({
    path: issuePath(issue),
    message: issue.message,
  }));
  return new BadRequestException({
    code: 'VALIDATION_ERROR',
    message: 'Validation failed',
    fields,
  });
}

/**
 * Global pipe: validates `@Body({ schema })`, `@Query({ schema })` and `@Param(..., { schema })`
 * with the Zod schemas from `@selfbook/contracts` (NestJS built-in Standard Schema support).
 */
export function createValidationPipe(): StandardSchemaValidationPipe {
  return new StandardSchemaValidationPipe({ exceptionFactory: validationException });
}
