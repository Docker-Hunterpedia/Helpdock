import {
  Body,
  Controller,
  Headers,
  HttpCode,
  HttpException,
  HttpStatus,
  Inject,
  Param,
  Post,
  Req,
} from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import { ZodValidationPipe } from 'nestjs-zod';
import { z } from 'zod';
import { RateLimiter, type RateLimitRule } from '../auth/rate-limit.js';
import { Public } from '../auth/route-declaration.js';
import { SallaService } from './salla.service.js';

/** Per IP. A store sends an event at install and update, so this stops guessing. */
export const SALLA_WEBHOOK_RULE: RateLimitRule = {
  bucket: 'salla-webhook',
  limit: 60,
  windowSeconds: 15 * 60,
};

/**
 * Where Salla posts a store's tokens (M24-06). `@Public()` because Salla has no
 * session: the signature under the app's webhook secret is what authenticates a
 * delivery. The body is never logged.
 */
@Controller('api/connections/salla')
export class SallaWebhookController {
  readonly #salla: SallaService;
  readonly #limiter: RateLimiter;

  constructor(
    @Inject(SallaService) salla: SallaService,
    @Inject(RateLimiter) limiter: RateLimiter,
  ) {
    this.#salla = salla;
    this.#limiter = limiter;
  }

  /**
   * `z.unknown()` on purpose: the service answers every bad id, signature and
   * body alike, which a validation error naming the field would not.
   */
  @Post(':connectionId/webhook')
  @Public()
  @HttpCode(HttpStatus.OK)
  async receive(
    @Param('connectionId', new ZodValidationPipe(z.string())) connectionId: string,
    @Headers('x-salla-signature') signature: string | undefined,
    @Body(new ZodValidationPipe(z.unknown())) body: unknown,
    @Req() request: FastifyRequest,
  ): Promise<{ ok: true }> {
    if (!(await this.#limiter.consume(SALLA_WEBHOOK_RULE, request.ip))) {
      throw new HttpException(
        'Too many deliveries from this address',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    await this.#salla.receive(connectionId, body, signature);
    return { ok: true };
  }
}
