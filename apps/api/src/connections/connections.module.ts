import { createKeyring, type Env } from '@helpdock/config';
import type { ConnectionTransport } from '@helpdock/connections';
import type { Db } from '@helpdock/db';
import { type DynamicModule, Module } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { RateLimiter } from '../auth/rate-limit.js';
import type { Logger } from '../logging/logger.js';
import { createConnectionDestinationCheck } from './connection-destination.js';
import { ConnectionsController } from './connections.controller.js';
import { ConnectionsRepository } from './connections.repository.js';
import { ConnectionsService } from './connections.service.js';
import { createCredentialStore } from './credential-store.js';
import { ConnectionLookupService } from './lookup.service.js';
import { CustomerRecordsController } from './records.controller.js';
import { CustomerRecordsService } from './records.service.js';

/**
 * M24-01, M24-02: connected systems and the customer records card. The look-up
 * service is exported for the assistant (M24-09).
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
    const lookups = new ConnectionLookupService({
      redis,
      keyring,
      limiter: new RateLimiter(redis),
      log: logger,
      credentials: (brandId, connection) =>
        createCredentialStore({ db, keyring, repository, brandId, connection }),
      transport: {
        ...transport,
        policy: {
          allowCidrs: env.OUTBOUND_ALLOW_CIDRS,
          // DOMAIN-RULES §13: every blocked attempt is logged with where it went.
          onBlocked: ({ code, host, address }) =>
            logger.warn({ code, host, address }, 'connected system address refused'),
          ...transport.policy,
        },
      },
    });
    const checkDestination = createConnectionDestinationCheck({
      allowCidrs: env.OUTBOUND_ALLOW_CIDRS,
    });

    return {
      module: ConnectionsModule,
      controllers: [ConnectionsController, CustomerRecordsController],
      providers: [
        { provide: ConnectionLookupService, useValue: lookups },
        {
          provide: ConnectionsService,
          useValue: new ConnectionsService({
            db,
            repository,
            keyring,
            lookups,
            checkDestination,
          }),
        },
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
      exports: [ConnectionLookupService],
    };
  }
}
