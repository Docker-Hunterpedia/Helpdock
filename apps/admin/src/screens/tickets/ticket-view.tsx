import { dir, staffLocaleOf } from '@helpdock/i18n';
import type {
  Attachment,
  Macro,
  MessageCreateRequest,
  RenderedMacro,
  TicketDetail,
  TicketMergeResult,
  TicketMessage,
  TicketPriority,
  TicketSplitRequest,
  TicketUpdateRequest,
} from '@helpdock/schemas';
import { DEFAULT_CONTENT_POLICY } from '@helpdock/schemas';
import { Box, Button, Drawer, Typography } from '@mui/material';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Clock, GitMerge, Split, TicketIcon } from 'lucide-react';
import { type ReactNode, useCallback, useEffect, useMemo, useState } from 'react';
import { useT } from '../../app/i18n.js';
import { usePreferences } from '../../app/providers.tsx';
import { useSemanticTokens } from '../../app/tokens.js';
import {
  useAttachmentUploader,
  useContactsApi,
  useSession,
  useTicketingApi,
  useTicketsApi,
} from '../../auth/session.tsx';
import { isUploadError, wouldAccept } from '../../media/upload.js';
import { EmptyState } from '../../shell/empty-state.tsx';
import { isTicketingError } from '../../ticketing/api.js';
import { usePriorityLabel } from '../../ticketing/priority-labels.tsx';
import { refusalCopy } from '../../ticketing/refusal-copy.js';
import { isReplyTargetError, isTicketLifecycleError } from '../../tickets/api.js';
import type { FromChoice } from '../../tickets/composer-drafts.js';
import { fieldLabelOf, ticketFieldsFor } from '../../tickets/custom-values.js';
import { ticketKeys } from '../../tickets/keys.js';
import {
  type StagedMacro,
  type StagingLookups,
  setsStatus,
  withInserted,
} from '../../tickets/macro-staging.js';
import { mergeCandidates, visibleLinks } from '../../tickets/merge.js';
import {
  acknowledgedBy,
  type PendingAction,
  type PendingMessage,
  pendingReducer,
} from '../../tickets/pending.js';
import {
  quotePreview,
  type ReplyTargetAction,
  recipientsNote,
  replyTargetReducer,
} from '../../tickets/reply-target.js';
import { applyCatchUp, buildThread } from '../../tickets/thread.js';
import { AlertBanner } from '../../ui/alert-banner.tsx';
import { useToast } from '../../ui/toasts.tsx';
import { useHistoryLayer } from '../../ui/use-history-layer.js';
import { CustomerRecordsCard } from '../connections/customer-records-card.tsx';
import { useTicketAi } from './ai/use-ticket-ai.tsx';
import { useTicketAssist } from './assist/use-ticket-assist.tsx';
import { TranscriptsProvider } from './assist/voice-transcript.tsx';
import { CloseGateDialog } from './close-gate-dialog.tsx';
import { Composer, type ComposerMode, type ComposerProps } from './composer.tsx';
import { previousTickets } from './contact-history.js';
import { CsatCard } from './csat-card.tsx';
import { DETAILS_WIDTH, DetailsPanel, type DetailsPanelProps } from './details-panel.tsx';
import { assigneeName, staffName } from './directory.js';
import {
  isolate,
  messageTime,
  paragraph,
  statusName,
  ticketReference,
  wakeTime,
} from './format.js';
import { LogTimeDialog } from './log-time-dialog.tsx';
import { MacroPicker } from './macro-picker.tsx';
import { MergeDialog } from './merge-dialog.tsx';
import { MergedIntoBanner } from './merged-block.tsx';
import { MESSAGE_MAX_WIDTH } from './message-bubble.tsx';
import { useTicketMeta } from './meta/use-ticket-meta.tsx';
import { PhonePlaceholder, PhoneTicket, type PhoneTicketNav } from './phone/phone-ticket.tsx';
import { PortalCard } from './portal-card.tsx';
import type { ComposerReplyTo } from './reply-to-strip.tsx';
import { RoutingTrail } from './routing-trail.tsx';
import { SnoozeControl } from './snooze/snooze-control.tsx';
import { SnoozedStrip } from './snooze/snoozed-strip.tsx';
import { SplitDialog } from './split-dialog.tsx';
import { StagedMacroChips } from './staged-macro.tsx';
import { ChannelIdentityCard } from './telegram/channel-identity-card.tsx';
import { useTicketTelegram } from './telegram/use-ticket-telegram.tsx';
import { emailSenderName as emailSenderOf, Thread, type ThreadNames } from './thread.tsx';
import type { TicketAction } from './ticket-actions-menu.tsx';
import { type ListToggle, TicketHeader } from './ticket-header.tsx';
import { closeStatusOf, type DetailsRequest, useTicketShortcuts } from './ticket-shortcuts.js';
import { TicketViewSkeleton } from './ticket-skeletons.tsx';
import { TimeCard } from './time-card.tsx';
import { loggableSeconds } from './time-format.js';
import { useComposerDraft } from './use-composer-draft.tsx';
import { useComposerInline } from './use-composer-inline.js';
import { useSpamActions } from './use-spam-actions.tsx';
import { useTicketActivity } from './use-ticket-activity.js';
import { useTicketEmail } from './use-ticket-email.tsx';
import { useTicketRoom } from './use-ticket-realtime.js';
import { useTicketTags } from './use-ticket-tags.js';
import { useTicketTimer } from './use-ticket-timer.js';
import { useTimeEntries } from './use-time-entries.js';
import type { WorkspaceData } from './use-workspace-data.js';

/**
 * One ticket: the header, the thread and the composer, with the details panel
 * beside them or in a drawer.
 *
 * The optimistic half follows DOMAIN-RULES §7 exactly. A send draws its bubble
 * at once and holds a client-generated `clientId`; the bubble says "sending"
 * until the response carries a `seq`, and "not sent, retry" when ten seconds
 * pass without one. Retrying re-posts the *same* `clientId`, which the api
 * de-duplicates on `(conversation_id, client_id)` — so a retry of a request
 * that actually succeeded returns the original message rather than posting a
 * second one.
 */

const EXPIRY_TICK_MS = 1000;

/** How many tickets the merge dialog offers at once; the search narrows the rest. */
const MERGE_SEARCH_LIMIT = 8;

/** The most of the ticket column the composer takes before it scrolls inside (M14-19). */
const COMPOSER_CAP = '45cqh';

export function TicketView({
  brandId,
  ticketId,
  directory,
  viewer,
  now,
  detailsInDrawer,
  detailsButtonInHeader = true,
  listToggle,
  detailsOpen,
  onDetailsOpenChange,
  onGoToList,
  onOpenTicket,
  phone,
}: {
  readonly brandId: string;
  readonly ticketId: string;
  readonly directory: WorkspaceData;
  readonly viewer: { readonly id: string; readonly name: string };
  readonly now: number;
  readonly detailsInDrawer: boolean;
  /** M14-22: false when the page draws the Details button itself (the narrow bar). */
  readonly detailsButtonInHeader?: boolean;
  /** M14-30: the header's hide/show-list button; absent unless the list sits beside the ticket. */
  readonly listToggle?: ListToggle | undefined;
  readonly detailsOpen: boolean;
  onDetailsOpenChange(open: boolean): void;
  onGoToList(): void;
  /** M1-09: where a merge or a split sends the reader afterwards. */
  onOpenTicket(ticketId: string): void;
  /** M17-07: set below 600 px, where the ticket is a screen of its own. */
  readonly phone?: PhoneTicketNav | undefined;
}): ReactNode {
  const t = useT();
  const priorityLabel = usePriorityLabel();
  const tokens = useSemanticTokens();
  const { locale } = usePreferences();
  const api = useTicketsApi();
  const contactsApi = useContactsApi();
  const ticketingApi = useTicketingApi();
  const uploader = useAttachmentUploader();
  const queryClient = useQueryClient();
  const toast = useToast();

  // Held above this keyed view, so leaving the ticket keeps what was being written.
  const composer = useComposerDraft(brandId, ticketId);
  const { mode, body, thenStatusId, replyTarget, attachments, staged, pending } = composer.draft;
  const uploading = composer.draft.uploads > 0;
  const { set } = composer;
  const setMode = (next: ComposerMode): void => {
    set('mode', next);
  };
  const setBody = (next: string | ((held: string) => string)): void => {
    set('body', next);
  };
  const setThenStatusId = (next: string): void => {
    set('thenStatusId', next);
  };
  const setAttachments = (next: (held: readonly Attachment[]) => readonly Attachment[]): void => {
    set('attachments', next);
  };
  const setStaged = (
    next: StagedMacro | null | ((held: StagedMacro | null) => StagedMacro | null),
  ): void => {
    set('staged', next);
  };
  // M14-31: the customer email the reply answers; the draft above is never touched by it.
  const dispatchTarget = (action: ReplyTargetAction): void => {
    set('replyTarget', (held) => replyTargetReducer(held, action));
  };
  const dispatch = (action: PendingAction): void => {
    set('pending', (held) => pendingReducer(held, action));
  };
  // M1-09: the ⋯ menu's two dialogs, and what the merge search last asked for.
  const [dialog, setDialog] = useState<'merge' | 'split' | null>(null);
  /** M14-17. The close a required field stopped: the status asked for, and the keys still empty. */
  const [gate, setGate] = useState<{ statusId: string; keys: readonly string[] } | null>(null);
  const [gateRepeated, setGateRepeated] = useState(false);
  const [mergeTerm, setMergeTerm] = useState('');
  // M3-06: the macro picker, what an applied macro has staged, and which
  // pending send carries which macro — kept by `clientId`, so a retry of a
  // failed send runs the same actions with the same reply.
  const [picking, setPicking] = useState(false);
  // M14-19: where the composer's lists float, outside its scrolling box.
  const [listHost, setListHost] = useState<HTMLElement | null>(null);
  const [collapseSignal, setCollapseSignal] = useState(0);
  // Changes when `r` or `n` was pressed, which is what moves the caret.
  const [focusSignal, setFocusSignal] = useState<number | undefined>(undefined);
  // The Internal note tab leaves the email being answered behind: a note answers no one.
  const changeMode = (next: ComposerMode): void => {
    setMode(next);
    if (next === 'note') {
      dispatchTarget({ type: 'clear' });
    }
  };
  const [detailsRequest, setDetailsRequest] = useState<DetailsRequest | null>(null);

  const detail = useQuery({
    queryKey: ticketKeys.detail(brandId, ticketId),
    queryFn: () => api.ticket(brandId, ticketId),
  });
  const activityHistory = useTicketActivity(api, brandId, ticketId, detail.data);
  // M14-08. Keyed by the ticket's `updatedAt` too, so a rule or the rotation
  // moving the ticket while it is open reads the trail again; the trail read
  // before stays on screen meanwhile, but never another ticket's.
  const routing = useQuery({
    queryKey: [...ticketKeys.routing(brandId, ticketId), detail.data?.ticket.updatedAt],
    queryFn: () => api.routing(brandId, ticketId),
    enabled: detail.data !== undefined,
    retry: false,
    placeholderData: (previous, previousQuery) =>
      previousQuery?.queryKey[3] === ticketId ? previous : undefined,
  });

  // M17-07: the writing screen, which is only ever shown below 600 px.
  const writing = useHistoryLayer('write');
  // "Is replying" while the composer holds something unsent (M1-09), which
  // below 600 px means on the writing screen.
  const { viewers } = useTicketRoom(
    brandId,
    ticketId,
    viewer.id,
    body.trim() === '' || (phone !== undefined && !writing.open) ? 'viewing' : 'replying',
  );

  // M2-05: the composer's email mode and the thread's delivery marks.
  const chooseFrom = useCallback(
    (choice: FromChoice | null) => {
      set('from', choice);
    },
    [set],
  );
  const ticketEmail = useTicketEmail(brandId, ticketId, detail.data?.ticket.channel ?? '', {
    choice: composer.draft.from,
    choose: chooseFrom,
  });
  const ticketTelegram = useTicketTelegram(brandId, ticketId, detail.data?.ticket.channel ?? '');
  const telegramChat = ticketTelegram.context;

  const mergeSearch = useQuery({
    queryKey: ticketKeys.list(brandId, { q: mergeTerm.trim(), limit: MERGE_SEARCH_LIMIT }),
    queryFn: () =>
      api.list(brandId, {
        ...(mergeTerm.trim() === '' ? {} : { q: mergeTerm.trim() }),
        limit: MERGE_SEARCH_LIMIT,
      }),
    enabled: dialog === 'merge',
  });

  // M1-11: "Mark as spam" / "Not spam" in the header menu, and its dialog.
  const spam = useSpamActions(brandId, detail.data?.ticket);

  /**
   * The brand's content policy, for the picker's courtesy check. It is the
   * brand read M1-01 added rather than a copy of the defaults: a brand that
   * has turned video off must not be offered a video picker that then fails.
   */
  const brand = useQuery({
    queryKey: ['brand', brandId],
    queryFn: () => ticketingApi.brand(brandId),
    staleTime: 60_000,
    retry: false,
  });
  const policy = brand.data?.settings.contentPolicy ?? DEFAULT_CONTENT_POLICY;

  // M1-12. The Time card, its timer and "Log time…" exist only while the
  // brand tracks time; a Viewer reads the card and cannot write to it.
  const { role } = useSession().user;
  const tracking = brand.data?.settings.timeTrackingEnabled === true;
  const timerWithComposer = brand.data?.settings.timerStartsWithComposer === true;
  const canWrite = role !== 'viewer';
  // M7-06: the auto-reply's log, the paused strip and the "AI on this ticket" card.
  const ticketAi = useTicketAi({
    brandId,
    ticket: detail.data?.ticket,
    canWrite,
    now,
  });
  const timer = useTicketTimer(ticketId, Date.now, {
    read: () => composer.read().timer,
    save: (held) => {
      set('timer', held);
    },
  });

  // M1-15: the tags row and the editable custom fields. The definitions share
  // the Custom fields tab's key, so an edit there is what the panel draws next.
  const tags = useTicketTags(brandId, ticketId, directory.tags);
  const fieldDefs = useQuery({
    queryKey: ['custom-fields', brandId],
    queryFn: () => ticketingApi.customFields(brandId),
    staleTime: 60_000,
  });
  const saveCustom = useMutation({
    mutationFn: (custom: Record<string, unknown>) => api.update(brandId, ticketId, { custom }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ticketKeys.detail(brandId, ticketId) });
      toast({ tone: 'success', message: t('tickets:toast.updated') });
    },
  });
  const time = useTimeEntries(brandId, ticketId, tracking);
  const [logOpen, setLogOpen] = useState(false);

  const contactId = detail.data?.ticket.contactId ?? null;

  const contact = useQuery({
    queryKey: ['contact', brandId, contactId],
    queryFn: () => contactsApi.contact(brandId, contactId ?? ''),
    enabled: contactId !== null,
  });

  /**
   * The contact's other tickets for the details panel, and how many the
   * viewer's departments exclude (DOMAIN-RULES §1.2). The timeline is the one
   * read that answers both.
   */
  const timeline = useQuery({
    queryKey: ['contact-timeline', brandId, contactId],
    queryFn: () => contactsApi.timeline(brandId, contactId ?? ''),
    enabled: contactId !== null,
  });

  // A "sending" that has gone quiet for ten seconds is not sent (§7).
  useEffect(() => {
    if (!pending.some((message) => message.state === 'sending')) {
      return;
    }

    const timer = setInterval(() => {
      set('pending', (held) => pendingReducer(held, { type: 'expired', now: Date.now() }));
    }, EXPIRY_TICK_MS);

    return () => {
      clearInterval(timer);
    };
  }, [pending, set]);

  const messages = detail.data?.messages.messages ?? [];

  // Whatever the server's own copy has arrived for, this screen stops drawing.
  useEffect(() => {
    for (const clientId of acknowledgedBy(pending, messages)) {
      set('pending', (held) => pendingReducer(held, { type: 'acknowledged', clientId }));
    }
  }, [pending, messages, set]);

  const send = useMutation({
    mutationFn: async (message: PendingMessage) => {
      const request: MessageCreateRequest = {
        kind: message.kind,
        bodyHtml: message.bodyHtml,
        clientId: message.clientId,
        ...(message.attachmentIds.length === 0
          ? {}
          : { attachmentIds: [...message.attachmentIds] }),
        ...(message.timeSpentSeconds === undefined
          ? {}
          : { timeSpentSeconds: message.timeSpentSeconds }),
        ...(message.emailFrom === undefined ? {} : { emailFrom: message.emailFrom }),
        ...(message.kind === 'public' && message.replyToMessageId !== undefined
          ? { replyToMessageId: message.replyToMessageId }
          : {}),
      };
      const { macro } = message;
      if (macro === undefined) {
        return api.reply(brandId, ticketId, request);
      }

      // M3-06: the reply and the kept actions in one request, one entry.
      const result = await api.runMacro(brandId, ticketId, {
        macroId: macro.macro.id,
        actions: [...macro.actions],
        reply: request,
      });
      /* c8 ignore next 3 -- a run with a reply always answers with it. */
      if (result.message === null) {
        throw new Error('The macro run answered without the reply it was sent');
      }

      return result.message;
    },
    onSuccess: async (saved, message) => {
      const { macro } = message;
      dispatch({ type: 'acknowledged', clientId: message.clientId });
      queryClient.setQueryData<TicketDetail>(ticketKeys.detail(brandId, ticketId), (held) =>
        held === undefined
          ? held
          : {
              ...held,
              messages: {
                ...held.messages,
                messages: applyCatchUp(held.messages.messages, [saved]),
              },
            },
      );
      toast({
        tone: 'success',
        message: t(message.kind === 'note' ? 'tickets:toast.noted' : 'tickets:toast.replied'),
      });
      // The next reply starts compact (M14-19).
      setCollapseSignal(Date.now());

      // "Then set status" is applied after the send, never with it: a status
      // moved by a reply that never left would be a lie about what happened.
      // A macro's own status wins over "Then set status" (artboard
      // `AdminComposerMacros`), so the second is not sent at all. "Send and
      // close" is "Then set status" with the close status (M14-01).
      const after = message.close ? (closeStatusOf(directory.statuses)?.id ?? '') : thenStatusId;
      if (after !== '' && !setsStatus(macro ?? null)) {
        await update.mutateAsync({ statusId: after });
      }
      // A status picked since for the next reply stays.
      set('thenStatusId', (held) => (held === thenStatusId ? '' : held));

      if (macro !== undefined) {
        // Using one moves it up the picker's order (M14-14).
        await queryClient.invalidateQueries({ queryKey: ['macros', brandId] });
      }
      await queryClient.invalidateQueries({ queryKey: ticketKeys.detail(brandId, ticketId) });
      await queryClient.invalidateQueries({ queryKey: ticketKeys.lists(brandId) });
      await ticketEmail.refresh();
      await ticketTelegram.refresh();
      await ticketMeta.refresh();
      if (message.timeSpentSeconds !== undefined) {
        await time.refresh();
      }
    },
    onError: (error, message) => {
      // Nothing on screen shows a send that failed for a ticket the agent has left.
      const elsewhere = !composer.onScreen();
      const sayElsewhere = (): void => {
        const reference = detail.data === undefined ? '' : ticketReference(detail.data.ticket);
        toast({
          tone: 'danger',
          message: t('tickets:toast.sendFailedElsewhere', { reference: isolate(reference) }),
        });
      };
      // A refused reply goes back into the composer only while the composer is free: nothing
      // typed or attached since, and no note begun (a note must never turn into a reply).
      // One write: a draft blank for a moment would be dropped with its sender and status.
      const restore = (goneMessageId?: string): boolean => {
        const now = composer.read();
        if (now.body.trim() !== '' || now.attachments.length > 0 || now.mode !== 'reply') {
          dispatch({ type: 'failed', clientId: message.clientId });
          return false;
        }
        composer.update((held) => ({
          ...held,
          pending: pendingReducer(held.pending, { type: 'discarded', clientId: message.clientId }),
          body: message.bodyText,
          attachments: message.files ?? [],
          staged: message.macro ?? held.staged,
          replyTarget:
            goneMessageId === undefined
              ? held.replyTarget
              : replyTargetReducer(held.replyTarget, { type: 'gone', messageId: goneMessageId }),
        }));
        return true;
      };
      // M17-07: below 600 px the strip that explains a refusal is on the writing
      // screen. With that closed, the text going back into the draft is said here.
      const unseen = phone !== undefined && !writing.open;
      const sayKept = (): void => {
        toast({ tone: 'danger', message: t('tickets:phone.keptInDraft') });
      };
      // M10-06: the reply window closed while the agent was writing. The api
      // wrote nothing, and the strip now says so, so there is nothing to retry.
      if (ticketMeta.refused(error)) {
        const restored = restore();
        if (elsewhere) {
          sayElsewhere();
        } else if (restored && unseen) {
          sayKept();
        }
        return;
      }
      // M14-31: the email it answered is gone; nothing was sent. The text goes back
      // into the composer under a strip that says so, to be cleared or moved.
      if (isReplyTargetError(error) && message.replyToMessageId !== undefined) {
        const restored = restore(message.replyToMessageId);
        if (elsewhere) {
          sayElsewhere();
        } else if (!restored) {
          toast({ tone: 'danger', message: t('tickets:replyTo.unavailable') });
        } else if (unseen) {
          sayKept();
        }
        return;
      }
      dispatch({ type: 'failed', clientId: message.clientId });
      if (elsewhere) {
        sayElsewhere();
        return;
      }
      toast({
        tone: 'danger',
        message:
          isTicketingError(error) && error.reason === 'macro-changed'
            ? t(refusalCopy(error.reason))
            : t('tickets:toast.sendFailed'),
      });
    },
  });

  /** M3-06: a macro with no reply runs the moment it is applied. */
  const runNow = useMutation({
    mutationFn: (macro: Macro) =>
      api.runMacro(brandId, ticketId, { macroId: macro.id, actions: [...macro.actions] }),
    onSuccess: async (_result, macro) => {
      await queryClient.invalidateQueries({ queryKey: ticketKeys.detail(brandId, ticketId) });
      await queryClient.invalidateQueries({ queryKey: ticketKeys.lists(brandId) });
      await queryClient.invalidateQueries({ queryKey: ['macros', brandId] });
      toast({ tone: 'success', message: t('macros:toast.applied', { name: macro.name }) });
    },
    onError: (error: unknown) => {
      refused(error);
    },
  });

  const applyMacro = (macro: Macro, rendered: RenderedMacro | null): void => {
    setPicking(false);
    if (rendered === null) {
      runNow.mutate(macro);
      return;
    }

    setMode('reply');
    setBody((held) => withInserted(held, rendered.text));
    setStaged({ macro: { id: macro.id, name: macro.name }, actions: macro.actions });
  };

  /**
   * A refusal a person can act on gets its sentence: the lifecycle's (M1-08,
   * M1-09) or the ticketing settings' (M1-07's assignee rules); anything else,
   * the one for failure.
   *
   * A close the required-to-close fields stopped (M14-17) names the fields by
   * label. A person's own close opens the "Fill in before closing" dialog
   * instead; this is the sentence for a macro, which has no dialog.
   */
  const closeGateLabels = (keys: readonly string[]): string =>
    new Intl.ListFormat(locale, { type: 'conjunction' }).format(
      keys.map((key) => fieldLabelOf(fieldDefs.data?.fields ?? [], key, locale)),
    );

  const refused = (error: unknown): void => {
    if (isTicketLifecycleError(error) && error.reason === 'fields-required-to-close') {
      toast({
        tone: 'danger',
        message: t('tickets:lifecycle.fields-required-to-close', {
          fields: closeGateLabels(error.fields),
        }),
      });

      return;
    }

    toast({
      tone: 'danger',
      message: isTicketLifecycleError(error)
        ? t(`tickets:lifecycle.${error.reason}`)
        : isTicketingError(error)
          ? t(refusalCopy(error.reason))
          : t('tickets:toast.failed'),
    });
  };

  // M14-14: the lists `/` and `{{` open under the composer's text.
  const composerInline = useComposerInline({
    brandId,
    ticketId,
    departmentId: detail.data?.ticket.departmentId ?? '',
    departmentName:
      directory.departments.find((row) => row.id === detail.data?.ticket.departmentId)?.name ??
      null,
    reference: detail.data === undefined ? '' : ticketReference(detail.data.ticket),
    brandName: brand.data?.name ?? null,
    contact:
      contact.data === undefined
        ? null
        : {
            name: contact.data.name,
            // `{{contact.email}}` is an address, not a phone number or chat id.
            email: emailOf(contact.data),
          },
    viewerName: viewer.name,
    locale: contact.data?.locale ?? brand.data?.defaultLocale ?? 'en',
    body,
    setBody,
    setStaged,
    runNow: (macro) => {
      runNow.mutate(macro);
    },
    onError: refused,
  });

  const update = useMutation({
    mutationFn: (patch: TicketUpdateRequest) => api.update(brandId, ticketId, patch),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ticketKeys.detail(brandId, ticketId) });
      await queryClient.invalidateQueries({ queryKey: ticketKeys.lists(brandId) });
      // A new assignee moves two people's counts in the picker.
      await queryClient.invalidateQueries({ queryKey: ticketKeys.assignables(brandId) });
      toast({ tone: 'success', message: t('tickets:toast.updated') });
    },
    onError: (error, patch) => {
      // M14-17: a close the required-to-close fields stopped opens the dialog
      // that fills them in and closes in one request.
      if (
        isTicketLifecycleError(error) &&
        error.reason === 'fields-required-to-close' &&
        patch.statusId !== undefined
      ) {
        setGate({ statusId: patch.statusId, keys: error.fields });
        return;
      }
      refused(error);
    },
  });

  // M14-02. `null` wakes the ticket now; an instant snoozes it or moves its time.
  const [snoozeSignal, setSnoozeSignal] = useState(0);
  const snooze = useMutation({
    mutationFn: (until: string | null) => api.update(brandId, ticketId, { snoozedUntil: until }),
    onSuccess: async (updated) => {
      await queryClient.invalidateQueries({ queryKey: ticketKeys.detail(brandId, ticketId) });
      await queryClient.invalidateQueries({ queryKey: ticketKeys.lists(brandId) });
      await queryClient.invalidateQueries({ queryKey: ticketKeys.counts(brandId) });
      toast({
        tone: 'success',
        message:
          updated.snoozedUntil == null
            ? t('tickets:snooze.toast.woke')
            : t('tickets:snooze.toast.snoozed', {
                time: isolate(wakeTime(updated.snoozedUntil, locale, Date.now())),
              }),
      });
    },
    onError: refused,
  });

  /** Both tickets moved, so both reads, every list and every count are stale. */
  const refreshPair = async (result: TicketMergeResult): Promise<void> => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ticketKeys.detail(brandId, result.primary.id) }),
      queryClient.invalidateQueries({ queryKey: ticketKeys.detail(brandId, result.secondary.id) }),
      queryClient.invalidateQueries({ queryKey: ticketKeys.lists(brandId) }),
      queryClient.invalidateQueries({ queryKey: ticketKeys.counts(brandId) }),
    ]);
  };

  const merge = useMutation({
    mutationFn: (primaryTicketId: string) => api.merge(brandId, ticketId, { primaryTicketId }),
    onSuccess: async (result) => {
      setDialog(null);
      await refreshPair(result);
      toast({
        tone: 'success',
        message: t('tickets:toast.merged', { reference: ticketReference(result.primary) }),
      });
      // The ticket that stays open is where the work continues.
      onOpenTicket(result.primary.id);
    },
    onError: refused,
  });

  const unmerge = useMutation({
    mutationFn: (secondaryId: string) => api.unmerge(brandId, secondaryId),
    onSuccess: async (result) => {
      await refreshPair(result);
      toast({
        tone: 'success',
        message: t('tickets:toast.unmerged', { reference: ticketReference(result.secondary) }),
      });
    },
    onError: refused,
  });

  const split = useMutation({
    mutationFn: (request: TicketSplitRequest) => api.split(brandId, ticketId, request),
    onSuccess: async (created) => {
      setDialog(null);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ticketKeys.detail(brandId, ticketId) }),
        queryClient.invalidateQueries({ queryKey: ticketKeys.lists(brandId) }),
        queryClient.invalidateQueries({ queryKey: ticketKeys.counts(brandId) }),
      ]);
      toast({
        tone: 'success',
        message: t('tickets:toast.created', { reference: ticketReference(created.ticket) }),
      });
      onOpenTicket(created.ticket.id);
    },
    onError: refused,
  });

  /** M1-07: the picker's options for the department the ticket is in now. */
  const departmentId = detail.data?.ticket.departmentId;
  const assignable = useQuery({
    queryKey: ticketKeys.assignable(brandId, departmentId ?? ''),
    queryFn: () => api.assignable(brandId, departmentId ?? ''),
    enabled: departmentId !== undefined,
    staleTime: 30_000,
    retry: false,
  });

  // The Participants card's own query, so naming a coworker costs no second read.
  const participants = useQuery({
    queryKey: ticketKeys.participants(brandId, ticketId),
    queryFn: () => api.participants(brandId, ticketId),
  });
  const names = useMemo<ThreadNames>(
    () => ({
      nameFor: (authorType, authorId) => {
        if (authorId === null) {
          return null;
        }
        // The customer side of a thread is the ticket's own contact: the
        // embedded name first, which arrives with the ticket, then the full
        // read, which also knows the address.
        if (authorType === 'contact' || authorType === 'customer') {
          if (authorId === contact.data?.id) {
            return contact.data.name;
          }
          if (authorId === detail.data?.ticket.contact?.id) {
            return detail.data.ticket.contact.name;
          }
          // Somebody else on the ticket: a coworker who answered in the portal.
          return participants.data?.ccs.find((cc) => cc.contactId === authorId)?.name ?? null;
        }
        if (authorId === viewer.id) {
          return viewer.name;
        }

        return directory.staff.find((member) => member.userId === authorId)?.name ?? null;
      },
      addressFor: (authorId) =>
        authorId !== null && authorId === contact.data?.id
          ? (contact.data.primaryIdentity?.value ?? null)
          : null,
      staffName: (userId) => {
        if (userId === null) {
          return null;
        }
        if (userId === viewer.id) {
          return viewer.name;
        }

        return directory.staff.find((member) => member.userId === userId)?.name ?? null;
      },
      statusFor: (id) => {
        const found = directory.statuses.find((status) => status.id === id);
        return found === undefined ? null : statusName(found, locale);
      },
      fieldLabel: (key) => fieldLabelOf(fieldDefs.data?.fields ?? [], key, locale),
    }),
    [directory, viewer, contact.data, detail.data, participants.data, fieldDefs.data, locale],
  );

  // M10-08: the Meta half of a WhatsApp, Messenger or Instagram ticket.
  const ticketMeta = useTicketMeta({
    brandId,
    ticketId,
    channel: detail.data?.ticket.channel ?? '',
    customerName: contact.data?.name ?? detail.data?.ticket.contact?.name ?? null,
    viewerName: viewer.name,
    brandName: brand.data?.name ?? null,
    messages,
    authorOf: (message) => names.nameFor(message.authorType, message.authorId),
  });

  // M7-05, M7-08, M7-09: agent assist, "Show redacted" and voice transcripts.
  const assist = useTicketAssist({
    compact: phone !== undefined,
    brandId,
    ticketId,
    ticket: detail.data?.ticket,
    reference: detail.data === undefined ? '' : ticketReference(detail.data.ticket),
    canWrite,
    mode,
    body,
    setBody,
    contactLocale: staffLocaleOf(contact.data?.locale ?? brand.data?.defaultLocale ?? 'en'),
    customerLocale: contact.data?.locale ?? brand.data?.defaultLocale ?? 'en',
    tags: directory.tags,
    departments: directory.departments,
    updateTicket: (patch) => update.mutateAsync(patch),
    setTags: (tagIds) => tags.mutateAsync([...tagIds]),
  });

  // M14-01. Attached before the returns below, as every hook is; with no
  // ticket read yet there is nothing to act on, so nothing is attached.
  const shortcutTicket = detail.data?.ticket;
  const closeStatus = closeStatusOf(directory.statuses);
  useTicketShortcuts({
    writable:
      canWrite && shortcutTicket !== undefined && (detail.data?.mergedInto ?? null) === null,
    onCompose: (next) => {
      changeMode(next);
      setFocusSignal(Date.now());
      if (phone !== undefined) {
        writing.show();
      }
    },
    onDetails: (control) => {
      // A phone has its own sheet; the drawer must not be left open for later.
      if (detailsInDrawer && phone === undefined) {
        onDetailsOpenChange(true);
      }
      setDetailsRequest({ control, at: Date.now() });
    },
    onMacros: () => {
      setPicking((open) => !open);
    },
    onSnooze:
      shortcutTicket?.status.systemState === 'closed'
        ? null
        : () => {
            setSnoozeSignal(Date.now());
          },
    onClose:
      closeStatus === null || shortcutTicket?.status.systemState === 'closed'
        ? null
        : () => {
            update.mutate({ statusId: closeStatus.id });
          },
  });

  if (detail.isError) {
    const failure = (
      <Box sx={{ padding: 8 }}>
        <EmptyState
          icon={TicketIcon}
          heading={t('tickets:error.ticketHeading')}
          body={t('tickets:error.ticketBody')}
          action={
            <Button variant="outlined" onClick={onGoToList}>
              {t('tickets:error.backToList')}
            </Button>
          }
        />
      </Box>
    );

    return phone === undefined ? (
      failure
    ) : (
      <PhonePlaceholder {...phone}>{failure}</PhonePlaceholder>
    );
  }

  const ticket = detail.data?.ticket;
  if (ticket === undefined) {
    const loading = (
      <Box aria-busy="true">
        <TicketViewSkeleton />
      </Box>
    );

    return phone === undefined ? (
      loading
    ) : (
      <PhonePlaceholder {...phone}>{loading}</PhonePlaceholder>
    );
  }

  const merged = detail.data?.merged ?? [];
  const mergedInto = detail.data?.mergedInto ?? null;
  const items = buildThread(messages, activityHistory.entries, pending, merged);

  // M1-09's two come first; Log time (M1-12) and Mark as spam (M1-11) follow,
  // in the artboard's order. A merged ticket's state is its primary's, so it
  // offers neither merge nor split: the api would refuse both.
  const mergeActions: readonly TicketAction[] =
    ticket.mergedIntoId === null
      ? [
          {
            id: 'merge',
            label: t('tickets:actions.merge'),
            icon: GitMerge,
            onSelect: () => {
              setMergeTerm('');
              setDialog('merge');
            },
          },
          {
            id: 'split',
            label: t('tickets:actions.split'),
            icon: Split,
            onSelect: () => {
              setDialog('split');
            },
          },
        ]
      : [];
  // The list embeds each ticket's contact (M1-15), so a candidate names its own.
  const candidates = mergeSearch.data?.tickets ?? [];
  const contactName = (id: string | null): string | null => {
    if (id === null) {
      return null;
    }
    const embedded = [ticket, ...candidates].find((row) => row.contact?.id === id)?.contact;

    return embedded?.name ?? (id === contact.data?.id ? contact.data.name : null);
  };
  const agents = assignable.data?.agents ?? [];
  const headerViewers = viewers.map(({ userId, activity }) => ({
    name: staffName(userId, { agents, staff: directory.staff, viewer }),
    activity,
  }));
  const departmentName = directory.departments.find(
    (department) => department.id === ticket.departmentId,
  )?.name;
  // M3-06: how a staged action names what it moves.
  const lookups: StagingLookups = {
    viewerId: viewer.id,
    statusName: (id) => {
      const found = directory.statuses.find((status) => status.id === id);
      return found === undefined ? '—' : statusName(found, locale);
    },
    tagName: (id) => {
      const found = directory.tags.find((tag) => tag.id === id);
      return found === undefined
        ? '—'
        : locale === 'ar' && found.nameAr !== null
          ? found.nameAr
          : found.name;
    },
    personName: (id) =>
      names.staffName(id) ?? agents.find((agent) => agent.userId === id)?.name ?? '—',
    teamName: () => t('macros:staged.aTeam'),
    priorityName: priorityLabel,
  };

  const copyLink = async (link: string): Promise<void> => {
    try {
      await navigator.clipboard.writeText(link);
      toast({ tone: 'success', message: t('tickets:csat.copied') });
    } catch {
      toast({ tone: 'danger', message: t('tickets:csat.copyFailed') });
    }
  };

  // Paused while the request is out, and reset only once it is logged: a
  // failed log keeps what the timer counted.
  const logTimer = (): void => {
    const seconds = loggableSeconds(timer.seconds);
    if (seconds === null) {
      return;
    }

    timer.pause();
    time.log.mutate(
      { seconds },
      {
        onSuccess: () => {
          timer.take();
        },
      },
    );
  };

  const csat = detail.data?.csat ?? null;
  const routingCard = (
    <RoutingTrail
      routing={routing.data}
      failed={routing.isError}
      now={now}
      onRetry={() => {
        void routing.refetch();
      }}
    />
  );
  const timeCard = tracking ? (
    <TimeCard
      entries={time.entries.data}
      failed={time.entries.isError}
      timer={timer}
      viewerId={viewer.id}
      canWrite={canWrite}
      canDeleteAny={role === 'admin' || role === 'teamLeader'}
      busy={time.log.isPending || time.remove.isPending}
      now={now}
      onLogTimer={logTimer}
      onAddManually={() => {
        setLogOpen(true);
      }}
      onDelete={(entry) => {
        time.remove.mutate(entry.id);
      }}
    />
  ) : null;
  const csatCard =
    csat === null ? null : (
      <CsatCard
        csat={csat}
        onCopy={(link) => {
          void copyLink(link);
        }}
      />
    );
  const portalCard =
    brand.data?.settings.portal.enabled === true && detail.data?.portal !== undefined ? (
      <PortalCard ticketId={ticketId} portal={detail.data.portal} canWrite={canWrite} />
    ) : null;
  const cards = (
    <>
      {routingCard}
      {timeCard}
      {assist.fieldsCard}
      {csatCard}
      {ticketAi.card}
      {portalCard}
    </>
  );

  const logTimeActions: readonly TicketAction[] =
    tracking && canWrite
      ? [
          {
            id: 'log-time',
            label: t('tickets:header.logTime'),
            icon: Clock,
            onSelect: () => {
              setLogOpen(true);
            },
          },
        ]
      : [];

  const detailsProps: DetailsPanelProps = {
    ticket,
    contact: contact.data ?? null,
    contactHistory: timeline.isError
      ? 'failed'
      : timeline.data === undefined
        ? 'loading'
        : previousTickets(timeline.data, ticket.id),
    statuses: directory.statuses,
    departments: directory.departments,
    related: detail.data?.related ?? [],
    assignee: {
      name: assigneeName(ticket.assigneeId, { agents, staff: directory.staff, viewer }),
      agents,
      loadCap: assignable.data?.loadCap ?? null,
      unavailable: assignable.isError,
    },
    now,
    busy: update.isPending,
    sla: detail.data?.sla,
    canConfigure: role === 'admin' || role === 'teamLeader',
    cards,
    channelIdentity:
      telegramChat === undefined ? (
        ticketMeta.identity
      ) : (
        <ChannelIdentityCard context={telegramChat} />
      ),
    records: (
      // Keyed, so a number looked up on one ticket is not shown on the next.
      <CustomerRecordsCard
        key={`${ticketId}:${ticket.departmentId}:${ticket.contactId}`}
        brandId={brandId}
        subject={{
          kind: 'ticket',
          id: ticketId,
          departmentId: ticket.departmentId,
          contactId: ticket.contactId,
        }}
        canFindByNumber={canWrite}
      />
    ),
    brandTags: directory.tags,
    customFields: ticketFieldsFor(
      fieldDefs.data?.fields ?? [],
      role === 'admin' || role === 'teamLeader',
    ),
    canWrite,
    request: detailsRequest,
    onRequestHandled: () => {
      setDetailsRequest(null);
    },
    onTagsChange: (tagIds) => {
      tags.mutate(tagIds);
    },
    onCustomSave: async (key, value) => {
      await saveCustom.mutateAsync({ [key]: value });
    },
    onChange: (patch) => {
      update.mutate(patchOf(patch));
    },
  };

  const details = <DetailsPanel {...detailsProps} />;

  // M14-31: the Reply button on a customer's email points the composer at it.
  const replyToEmail = (message: TicketMessage): void => {
    setMode('reply');
    dispatchTarget({ type: 'point', messageId: message.id });
    setFocusSignal(Date.now());
    if (phone !== undefined) {
      writing.show();
    }
  };
  const targetMessage =
    replyTarget.messageId === null
      ? undefined
      : messages.find((message) => message.id === replyTarget.messageId);
  const composerReplyTo: ComposerReplyTo | undefined =
    mode !== 'reply' || replyTarget.messageId === null
      ? undefined
      : {
          name: targetMessage === undefined ? '' : emailSenderOf(targetMessage, names),
          time:
            targetMessage === undefined ? '' : messageTime(targetMessage.createdAt, locale, now),
          quote: targetMessage === undefined ? '' : quotePreview(targetMessage.bodyText),
          recipients: recipientsNote(
            targetMessage,
            targetMessage === undefined ? '' : emailSenderOf(targetMessage, names),
            ticketEmail.composer,
          ),
          // An email that vanished from the thread cannot be quoted either.
          unavailable: replyTarget.unavailable || targetMessage === undefined,
          onClear: () => {
            dispatchTarget({ type: 'clear' });
          },
        };

  const queueSend = ({ close = false }: { readonly close?: boolean } = {}): void => {
    const text = body.trim();
    if (text === '') {
      return;
    }

    // The timer stops with the send and its time goes with the reply (M1-12).
    const spent = tracking ? loggableSeconds(timer.take()) : null;

    const message: PendingMessage = {
      clientId: crypto.randomUUID(),
      kind: mode === 'note' ? 'note' : 'public',
      bodyHtml: paragraph(text),
      bodyText: text,
      attachmentIds: attachments.map((attachment) => attachment.id),
      ...(spent === null ? {} : { timeSpentSeconds: spent }),
      ...(mode === 'reply' && replyTarget.messageId !== null
        ? { replyToMessageId: replyTarget.messageId }
        : {}),
      ...(mode === 'reply' && ticketEmail.emailFrom !== undefined
        ? { emailFrom: ticketEmail.emailFrom }
        : {}),
      ...(mode === 'reply' && staged !== null ? { macro: staged } : {}),
      ...(attachments.length > 0 ? { files: attachments } : {}),
      ...(close ? { close } : {}),
      createdAt: new Date().toISOString(),
      sentAt: Date.now(),
      state: 'sending',
    };

    if (message.macro !== undefined) {
      setStaged(null);
    }
    dispatch({ type: 'queued', message });
    setBody('');
    setAttachments(() => []);
    dispatchTarget({ type: 'clear' });
    send.mutate(message);
  };

  /**
   * Each file goes up as it is chosen. The policy check first, so a file the
   * brand would refuse costs no bytes; the api applies the same rules to the
   * presign request and again to the stored object.
   */
  const attach = async (files: readonly File[]): Promise<void> => {
    set('uploads', (held) => held + 1);
    try {
      for (const file of files) {
        const verdict = wouldAccept(policy, file);
        if (!verdict.ok) {
          toast({ tone: 'danger', message: t(`tickets:attachments.${verdict.problem}`) });
          continue;
        }

        try {
          const uploaded = await uploader.upload({ brandId, ticketId, file });
          setAttachments((held) => [...held, uploaded]);
        } catch (error) {
          toast({
            tone: 'danger',
            message: t(
              isUploadError(error)
                ? `tickets:attachments.${error.problem}`
                : 'tickets:attachments.upload_failed',
            ),
          });
        }
      }
    } finally {
      set('uploads', (held) => Math.max(0, held - 1));
    }
  };

  const banners = (
    <>
      {/* M1-09: above the thread rather than in it, so "this ticket was
            merged" stays in view however far the thread is scrolled. */}
      {mergedInto === null ? null : (
        <Box sx={{ paddingInline: 5, paddingBlockStart: 4 }}>
          <MergedIntoBanner
            mergedInto={mergedInto}
            names={names}
            now={now}
            busy={unmerge.isPending}
            onUnmerge={() => {
              unmerge.mutate(ticketId);
            }}
          />
        </Box>
      )}

      {/* M14-02: above the thread too, so what wakes this ticket stays in view. */}
      {ticket.snoozedUntil == null ? null : (
        <Box sx={{ paddingInline: 5, paddingBlockStart: 4 }}>
          <SnoozedStrip
            by={names.nameFor('staff', ticket.snoozedBy ?? null)}
            until={isolate(wakeTime(ticket.snoozedUntil, locale, now))}
            canWake={canWrite && mergedInto === null}
            busy={snooze.isPending}
            onWake={() => {
              snooze.mutate(null);
            }}
          />
        </Box>
      )}
    </>
  );

  const stagedChips =
    staged === null ? null : (
      <StagedMacroChips
        staged={staged}
        ticket={ticket}
        lookups={lookups}
        onRemove={(index) => {
          setStaged((held) =>
            held === null
              ? held
              : { ...held, actions: held.actions.filter((_action, at) => at !== index) },
          );
        }}
        onClear={() => {
          setStaged(null);
        }}
      />
    );
  const macroPicker = (done?: () => void): ReactNode => (
    <MacroPicker
      brandId={brandId}
      ticket={ticket}
      departmentName={departmentName ?? ''}
      contactLocale={contact.data?.locale ?? brand.data?.defaultLocale ?? 'en'}
      contactName={contact.data?.name ?? null}
      lookups={lookups}
      onApply={(macro, rendered) => {
        applyMacro(macro, rendered);
        done?.();
      }}
      onClose={() => {
        setPicking(false);
        done?.();
      }}
    />
  );
  const composerProps: ComposerProps = {
    mode,
    body,
    recipient: contact.data?.name ?? null,
    statuses: directory.statuses,
    thenStatusId,
    busy: send.isPending,
    attachments,
    uploading,
    // Until the brand read answers, the defaults are what the picker
    // measures against; the api is the one that decides either way.
    attachmentsEnabled: !brand.isPending || brand.isError,
    focusSignal,
    collapseSignal,
    suggestionHost: listHost,
    onModeChange: changeMode,
    onBodyChange: setBody,
    onThenStatusChange: setThenStatusId,
    onAttach: (files) => {
      void attach(files);
    },
    onRemoveAttachment: (attachmentId) => {
      setAttachments((held) => held.filter((row) => row.id !== attachmentId));
    },
    onSend: () => {
      queueSend();
    },
    onSendAndClose:
      closeStatus === null
        ? undefined
        : () => {
            queueSend({ close: true });
          },
    email: ticketEmail.composer,
    replyTo: composerReplyTo,
    meta: ticketMeta.composer,
    telegram:
      telegramChat === undefined
        ? undefined
        : { bot: telegramChat.bot.username, username: telegramChat.username },
    macrosOpen: picking,
    inline: canWrite ? composerInline : undefined,
    assist: assist.menu,
    suggestion: assist.composerCard,
    ...(canWrite
      ? {
          onOpenMacros: () => {
            setPicking((open) => !open);
          },
        }
      : {}),
    onBodyFocus: () => {
      if (tracking && timerWithComposer && canWrite && !timer.running) {
        timer.start();
      }
    },
  };
  const thread = (
    <>
      {/* Focusable because it scrolls: a region a mouse can scroll and a
            keyboard cannot is WCAG 2.1.1 (DESIGN §10). */}
      <Box
        tabIndex={0}
        aria-label={t('tickets:thread.label')}
        sx={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: 5 }}
      >
        {assist.summary === null || (phone !== undefined && writing.open) ? null : (
          <Box sx={{ maxWidth: MESSAGE_MAX_WIDTH, marginInline: 'auto', marginBlockEnd: 4 }}>
            {assist.summary}
          </Box>
        )}
        <TranscriptsProvider value={assist.transcripts}>
          {activityHistory.older || activityHistory.hasOlder ? (
            <Box sx={{ display: 'grid', gap: 2, marginBlockEnd: 4 }}>
              <Typography
                variant="caption"
                color="text.secondary"
                role={activityHistory.loading ? 'status' : undefined}
              >
                {t(
                  activityHistory.loading
                    ? 'tickets:thread.activityLoading'
                    : activityHistory.older
                      ? 'tickets:thread.olderActivityCaption'
                      : 'tickets:thread.latestActivityCaption',
                )}
              </Typography>
              {activityHistory.failed ? (
                <AlertBanner tone="danger">{t('tickets:thread.activityFailed')}</AlertBanner>
              ) : null}
              <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 2 }}>
                <Button
                  disabled={!activityHistory.older || activityHistory.loading}
                  onClick={activityHistory.loadNewer}
                >
                  {t('tickets:thread.newerActivity')}
                </Button>
                <Button
                  disabled={!activityHistory.hasOlder || activityHistory.loading}
                  onClick={activityHistory.loadOlder}
                >
                  {t('tickets:thread.olderActivity')}
                </Button>
                {activityHistory.older ? (
                  <Button onClick={activityHistory.latest}>
                    {t('tickets:thread.latestActivity')}
                  </Button>
                ) : null}
              </Box>
            </Box>
          ) : null}
          <Thread
            items={items}
            names={names}
            now={now}
            merges={{
              ticketId,
              merged,
              links: visibleLinks(detail.data?.related ?? []),
              busy: unmerge.isPending,
              onUnmerge: (secondaryId) => {
                unmerge.mutate(secondaryId);
              },
              // M2-04: "Merge into HD-1042…" on the threading-mismatch line.
              onMergeInto: (reference) => {
                setMergeTerm(reference);
                setDialog('merge');
              },
            }}
            deliveryFooter={(message) =>
              ticketEmail.deliveryFooter(message) ??
              ticketTelegram.deliveryFooter(message) ??
              ticketMeta.deliveryFooter(message)
            }
            telegram={ticketTelegram.thread}
            meta={ticketMeta.thread}
            assist={assist.thread}
            ai={ticketAi.thread}
            replyTo={
              canWrite && ticketEmail.composer !== undefined && mergedInto === null
                ? {
                    activeId: mode === 'reply' ? replyTarget.messageId : null,
                    onReply: replyToEmail,
                  }
                : undefined
            }
            onRetry={(message) => {
              dispatch({ type: 'retried', clientId: message.clientId, now: Date.now() });
              send.mutate({ ...message, state: 'sending', sentAt: Date.now() });
            }}
            onDiscard={(message) => {
              dispatch({ type: 'discarded', clientId: message.clientId });
            }}
          />
        </TranscriptsProvider>
      </Box>
    </>
  );

  const dialogs = (
    <>
      {spam.dialog}
      {assist.dialog}

      <CloseGateDialog
        open={gate !== null}
        reference={isolate(ticketReference(ticket))}
        fields={ticketFieldsFor(fieldDefs.data?.fields ?? [], true).filter((field) =>
          gate?.keys.includes(field.key),
        )}
        stored={ticket.custom}
        busy={update.isPending}
        stillEmpty={gateRepeated && gate !== null ? closeGateLabels(gate.keys) : null}
        onSubmit={(custom) => {
          if (gate === null) {
            return;
          }
          setGateRepeated(false);
          update.mutate(
            { statusId: gate.statusId, custom },
            {
              onSuccess: () => {
                setGate(null);
              },
              onError: (error) => {
                if (isTicketLifecycleError(error) && error.reason === 'fields-required-to-close') {
                  setGateRepeated(true);
                }
              },
            },
          );
        }}
        onClose={() => {
          setGate(null);
          setGateRepeated(false);
        }}
      />

      <MergeDialog
        open={dialog === 'merge'}
        ticket={ticket}
        candidates={mergeCandidates(candidates, ticket.id)}
        departments={directory.departments}
        contactName={contactName}
        busy={merge.isPending}
        initialTerm={mergeTerm}
        onTermChange={setMergeTerm}
        onSubmit={(primaryTicketId) => {
          merge.mutate(primaryTicketId);
        }}
        onClose={() => {
          setDialog(null);
        }}
      />
      <SplitDialog
        open={dialog === 'split'}
        messages={messages.filter((message) => message.kind !== 'system')}
        departments={directory.departments}
        defaultDepartmentId={ticket.departmentId}
        defaultPriority={ticket.priority}
        authorOf={(message) =>
          names.nameFor(message.authorType, message.authorId) ??
          t(`tickets:thread.${message.authorType === 'staff' ? 'staff' : 'contact'}`)
        }
        now={now}
        busy={split.isPending}
        onSubmit={(request) => {
          split.mutate(request);
        }}
        onClose={() => {
          setDialog(null);
        }}
      />

      <LogTimeDialog
        open={logOpen}
        reference={ticketReference(ticket)}
        viewerName={viewer.name}
        busy={time.log.isPending}
        onClose={() => {
          setLogOpen(false);
        }}
        onSubmit={(request) => {
          time.log.mutate(request, {
            onSuccess: () => {
              setLogOpen(false);
            },
          });
        }}
      />
    </>
  );

  if (phone !== undefined) {
    return (
      <PhoneTicket
        {...phone}
        ticket={ticket}
        departmentName={departmentName}
        channelHandle={telegramChat?.username ?? undefined}
        channelAccount={ticketMeta.account}
        pinnedField={fieldDefs.data?.fields.find((def) => def.pinned && def.target === 'ticket')}
        viewers={headerViewers}
        now={now}
        draft={composer.draft}
        writing={writing}
        // The api refuses a viewer's reply, so nothing to write with is offered.
        composer={mergedInto === null && canWrite ? composerProps : null}
        onMode={changeMode}
        picking={picking}
        onPickingChange={setPicking}
        actions={[...mergeActions, ...logTimeActions, ...spam.items]}
        snooze={
          canWrite && mergedInto === null && ticket.status.systemState !== 'closed'
            ? {
                brandId,
                busy: snooze.isPending,
                signal: snoozeSignal,
                onSnooze: (until) => {
                  snooze.mutate(until);
                },
              }
            : undefined
        }
        banners={banners}
        thread={thread}
        summary={assist.summary}
        strips={
          mergedInto === null ? (
            <>
              {ticketAi.strip === null ? null : (
                <Box sx={{ paddingInline: 4, paddingBlockEnd: 3 }}>{ticketAi.strip}</Box>
              )}
              {ticketMeta.strip}
            </>
          ) : null
        }
        stagedChips={stagedChips}
        macroPicker={macroPicker}
        details={detailsProps}
        cards={{
          routing: routingCard,
          time: timeCard,
          fields: assist.fieldsCard,
          csat: csatCard,
          ai: ticketAi.card,
          portal: portalCard,
        }}
        closeFields={ticketFieldsFor(fieldDefs.data?.fields ?? [], true)}
        dialogs={dialogs}
      />
    );
  }

  return (
    <Box sx={{ flex: 1, minHeight: 0, display: 'flex' }}>
      <Box
        sx={{
          flex: 1,
          minWidth: 0,
          display: 'flex',
          flexDirection: 'column',
          minHeight: 0,
          // M14-19: the composer's cap is a share of this column, whatever the
          // screen's height (`COMPOSER_CAP`).
          containerType: 'size',
        }}
      >
        <TicketHeader
          ticket={ticket}
          departmentName={departmentName}
          channelHandle={telegramChat?.username ?? undefined}
          channelAccount={ticketMeta.account}
          pinnedField={fieldDefs.data?.fields.find((def) => def.pinned && def.target === 'ticket')}
          viewers={headerViewers}
          now={now}
          showDetailsButton={detailsInDrawer && detailsButtonInHeader}
          listToggle={listToggle}
          // One menu (the artboard's panel 2): Merge, Split, Log time, then
          // Mark as spam behind its divider.
          actions={[...mergeActions, ...logTimeActions, ...spam.items]}
          onShowDetails={() => {
            onDetailsOpenChange(true);
          }}
          snooze={
            canWrite && mergedInto === null && ticket.status.systemState !== 'closed' ? (
              <SnoozeControl
                brandId={brandId}
                ticketId={ticketId}
                busy={snooze.isPending}
                openSignal={snoozeSignal}
                onSnooze={(until) => {
                  snooze.mutate(until);
                }}
              />
            ) : undefined
          }
        />

        {banners}

        {thread}

        {ticketAi.strip === null || mergedInto !== null ? null : (
          <Box sx={{ paddingInline: 5, paddingBlockEnd: 3 }}>{ticketAi.strip}</Box>
        )}
        {mergedInto === null ? ticketMeta.strip : null}
        {mergedInto === null ? (
          <Box
            sx={{
              position: 'relative',
              flexShrink: 0,
              borderBlockStart: `1px solid ${tokens['border.default']}`,
              backgroundColor: tokens['bg.canvas'],
            }}
          >
            {picking ? (
              // Over the thread rather than in the column, so opening it moves
              // neither the thread nor the composer (artboard `AdminComposerMacros`).
              <Box
                sx={{
                  position: 'absolute',
                  insetInline: 20,
                  insetBlockEnd: '100%',
                  // What is left of the viewport above the composer, never less than a few rows.
                  maxHeight: 'max(240px, calc(100vh - 460px))',
                  overflowY: 'auto',
                  zIndex: 2,
                }}
              >
                {macroPicker()}
              </Box>
            ) : null}
            <Box
              ref={setListHost}
              sx={{
                position: 'absolute',
                insetInline: 20,
                insetBlockEnd: '100%',
                // The lists cap and scroll themselves (SuggestionList), so this
                // box does not: a scroller nobody can focus fails axe.
                zIndex: 2,
              }}
            />
            <Box sx={{ padding: 5, maxHeight: COMPOSER_CAP, overflowY: 'auto' }}>
              {stagedChips}
              <Composer {...composerProps} />
            </Box>
          </Box>
        ) : null}
      </Box>

      {dialogs}

      {detailsInDrawer ? (
        <Drawer
          // DESIGN §6.4: a drawer opens from the inline end, which is the left
          // in Arabic. MUI's `anchor` is physical, so the direction picks it.
          anchor={dir(locale) === 'rtl' ? 'left' : 'right'}
          open={detailsOpen}
          onClose={() => {
            onDetailsOpenChange(false);
          }}
          slotProps={{ paper: { sx: { width: DETAILS_WIDTH, maxWidth: '100%' } } }}
        >
          {details}
        </Drawer>
      ) : (
        details
      )}
    </Box>
  );
}

/** Only the fields that were named; `assigneeId` may legitimately be null. */
const patchOf = (patch: {
  statusId?: string;
  priority?: TicketPriority;
  departmentId?: string;
  assigneeId?: string | null;
}): TicketUpdateRequest => ({
  ...(patch.statusId === undefined ? {} : { statusId: patch.statusId }),
  ...(patch.priority === undefined ? {} : { priority: patch.priority }),
  ...(patch.departmentId === undefined ? {} : { departmentId: patch.departmentId }),
  ...(patch.assigneeId === undefined ? {} : { assigneeId: patch.assigneeId }),
});

/** The contact's email address: the primary identity when it is one, else the first email identity. */
const emailOf = (contact: {
  readonly primaryIdentity: { readonly kind: string; readonly value: string } | null;
  readonly identities?: readonly { readonly kind: string; readonly value: string }[] | undefined;
}): string | null => {
  if (contact.primaryIdentity?.kind === 'email') {
    return contact.primaryIdentity.value;
  }

  return contact.identities?.find((identity) => identity.kind === 'email')?.value ?? null;
};
