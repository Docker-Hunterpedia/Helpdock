import {
  connectionApprovalLinkSchema,
  connectionApprovalStateSchema,
  connectionBrandParamSchema,
  connectionCreatedSchema,
  connectionListSchema,
  connectionParamSchema,
  connectionSchema,
  connectionTestRequestSchema,
  connectionTestResultSchema,
  connectionUpdateRequestSchema,
  contactRecordsParamSchema,
  customerRecordsSchema,
  recordsQuerySchema,
  sallaAddressSchema,
  sallaStateSchema,
  ticketRecordsParamSchema,
} from '@helpdock/schemas';
import { createZodDto } from 'nestjs-zod';

/** The connected-system schemas as Nest DTOs, for the reason `routes/dto.ts` gives. */

export class ConnectionDto extends createZodDto(connectionSchema) {}
export class ConnectionCreatedDto extends createZodDto(connectionCreatedSchema) {}
export class ConnectionApprovalLinkDto extends createZodDto(connectionApprovalLinkSchema) {}
export class ConnectionApprovalStateDto extends createZodDto(connectionApprovalStateSchema) {}
export class ConnectionListDto extends createZodDto(connectionListSchema) {}
export class ConnectionUpdateRequestDto extends createZodDto(connectionUpdateRequestSchema) {}
export class ConnectionTestRequestDto extends createZodDto(connectionTestRequestSchema) {}
export class ConnectionTestResultDto extends createZodDto(connectionTestResultSchema) {}
export class ConnectionBrandParamDto extends createZodDto(connectionBrandParamSchema) {}
export class ConnectionParamDto extends createZodDto(connectionParamSchema) {}
export class TicketRecordsParamDto extends createZodDto(ticketRecordsParamSchema) {}
export class ContactRecordsParamDto extends createZodDto(contactRecordsParamSchema) {}
export class RecordsQueryDto extends createZodDto(recordsQuerySchema) {}
export class CustomerRecordsDto extends createZodDto(customerRecordsSchema) {}

export class SallaAddressDto extends createZodDto(sallaAddressSchema) {}
export class SallaStateDto extends createZodDto(sallaStateSchema) {}
