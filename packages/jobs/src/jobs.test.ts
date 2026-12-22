import { UnrecoverableError } from 'bullmq';
import { describe, expect, it } from 'vitest';
import {
  assignmentOfflineUnassignJob,
  authEmailJob,
  authEmailJobId,
  brandPurgeJob,
  brandPurgeJobId,
  brandPurgeScheduleJob,
  DOMAIN_VERIFY_CRON,
  domainVerifyJob,
  domainVerifyJobId,
  domainVerifyScheduleJob,
  emailPollJob,
  emailPollSchedulerId,
  emailSendJob,
  helpCenterMediaProcessJob,
  helpCenterPublishDueJob,
  helpCenterPublishDueJobId,
  helpCenterPublishDueSweepJob,
  helpCenterSearchReindexJob,
  helpCenterSearchReindexJobId,
  helpCenterSearchReindexSweepJob,
  idempotencyKeyFor,
  isLastAttempt,
  JOB_DEFINITIONS,
  knowledgeConfigureJob,
  knowledgeEmbedJob,
  knowledgeReembedJob,
  knowledgeSyncJob,
  knowledgeSyncSchedulerId,
  META_HEALTH_CRON,
  META_HEALTH_SCHEDULE_CRON,
  META_MEDIA_FETCH_ATTEMPTS,
  META_SEND_JOB_ATTEMPTS,
  type MetaSendPayload,
  maintenanceRetentionJob,
  maintenanceRetentionScheduleJob,
  mediaProcessJob,
  metaHealthJob,
  metaHealthReceiptKey,
  metaHealthScheduleJob,
  metaHealthSchedulerId,
  metaMediaFetchJob,
  metaProfileFetchJob,
  metaSendJob,
  metaSendPayloadSchema,
  NOTIFY_DIGEST_CRON,
  notifyDigestTickJob,
  notifyDigestTickJobId,
  notifyEmailBatchJob,
  notifyEmailBatchJobId,
  notifyEmailRebuildJob,
  notifyEmailScheduleJob,
  notifyEmailScheduleJobId,
  notifyEmailTestJob,
  notifyPushJob,
  OUTBOX_RELAY_INTERVAL_MS,
  outboxEventJob,
  outboxRelayJob,
  parseJobPayload,
  parseJobPayloadOrFail,
  RULES_TIME_BASED_CRON,
  retentionJobId,
  rulesEvaluateJob,
  rulesEvaluateJobId,
  rulesTimeBasedJob,
  rulesTimeBasedJobId,
  rulesTimeBasedScheduleJob,
  slaRebuildJob,
  slaTimerJob,
  slaTimerJobId,
  snoozeRebuildJob,
  statsRollupJob,
  statsRollupJobId,
  statsRollupScheduleJob,
  telegramPollJob,
  telegramPollSchedulerId,
  telegramSendJob,
  ticketUnsnoozeJob,
  ticketUnsnoozeJobId,
  webhookDeliverJob,
} from './jobs.js';
import { QUEUE_NAME_LIST } from './queues.js';
import { PayloadValidationError } from './validation.js';

const outboxId = '01924f00-0000-7000-8000-000000000001';
const brandId = '01924f00-0000-7000-8000-0000000000aa';

const validEvent = {
  outboxId,
  brandId,
  event: 'settings.changed',
  payload: { key: 'smtp.host' },
};

const BRAND_FOR_SNOOZE = '01937f5e-7e53-7000-8000-0000000000b1';
const TICKET_FOR_SNOOZE = '01937f5e-7e53-7000-8000-0000000000a1';

describe('snooze timers (M14-02)', () => {
  const payload = { brandId: BRAND_FOR_SNOOZE, ticketId: TICKET_FOR_SNOOZE, version: 3 };

  it('keys a wake timer by ticket and version, so a newer snooze is a different job', () => {
    expect(ticketUnsnoozeJobId(payload)).toBe(`snooze.${TICKET_FOR_SNOOZE}.3`);
    expect(ticketUnsnoozeJobId({ ...payload, version: 4 })).not.toBe(ticketUnsnoozeJobId(payload));
    // BullMQ refuses a custom id with a colon in it.
    expect(ticketUnsnoozeJobId(payload)).not.toContain(':');
  });

  it('validates a wake payload and refuses a missing or negative version', () => {
    expect(parseJobPayload(ticketUnsnoozeJob, payload)).toEqual(payload);
    expect(() => parseJobPayload(ticketUnsnoozeJob, { ...payload, version: -1 })).toThrow(
      PayloadValidationError,
    );
    expect(() =>
      parseJobPayload(ticketUnsnoozeJob, { brandId: payload.brandId, ticketId: payload.ticketId }),
    ).toThrow(PayloadValidationError);
  });

  it('runs on the sla queue, and its rebuild ticks hourly like sla.rebuild', () => {
    expect(ticketUnsnoozeJob.queue).toBe('sla');
    expect(snoozeRebuildJob.queue).toBe('sla');
    expect(snoozeRebuildJob.schedule).toEqual({ everyMs: 3_600_000 });
    expect(parseJobPayload(snoozeRebuildJob, {})).toEqual({});
    expect(JOB_DEFINITIONS).toHaveProperty(['ticket.unsnooze']);
    expect(JOB_DEFINITIONS).toHaveProperty(['snooze.rebuild']);
  });
});

describe('the job registry', () => {
  it('keys every definition by its own name', () => {
    for (const [name, definition] of Object.entries(JOB_DEFINITIONS)) {
      expect(definition.name).toBe(name);
    }
  });

  it('runs every job on a queue from ARCHITECTURE §13', () => {
    for (const definition of Object.values(JOB_DEFINITIONS)) {
      expect(QUEUE_NAME_LIST).toContain(definition.queue);
    }
  });

  it('freezes a definition, so nothing can retune a job at runtime', () => {
    expect(Object.isFrozen(outboxEventJob)).toBe(true);
  });

  it('gives the relay the poll cadence ARCHITECTURE §13 fixes', () => {
    expect(outboxRelayJob.schedule).toEqual({ everyMs: OUTBOX_RELAY_INTERVAL_MS });
  });

  it('reconciles the embedding space every minute, and leaves the re-embed to that tick', () => {
    expect(knowledgeConfigureJob.schedule).toEqual({ everyMs: 60_000 });
    expect(knowledgeReembedJob.schedule).toBeUndefined();
    expect(knowledgeReembedJob.queue).toBe('knowledge');
  });

  it('runs a source sync on the knowledge queue and names its schedule by source', () => {
    expect(knowledgeSyncJob.queue).toBe('knowledge');
    expect(knowledgeEmbedJob.queue).toBe('knowledge');
    expect(knowledgeSyncSchedulerId('s1')).toBe('knowledge.sync.schedule.s1');
    expect(
      knowledgeSyncJob.schema.safeParse({
        brandId: '0199b0a4-0000-7000-8000-000000000001',
        sourceId: '0199b0a4-0000-7000-8000-000000000002',
        trigger: 'whenever',
      }).success,
    ).toBe(false);
  });

  it('ticks retention nightly, and leaves the per-brand job to that tick', () => {
    expect(maintenanceRetentionScheduleJob.schedule).toEqual({ cron: '0 3 * * *' });
    expect(maintenanceRetentionJob.schedule).toBeUndefined();
  });
});

describe('outbox.event payloads', () => {
  it('accepts a published row', () => {
    expect(parseJobPayload(outboxEventJob, validEvent)).toEqual(validEvent);
  });

  it('refuses an event name that is not dotted lower case', () => {
    expect(() =>
      parseJobPayload(outboxEventJob, { ...validEvent, event: 'SettingsChanged' }),
    ).toThrow(PayloadValidationError);
  });

  it('refuses ids that are not uuids', () => {
    expect(() => parseJobPayload(outboxEventJob, { ...validEvent, brandId: 'brand-a' })).toThrow(
      PayloadValidationError,
    );
  });

  it('names the job and the field in the failure, which is what reaches the DLQ', () => {
    try {
      parseJobPayload(outboxEventJob, { ...validEvent, outboxId: 'not-a-uuid' });
    } catch (error) {
      expect((error as Error).message).toContain('payload for job outbox.event');
      expect((error as PayloadValidationError).issues[0]?.path).toBe('outboxId');
    }
  });
});

describe('parseJobPayloadOrFail', () => {
  it('returns a payload that fits', () => {
    expect(parseJobPayloadOrFail(outboxEventJob, validEvent)).toEqual(validEvent);
  });

  it('fails a wrong payload for good, since a retry would fail the same way', () => {
    expect(() => parseJobPayloadOrFail(outboxEventJob, { ...validEvent, brandId: 'nope' })).toThrow(
      UnrecoverableError,
    );
    expect(() => parseJobPayloadOrFail(outboxEventJob, { ...validEvent, brandId: 'nope' })).toThrow(
      'payload for job outbox.event',
    );
  });
});

describe('isLastAttempt', () => {
  const job = (attemptsMade: number, attempts = 5) => ({ attemptsMade, opts: { attempts } });

  it('counts the attempts before this one', () => {
    expect(isLastAttempt(emailSendJob, job(3), new Error('x'))).toBe(false);
    expect(isLastAttempt(emailSendJob, job(4), new Error('x'))).toBe(true);
  });

  it('treats an unrecoverable error as the last attempt, whatever the count', () => {
    expect(isLastAttempt(emailSendJob, job(0), new UnrecoverableError('bad payload'))).toBe(true);
  });

  it("falls back to the job definition's attempts", () => {
    expect(isLastAttempt(emailSendJob, { attemptsMade: 4, opts: {} }, new Error('x'))).toBe(true);
  });
});

describe('maintenance.retention payloads', () => {
  it('names a brand and the night it runs for', () => {
    expect(parseJobPayload(maintenanceRetentionJob, { brandId, runDate: '2026-09-24' })).toEqual({
      brandId,
      runDate: '2026-09-24',
    });
  });

  it('refuses a run date that is not a calendar date', () => {
    expect(() =>
      parseJobPayload(maintenanceRetentionJob, { brandId, runDate: '2026-09-24T03:00:00Z' }),
    ).toThrow(PayloadValidationError);
  });

  it('gives one brand one job id per night, so a double tick adds nothing', () => {
    const tonight = retentionJobId({ brandId, runDate: '2026-09-24' });

    expect(tonight).toBe(retentionJobId({ brandId, runDate: '2026-09-24' }));
    expect(tonight).not.toBe(retentionJobId({ brandId, runDate: '2026-09-25' }));
  });
});

describe('idempotencyKeyFor', () => {
  it('uses the natural key when the definition has one', () => {
    expect(idempotencyKeyFor(outboxEventJob, validEvent, 'some-other-job-id')).toBe(
      `outbox.event:${outboxId}`,
    );
  });

  it('is stable across deliveries of the same outbox row', () => {
    expect(idempotencyKeyFor(outboxEventJob, validEvent, 'first')).toBe(
      idempotencyKeyFor(outboxEventJob, validEvent, 'second'),
    );
  });

  it('falls back to the job name and id when the definition has no natural key', () => {
    expect(
      idempotencyKeyFor(maintenanceRetentionJob, { brandId, runDate: '2026-09-24' }, 'job-42'),
    ).toBe('maintenance.retention:job-42');
  });

  it('keys media.process by the attachment, so a requeued upload is processed once', () => {
    const attachmentId = '01924f00-0000-7000-8000-0000000000bb';

    expect(idempotencyKeyFor(mediaProcessJob, { brandId, attachmentId }, 'first')).toBe(
      `media.process:${attachmentId}`,
    );
    expect(idempotencyKeyFor(mediaProcessJob, { brandId, attachmentId }, 'first')).toBe(
      idempotencyKeyFor(mediaProcessJob, { brandId, attachmentId }, 'second'),
    );
  });

  it('gives a recovered attachment a receipt of its own, so the run that skipped it does not block it', () => {
    const attachmentId = '01924f00-0000-7000-8000-0000000000bb';

    expect(
      idempotencyKeyFor(mediaProcessJob, { brandId, attachmentId, recovered: true }, 'any'),
    ).toBe(`media.process:${attachmentId}:recovered`);
  });
});

describe('email.send', () => {
  const deliveryId = '01924f00-0000-7000-8000-0000000000cc';

  it('keys every delivery of a send by its row, so the same job twice sends once', () => {
    expect(idempotencyKeyFor(emailSendJob, { brandId, deliveryId }, 'first')).toBe(
      `email.send:${deliveryId}`,
    );
    expect(idempotencyKeyFor(emailSendJob, { brandId, deliveryId }, 'second')).toBe(
      `email.send:${deliveryId}`,
    );
  });

  it('runs on the outbound queue and keeps what fails for the dead-letter view', () => {
    expect(emailSendJob.queue).toBe('outbound');
    expect(emailSendJob.options.attempts).toBe(5);
    expect(emailSendJob.options.removeOnFail).toBe(false);
  });

  it('refuses a payload with no delivery', () => {
    expect(() => parseJobPayload(emailSendJob, { brandId })).toThrow(PayloadValidationError);
  });
});

describe('webhook.deliver', () => {
  const deliveryId = '01924f00-0000-7000-8000-0000000000dd';

  it('keys every attempt of a delivery by its row, so a redelivered job sends once', () => {
    expect(idempotencyKeyFor(webhookDeliverJob, { brandId, deliveryId }, 'a')).toBe(
      `webhook.deliver:${deliveryId}`,
    );
  });

  it('runs on the webhooks queue with eight attempts and exponential backoff', () => {
    expect(webhookDeliverJob.queue).toBe('webhooks');
    // docs/guides/webhooks.md promises eight attempts, the last about an hour after the event.
    expect(webhookDeliverJob.options.attempts).toBe(8);
    expect(webhookDeliverJob.options.backoff).toEqual({ type: 'exponential', delay: 30_000 });
  });

  it('refuses a payload with no delivery', () => {
    expect(() => parseJobPayload(webhookDeliverJob, { brandId })).toThrow(PayloadValidationError);
  });
});

describe('media.process payloads', () => {
  it('accepts the brand and the attachment', () => {
    const payload = { brandId, attachmentId: '01924f00-0000-7000-8000-0000000000bb' };

    expect(parseJobPayload(mediaProcessJob, payload)).toEqual(payload);
  });

  it('refuses a payload with no attachment to process', () => {
    expect(() => parseJobPayload(mediaProcessJob, { brandId })).toThrow(PayloadValidationError);
  });

  it('runs on the media queue of ARCHITECTURE §13', () => {
    expect(mediaProcessJob.queue).toBe('media');
  });
});

describe('email.poll (M2-02)', () => {
  const payload = { brandId, mailboxId: '01924f00-0000-7000-8000-0000000000e1' };

  it('accepts one mailbox of one brand and refuses one without a mailbox', () => {
    expect(parseJobPayload(emailPollJob, payload)).toEqual(payload);
    expect(() => parseJobPayload(emailPollJob, { brandId })).toThrow(PayloadValidationError);
  });

  it('runs once per tick on the inbound queue, with a scheduler id per mailbox', () => {
    expect(emailPollJob.queue).toBe('inbound');
    expect(emailPollJob.options.attempts).toBe(1);
    expect(emailPollSchedulerId(payload.mailboxId)).toBe(`email.poll.${payload.mailboxId}`);
    expect(emailPollSchedulerId(payload.mailboxId)).not.toContain(':');
  });
});

describe('assignment.offline_unassign', () => {
  const payload = {
    brandId,
    userId: '01924f00-0000-7000-8000-0000000000a1',
    departmentId: '01924f00-0000-7000-8000-0000000000d1',
    since: '2026-09-24T10:00:00.000Z',
  };

  it('accepts one departure from one department', () => {
    expect(parseJobPayload(assignmentOfflineUnassignJob, payload)).toEqual(payload);
  });

  it('refuses a departure with no time, since the timer counts from it', () => {
    expect(() =>
      parseJobPayload(assignmentOfflineUnassignJob, { ...payload, since: 'yesterday' }),
    ).toThrow(PayloadValidationError);
  });

  it('keys each departure separately, so coming back and leaving again starts a new timer', () => {
    const later = { ...payload, since: '2026-09-24T10:30:00.000Z' };

    expect(idempotencyKeyFor(assignmentOfflineUnassignJob, payload, 'first')).toBe(
      idempotencyKeyFor(assignmentOfflineUnassignJob, payload, 'second'),
    );
    expect(idempotencyKeyFor(assignmentOfflineUnassignJob, payload, 'first')).not.toBe(
      idempotencyKeyFor(assignmentOfflineUnassignJob, later, 'first'),
    );
  });

  it('keys a run deferred to the next opening apart from the run that deferred it', () => {
    const deferred = { ...payload, deferredTo: '2026-09-27T06:00:00.000Z' };

    expect(idempotencyKeyFor(assignmentOfflineUnassignJob, deferred, 'first')).not.toBe(
      idempotencyKeyFor(assignmentOfflineUnassignJob, payload, 'first'),
    );
  });

  it('runs on a queue of its own', () => {
    expect(assignmentOfflineUnassignJob.queue).toBe('assignment');
  });
});

describe('sla.timer', () => {
  const payload = {
    brandId,
    ticketId: '01924f00-0000-7000-8000-0000000000b1',
    clock: 'resolution',
    stepPercent: 75,
  } as const;

  it('keys one timer per ticket, clock and step, without a colon BullMQ would refuse', () => {
    expect(slaTimerJobId(payload)).toBe('sla.01924f00-0000-7000-8000-0000000000b1.resolution.75');
    expect(slaTimerJobId(payload)).not.toContain(':');
  });

  it('refuses a clock that does not exist', () => {
    expect(() => parseJobPayload(slaTimerJob, { ...payload, clock: 'lunch' })).toThrow(
      PayloadValidationError,
    );
  });

  it('runs beside its rebuild on the sla queue, which re-ticks hourly', () => {
    expect(slaTimerJob.queue).toBe('sla');
    expect(slaRebuildJob.queue).toBe('sla');
    expect(slaRebuildJob.schedule).toEqual({ everyMs: 3_600_000 });
    expect(parseJobPayload(slaRebuildJob, {})).toEqual({});
  });
});

describe('the rules jobs (M3-03, M3-04)', () => {
  const evaluation = {
    brandId,
    ticketId: outboxId,
    triggers: ['ticket_updated', 'assigned'],
    sourceOutboxId: outboxId,
    chain: [brandId],
  };

  it('keys an evaluation by the outbox row it came from, in the job id and the receipt', () => {
    const payload = parseJobPayload(rulesEvaluateJob, evaluation);

    expect(rulesEvaluateJobId(payload)).toBe(`rules.evaluate.${outboxId}`);
    expect(idempotencyKeyFor(rulesEvaluateJob, payload, 'job-1')).toBe(
      `rules.evaluate:${outboxId}`,
    );
  });

  it('refuses a chain longer than the depth guard allows, and a trigger that is not a word', () => {
    expect(() =>
      parseJobPayload(rulesEvaluateJob, {
        ...evaluation,
        chain: [brandId, brandId, brandId, brandId],
      }),
    ).toThrow(PayloadValidationError);
    expect(() =>
      parseJobPayload(rulesEvaluateJob, { ...evaluation, triggers: ['Ticket Created'] }),
    ).toThrow(PayloadValidationError);
  });

  it('ticks time-based rules every five minutes, one job per brand per tick', () => {
    expect(rulesTimeBasedScheduleJob.schedule).toEqual({ cron: RULES_TIME_BASED_CRON });
    expect(RULES_TIME_BASED_CRON).toBe('*/5 * * * *');

    const payload = parseJobPayload(rulesTimeBasedJob, {
      brandId,
      tick: '2026-09-27T12:05:00.000Z',
    });
    expect(rulesTimeBasedJobId(payload)).toBe(
      `rules.time_based.${brandId}.${Date.parse('2026-09-27T12:05:00.000Z')}`,
    );
    expect(rulesTimeBasedJobId(payload)).not.toContain(':');
  });
});

describe('the notify jobs (M3-07, M14-10)', () => {
  const notificationId = '01924f00-0000-7000-8000-0000000000b1';
  const subscriptionId = '01924f00-0000-7000-8000-0000000000c1';

  it('sends one email per batch however often the job runs (M14-10)', () => {
    const batchId = '01924f00-0000-7000-8000-0000000000d1';
    const payload = parseJobPayload(notifyEmailBatchJob, { brandId, batchId });

    expect(idempotencyKeyFor(notifyEmailBatchJob, payload, 'a')).toBe(
      idempotencyKeyFor(notifyEmailBatchJob, payload, 'b'),
    );
    expect(idempotencyKeyFor(notifyEmailBatchJob, payload, 'a')).toBe(
      `notify.email_batch:${batchId}`,
    );
    expect(notifyEmailBatchJobId(batchId)).toBe(`notify.batch.${batchId}`);
  });

  it('keys the schedule job by its notification, with no receipt of its own', () => {
    const payload = parseJobPayload(notifyEmailScheduleJob, { brandId, notificationId });

    expect(notifyEmailScheduleJobId(payload)).toBe(`notify.email_schedule.${notificationId}`);
    expect(notifyEmailScheduleJob.idempotencyKey).toBeUndefined();
  });

  it('ticks digests at the top of every hour, one job per brand and hour', () => {
    const hour = '2026-10-20T08:00:00.000Z';

    expect(notifyDigestTickJob.schedule).toEqual({ cron: NOTIFY_DIGEST_CRON });
    expect(NOTIFY_DIGEST_CRON).toBe('0 * * * *');
    expect(notifyDigestTickJobId({ brandId, hour })).toBe(
      `notify.digest.tick.${brandId}.${Date.parse(hour)}`,
    );
    expect(parseJobPayload(notifyDigestTickJob, {})).toEqual({});
    expect(() => parseJobPayload(notifyDigestTickJob, { brandId })).toThrow(PayloadValidationError);
  });

  it('rebuilds hourly, as sla.rebuild does', () => {
    expect(notifyEmailRebuildJob.schedule).toEqual({ everyMs: 3_600_000 });
    expect(JOB_DEFINITIONS).not.toHaveProperty('notify.email');
  });

  it('keys a push by browser and notification, so each browser hears once', () => {
    const payload = parseJobPayload(notifyPushJob, { brandId, subscriptionId, notificationId });

    expect(idempotencyKeyFor(notifyPushJob, payload, 'a')).toBe(
      `notify.push:${subscriptionId}:${notificationId}`,
    );
  });

  it('keys a test push by the press that asked for it', () => {
    const payload = parseJobPayload(notifyPushJob, {
      brandId,
      subscriptionId,
      testId: outboxId,
    });

    expect(idempotencyKeyFor(notifyPushJob, payload, 'a')).toBe(
      `notify.push:${subscriptionId}:${outboxId}`,
    );
  });

  it('keys a test email by the press that asked for it, and refuses one without a user', () => {
    const userId = '01924f00-0000-7000-8000-0000000000d2';
    const payload = parseJobPayload(notifyEmailTestJob, { brandId, userId, testId: outboxId });

    expect(idempotencyKeyFor(notifyEmailTestJob, payload, 'a')).toBe(
      `notify.email_test:${outboxId}`,
    );
    expect(() => parseJobPayload(notifyEmailTestJob, { brandId, testId: outboxId })).toThrow(
      PayloadValidationError,
    );
  });

  it.each([
    ['neither', {}],
    ['both', { notificationId, testId: outboxId }],
  ])('refuses a push that names %s of a notification and a test', (_name, extra) => {
    expect(() => parseJobPayload(notifyPushJob, { brandId, subscriptionId, ...extra })).toThrow(
      PayloadValidationError,
    );
  });
});

describe('the auth email job', () => {
  const payload = {
    brandId,
    sourceOutboxId: outboxId,
    kind: 'magicLink',
    userId: '01924f00-0000-7000-8000-0000000000d1',
    urlEncrypted: 'v1:sealed',
    expiresIn: 10,
  };

  it('sends one email per outbox row however often the job runs', () => {
    const parsed = parseJobPayload(authEmailJob, payload);

    expect(idempotencyKeyFor(authEmailJob, parsed, 'a')).toBe(`auth.email:${outboxId}`);
    expect(idempotencyKeyFor(authEmailJob, parsed, 'b')).toBe(`auth.email:${outboxId}`);
    expect(authEmailJobId(outboxId)).toBe(`auth.email.${outboxId}`);
  });

  it('refuses a payload that carries the link in the clear instead of sealed', () => {
    const { urlEncrypted: _sealed, ...rest } = payload;

    expect(() =>
      parseJobPayload(authEmailJob, { ...rest, url: 'https://x.test/magic-link/t' }),
    ).toThrow(PayloadValidationError);
  });

  it('refuses a kind that is not one of the three auth emails', () => {
    expect(() => parseJobPayload(authEmailJob, { ...payload, kind: 'newsletter' })).toThrow(
      PayloadValidationError,
    );
  });
});

describe('the domain jobs (M5-07)', () => {
  const domainId = '01924f00-0000-7000-8000-0000000000dd';

  it('checks one domain when a person asked, and the whole brand on the schedule', () => {
    expect(parseJobPayload(domainVerifyJob, { brandId, domainId })).toEqual({ brandId, domainId });
    expect(parseJobPayload(domainVerifyJob, { brandId })).toEqual({ brandId });
    expect(() => parseJobPayload(domainVerifyJob, { brandId, domainId: 'nope' })).toThrow(
      PayloadValidationError,
    );
  });

  it('derives the job id from the outbox row, or from the brand and the tick', () => {
    expect(domainVerifyJobId({ brandId, domainId }, { outboxId })).toBe(
      `domain.verify.${outboxId}`,
    );
    expect(domainVerifyJobId({ brandId }, { tick: new Date('2026-09-27T10:15:00Z') })).toBe(
      `domain.verify.${brandId}.${String(Date.parse('2026-09-27T10:15:00Z'))}`,
    );
  });

  it('re-checks every fifteen minutes', () => {
    expect(domainVerifyScheduleJob.schedule).toEqual({ cron: DOMAIN_VERIFY_CRON });
    expect(DOMAIN_VERIFY_CRON).toBe('*/15 * * * *');
  });
});

describe('the help center jobs (M5-01, M5-02)', () => {
  it('sweeps for due publishes hourly and leaves the per-brand job to that sweep', () => {
    expect(helpCenterPublishDueSweepJob.schedule).toEqual({ everyMs: 3_600_000 });
    expect(helpCenterPublishDueJob.schedule).toBeUndefined();
  });

  it('keys one brand’s publish run by its tick, with a job id BullMQ accepts', () => {
    const payload = parseJobPayload(helpCenterPublishDueJob, {
      brandId,
      tick: '2026-10-01T06:00:00.000Z',
    });

    expect(helpCenterPublishDueJobId(payload)).toBe(
      `help_center.publish_due.${brandId}.${Date.parse('2026-10-01T06:00:00.000Z')}`,
    );
    expect(idempotencyKeyFor(helpCenterPublishDueJob, payload, 'job-1')).toBe(
      `help_center.publish_due:${brandId}:2026-10-01T06:00:00.000Z`,
    );
  });

  it('converts one image once, however often the job is delivered', () => {
    const payload = parseJobPayload(helpCenterMediaProcessJob, { brandId, mediaId: outboxId });

    expect(idempotencyKeyFor(helpCenterMediaProcessJob, payload, 'job-1')).toBe(
      `help_center.media_process:${outboxId}`,
    );
    expect(() => parseJobPayload(helpCenterMediaProcessJob, { brandId })).toThrow(
      PayloadValidationError,
    );
  });
});

describe('the help center search reindex (M5-05)', () => {
  it('sweeps hourly and keys one brand’s run by its tick, with a job id BullMQ accepts', () => {
    const payload = parseJobPayload(helpCenterSearchReindexJob, {
      brandId,
      tick: '2026-10-01T06:00:00.000Z',
    });

    expect(helpCenterSearchReindexSweepJob.schedule).toEqual({ everyMs: 3_600_000 });
    expect(helpCenterSearchReindexJob.queue).toBe('knowledge');
    expect(helpCenterSearchReindexJobId(payload)).toBe(
      `help_center.search_reindex.${brandId}.${Date.parse('2026-10-01T06:00:00.000Z')}`,
    );
    expect(idempotencyKeyFor(helpCenterSearchReindexJob, payload, 'job-1')).toBe(
      `help_center.search_reindex:${brandId}:2026-10-01T06:00:00.000Z`,
    );
  });
});

describe('the Telegram jobs (M6)', () => {
  const deliveryId = '01924f00-0000-7000-8000-0000000000dd';
  const botId = '01924f00-0000-7000-8000-0000000000de';

  it('keys a reply by its delivery and a notice by the outbox row that asked for it', () => {
    expect(idempotencyKeyFor(telegramSendJob, { kind: 'reply', brandId, deliveryId }, 'any')).toBe(
      `telegram.send:${deliveryId}`,
    );
    expect(
      idempotencyKeyFor(
        telegramSendJob,
        {
          kind: 'notice',
          brandId,
          sourceOutboxId: outboxId,
          botId,
          chatId: '42',
          notice: 'welcome',
          locale: 'ar',
        },
        'any',
      ),
    ).toBe(`telegram.notice:${outboxId}`);
  });

  it('refuses a notice it would not know how to word', () => {
    expect(() =>
      parseJobPayload(telegramSendJob, {
        kind: 'notice',
        brandId,
        sourceOutboxId: outboxId,
        botId,
        chatId: '42',
        notice: 'advert',
        locale: 'en',
      }),
    ).toThrow(PayloadValidationError);
  });

  it('sends on the outbound queue and polls on the inbound one, a scheduler per bot', () => {
    expect(telegramSendJob.queue).toBe('outbound');
    expect(telegramPollJob.queue).toBe('inbound');
    expect(telegramPollJob.options.attempts).toBe(1);
    expect(telegramPollSchedulerId(botId)).toBe(`telegram.poll.${botId}`);
  });
});

describe('the report rollup and the brand purge (M8-04, M8-07)', () => {
  it('rolls up hourly off the top of the hour, one job per brand and tick', () => {
    const payload = parseJobPayload(statsRollupJob, { brandId, tick: '2026-10-05T09:07:00.000Z' });

    // The M8 milestone doc names the cron; a change here is a change there.
    expect(statsRollupScheduleJob.schedule).toEqual({ cron: '7 * * * *' });
    expect(statsRollupJob.queue).toBe('maintenance');
    expect(statsRollupJobId(payload)).toBe(
      `stats.rollup.${brandId}.${Date.parse('2026-10-05T09:07:00.000Z')}`,
    );
  });

  it('purges a brand once, under an id that names only the brand', () => {
    const payload = parseJobPayload(brandPurgeJob, { brandId });

    expect(brandPurgeJobId(payload)).toBe(`brand.purge.${brandId}`);
    expect(brandPurgeJob.options.removeOnFail).toBe(false);
    expect(() => parseJobPayload(brandPurgeJob, { brandId: 'nope' })).toThrow(
      PayloadValidationError,
    );
  });

  it('looks for brands past their grace nightly, an hour after retention', () => {
    expect(brandPurgeScheduleJob.schedule).toEqual({ cron: '0 4 * * *' });
  });
});

describe('the Meta account health check (M10-10)', () => {
  const accountId = '01924f00-0000-7000-8000-0000000000ac';

  it('checks each account every hour on the maintenance queue', () => {
    const payload = parseJobPayload(metaHealthJob, { brandId, accountId });

    // The M10 milestone doc and the operations guide name the cadence.
    expect(META_HEALTH_CRON).toBe('0 * * * *');
    expect(metaHealthJob.queue).toBe('maintenance');
    expect(metaHealthJob.options.attempts).toBe(3);
    expect(payload).toEqual({ brandId, accountId });
    expect(metaHealthJob.schedule).toBeUndefined();
  });

  it('refuses a payload without a brand, as every job payload carries one', () => {
    expect(() => parseJobPayload(metaHealthJob, { accountId })).toThrow(PayloadValidationError);
    expect(() => parseJobPayload(metaHealthJob, { brandId, accountId: 'nope' })).toThrow(
      PayloadValidationError,
    );
  });

  it('names one scheduler per account', () => {
    expect(metaHealthSchedulerId(accountId)).toBe(`meta.health.${accountId}`);
  });

  it('keys the receipt on the account and the UTC hour, so a second run in the hour is a repeat', () => {
    const early = metaHealthReceiptKey(accountId, new Date('2026-10-11T09:00:00.000Z'));
    const late = metaHealthReceiptKey(accountId, new Date('2026-10-11T09:59:59.999Z'));

    expect(early).toBe(`meta.health:${accountId}:2026-10-11T09`);
    expect(late).toBe(early);
    expect(metaHealthReceiptKey(accountId, new Date('2026-10-11T10:00:00.000Z'))).not.toBe(early);
  });

  it('registers the schedulers again daily, never on the hour the checks run', () => {
    expect(metaHealthScheduleJob.schedule).toEqual({ cron: META_HEALTH_SCHEDULE_CRON });
    expect(META_HEALTH_SCHEDULE_CRON).not.toBe(META_HEALTH_CRON);
    expect(parseJobPayload(metaHealthScheduleJob, {})).toEqual({});
  });
});

describe('the Meta send job (M10-06)', () => {
  const deliveryId = '01924f00-0000-7000-8000-0000000000ee';

  it('keys a send by its delivery, whatever the job id', () => {
    const payload: MetaSendPayload = { kind: 'reply', brandId, deliveryId };

    expect(idempotencyKeyFor(metaSendJob, payload, 'any')).toBe(`meta.send:${deliveryId}`);
  });

  it('sends on the outbound queue, five attempts from ten seconds', () => {
    expect(metaSendJob.queue).toBe('outbound');
    expect(metaSendJob.options.attempts).toBe(META_SEND_JOB_ATTEMPTS);
    expect(META_SEND_JOB_ATTEMPTS).toBe(5);
    expect(metaSendJob.options.backoff).toEqual({ type: 'exponential', delay: 10_000 });
  });

  it('knows a reply, and nothing else until M10-09 adds the template', () => {
    expect(metaSendPayloadSchema.safeParse({ kind: 'reply', brandId, deliveryId }).success).toBe(
      true,
    );
    expect(metaSendPayloadSchema.safeParse({ kind: 'template', brandId, deliveryId }).success).toBe(
      false,
    );
    expect(() => parseJobPayload(metaSendJob, { kind: 'notice', brandId, deliveryId })).toThrow(
      PayloadValidationError,
    );
    expect(() => parseJobPayload(metaSendJob, { kind: 'reply', brandId })).toThrow(
      PayloadValidationError,
    );
  });
});

describe('the Meta media fetch (M10-03)', () => {
  const attachmentId = '01924f00-0000-7000-8000-0000000000f1';
  const accountId = '01924f00-0000-7000-8000-0000000000f2';
  const whatsapp = {
    kind: 'whatsapp_media',
    type: 'image',
    mediaId: '1479537139650973',
    mimeType: 'image/jpeg',
    sha256: 'n4bQgYhMfWWaL+qgxVrQFaO/TxsrC4Is0V1sFbDwCgg=',
  } as const;

  it('keys a fetch by its attachment, so a redelivered event fetches once', () => {
    expect(
      idempotencyKeyFor(
        metaMediaFetchJob,
        { brandId, attachmentId, accountId, ref: whatsapp },
        'meta.media_fetch.any',
      ),
    ).toBe(`meta.media_fetch:${attachmentId}`);
  });

  it('runs on the inbound queue, five attempts backing off from 30 seconds', () => {
    expect(metaMediaFetchJob.queue).toBe('inbound');
    expect(META_MEDIA_FETCH_ATTEMPTS).toBe(5);
    expect(metaMediaFetchJob.options).toMatchObject({
      attempts: 5,
      backoff: { type: 'exponential', delay: 30_000 },
    });
  });

  it('takes a WhatsApp media id or a CDN link, and nothing else as the file', () => {
    expect(
      parseJobPayload(metaMediaFetchJob, { brandId, attachmentId, accountId, ref: whatsapp }),
    ).toMatchObject({ ref: { kind: 'whatsapp_media' } });
    expect(
      parseJobPayload(metaMediaFetchJob, {
        brandId,
        attachmentId,
        accountId,
        ref: { kind: 'cdn_url', url: 'https://scontent.xx.fbcdn.net/v/t1/a.jpg', type: 'image' },
      }),
    ).toMatchObject({ ref: { kind: 'cdn_url' } });
    expect(() =>
      parseJobPayload(metaMediaFetchJob, {
        brandId,
        attachmentId,
        accountId,
        ref: { kind: 'path', path: '/etc/passwd' },
      }),
    ).toThrow(PayloadValidationError);
    expect(() =>
      parseJobPayload(metaMediaFetchJob, {
        brandId,
        attachmentId,
        accountId,
        ref: { kind: 'cdn_url', url: 'file:///etc/passwd', type: 'image' },
      }),
    ).toThrow(PayloadValidationError);
  });
});

describe('the Meta profile lookup (M10-05)', () => {
  const conversationId = '01924f00-0000-7000-8000-0000000000e1';
  const accountId = '01924f00-0000-7000-8000-0000000000e2';

  it('runs on the inbound queue with three attempts from thirty seconds', () => {
    expect(metaProfileFetchJob.queue).toBe('inbound');
    expect(metaProfileFetchJob.options).toMatchObject({
      attempts: 3,
      backoff: { type: 'exponential', delay: 30_000 },
    });
  });

  it('is keyed by the conversation, whichever outbox row asked', () => {
    const payload = parseJobPayload(metaProfileFetchJob, {
      brandId,
      conversationId,
      accountId,
      platform: 'instagram',
    });

    expect(idempotencyKeyFor(metaProfileFetchJob, payload, 'meta.profile_fetch.a')).toBe(
      `meta.profile_fetch:${conversationId}`,
    );
    expect(idempotencyKeyFor(metaProfileFetchJob, payload, 'meta.profile_fetch.b')).toBe(
      `meta.profile_fetch:${conversationId}`,
    );
  });

  it('is asked for Messenger and Instagram only: WhatsApp sends the name itself', () => {
    const ask = (platform: string) =>
      metaProfileFetchJob.schema.safeParse({ brandId, conversationId, accountId, platform })
        .success;

    expect(ask('messenger')).toBe(true);
    expect(ask('instagram')).toBe(true);
    expect(ask('whatsapp')).toBe(false);
  });
});
