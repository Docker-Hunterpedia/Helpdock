import { classifySmtpError, type EmailMessage } from '@helpdock/channels';
import type { SmtpErrorCode } from '@helpdock/schemas';
import type { SmtpTransport } from './transport.js';

/**
 * Sending for the two emails a member of the public asks for by typing an
 * address: the chat's code and the portal's sign-in link.
 *
 * Nodemailer's error names the recipient (`message`, `response`, `rejected`,
 * `rejectedErrors`), and a job's error is logged and kept as BullMQ's
 * `failedReason`. So a failure leaves here as the classified reason alone, with
 * no `cause` to carry the original along.
 */
export class SystemMailError extends Error {
  constructor(readonly reason: SmtpErrorCode) {
    super(`The mail server did not take the message (${reason}).`);
    this.name = 'SystemMailError';
  }
}

/** Sends one message and closes the transport. */
export const sendSystemMail = async (
  transport: SmtpTransport,
  message: EmailMessage,
): Promise<void> => {
  try {
    await transport.send(message);
  } catch (error) {
    throw new SystemMailError(classifySmtpError(error));
  } finally {
    transport.close();
  }
};
