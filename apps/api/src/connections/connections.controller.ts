import type {
  Connection,
  ConnectionList,
  ConnectionTestResult,
  ConnectionWithSecret,
} from '@helpdock/schemas';
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Patch,
  Post,
} from '@nestjs/common';
import { ZodSerializerDto, ZodValidationPipe } from 'nestjs-zod';
import { requireStaffPrincipalId } from '../auth/principal.js';
import { Requires } from '../auth/route-declaration.js';
import { brandActor } from '../context/brand-actor.js';
import { requireRequestContext } from '../context/request-context.js';
import { StepTransactions } from '../tenant/step-transactions.js';
import { ConnectionsService } from './connections.service.js';
import {
  ConnectionBrandParamDto,
  ConnectionCreateRequestDto,
  ConnectionDto,
  ConnectionListDto,
  ConnectionParamDto,
  ConnectionTestRequestDto,
  ConnectionTestResultDto,
  ConnectionUpdateRequestDto,
  ConnectionWithSecretDto,
} from './dto.js';

/** M24-01: Settings › Connected systems, for the brand's Admin (`brand:manage`). */
@Controller('api/brands/:brandId/connections')
export class ConnectionsController {
  readonly #connections: ConnectionsService;

  constructor(@Inject(ConnectionsService) connections: ConnectionsService) {
    this.#connections = connections;
  }

  @Get()
  @Requires('brand:manage')
  @ZodSerializerDto(ConnectionListDto)
  list(
    @Param(new ZodValidationPipe(ConnectionBrandParamDto)) _params: ConnectionBrandParamDto,
  ): Promise<ConnectionList> {
    return this.#connections.list(brandActor());
  }

  /** The one response that carries a signing secret. */
  @Post()
  @Requires('brand:manage')
  @ZodSerializerDto(ConnectionWithSecretDto)
  create(
    @Param(new ZodValidationPipe(ConnectionBrandParamDto)) _params: ConnectionBrandParamDto,
    @Body(new ZodValidationPipe(ConnectionCreateRequestDto)) body: ConnectionCreateRequestDto,
  ): Promise<ConnectionWithSecret> {
    return this.#connections.create(brandActor(), body);
  }

  @Get(':connectionId')
  @Requires('brand:manage')
  @ZodSerializerDto(ConnectionDto)
  find(
    @Param(new ZodValidationPipe(ConnectionParamDto)) { connectionId }: ConnectionParamDto,
  ): Promise<Connection> {
    return this.#connections.find(brandActor(), connectionId);
  }

  @Patch(':connectionId')
  @Requires('brand:manage')
  @ZodSerializerDto(ConnectionDto)
  update(
    @Param(new ZodValidationPipe(ConnectionParamDto)) { connectionId }: ConnectionParamDto,
    @Body(new ZodValidationPipe(ConnectionUpdateRequestDto)) body: ConnectionUpdateRequestDto,
  ): Promise<Connection> {
    return this.#connections.update(brandActor(), connectionId, body);
  }

  @Delete(':connectionId')
  @Requires('brand:manage')
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(
    @Param(new ZodValidationPipe(ConnectionParamDto)) { connectionId }: ConnectionParamDto,
  ): Promise<void> {
    await this.#connections.remove(brandActor(), connectionId);
  }

  @Post(':connectionId/test')
  @HttpCode(HttpStatus.OK)
  @Requires('brand:manage')
  @StepTransactions()
  @ZodSerializerDto(ConnectionTestResultDto)
  test(
    @Param(new ZodValidationPipe(ConnectionParamDto)) { brandId, connectionId }: ConnectionParamDto,
    @Body(new ZodValidationPipe(ConnectionTestRequestDto)) body: ConnectionTestRequestDto,
  ): Promise<ConnectionTestResult> {
    const who = {
      brandId,
      principalType: 'staff' as const,
      principalId: requireStaffPrincipalId(requireRequestContext().principal),
    };
    return this.#connections.test(who, connectionId, body.email);
  }
}
