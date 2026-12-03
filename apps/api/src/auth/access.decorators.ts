import { SetMetadata } from '@nestjs/common';

/**
 * Every route must declare its access rule; routes with none are denied (deny by default):
 * - `@Public()` — no session needed (landing data, guest booking, login).
 * - `@AuthenticatedOnly()` — any signed-in user, no permission check (`me`, own account).
 * - `@RequirePermission('module:action:scope')` — granular permission (spec §2.1).
 *   R1: only SUPER_ADMIN passes. R2: checked against the data-driven role matrix.
 */
export const IS_PUBLIC = 'access:public';
export const AUTHENTICATED_ONLY = 'access:authenticated';
export const REQUIRED_PERMISSION = 'access:permission';

/** Permission names follow `module:action[:scope]`, e.g. `booking:read:all`. */
export type Permission = `${string}:${string}`;

export const Public = () => SetMetadata(IS_PUBLIC, true);
export const AuthenticatedOnly = () => SetMetadata(AUTHENTICATED_ONLY, true);
export const RequirePermission = (permission: Permission) =>
  SetMetadata(REQUIRED_PERMISSION, permission);
