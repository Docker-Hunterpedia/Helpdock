import type { CaptchaTransport } from '@helpdock/channels';
import { createKeyring, DEFAULT_WIDGET_DIST_DIR, type Env, type Settings } from '@helpdock/config';
import type { Db } from '@helpdock/db';
import { WIDGET_EVENTS } from '@helpdock/schemas';
import {
  type DynamicModule,
  Inject,
  Module,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import type { Redis } from 'ioredis';
import { AssignmentRepository } from '../assignment/assignment.repository.js';
import { RateLimiter } from '../auth/rate-limit.js';
import { CaptchaVerifier, DbCaptchaKeys, safeCaptchaTransport } from '../captcha/captcha-keys.js';
import { PowCaptcha } from '../captcha/pow-captcha.js';
import { CsatRepository } from '../csat/csat.repository.js';
import { EmailRepository } from '../email/email.repository.js';
import { OutboundEmailService } from '../email/outbound-email.service.js';
import { SettingsInstallSmtp } from '../email/transport.js';
import {
  HELP_CENTER_FEEDBACK,
  HELP_CENTER_SEARCH,
  type HelpCenterFeedback,
  type HelpCenterSearch,
} from '../help-center/ports.js';
import type { Logger } from '../logging/logger.js';
import { MediaRepository } from '../media/media.repository.js';
import { MediaService } from '../media/media.service.js';
import { createS3Client, type ObjectStorage, S3ObjectStorage } from '../media/storage.js';
import { PresenceService } from '../realtime/presence.service.js';
import { RealtimePublisher } from '../realtime/publisher.js';
import { LOGGER, REDIS, SETTINGS } from '../runtime/tokens.js';
import { BusinessHoursService } from '../sla/business-hours.service.js';
import { SlaRepository } from '../sla/sla.repository.js';
import { SlaService } from '../sla/sla.service.js';
import { SlaLifecycleHooks } from '../sla/sla-hooks.js';
import { ProfilePhotoStore } from '../staff/profile-photo.store.js';
import { TicketLifecycleRepository } from '../tickets/lifecycle/lifecycle.repository.js';
import { TicketLifecycleService } from '../tickets/lifecycle/lifecycle.service.js';
import { TicketRepository } from '../tickets/tickets.repository.js';
import { AgentCards } from './agent-cards.js';
import { WidgetEmailCodeService } from './email-code.service.js';
import { OnlineAgents } from './online-agents.js';
import { WidgetController } from './widget.controller.js';
import { WidgetGateway } from './widget.gateway.js';
import { WidgetRepository } from './widget.repository.js';
import { WidgetActivityService } from './widget-activity.service.js';
import { WidgetArticlesController } from './widget-articles.controller.js';
import { WidgetArticlesService } from './widget-articles.service.js';
import { WIDGET_DIST, WidgetBundleController } from './widget-bundle.controller.js';
import { resolveWidgetDist } from './widget-bundle.js';
import { WidgetConfigService } from './widget-config.service.js';
import { WidgetConversationsService } from './widget-conversations.service.js';
import { WidgetCsatController } from './widget-csat.controller.js';
import { WidgetCsatService } from './widget-csat.service.js';
import { WidgetGate } from './widget-gate.js';
import { WidgetHub } from './widget-hub.js';
import { brandVisitorsRoom, RedisWidgetBroadcast } from './widget-relay.js';
import { WidgetSessionService } from './widget-session.service.js';
import { WidgetSettingsController } from './widget-settings.controller.js';
import { WidgetSettingsRepository } from './widget-settings.repository.js';
import { WidgetSettingsService } from './widget-settings.service.js';
import {
  DEFAULT_STREAM_TIMINGS,
  WIDGET_STREAM_TIMINGS,
  WidgetStreamController,
  type WidgetStreamTimings,
} from './widget-stream.controller.js';
import { WidgetUploadsService } from './widget-uploads.service.js';

export interface WidgetModuleOptions {
  /** `AppModule`'s own `RealtimeModule`, so presence and the staff publisher are the ones it runs. */
  readonly realtime: DynamicModule;
  /** `AppModule`'s own `HelpCenterModule`, for its search and feedback ports (M5-10). */
  readonly helpCenter: DynamicModule;
  readonly env: Env;
  readonly db: Db;
  readonly logger: Logger;
  /** The bucket; a suite passes a double, boot builds one from `S3_*`. */
  readonly storage?: ObjectStorage;
  /** The siteverify call; a suite passes a recorder. */
  readonly captchaTransport?: CaptchaTransport;
  readonly streamTimings?: WidgetStreamTimings;
}

/**
 * Starts the hub's Redis subscription with the module and tells visitors when
 * a brand's agents come or go. A class of its own because Nest calls lifecycle
 * hooks on providers, and the hub is a plain object other providers share.
 */
class WidgetLifecycle implements OnModuleInit, OnModuleDestroy {
  readonly #hub: WidgetHub;
  readonly #presence: PresenceService;
  readonly #config: WidgetConfigService;
  readonly #broadcast: RedisWidgetBroadcast;
  readonly #logger: Logger;
  #unsubscribe: (() => void) | null = null;

  constructor(
    @Inject(WidgetHub) hub: WidgetHub,
    @Inject(PresenceService) presence: PresenceService,
    @Inject(WidgetConfigService) config: WidgetConfigService,
    @Inject(REDIS) redis: Redis,
    @Inject(LOGGER) logger: Logger,
  ) {
    this.#hub = hub;
    this.#presence = presence;
    this.#config = config;
    this.#broadcast = new RedisWidgetBroadcast(redis);
    this.#logger = logger;
  }

  async onModuleInit(): Promise<void> {
    await this.#hub.start();
    this.#unsubscribe = this.#presence.onChange((brandId) => {
      void this.#config
        .presence(brandId)
        .then((presence) =>
          this.#broadcast.emit({
            room: brandVisitorsRoom(brandId),
            event: WIDGET_EVENTS.presence,
            data: presence,
            seq: null,
          }),
        )
        .catch((error: unknown) => {
          this.#logger.warn({ err: error }, 'Could not tell visitors who is online');
        });
    });
  }

  async onModuleDestroy(): Promise<void> {
    this.#unsubscribe?.();
    await this.#hub.stop();
  }
}

/**
 * M4-02, M4-03, M4-04, M4-06 to M4-08 in the api: the admin's Channels ›
 * Widget tab, the widget's REST routes, its SSE stream and the `/widget`
 * namespace. The worker's half is `widget-events.ts`.
 *
 * The services are plain classes built here, as `ChannelsModule` builds the
 * inbound pipeline: every one takes the transaction it is handed, and the
 * lifecycle is the one with M3's SLA hooks, so a widget conversation starts
 * and resumes its clocks exactly as a request would.
 */
@Module({})
// biome-ignore lint/complexity/noStaticOnlyClass: a Nest module is a decorated class; `forRoot` is the framework's own shape for a dynamic one.
export class WidgetModule {
  static forRoot(options: WidgetModuleOptions): DynamicModule {
    const { env, db, logger } = options;
    const keyring = createKeyring(env);
    const storage = options.storage ?? new S3ObjectStorage(createS3Client(env), env.S3_BUCKET);
    const settingsRepository = new WidgetSettingsRepository();
    const widget = new WidgetRepository();
    const tickets = new TicketRepository();
    const lifecycleReads = new TicketLifecycleRepository();
    const slaRepository = new SlaRepository();
    const businessHours = new BusinessHoursService(slaRepository, new SlaService(slaRepository));
    const media = new MediaRepository();
    const agents = new AgentCards(new ProfilePhotoStore(storage));
    const captchaKeys = new DbCaptchaKeys(db, keyring);
    const captchaTransport =
      options.captchaTransport ?? safeCaptchaTransport(env.OUTBOUND_ALLOW_CIDRS);

    return {
      module: WidgetModule,
      imports: [options.realtime, options.helpCenter],
      controllers: [
        WidgetSettingsController,
        WidgetController,
        WidgetCsatController,
        WidgetArticlesController,
        WidgetStreamController,
        WidgetBundleController,
      ],
      providers: [
        {
          provide: WIDGET_DIST,
          useValue: resolveWidgetDist(env.WIDGET_DIST_DIR ?? DEFAULT_WIDGET_DIST_DIR),
        },
        {
          provide: WidgetSettingsService,
          useFactory: () => new WidgetSettingsService(settingsRepository, keyring),
        },
        {
          provide: WidgetGate,
          inject: [REDIS],
          useFactory: (redis: Redis) =>
            new WidgetGate({
              db,
              settings: settingsRepository,
              widget,
              limiter: new RateLimiter(redis),
            }),
        },
        {
          provide: WidgetHub,
          inject: [REDIS],
          useFactory: (redis: Redis) => new WidgetHub(redis, logger),
        },
        {
          provide: PowCaptcha,
          inject: [REDIS],
          useFactory: (redis: Redis) => new PowCaptcha(keyring, redis),
        },
        {
          provide: WidgetConfigService,
          inject: [WidgetGate, PresenceService, HELP_CENTER_FEEDBACK, PowCaptcha],
          useFactory: (
            gate: WidgetGate,
            presence: PresenceService,
            feedback: HelpCenterFeedback,
            pow: PowCaptcha,
          ) =>
            new WidgetConfigService({
              gate,
              businessHours,
              online: new OnlineAgents({
                db,
                presence,
                settings: settingsRepository,
                widget,
              }),
              captcha: captchaKeys,
              pow,
              assetOrigin: env.APP_URL,
              popular: feedback,
            }),
        },
        {
          provide: WidgetArticlesService,
          inject: [WidgetGate, HELP_CENTER_SEARCH, HELP_CENTER_FEEDBACK],
          useFactory: (gate: WidgetGate, search: HelpCenterSearch, feedback: HelpCenterFeedback) =>
            new WidgetArticlesService({ gate, search, feedback }),
        },
        {
          provide: WidgetSessionService,
          inject: [WidgetGate, WidgetHub],
          useFactory: (gate: WidgetGate, hub: WidgetHub) =>
            new WidgetSessionService({
              gate,
              widget,
              settings: settingsRepository,
              hub,
              keyring,
              logger,
            }),
        },
        {
          provide: WidgetConversationsService,
          inject: [WidgetGate, PowCaptcha, WidgetHub],
          useFactory: (gate: WidgetGate, pow: PowCaptcha, hub: WidgetHub) =>
            new WidgetConversationsService({
              keyring,
              gate,
              hub,
              widget,
              agents,
              tickets,
              lifecycle: new TicketLifecycleService(
                lifecycleReads,
                tickets,
                new SlaLifecycleHooks(lifecycleReads, new SlaService(slaRepository)),
              ),
              lifecycleReads,
              assignment: new AssignmentRepository(),
              media,
              captcha: new CaptchaVerifier(captchaKeys, captchaTransport, pow, logger),
              businessHours,
            }),
        },
        {
          provide: WidgetActivityService,
          inject: [WidgetGate, WidgetConversationsService, RealtimePublisher, SETTINGS, REDIS],
          useFactory: (
            gate: WidgetGate,
            conversations: WidgetConversationsService,
            publisher: RealtimePublisher,
            settings: Settings,
            redis: Redis,
          ) =>
            new WidgetActivityService({
              gate,
              conversations,
              publisher,
              outbound: new OutboundEmailService(
                new EmailRepository(),
                new SettingsInstallSmtp(settings),
              ),
              lifecycleReads,
              limiter: new RateLimiter(redis),
            }),
        },
        {
          provide: WidgetEmailCodeService,
          inject: [WidgetGate, WidgetConversationsService, REDIS],
          useFactory: (gate: WidgetGate, conversations: WidgetConversationsService, redis: Redis) =>
            new WidgetEmailCodeService({
              gate,
              conversations,
              keyring,
              limiter: new RateLimiter(redis),
              log: logger,
            }),
        },
        {
          provide: WidgetCsatService,
          inject: [WidgetGate, WidgetConversationsService, REDIS],
          useFactory: (gate: WidgetGate, conversations: WidgetConversationsService, redis: Redis) =>
            new WidgetCsatService({
              gate,
              conversations,
              repository: new CsatRepository(),
              broadcast: new RedisWidgetBroadcast(redis),
            }),
        },
        {
          provide: WidgetUploadsService,
          inject: [WidgetGate, WidgetConversationsService],
          useFactory: (gate: WidgetGate, conversations: WidgetConversationsService) =>
            new WidgetUploadsService({
              gate,
              conversations,
              media: new MediaService(media, storage),
              attachments: media,
              widget,
            }),
        },
        {
          provide: WIDGET_STREAM_TIMINGS,
          useValue: options.streamTimings ?? DEFAULT_STREAM_TIMINGS,
        },
        { provide: LOGGER, useValue: logger },
        WidgetLifecycle,
        WidgetGateway,
      ],
    };
  }
}
