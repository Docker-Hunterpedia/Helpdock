import type { ConnectionApprovalLink, ConnectionApprovalState } from '@helpdock/schemas';
import { Controller, Get, HttpCode, HttpStatus, Inject, Param, Post } from '@nestjs/common';
import { ZodSerializerDto, ZodValidationPipe } from 'nestjs-zod';
import { Requires } from '../auth/route-declaration.js';
import { brandActor } from '../context/brand-actor.js';
import {
  ConnectionApprovalLinkDto,
  ConnectionApprovalStateDto,
  ConnectionParamDto,
} from './dto.js';
import { WooCommerceService } from './woocommerce.service.js';

/** M24-03: connecting a WooCommerce shop, for the brand's Admin (`brand:manage`). */
@Controller('api/brands/:brandId/connections/:connectionId')
export class WooCommerceController {
  readonly #woocommerce: WooCommerceService;

  constructor(@Inject(WooCommerceService) woocommerce: WooCommerceService) {
    this.#woocommerce = woocommerce;
  }

  @Post('approval')
  @HttpCode(HttpStatus.OK)
  @Requires('brand:manage')
  @ZodSerializerDto(ConnectionApprovalLinkDto)
  approve(
    @Param(new ZodValidationPipe(ConnectionParamDto)) { connectionId }: ConnectionParamDto,
  ): Promise<ConnectionApprovalLink> {
    return this.#woocommerce.approve(brandActor(), connectionId);
  }

  @Get('approval')
  @Requires('brand:manage')
  @ZodSerializerDto(ConnectionApprovalStateDto)
  approvalState(
    @Param(new ZodValidationPipe(ConnectionParamDto)) { connectionId }: ConnectionParamDto,
  ): Promise<ConnectionApprovalState> {
    return this.#woocommerce.approvalState(brandActor(), connectionId);
  }
}
