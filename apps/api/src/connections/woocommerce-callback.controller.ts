import {
  Body,
  Controller,
  HttpCode,
  HttpException,
  HttpStatus,
  Inject,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import { ZodValidationPipe } from 'nestjs-zod';
import { z } from 'zod';
import { RateLimiter, type RateLimitRule } from '../auth/rate-limit.js';
import { Public } from '../auth/route-declaration.js';
import { WooCommerceService } from './woocommerce.service.js';

/** Per IP. A shop posts once per approval, so this only ever stops guessing. */
export const WOOCOMMERCE_CALLBACK_RULE: RateLimitRule = {
  bucket: 'woocommerce-callback',
  limit: 20,
  windowSeconds: 15 * 60,
};

/**
 * Where a shop posts its new key after its owner pressed Approve (M24-03).
 * `@Public()` because the shop has no session: the single-use state in the
 * address is what says which brand and connection asked. Neither the address
 * nor the body is logged.
 */
@Controller('api/connections/woocommerce/callback')
export class WooCommerceCallbackController {
  readonly #woocommerce: WooCommerceService;
  readonly #limiter: RateLimiter;

  constructor(
    @Inject(WooCommerceService) woocommerce: WooCommerceService,
    @Inject(RateLimiter) limiter: RateLimiter,
  ) {
    this.#woocommerce = woocommerce;
    this.#limiter = limiter;
  }

  /**
   * `z.unknown()` on purpose: the service spends the state first and answers
   * every bad state and bad body alike, which a validation error naming the
   * field would not.
   */
  @Post()
  @Public()
  @HttpCode(HttpStatus.OK)
  async receive(
    @Query('state', new ZodValidationPipe(z.unknown())) state: unknown,
    @Body(new ZodValidationPipe(z.unknown())) body: unknown,
    @Req() request: FastifyRequest,
  ): Promise<{ ok: true }> {
    if (!(await this.#limiter.consume(WOOCOMMERCE_CALLBACK_RULE, request.ip))) {
      throw new HttpException('Too many approvals from this address', HttpStatus.TOO_MANY_REQUESTS);
    }
    await this.#woocommerce.receive(state, body);
    return { ok: true };
  }
}
