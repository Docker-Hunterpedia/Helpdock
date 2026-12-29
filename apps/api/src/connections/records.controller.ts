import type { CustomerRecords } from '@helpdock/schemas';
import { Controller, ForbiddenException, Get, Inject, Param, Query } from '@nestjs/common';
import { ZodSerializerDto, ZodValidationPipe } from 'nestjs-zod';
import { type Permission, principalHasPermission } from '../auth/permissions.js';
import { requireStaffPrincipalId } from '../auth/principal.js';
import { Requires } from '../auth/route-declaration.js';
import { requireRequestContext } from '../context/request-context.js';
import { StepTransactions } from '../tenant/step-transactions.js';
import {
  ContactRecordsParamDto,
  CustomerRecordsDto,
  RecordsQueryDto,
  TicketRecordsParamDto,
} from './dto.js';
import { CustomerRecordsService, type RecordsReader } from './records.service.js';

/**
 * Looking a number up can open another customer's record, so it takes the
 * write permission as well; a Viewer reads the customer's own records only.
 */
const reader = (
  brandId: string,
  number: string | undefined,
  numberPermission: Permission,
): RecordsReader => {
  const { principal } = requireRequestContext();
  const userId = requireStaffPrincipalId(principal);
  if (
    number !== undefined &&
    (principal === null || !principalHasPermission(principal, brandId, numberPermission))
  ) {
    throw new ForbiddenException(`Missing permission ${numberPermission}`);
  }
  return { brandId, userId, number };
};

/**
 * M24-01: the customer records card. Which department a ticket's look-up
 * reaches is row-level security's and the connection's own list's; a contact's
 * reaches only connections open to every department.
 */
@Controller('api/brands/:brandId')
export class CustomerRecordsController {
  readonly #records: CustomerRecordsService;

  constructor(@Inject(CustomerRecordsService) records: CustomerRecordsService) {
    this.#records = records;
  }

  @Get('tickets/:ticketId/records')
  @Requires('ticket:read')
  @StepTransactions()
  @ZodSerializerDto(CustomerRecordsDto)
  forTicket(
    @Param(new ZodValidationPipe(TicketRecordsParamDto)) {
      brandId,
      ticketId,
    }: TicketRecordsParamDto,
    @Query(new ZodValidationPipe(RecordsQueryDto)) { number }: RecordsQueryDto,
  ): Promise<CustomerRecords> {
    return this.#records.forTicket(reader(brandId, number, 'ticket:write'), ticketId);
  }

  @Get('contacts/:contactId/records')
  @Requires('contact:read')
  @StepTransactions()
  @ZodSerializerDto(CustomerRecordsDto)
  forContact(
    @Param(new ZodValidationPipe(ContactRecordsParamDto))
    { brandId, contactId }: ContactRecordsParamDto,
    @Query(new ZodValidationPipe(RecordsQueryDto)) { number }: RecordsQueryDto,
  ): Promise<CustomerRecords> {
    return this.#records.forContact(reader(brandId, number, 'contact:write'), contactId);
  }
}
