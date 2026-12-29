import { createKeyring, type Env } from '@helpdock/config';
import type { ConnectionTransport } from '@helpdock/connections';
import type { Db } from '@helpdock/db';
import { type DynamicModule, Module } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { RateLimiter } from '../auth/rate-limit.js';
import type { Logger } from '../logging/logger.js';
import { createConnectionDestinationCheck } from './connection-destination.js';
import { createConnectionLookups } from './connection-lookups.js';
import { ConnectionsController } from './connections.controller.js';
import { ConnectionsRepository } from './connections.repository.js';
import { ConnectionsService } from './connections.service.js';
import { ConnectionLookupService } from './lookup.service.js';
import { CustomerRecordsController } from './records.controller.js';
import { CustomerRecordsService } from './records.service.js';
import { SallaController } from './salla.controller.js';
import { SallaService } from './salla.service.js';
import { SallaWebhookController } from './salla-webhook.controller.js';
import { ShopController } from './shop.controller.js';
import { ShopService } from './shop.service.js';
import { WooCommerceController } from './woocommerce.controller.js';
import { WooCommerceService } from './woocommerce.service.js';
import { WooCommerceApprovals } from './woocommerce-approvals.js';
import { WooCommerceCallbackController } from './woocommerce-callback.controller.js';

/**
 * M24-01, M24-02: connected systems and the customer records card. The
 * assistant (M24-09) builds its own look-up service in the worker from the
 * same parts (`connection-lookups.ts`).
 */

export interface ConnectionsModuleOptions {
  readonly env: Env;
  readonly db: Db;
  readonly redis: Redis;
  readonly logger: Logger;
  /** The outbound request, which suites replace with a stand-in system. */
  readonly transport?: ConnectionTransport;
}

@Module({})
// biome-ignore lint/complexity/noStaticOnlyClass: a Nest module is a decorated class; `forRoot` is the framework's own shape for a dynamic one.
export class ConnectionsModule {
  static forRoot({
    env,
    db,
    redis,
    logger,
    transport = {},
  }: ConnectionsModuleOptions): DynamicModule {
    const keyring = createKeyring(env);
    const repository = new ConnectionsRepository();
    const approvals = new WooCommerceApprovals(redis, env.APP_URL);
    const { lookups, outbound, credentials } = createConnectionLookups({
      env,
      db,
      redis,
      log: logger,
      transport,
    });
    const checkDestination = createConnectionDestinationCheck({
      allowCidrs: env.OUTBOUND_ALLOW_CIDRS,
    });

    return {
      module: ConnectionsModule,
      controllers: [
        ConnectionsController,
        CustomerRecordsController,
        WooCommerceController,
        WooCommerceCallbackController,
        ShopController,
        SallaController,
        SallaWebhookController,
      ],
      providers: [
        { provide: ConnectionLookupService, useValue: lookups },
        {
          provide: ConnectionsService,
          useValue: new ConnectionsService({
            db,
            repository,
            keyring,
            lookups,
            approvals,
            checkDestination,
          }),
        },
        {
          provide: WooCommerceService,
          useValue: new WooCommerceService({ db, repository, keyring, approvals }),
        },
        {
          provide: SallaService,
          useValue: new SallaService({ db, repository, keyring, appUrl: env.APP_URL }),
        },
        {
          provide: ShopService,
          useValue: new ShopService({
            db,
            repository,
            lookups,
            credentials,
            transport: outbound,
          }),
        },
        { provide: RateLimiter, useValue: new RateLimiter(redis) },
        {
          provide: CustomerRecordsService,
          useValue: new CustomerRecordsService({
            db,
            repository,
            lookups,
            limiter: new RateLimiter(redis),
          }),
        },
      ],
    };
  }
}
