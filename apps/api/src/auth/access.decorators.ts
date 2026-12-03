import { SetMetadata } from '@nestjs/common';
import type { LoginStage } from '@selfbook/contracts';

/**
 * Every route must declare its access rule; routes with none are denied (deny by default):
 * - `@Public()` — no session needed (landing data, guest booking, login).
 * - `@AuthenticatedOnly()` — any signed-in user, no permission check (`me`, own account).
 * - `@RequirePermission('module:action:scope')` — granular permission (spec §2.1).
 *   R1: only SUPER_ADMIN passes. R2: checked against the data-driven role matrix.
 * - `@AllowStage(...)` — a step of the login (spec §2.3): sessions in these stages only.
 * Without `@AllowStage` a session must be `FULL`; any other stage gets `401 STAGE_REQUIRED`.
 */
export const IS_PUBLIC = 'access:public';
export const AUTHENTICATED_ONLY = 'access:authenticated';
export const REQUIRED_PERMISSION = 'access:permission';
export const ALLOWED_STAGES = 'access:stages';

/** Permission names follow `module:action[:scope]`, e.g. `booking:read:all`. */
export type Permission = `${string}:${string}`;

export const Public = () => SetMetadata(IS_PUBLIC, true);
export const AuthenticatedOnly = () => SetMetadata(AUTHENTICATED_ONLY, true);
export const RequirePermission = (permission: Permission) =>
  SetMetadata(REQUIRED_PERMISSION, permission);
export const AllowStage = (...stages: LoginStage[]) => SetMetadata(ALLOWED_STAGES, stages);
