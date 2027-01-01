import type { Env, Keyring, Settings } from '@helpdock/config';
import { createKeyring, decodeMasterKey } from '@helpdock/config';
import type { Db } from '@helpdock/db';
import { type DynamicModule, Module } from '@nestjs/common';
import type { Redis } from 'ioredis';
import type { CustomFetch } from 'openid-client';
import type { Logger } from '../logging/logger.js';
import { DB, ENV, REDIS, SETTINGS } from '../runtime/tokens.js';
import { SsoIdentityService } from '../sso/identity.service.js';
import { SsoSignInPolicy } from '../sso/sign-in-policy.js';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { DbAuthAuditTrail } from './auth-audit.js';
import { OutboxAuthMail } from './auth-email.js';
import { EmailTokenStore } from './email-token.store.js';
import { ExchangeStore } from './exchange.store.js';
import { OauthService } from './oauth/oauth.service.js';
import { OauthIdentityRepository } from './oauth/oauth-identity.repository.js';
import { PasskeyRepository } from './passkeys/passkey.repository.js';
import { PasskeyService } from './passkeys/passkey.service.js';
import { InstallPasskeysController, PasskeysController } from './passkeys/passkeys.controller.js';
import { PasswordHasher } from './password.js';
import { RateLimiter } from './rate-limit.js';
import { sessionLifetime } from './session/lifetime.js';
import { DbSessionPushDevices } from './session/push-revocation.js';
import { RefreshStore } from './session/refresh-store.js';
import { SessionService } from './session/session.service.js';
import type { SigningKeys } from './session/signing-keys.js';
import { StaffRepository } from './staff.repository.js';
import { TotpChallengeStore } from './totp/challenge-store.js';
import { TotpRotationStore } from './totp/rotation-store.js';
import { TrustedDeviceStore } from './totp/trusted-device.js';
import { TotpStepStore } from './totp/used-steps.js';
import { WebAuthnCeremonyStore } from './webauthn/ceremony-store.js';
import { RpIdPinStore } from './webauthn/rp-id-pin.js';
import { WebAuthnService } from './webauthn/webauthn.service.js';

/**
 * M0-05. Everything under `/api/auth`, plus the pieces `bootstrap.ts` needs to
 * build the principal resolver before Nest exists.
 *
 * The services are wired by hand rather than with constructor injection because
 * their dependencies — the signing keys, the master key, the Redis client —
 * arrive from boot as values, and a factory per service would be the same
 * wiring written twice.
 */

export interface AuthModuleOptions {
  /** Loaded, or generated, by boot: see `session/signing-keys.ts`. */
  readonly signingKeys: SigningKeys;
  /**
   * The process logger. It arrives as a value rather than through the injector
   * because `LOGGER` is a provider of `AppModule` itself, which an imported
   * module cannot see, and because boot has it in hand already.
   */
  readonly logger: Logger;
  /** Stands in for Entra in suites; boot leaves it out and the SSRF-safe transport is used. */
  readonly oauthTransport?: CustomFetch;
}

export interface AuthRuntime {
  readonly sessions: SessionService;
  readonly auth: AuthService;
  readonly sso: SsoIdentityService;
  readonly ssoPolicy: SsoSignInPolicy;
  readonly passkeys: PasskeyService;
  /**
   * Exported because the first-run wizard hashes the install admin's password
   * (M0-08). One instance per process holds the pepper, so a second hasher
   * would be a second place `APP_MASTER_KEY` is decoded.
   */
  readonly hasher: PasswordHasher;
}

/** Builds the auth object graph, once per process. */
export const createAuthRuntime = ({
  env,
  db,
  redis,
  settings,
  logger,
  signingKeys,
  keyring = createKeyring(env),
  oauthTransport,
}: {
  readonly env: Env;
  readonly db: Db;
  readonly redis: Redis;
  readonly settings: Settings;
  readonly logger: Logger;
  readonly signingKeys: SigningKeys;
  readonly keyring?: Keyring;
  /** Replaces the SSRF-safe transport of Microsoft's flow. Tests only: they stand in for Entra. */
  readonly oauthTransport?: CustomFetch;
}): AuthRuntime => {
  const masterKey = decodeMasterKey(env.APP_MASTER_KEY);
  /* c8 ignore next 3 -- `loadEnv` has already refused anything that is not a 32-byte key. */
  if (masterKey === undefined) {
    throw new TypeError('APP_MASTER_KEY is not 32 bytes of base64');
  }

  const staff = new StaffRepository({ db });
  const refresh = new RefreshStore(redis, sessionLifetime(env));
  const previousMasterKey =
    env.APP_MASTER_KEY_PREVIOUS === undefined
      ? undefined
      : decodeMasterKey(env.APP_MASTER_KEY_PREVIOUS);
  const hasher = new PasswordHasher(masterKey, previousMasterKey);
  const audit = new DbAuthAuditTrail({ db, logger });

  const sessions = new SessionService({
    staff,
    refresh,
    redis,
    keys: signingKeys,
    logger,
    appUrl: env.APP_URL,
    settings,
    audit,
    pushDevices: new DbSessionPushDevices(db),
  });

  const sso = new SsoIdentityService({ db, sessions, redis, settings });
  const ssoPolicy = new SsoSignInPolicy({ db, settings, keyring });
  const limiter = new RateLimiter(redis);
  const webauthn = new WebAuthnService({
    appUrl: env.APP_URL,
    ceremonies: new WebAuthnCeremonyStore(redis),
    pin: new RpIdPinStore({ db, settings }),
  });
  const passkeyRows = new PasskeyRepository({ db });
  const auth = new AuthService({
    sso,
    ssoPolicy,
    staff,
    sessions,
    hasher,
    challenges: new TotpChallengeStore(redis),
    steps: new TotpStepStore(redis),
    rotations: new TotpRotationStore(redis),
    trustedDevices: new TrustedDeviceStore({ redis, masterKey }),
    tokens: new EmailTokenStore(redis),
    exchanges: new ExchangeStore(redis),
    limiter,
    oauth: new OauthService({
      settings,
      redis,
      logger,
      appUrl: env.APP_URL,
      ...(oauthTransport === undefined ? {} : { transport: oauthTransport }),
    }),
    oauthIdentities: new OauthIdentityRepository({ db }),
    webauthn,
    passkeys: passkeyRows,
    settings,
    keyring,
    mail: new OutboxAuthMail({ db, keyring, staff }),
    audit,
    logger,
    appUrl: env.APP_URL,
  });

  const passkeys = new PasskeyService({
    auth,
    webauthn,
    passkeys: passkeyRows,
    ssoPolicy,
    limiter,
    signingKeys,
    logger,
  });

  return { sessions, auth, hasher, sso, ssoPolicy, passkeys };
};

/** The whole graph, built once per process and shared by both providers below. */
export const AUTH_RUNTIME = Symbol('helpdock.auth-runtime');

@Module({})
// biome-ignore lint/complexity/noStaticOnlyClass: a Nest module is a decorated class; `forRoot` is the framework's own shape for a dynamic one.
export class AuthModule {
  static forRoot(options: AuthModuleOptions): DynamicModule {
    return {
      module: AuthModule,
      /**
       * Global because the credential services are cross-cutting: M0-06's
       * account routes change a password and turn a second factor off, and
       * they must do it through the same `AuthService` — the same pepper, the
       * same keyring, the same decoy hash — rather than through a second graph
       * built beside it. `AuthModule.forRoot` is called once per process, and
       * a second call would silently produce that second graph.
       */
      global: true,
      controllers: [AuthController, PasskeysController, InstallPasskeysController],
      providers: [
        {
          provide: SsoIdentityService,
          inject: [AUTH_RUNTIME],
          useFactory: (runtime: AuthRuntime) => runtime.sso,
        },
        {
          provide: SsoSignInPolicy,
          inject: [AUTH_RUNTIME],
          useFactory: (runtime: AuthRuntime) => runtime.ssoPolicy,
        },
        {
          provide: AUTH_RUNTIME,
          inject: [ENV, DB, REDIS, SETTINGS],
          useFactory: (env: Env, db: Db, redis: Redis, settings: Settings): AuthRuntime =>
            createAuthRuntime({
              env,
              db,
              redis,
              settings,
              logger: options.logger,
              signingKeys: options.signingKeys,
              ...(options.oauthTransport === undefined
                ? {}
                : { oauthTransport: options.oauthTransport }),
            }),
        },
        {
          provide: AuthService,
          inject: [AUTH_RUNTIME],
          useFactory: (runtime: AuthRuntime): AuthService => runtime.auth,
        },
        {
          provide: PasskeyService,
          inject: [AUTH_RUNTIME],
          useFactory: (runtime: AuthRuntime): PasskeyService => runtime.passkeys,
        },
        {
          provide: SessionService,
          inject: [AUTH_RUNTIME],
          useFactory: (runtime: AuthRuntime): SessionService => runtime.sessions,
        },
        {
          provide: PasswordHasher,
          inject: [AUTH_RUNTIME],
          useFactory: (runtime: AuthRuntime): PasswordHasher => runtime.hasher,
        },
      ],
      exports: [
        AuthService,
        PasskeyService,
        SessionService,
        PasswordHasher,
        SsoIdentityService,
        SsoSignInPolicy,
      ],
    };
  }
}
