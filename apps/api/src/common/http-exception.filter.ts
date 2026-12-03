import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { ApiError, FieldError } from '@selfbook/contracts';
import type { Request, Response } from 'express';

import { describeError } from '../logging/safe-error';

/** Maps HTTP statuses to stable machine-readable codes for the default case. */
const DEFAULT_CODES: Record<number, string> = {
  400: 'BAD_REQUEST',
  401: 'UNAUTHORIZED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  409: 'CONFLICT',
  429: 'TOO_MANY_REQUESTS',
  503: 'SERVICE_UNAVAILABLE',
};

/**
 * Turns every error into the single API error shape `{ error: { code, message, requestId } }`.
 * Unexpected errors are logged without their message (it may hold SQL parameters, i.e. PII; see
 * `logging/safe-error.ts`) and returned as a generic 500, never leaking internals.
 * Throw `new HttpException({ code: 'SLOT_TAKEN', message: '…' }, 409)` to set a custom code;
 * validation errors also carry `fields` (see `common/validation.ts`); a `details` object in the
 * exception body is passed through (e.g. the warnings of `NEEDS_CONFIRMATION`).
 */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const req = ctx.getRequest<Request & { id?: string }>();
    const res = ctx.getResponse<Response>();
    const requestId = String(req.id ?? '');

    let status: number = HttpStatus.INTERNAL_SERVER_ERROR;
    let code = 'INTERNAL_ERROR';
    let message = 'Internal server error';
    let fields: FieldError[] | undefined;
    let details: unknown;

    if (exception instanceof HttpException) {
      status = exception.getStatus();
      code = DEFAULT_CODES[status] ?? `HTTP_${status}`;
      message = exception.message;
      const body = exception.getResponse();
      if (typeof body === 'object' && body !== null) {
        const b = body as {
          code?: unknown;
          message?: unknown;
          fields?: unknown;
          details?: unknown;
        };
        if (typeof b.code === 'string') code = b.code;
        if (typeof b.message === 'string') message = b.message;
        if (Array.isArray(b.fields)) fields = b.fields as FieldError[];
        if (b.details !== undefined) details = b.details;
      }
    } else {
      this.logger.error(describeError('Unhandled error', exception));
    }

    const payload: ApiError = {
      error: {
        code,
        message,
        requestId,
        ...(fields && { fields }),
        ...(details !== undefined && { details }),
      },
    };
    res.status(status).json(payload);
  }
}
