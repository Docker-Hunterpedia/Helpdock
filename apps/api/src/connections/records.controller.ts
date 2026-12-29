import type { CustomerRecords } from '@helpdock/schemas';
import { Controller, Get, Inject, Param, Query } from '@nestjs/common';
import { ZodSerializerDto, ZodValidationPipe } from 'nestjs-zod';
import { Requires } from '../auth/route-declaration.js';
import { StepTransactions } from '../tenant/step-transactions.js';
import {
  ContactRecordsParamDto,
  CustomerRecordsDto,
  RecordsQueryDto,
  TicketRecordsParamDto,
} from './dto.js';
import { CustomerRecordsService } from './records.service.js';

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
    return this.#records.forTicket(brandId, ticketId, number);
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
    return this.#records.forContact(brandId, contactId, number);
  }
}
