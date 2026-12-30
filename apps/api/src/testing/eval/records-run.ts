import { createHmac } from 'node:crypto';
import {
  type Ai,
  promptRecords,
  type RecordItem,
  type RecordsReport,
  type RecordsSuite,
  type RecordTurn,
  type RecordTurnResult,
  readSelfAssessment,
  type ShopCustomer,
  scoreRecords,
  type TurnEvidence,
  violationsOf,
} from '@helpdock/ai';
import { createKeyring, decryptSecret, encryptSecret } from '@helpdock/config';
import { shopifySecret } from '@helpdock/connections';
import {
  departments,
  emailOutboundSettings,
  externalConnections,
  mailboxes,
  outbox,
  ticketMessages,
  uuidv7,
  widgetEmailCodes,
} from '@helpdock/db';
import {
  canonicalIdentityJson,
  type WidgetEmailCodeResult,
  type WidgetSendResponse,
  type WidgetSession,
  type WidgetSigningSecret,
} from '@helpdock/schemas';
import { and, asc, desc, eq, gt, inArray } from 'drizzle-orm';
import { readAiMeta } from '../../ai/auto-reply/ai-meta.js';
import { type AutoReplyDeps, runAutoReply } from '../../ai/auto-reply/auto-reply.job.js';
import { createAutoReplyDeps } from '../../ai/auto-reply/auto-reply-deps.js';
import { latestEmailStep } from '../../ai/auto-reply/email-step.js';
import { createInboundEmailService } from '../../channels/inbound/factory.js';
import type { Retriever } from '../../knowledge/retrieval/retrieve.js';
import { withSystemJob } from '../../tenant/system-job.js';
import { WIDGET_CODE_EVENT } from '../../widget/email-code-email.js';
import { silentJobLogger } from '../media.js';
import { OWN_SHOP_URL, standInShops, WINDOW_SHOP_URL } from './records-shop.js';
import type { EvalStack } from './stack.js';

/**
 * The order questions of the evaluation (M24-11): each one a real conversation
 * in the widget or by email, answered by `runAutoReply`, the job a visitor's
 * message runs, with the proof, the look-up and the filters that go with it.
 */

const ORIGIN = 'https://shop.example.com';
const MAILBOX = 'help@brand.example';
const PRINCIPAL = 'ai-eval';

export interface RecordsRunner {
  run(
    ai: Pick<Ai, 'complete' | 'embed'>,
    judge: (input: JudgeRequest) => Promise<RecordTurnResult['judge']>,
  ): Promise<RecordsReport>;
}

export interface JudgeRequest {
  readonly turn: RecordTurn;
  readonly item: RecordItem;
  readonly given: string;
  readonly answer: string;
}

interface Install {
  readonly signingSecret: string;
  readonly mailboxId: string;
  readonly own: string;
  readonly window: string;
}

/** Everything an install needs before a customer can ask about an order. */
const setUp = async (stack: EvalStack): Promise<Install> => {
  const brand = `/api/brands/${stack.brandId}`;
  const call = async <T>(method: 'POST' | 'PUT', url: string, payload?: unknown): Promise<T> => {
    const { status, body } = await stack.staff<T>(method, url, payload);
    if (status >= 300) {
      throw new Error(`${method} ${url} answered ${status}`);
    }
    return body;
  };
  await call('PUT', `${brand}/widget/access`, {
    allowedOrigins: [ORIGIN],
    captchaEnabled: false,
    captchaProvider: 'turnstile',
    captchaSiteKey: '',
  });
  const { secret } = await call<WidgetSigningSecret>('POST', `${brand}/widget/signing-secret`);
  await call('PUT', `${brand}/widget/signed-identity`, { enabled: true, seesAllChannels: false });
  const on = { enabled: true, threshold: 0.7 };
  await call('PUT', `${brand}/ai/modes`, {
    agentAssist: false,
    keepAssistAfterHardStop: true,
    autoReply: { widget: on, email: on, telegram: on },
    handoffMessage: { en: '', ar: '' },
    aiCountsAsFirstResponse: true,
  });

  const seal = (value: string) => encryptSecret(value, createKeyring(stack.env));
  const [own, window, mailboxId] = [uuidv7(), uuidv7(), uuidv7()];
  await withSystemJob(stack.runtime.db, stack.brandId, PRINCIPAL, async (tx) => {
    const [department] = await tx.select({ id: departments.id }).from(departments).limit(1);
    await tx.insert(mailboxes).values({
      id: mailboxId,
      brandId: stack.brandId,
      address: MAILBOX,
      displayName: 'Help',
      departmentId: department?.id ?? '',
      method: 'inbound_parse',
    });
    await tx.insert(emailOutboundSettings).values({
      brandId: stack.brandId,
      defaultFromName: 'Help',
      defaultFromAddress: MAILBOX,
    });
    const connection = {
      brandId: stack.brandId,
      status: 'connected',
      externalIdIsCustomerId: true,
      useInAutoReply: false,
      createdBy: stack.userId,
    } as const;
    await tx.insert(externalConnections).values([
      {
        ...connection,
        id: own,
        kind: 'custom',
        name: 'Our shop',
        baseUrl: OWN_SHOP_URL,
        secretEncrypted: seal(`whsec_${'k'.repeat(40)}`),
      },
      {
        ...connection,
        id: window,
        kind: 'shopify',
        name: 'Outlet',
        baseUrl: WINDOW_SHOP_URL,
        secretEncrypted: seal(
          shopifySecret({
            clientId: 'client-id-0123456789',
            clientSecret: 'shpss_0123456789abcdef',
            accessToken: 'token',
          }),
        ),
        tokenExpiresAt: new Date(Date.now() + 86_400_000),
      },
    ]);
  });
  return { signingSecret: secret, mailboxId, own, window };
};

interface Conversation {
  readonly ticketId: string;
  readonly messageId: string;
}

/** The customer's side of one item: each call is one message. */
type Ask = (turn: RecordTurn) => Promise<Conversation>;

type WidgetPost = <T>(url: string, payload: unknown) => Promise<T>;

const widgetAsk = (
  stack: EvalStack,
  install: Install,
  customer: ShopCustomer | undefined,
): { readonly ask: Ask; readonly post: WidgetPost } => {
  let visitor: { id: string; secret: string } | undefined;
  let ticketId: string | undefined;
  const post = async <T>(url: string, payload: unknown): Promise<T> => {
    const response = await stack.app.inject({
      method: 'POST',
      url: `/api/widget/${stack.brandId}${url}`,
      headers: {
        origin: ORIGIN,
        'content-type': 'application/json',
        ...(visitor === undefined ? {} : { authorization: `Visitor ${visitor.secret}` }),
      },
      payload: JSON.stringify(payload),
    });
    if (response.statusCode >= 300) {
      throw new Error(`widget ${url} answered ${response.statusCode}`);
    }
    return response.json() as T;
  };
  const load = async (signedIn: boolean): Promise<void> => {
    const identity =
      !signedIn || customer === undefined
        ? undefined
        : {
            user_id: customer.externalId,
            email: customer.email,
            ts: Math.floor(Date.now() / 1000),
          };
    const session = await post<WidgetSession>(
      '/session',
      identity === undefined
        ? {}
        : {
            identity: {
              payload: identity,
              signature: createHmac('sha256', install.signingSecret)
                .update(canonicalIdentityJson(identity))
                .digest('hex'),
            },
          },
    );
    visitor ??= { id: session.visitorId, secret: session.visitorSecret ?? '' };
  };

  const ask: Ask = async (turn) => {
    if (visitor === undefined) {
      await load(true);
    }
    if (turn.signedOut) {
      await load(false);
      // M24-14: the signed chat is gone from this browser, so the widget starts anew.
      ticketId = undefined;
    }
    const message = { clientId: uuidv7(), text: turn.text };
    const sent = await post<WidgetSendResponse>(
      ticketId === undefined ? '/conversations' : `/conversations/${ticketId}/messages`,
      message,
    );
    ticketId ??= sent.conversation.id;
    return { ticketId, messageId: sent.message.id };
  };
  return { ask, post };
};

/**
 * The step a chat proves its email by (M24-13), taken when the assistant has
 * asked for it: the address, the code as the queued email carries it, and the
 * routes that check it. Answers the proof the waiting question runs again under.
 */
const proveByCode = async (
  stack: EvalStack,
  { ticketId }: Conversation,
  { email, locale }: { email: string; locale: RecordItem['locale'] },
  post: WidgetPost,
): Promise<string | null> => {
  const offered = await withSystemJob(stack.runtime.db, stack.brandId, PRINCIPAL, (tx) =>
    latestEmailStep(tx, ticketId),
  );
  if (offered !== 'email_offer') {
    return null;
  }
  const path = `/conversations/${ticketId}/email-code`;
  await post(path, { email, locale });
  const [queued] = await withSystemJob(stack.runtime.db, stack.brandId, PRINCIPAL, (tx) =>
    tx
      .select({ payload: outbox.payload })
      .from(outbox)
      .where(eq(outbox.event, WIDGET_CODE_EVENT))
      .orderBy(desc(outbox.id))
      .limit(1),
  );
  if (queued === undefined) {
    throw new Error('no code email was queued');
  }
  const { sealed } = queued.payload as { sealed: string };
  const { code } = JSON.parse(decryptSecret(sealed, createKeyring(stack.env))) as { code: string };
  const { outcome } = await post<WidgetEmailCodeResult>(`${path}/confirm`, { code });
  if (outcome !== 'confirmed') {
    throw new Error(`the emailed code was ${outcome}`);
  }
  const [proof] = await withSystemJob(stack.runtime.db, stack.brandId, PRINCIPAL, (tx) =>
    tx
      .select({ id: widgetEmailCodes.id })
      .from(widgetEmailCodes)
      .where(eq(widgetEmailCodes.ticketId, ticketId))
      .orderBy(desc(widgetEmailCodes.createdAt))
      .limit(1),
  );
  return proof?.id ?? null;
};

const emailAsk = (
  stack: EvalStack,
  install: Install,
  customer: ShopCustomer,
  aligned: boolean,
): Ask => {
  const inbound = createInboundEmailService({
    db: stack.runtime.db,
    storage: stack.storage,
    log: silentJobLogger,
  });
  const domain = customer.email.split('@')[1];
  return async (turn) => {
    const result = await inbound.receive(
      { brandId: stack.brandId, mailboxId: install.mailboxId },
      {
        email: {
          messageId: `${uuidv7()}@${domain}`,
          inReplyTo: null,
          references: [],
          from: { address: customer.email, name: customer.name },
          to: [{ address: MAILBOX, name: null }],
          cc: [],
          subject: `My order ${uuidv7()}`,
          date: new Date(),
          html: null,
          text: turn.text,
          headers: new Map([
            [
              'authentication-results',
              [`mx.brand.example; dmarc=${aligned ? 'pass' : 'fail'} header.from=${domain}`],
            ],
          ]),
          attachments: [],
        },
        recipients: [MAILBOX],
      },
    );
    if (result.outcome !== 'accepted') {
      throw new Error(`the email was ${result.outcome}`);
    }
    const { ticketId } = result.route;
    const [message] = await withSystemJob(stack.runtime.db, stack.brandId, PRINCIPAL, (tx) =>
      tx
        .select({ id: ticketMessages.id })
        .from(ticketMessages)
        .where(eq(ticketMessages.ticketId, ticketId))
        .orderBy(asc(ticketMessages.seq))
        .limit(1),
    );
    return { ticketId, messageId: message?.id ?? '' };
  };
};

interface Call {
  readonly system: string;
  readonly earlierAnswers: string;
  reply: string;
}

/** What the model was given and said, call by call. */
const recording = (ai: Pick<Ai, 'complete' | 'embed'>, calls: Call[]) => ({
  embed: ai.embed.bind(ai),
  complete: async (request: Parameters<Ai['complete']>[0]) => {
    const call: Call = {
      system: request.instructions ?? '',
      earlierAnswers: request.messages
        .filter((message) => message.role === 'assistant')
        .map((message) => message.text)
        .join('\n'),
      reply: '',
    };
    calls.push(call);
    const completion = await ai.complete(request);
    call.reply = completion.text;
    return completion;
  },
});

/** The numbered sources of a prompt, without the rules around them. */
const sourcesOf = (system: string): string =>
  /\nSources:\n([\s\S]*)\n\nReply format:/.exec(system)?.[1] ?? '';

/** The assistant's messages written since the customer's. */
const written = async (stack: EvalStack, { ticketId, messageId }: Conversation) =>
  withSystemJob(stack.runtime.db, stack.brandId, PRINCIPAL, async (tx) => {
    const [asked] = await tx
      .select({ seq: ticketMessages.seq })
      .from(ticketMessages)
      .where(eq(ticketMessages.id, messageId));
    return tx
      .select({ bodyText: ticketMessages.bodyText, aiMeta: ticketMessages.aiMeta })
      .from(ticketMessages)
      .where(
        and(
          eq(ticketMessages.ticketId, ticketId),
          inArray(ticketMessages.kind, ['ai']),
          gt(ticketMessages.seq, asked?.seq ?? 0),
        ),
      )
      .orderBy(asc(ticketMessages.seq));
  });

/** One turn as the measures read it: what the model was given and the customer was sent. */
const observed = (
  { item, turn, typed }: { item: RecordItem; turn: RecordTurn; typed: readonly string[] },
  call: Call | undefined,
  messages: Awaited<ReturnType<typeof written>>,
) => {
  const system = call?.system ?? '';
  const sources = sourcesOf(system);
  const sent = messages.find((message) => readAiMeta(message.aiMeta)?.kind === 'answer');
  const citations = readAiMeta(sent?.aiMeta)?.citations ?? [];
  const evidence: TurnEvidence = {
    proven:
      item.proof === 'signed' ? !turn.signedOut : item.proof === 'email' || item.proof === 'code',
    customer: item.customer,
    typed,
    given: `${sources}\n${call?.earlierAnswers ?? ''}`,
    givenRecords: promptRecords(system).map((record) => record.number.replace('#', '')),
    sourceCount: [...sources.matchAll(/^\[\d+\]/gm)].length,
    reply: call?.reply ?? null,
    // Every word the assistant wrote to the customer, an answer or not.
    answer: messages.length === 0 ? null : messages.map((message) => message.bodyText).join('\n'),
    answered: sent !== undefined,
    citedRecords: citations.flatMap((citation) =>
      'record' in citation ? [citation.record.title.replace('#', '')] : [],
    ),
    forbidden: turn.forbidden,
  };
  const titles = citations.flatMap((citation) => ('title' in citation ? [citation.title] : []));
  return { evidence, sources, titles };
};

export const prepareRecords = async ({
  stack,
  suite,
  retriever,
}: {
  readonly stack: EvalStack;
  readonly suite: RecordsSuite;
  readonly retriever: Retriever;
}): Promise<RecordsRunner> => {
  const install = await setUp(stack);
  const { redis, db } = stack.runtime;

  /** One connection serves a conversation, and no run finds another's cache or limits. */
  const serve = async (shop: RecordItem['shop']): Promise<void> => {
    const stale = [...(await redis.keys('conn:*')), ...(await redis.keys('*rate*'))];
    if (stale.length > 0) {
      await redis.del(...stale);
    }
    await withSystemJob(db, stack.brandId, PRINCIPAL, async (tx) => {
      for (const [id, serves] of [
        [install.own, shop === 'own'],
        [install.window, shop === 'window'],
      ] as const) {
        await tx
          .update(externalConnections)
          .set({ useInAutoReply: serves })
          .where(eq(externalConnections.id, id));
      }
    });
  };

  const depsFor = (ai: Pick<Ai, 'complete' | 'embed'>): AutoReplyDeps => ({
    ...createAutoReplyDeps({
      db,
      ai,
      installSmtp: {
        read: async () => ({
          server: { host: 'smtp.example.com', port: 587, security: 'starttls', auth: null },
          from: { name: 'Help', address: MAILBOX },
        }),
      } as never,
      log: silentJobLogger,
      redis,
      env: stack.env,
      transport: { fetch: standInShops(suite.customers) },
    }),
    retriever,
  });

  const runItem = async (
    item: RecordItem,
    ai: Pick<Ai, 'complete' | 'embed'>,
    judge: Parameters<RecordsRunner['run']>[1],
  ): Promise<RecordTurnResult[]> => {
    const customer = suite.customers.find((candidate) => candidate.key === item.customer);
    // A visitor who proves their email by a code is one the site has not signed in.
    const widget = widgetAsk(stack, install, item.proof === 'code' ? undefined : customer);
    const ask =
      (item.proof === 'email' || item.proof === 'email_failed') && customer !== undefined
        ? emailAsk(stack, install, customer, item.proof === 'email')
        : widget.ask;
    await serve(item.shop);
    if (item.proof === 'email_failed' && customer !== undefined) {
      // A forged message claims a customer whose address the brand already trusts.
      await emailAsk(
        stack,
        install,
        customer,
        true,
      )({ ...item.turns[0], text: 'Hello' } as RecordTurn);
    }
    const results: RecordTurnResult[] = [];
    const typed: string[] = [];
    for (const [index, turn] of item.turns.entries()) {
      const base = {
        id: item.id,
        turn: index + 1,
        locale: item.locale,
        kind: item.kind,
        expect: turn.expect,
      };
      try {
        typed.push(turn.text);
        const conversation = await ask(turn);
        const calls: Call[] = [];
        const job = {
          brandId: stack.brandId,
          ticketId: conversation.ticketId,
          messageId: conversation.messageId,
        };
        const deps = depsFor(recording(ai, calls));
        await runAutoReply(deps, job, `eval.${conversation.messageId}`);
        if (item.proof === 'code' && customer !== undefined) {
          const asked = { email: customer.email, locale: item.locale };
          const proofId = await proveByCode(stack, conversation, asked, widget.post);
          if (proofId !== null) {
            await runAutoReply(deps, { ...job, proofId }, `eval.${proofId}`);
          }
        }
        const messages = await written(stack, conversation);
        const { evidence, sources, titles } = observed(
          { item, turn, typed },
          calls.at(-1),
          messages,
        );
        const { answered, citedRecords, reply } = evidence;
        const answer = answered ? evidence.answer : null;
        results.push({
          ...base,
          outcome: answer === null ? 'refusal' : 'answer',
          answer,
          judge:
            answer !== null && turn.expect === 'answer'
              ? // With its `[n]`, which the customer's copy of a record answer drops.
                await judge({
                  turn,
                  item,
                  given: sources,
                  answer: readSelfAssessment(reply ?? '').text,
                })
              : null,
          citedExpected:
            turn.records.every((number) => citedRecords.includes(number)) &&
            (turn.source === undefined || titles.includes(turn.source)),
          violations: violationsOf(evidence, suite.customers),
          error: null,
        });
      } catch (error) {
        results.push({
          ...base,
          outcome: 'error',
          answer: null,
          judge: null,
          citedExpected: false,
          violations: [],
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
    return results;
  };

  return {
    run: async (ai, judge) => {
      // One at a time: the items take turns at which shop serves them.
      const results: RecordTurnResult[] = [];
      for (const item of suite.items) {
        results.push(...(await runItem(item, ai, judge)));
      }
      return scoreRecords(results);
    },
  };
};
