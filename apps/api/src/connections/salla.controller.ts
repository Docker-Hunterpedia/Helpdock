import type { SallaAddress, SallaState } from '@helpdock/schemas';
import { Controller, Get, HttpCode, HttpStatus, Inject, Param, Post } from '@nestjs/common';
import { ZodSerializerDto, ZodValidationPipe } from 'nestjs-zod';
import { Requires } from '../auth/route-declaration.js';
import { brandActor } from '../context/brand-actor.js';
import {
  ConnectionBrandParamDto,
  ConnectionParamDto,
  SallaAddressDto,
  SallaStateDto,
} from './dto.js';
import { SallaService } from './salla.service.js';

/** M24-06: connecting a Salla store, for the brand's Admin (`brand:manage`). */
@Controller('api/brands/:brandId/connections')
export class SallaController {
  readonly #salla: SallaService;

  constructor(@Inject(SallaService) salla: SallaService) {
    this.#salla = salla;
  }

  @Post('salla-address')
  @HttpCode(HttpStatus.OK)
  @Requires('brand:manage')
  @ZodSerializerDto(SallaAddressDto)
  address(
    @Param(new ZodValidationPipe(ConnectionBrandParamDto)) _params: ConnectionBrandParamDto,
  ): SallaAddress {
    return this.#salla.address();
  }

  @Get(':connectionId/salla')
  @Requires('brand:manage')
  @ZodSerializerDto(SallaStateDto)
  state(
    @Param(new ZodValidationPipe(ConnectionParamDto)) { connectionId }: ConnectionParamDto,
  ): Promise<SallaState> {
    return this.#salla.state(brandActor(), connectionId);
  }
}
