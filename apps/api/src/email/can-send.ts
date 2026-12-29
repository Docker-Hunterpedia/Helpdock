import type { Keyring } from '@helpdock/config';
import type { DbTransaction } from '@helpdock/db';
import type { EmailRepository } from './email.repository.js';
import { resolveSender } from './outgoing-settings.js';
import { brandSmtpServer, type InstallSmtp } from './transport.js';

export interface SenderDeps {
  readonly repository: Pick<EmailRepository, 'settings'>;
  readonly keyring: Keyring;
  readonly installSmtp: InstallSmtp;
}

/**
 * The server and address an email that belongs to no department goes out
 * through: the brand's own, else the install's. Undefined when there is none,
 * which is when nothing that needs an email is offered.
 */
export const brandSender = async (
  tx: DbTransaction,
  brandId: string,
  { repository, keyring, installSmtp }: SenderDeps,
) => {
  const settings = await repository.settings(tx, brandId);
  const install = await installSmtp.read();
  const server = brandSmtpServer(settings, keyring) ?? install?.server;
  const sender = resolveSender(settings, { departmentId: '' }, install?.from);
  return server === undefined || sender === undefined ? undefined : { server, sender };
};
