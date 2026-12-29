import { type ConnectionShop, connectionShopSchema } from '@helpdock/schemas';
import { Controller, HttpCode, HttpStatus, Inject, Param, Post } from '@nestjs/common';
import { ZodValidationPipe } from 'nestjs-zod';
import { requireStaffPrincipalId } from '../auth/principal.js';
import { Requires } from '../auth/route-declaration.js';
import { requireRequestContext } from '../context/request-context.js';
import { StepTransactions } from '../tenant/step-transactions.js';
import { ConnectionParamDto } from './dto.js';
import { ShopService } from './shop.service.js';

/** M24-03, M24-04: the check of a shop before it is used, for the brand's Admin. */
@Controller('api/brands/:brandId/connections/:connectionId')
export class ShopController {
  readonly #shops: ShopService;

  constructor(@Inject(ShopService) shops: ShopService) {
    this.#shops = shops;
  }

  @Post('shop')
  @HttpCode(HttpStatus.OK)
  @Requires('brand:manage')
  @StepTransactions()
  async shop(
    @Param(new ZodValidationPipe(ConnectionParamDto)) { brandId, connectionId }: ConnectionParamDto,
  ): Promise<ConnectionShop> {
    const who = {
      brandId,
      principalType: 'staff' as const,
      principalId: requireStaffPrincipalId(requireRequestContext().principal),
    };
    // A union has no DTO class, so the response is parsed here.
    return connectionShopSchema.parse(await this.#shops.shop(who, connectionId));
  }
}
