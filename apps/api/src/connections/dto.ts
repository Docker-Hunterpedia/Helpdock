import {
  connectionBrandParamSchema,
  connectionCreateRequestSchema,
  connectionListSchema,
  connectionParamSchema,
  connectionSchema,
  connectionTestRequestSchema,
  connectionTestResultSchema,
  connectionUpdateRequestSchema,
  connectionWithSecretSchema,
  contactRecordsParamSchema,
  customerRecordsSchema,
  recordsQuerySchema,
  ticketRecordsParamSchema,
} from '@helpdock/schemas';
import { createZodDto } from 'nestjs-zod';

/** The connected-system schemas as Nest DTOs, for the reason `routes/dto.ts` gives. */

export class ConnectionDto extends createZodDto(connectionSchema) {}
export class ConnectionWithSecretDto extends createZodDto(connectionWithSecretSchema) {}
export class ConnectionListDto extends createZodDto(connectionListSchema) {}
export class ConnectionCreateRequestDto extends createZodDto(connectionCreateRequestSchema) {}
export class ConnectionUpdateRequestDto extends createZodDto(connectionUpdateRequestSchema) {}
export class ConnectionTestRequestDto extends createZodDto(connectionTestRequestSchema) {}
export class ConnectionTestResultDto extends createZodDto(connectionTestResultSchema) {}
export class ConnectionBrandParamDto extends createZodDto(connectionBrandParamSchema) {}
export class ConnectionParamDto extends createZodDto(connectionParamSchema) {}
export class TicketRecordsParamDto extends createZodDto(ticketRecordsParamSchema) {}
export class ContactRecordsParamDto extends createZodDto(contactRecordsParamSchema) {}
export class RecordsQueryDto extends createZodDto(recordsQuerySchema) {}
export class CustomerRecordsDto extends createZodDto(customerRecordsSchema) {}
