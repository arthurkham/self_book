import { Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import { AuthErrorCode, type LoginRequest } from '@selfbook/contracts';
import { eq } from 'drizzle-orm';

import { DB, type Database } from '../db/db.module';
import { users } from '../db/schema';
import { PasswordService } from './password.service';
import { IssuedSession, SessionService } from './session.service';

export interface LoginResult {
  session: IssuedSession;
  user: { id: string; email: string; isSuperAdmin: boolean; mustChangePassword: boolean };
}

@Injectable()
export class AuthService {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly passwords: PasswordService,
    private readonly sessions: SessionService,
  ) {}

  /**
   * Email + password login. Unknown email and wrong password produce the same error
   * and take the same time (anti-enumeration). A fresh session id is issued every time.
   */
  async login(
    input: LoginRequest,
    meta: { userAgent?: string | undefined; ip?: string | undefined },
  ): Promise<LoginResult> {
    const [user] = await this.db.select().from(users).where(eq(users.email, input.email)).limit(1);

    const valid = user
      ? await this.passwords.verify(user.passwordHash, input.password)
      : await this.passwords.verifyAgainstDummy(input.password);
    if (!user || !valid) {
      throw new UnauthorizedException({
        code: AuthErrorCode.InvalidCredentials,
        message: 'Invalid email or password',
      });
    }

    const session = await this.sessions.create(user.id, meta);
    return {
      session,
      user: {
        id: user.id,
        email: user.email,
        isSuperAdmin: user.isSuperAdmin,
        mustChangePassword: user.mustChangePassword,
      },
    };
  }
}
