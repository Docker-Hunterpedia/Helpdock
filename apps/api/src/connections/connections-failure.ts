import type { ConnectionsRefusal } from '@helpdock/schemas';
import { HttpException, HttpStatus } from '@nestjs/common';

/**
 * A change to a connected system refused by a rule rather than a permission
 * (M24-01). The admin screen picks its sentence from `reason`; the messages are
 * for the log and for `curl`.
 */

const MESSAGE_BY_REASON: Readonly<Record<ConnectionsRefusal, string>> = {
  'connection-limit': 'A brand can connect at most 5 systems',
  'connection-https-required': 'Use https://; Helpdock never looks records up over plain HTTP',
  'connection-destination-blocked':
    'That address is private, loopback or link-local; Helpdock only reaches public addresses',
  'connection-secret-required': 'A new address needs the secret again',
  'connection-department-unknown': 'One of those departments is not in this brand',
  'connection-contact-anonymised': 'This contact was anonymised; records cannot be looked up',
  'connection-changed': 'The connection changed since it was shown; check the shop again',
  'connection-reconnect': 'Connect the shop again to change its address or key',
  'connection-approval-unavailable':
    'Approval needs Helpdock on https; paste a read-only key instead',
};

export class ConnectionsFailure extends HttpException {
  readonly reason: ConnectionsRefusal;
  readonly address: string | undefined;

  constructor(reason: ConnectionsRefusal, address?: string) {
    super(MESSAGE_BY_REASON[reason], HttpStatus.BAD_REQUEST);
    this.name = 'ConnectionsFailure';
    this.reason = reason;
    this.address = address;
  }
}
