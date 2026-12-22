import type { Db } from '@helpdock/db';
import { AssignmentRepository } from '../assignment/assignment.repository.js';
import { StorageAttachmentSink } from '../channels/inbound/attachment-sink.js';
import { CsatRepository } from '../csat/csat.repository.js';
import { MediaRepository } from '../media/media.repository.js';
import type { ObjectStorage } from '../media/storage.js';
import { ParticipantsRepository } from '../participants/participants.repository.js';
import { TicketParticipantsService } from '../participants/ticket-participants.service.js';
import { SlaRepository } from '../sla/sla.repository.js';
import { SlaService } from '../sla/sla.service.js';
import { SlaLifecycleHooks } from '../sla/sla-hooks.js';
import { TicketLifecycleRepository } from '../tickets/lifecycle/lifecycle.repository.js';
import { TicketLifecycleService } from '../tickets/lifecycle/lifecycle.service.js';
import { TicketRepository } from '../tickets/tickets.repository.js';
import { WebFormRepository } from '../web-form/web-form.repository.js';
import { WebFormTicketWriter } from '../web-form/web-form-ticket.writer.js';
import { DbTicketWriter } from './db-ticket-writer.js';

/**
 * The portal's writer, built from plain constructors as the inbound email
 * pipeline is (`channels/inbound/factory.ts`): the lifecycle carries M3-02's
 * `SlaLifecycleHooks`, which extend M1-12's survey hooks, the ones the api
 * registers, so a portal reply and a portal close start, resume and stop the
 * clocks and the survey exactly as an emailed one does.
 */
export const createTicketWriter = (options: {
  readonly db: Db;
  readonly storage: ObjectStorage;
  readonly log: { warn(fields: Record<string, unknown>, message: string): void };
}): DbTicketWriter => {
  const lifecycleReads = new TicketLifecycleRepository();
  const tickets = new TicketRepository();
  const media = new MediaRepository();
  const lifecycle = new TicketLifecycleService(
    lifecycleReads,
    tickets,
    new SlaLifecycleHooks(lifecycleReads, new SlaService(new SlaRepository())),
  );
  return new DbTicketWriter({
    db: options.db,
    tickets,
    lifecycle,
    lifecycleReads,
    participants: new TicketParticipantsService(new ParticipantsRepository()),
    filing: new WebFormTicketWriter({
      tickets,
      lifecycle,
      assignment: new AssignmentRepository(),
    }),
    forms: new WebFormRepository(),
    csat: new CsatRepository(),
    sink: () => new StorageAttachmentSink(options.storage, media),
    removeObject: (key) => options.storage.remove(key),
    log: options.log,
  });
};
