import type {
  NotificationList,
  NotificationPreferencesView,
  PushSubscriptionView,
} from '@helpdock/schemas';
import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Post,
  Put,
  Query,
  Req,
} from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import { ZodSerializerDto, ZodValidationPipe } from 'nestjs-zod';
import { requireStaffPrincipalId } from '../auth/principal.js';
import { Authenticated, Requires } from '../auth/route-declaration.js';
import { callerFamilyOf } from '../auth/session/caller-family.js';
import type { SigningKeys } from '../auth/session/signing-keys.js';
import { getTx, requireRequestContext } from '../context/request-context.js';
import {
  NotificationBrandParamDto,
  NotificationListDto,
  NotificationListQueryDto,
  NotificationParamDto,
  NotificationPreferencesUpdateDto,
  NotificationPreferencesViewDto,
  PushSubscriptionCreateDto,
  PushSubscriptionDto,
  PushSubscriptionParamDto,
  PushTestRequestDto,
} from './dto.js';
import { NotificationsService, type PanelContext } from './notifications.service.js';

export const NOTIFICATION_SIGNING_KEYS = Symbol('helpdock.notification-signing-keys');

/**
 * The bell and its panel (M3-07, artboard `AdminNotifications`). Brand-scoped:
 * the panel lists the brand on screen, and each row's ticket is read under the
 * reader's own department policy.
 *
 * `ticket:read`, which every role holds, because a notification is about a
 * ticket and being told about one is reading it. Marking one read writes only
 * the reader's own row, like saving a personal view does.
 */
@Controller('api/brands/:brandId/notifications')
export class NotificationsController {
  readonly #notifications: NotificationsService;

  constructor(@Inject(NotificationsService) notifications: NotificationsService) {
    this.#notifications = notifications;
  }

  @Get()
  @Requires('ticket:read')
  @ZodSerializerDto(NotificationListDto)
  list(
    @Param(new ZodValidationPipe(NotificationBrandParamDto)) _params: NotificationBrandParamDto,
    @Query(new ZodValidationPipe(NotificationListQueryDto)) query: NotificationListQueryDto,
  ): Promise<NotificationList> {
    return this.#notifications.list(requirePanelContext(), query);
  }

  @Post('read-all')
  @Requires('ticket:read')
  @HttpCode(HttpStatus.NO_CONTENT)
  async readAll(
    @Param(new ZodValidationPipe(NotificationBrandParamDto)) _params: NotificationBrandParamDto,
  ): Promise<void> {
    await this.#notifications.markAllRead(requirePanelContext());
  }

  @Post(':notificationId/read')
  @Requires('ticket:read')
  @HttpCode(HttpStatus.NO_CONTENT)
  async read(
    @Param(new ZodValidationPipe(NotificationParamDto)) { notificationId }: NotificationParamDto,
  ): Promise<void> {
    await this.#notifications.markRead(requirePanelContext(), notificationId);
  }

  /** "Send a test" on the Notifications tab: brand-scoped because the outbox is. */
  @Post('test-push')
  @Requires('ticket:read')
  @HttpCode(HttpStatus.ACCEPTED)
  async testPush(
    @Param(new ZodValidationPipe(NotificationBrandParamDto)) _params: NotificationBrandParamDto,
    @Body(new ZodValidationPipe(PushTestRequestDto)) body: PushTestRequestDto,
  ): Promise<void> {
    await this.#notifications.testPush(requirePanelContext(), body.subscriptionId);
  }

  /** "Send me a test email" on the Notifications tab: to the caller's own address only. */
  @Post('test-email')
  @Requires('ticket:read')
  @HttpCode(HttpStatus.NO_CONTENT)
  async testEmail(
    @Param(new ZodValidationPipe(NotificationBrandParamDto)) _params: NotificationBrandParamDto,
  ): Promise<void> {
    await this.#notifications.testEmail(requirePanelContext());
  }
}

/**
 * The Notifications tab of Your account (`/settings/account/notifications`). Not brand-scoped:
 * one person is told the same way in every brand, and a browser subscribes
 * once. Like the rest of `/api/me`, every route acts on the caller alone.
 */
@Controller('api/me')
export class NotificationPreferencesController {
  readonly #notifications: NotificationsService;
  readonly #keys: SigningKeys;

  constructor(
    @Inject(NotificationsService) notifications: NotificationsService,
    @Inject(NOTIFICATION_SIGNING_KEYS) keys: SigningKeys,
  ) {
    this.#notifications = notifications;
    this.#keys = keys;
  }

  @Get('notification-preferences')
  @Authenticated()
  @ZodSerializerDto(NotificationPreferencesViewDto)
  preferences(): Promise<NotificationPreferencesView> {
    return this.#notifications.preferences(getTx(), userId(), targetBrandId());
  }

  @Put('notification-preferences')
  @Authenticated()
  @ZodSerializerDto(NotificationPreferencesViewDto)
  updatePreferences(
    @Body(new ZodValidationPipe(NotificationPreferencesUpdateDto))
    body: NotificationPreferencesUpdateDto,
  ): Promise<NotificationPreferencesView> {
    return this.#notifications.updatePreferences(getTx(), userId(), body, targetBrandId());
  }

  @Post('push-subscriptions')
  @Authenticated()
  @ZodSerializerDto(PushSubscriptionDto)
  async subscribe(
    @Body(new ZodValidationPipe(PushSubscriptionCreateDto)) body: PushSubscriptionCreateDto,
    @Req() request: FastifyRequest,
  ): Promise<PushSubscriptionView> {
    const familyId = await callerFamilyOf(request, this.#keys);
    return this.#notifications.addSubscription(getTx(), userId(), body, familyId);
  }

  /** Reported by the admin when it starts with push on (M17-08). */
  @Post('push-subscriptions/:subscriptionId/seen')
  @Authenticated()
  @HttpCode(HttpStatus.OK)
  @ZodSerializerDto(PushSubscriptionDto)
  async seen(
    @Param(new ZodValidationPipe(PushSubscriptionParamDto))
    { subscriptionId }: PushSubscriptionParamDto,
    @Req() request: FastifyRequest,
  ): Promise<PushSubscriptionView> {
    const familyId = await callerFamilyOf(request, this.#keys);
    return this.#notifications.markSubscriptionSeen(getTx(), userId(), subscriptionId, familyId);
  }

  @Delete('push-subscriptions/:subscriptionId')
  @Authenticated()
  @HttpCode(HttpStatus.NO_CONTENT)
  async unsubscribe(
    @Param(new ZodValidationPipe(PushSubscriptionParamDto))
    { subscriptionId }: PushSubscriptionParamDto,
  ): Promise<void> {
    await this.#notifications.removeSubscription(getTx(), userId(), subscriptionId);
  }
}

/** The guard has already refused anything but a staff principal with a session. */
const userId = (): string => requireStaffPrincipalId(requireRequestContext().principal);

/** The brand the request names, if any: it sets the time zone the digest hour is shown in. */
const targetBrandId = (): string | null => requireRequestContext().targetBrandId;

/** The request's transaction, brand and staff member. An api key has no bell. */
const requirePanelContext = (): PanelContext => {
  const request = requireRequestContext();
  const principal = request.principal;
  const brandId = request.targetBrandId;

  if (principal?.type !== 'staff' || brandId === null || principal.brands[brandId] === undefined) {
    throw new ForbiddenException('Notifications belong to staff');
  }

  return { tx: getTx(), brandId, userId: principal.id };
};
