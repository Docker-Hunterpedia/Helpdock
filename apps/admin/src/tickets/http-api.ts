import type { CustomerLocale } from '@helpdock/i18n';
import type {
  AssignableAgentList,
  BulkRequest,
  BulkResponse,
  BulkUndoResponse,
  MacroRunRequest,
  MacroRunResponse,
  MarkSpamRequest,
  MentionCandidateList,
  MessageCreateRequest,
  RenderedMacro,
  SnoozePresets,
  Ticket,
  TicketActivityList,
  TicketActivityQuery,
  TicketAiCalls,
  TicketAiState,
  TicketCcRequest,
  TicketCreateRequest,
  TicketDetail,
  TicketList,
  TicketMailboxList,
  TicketMergeRequest,
  TicketMergeResult,
  TicketMessage,
  TicketMessagePage,
  TicketParticipantList,
  TicketPortalView,
  TicketRouting,
  TicketSpamSender,
  TicketSplitRequest,
  TicketStatusList,
  TicketTagList,
  TicketUpdateRequest,
  TicketView,
  TicketViewCountList,
  TicketViewCreateInput,
  TicketViewList,
  TicketViewUpdateInput,
  TimeEntryCreateRequest,
  TimeEntryList,
} from '@helpdock/schemas';
import {
  assignableAgentListSchema,
  bulkResponseSchema,
  bulkUndoResponseSchema,
  macroRunResponseSchema,
  mentionCandidateListSchema,
  renderedMacroSchema,
  snoozePresetsSchema,
  ticketActivityListSchema,
  ticketActivityQuerySchema,
  ticketAiCallsSchema,
  ticketAiStateSchema,
  ticketDetailSchema,
  ticketListSchema,
  ticketMailboxListSchema,
  ticketMergeResultSchema,
  ticketMessagePageSchema,
  ticketMessageSchema,
  ticketParticipantListSchema,
  ticketPortalViewSchema,
  ticketRoutingSchema,
  ticketSchema,
  ticketSpamSenderSchema,
  ticketStatusListSchema,
  ticketTagListSchema,
  ticketViewCountListSchema,
  ticketViewListSchema,
  ticketViewSchema,
  timeEntryListSchema,
} from '@helpdock/schemas';
import { HttpTransport } from '../auth/http-transport.js';
import type { TicketQuery, TicketsApi } from './api.js';

/**
 * The real ticket service (M1-02, M1-03). It shares its {@link HttpTransport}
 * with `HttpAuthApi`, so there is one access token and one refresh in the app.
 *
 * Every response is parsed through the schema `apps/api` declared it with, so a
 * shape the two disagree about fails here rather than three components deep.
 */
export class HttpTicketsApi implements TicketsApi {
  readonly #transport: HttpTransport;

  constructor(transport: HttpTransport = new HttpTransport()) {
    this.#transport = transport;
  }

  async statuses(brandId: string): Promise<TicketStatusList> {
    return ticketStatusListSchema.parse(
      await this.#transport.request('GET', `${this.#brand(brandId)}/ticket-statuses`),
    );
  }

  async mailboxes(brandId: string): Promise<TicketMailboxList> {
    return ticketMailboxListSchema.parse(
      await this.#transport.request('GET', `${this.#brand(brandId)}/ticket-mailboxes`),
    );
  }

  async list(brandId: string, query: TicketQuery = {}): Promise<TicketList> {
    return ticketListSchema.parse(
      await this.#transport.request(
        'GET',
        `${this.#brand(brandId)}/tickets${listQueryString(query)}`,
      ),
    );
  }

  async ticket(brandId: string, ticketId: string): Promise<TicketDetail> {
    return ticketDetailSchema.parse(
      await this.#transport.request('GET', this.#ticket(brandId, ticketId)),
    );
  }

  async messages(brandId: string, ticketId: string, after = 0): Promise<TicketMessagePage> {
    return ticketMessagePageSchema.parse(
      await this.#transport.request(
        'GET',
        `${this.#ticket(brandId, ticketId)}/messages?after=${after}`,
      ),
    );
  }

  async activity(
    brandId: string,
    ticketId: string,
    query?: TicketActivityQuery,
  ): Promise<TicketActivityList> {
    const parsed = ticketActivityQuerySchema.parse(query ?? {});
    const search = new URLSearchParams({
      limit: String(parsed.limit),
      ...(parsed.before ? { before: parsed.before } : {}),
    });
    return ticketActivityListSchema.parse(
      await this.#transport.request(
        'GET',
        `${this.#ticket(brandId, ticketId)}/activity${query ? `?${search}` : ''}`,
      ),
    );
  }

  async snoozePresets(brandId: string, ticketId: string, timeZone: string): Promise<SnoozePresets> {
    return snoozePresetsSchema.parse(
      await this.#transport.request(
        'GET',
        `${this.#ticket(brandId, ticketId)}/snooze-presets?${new URLSearchParams({ timeZone })}`,
      ),
    );
  }

  async create(brandId: string, request: TicketCreateRequest): Promise<TicketDetail> {
    return ticketDetailSchema.parse(
      await this.#transport.request('POST', `${this.#brand(brandId)}/tickets`, request),
    );
  }

  async update(brandId: string, ticketId: string, request: TicketUpdateRequest): Promise<Ticket> {
    return ticketSchema.parse(
      await this.#transport.request('PATCH', this.#ticket(brandId, ticketId), request),
    );
  }

  async reply(
    brandId: string,
    ticketId: string,
    request: MessageCreateRequest,
  ): Promise<TicketMessage> {
    return ticketMessageSchema.parse(
      await this.#transport.request('POST', `${this.#ticket(brandId, ticketId)}/messages`, request),
    );
  }

  async setTags(
    brandId: string,
    ticketId: string,
    tagIds: readonly string[],
  ): Promise<TicketTagList> {
    return ticketTagListSchema.parse(
      await this.#transport.request('PUT', `${this.#ticket(brandId, ticketId)}/tags`, {
        tagIds: [...tagIds],
      }),
    );
  }

  async spamSender(brandId: string, ticketId: string): Promise<TicketSpamSender> {
    return ticketSpamSenderSchema.parse(
      await this.#transport.request('GET', `${this.#ticket(brandId, ticketId)}/spam-sender`),
    );
  }

  async markSpam(brandId: string, ticketId: string, request: MarkSpamRequest): Promise<Ticket> {
    return ticketSchema.parse(
      await this.#transport.request('POST', `${this.#ticket(brandId, ticketId)}/spam`, request),
    );
  }

  async unmarkSpam(brandId: string, ticketId: string): Promise<Ticket> {
    return ticketSchema.parse(
      await this.#transport.request('DELETE', `${this.#ticket(brandId, ticketId)}/spam`),
    );
  }

  async assignable(brandId: string, departmentId: string): Promise<AssignableAgentList> {
    return assignableAgentListSchema.parse(
      await this.#transport.request(
        'GET',
        `${this.#brand(brandId)}/assignment/${encodeURIComponent(departmentId)}/assignable`,
      ),
    );
  }

  async participants(brandId: string, ticketId: string): Promise<TicketParticipantList> {
    return ticketParticipantListSchema.parse(
      await this.#transport.request('GET', `${this.#ticket(brandId, ticketId)}/participants`),
    );
  }

  async addCc(
    brandId: string,
    ticketId: string,
    request: TicketCcRequest,
  ): Promise<TicketParticipantList> {
    return ticketParticipantListSchema.parse(
      await this.#transport.request(
        'POST',
        `${this.#ticket(brandId, ticketId)}/participants`,
        request,
      ),
    );
  }

  async setPortalPrivate(
    brandId: string,
    ticketId: string,
    value: boolean,
  ): Promise<TicketPortalView> {
    return ticketPortalViewSchema.parse(
      await this.#transport.request('PUT', `${this.#ticket(brandId, ticketId)}/portal-private`, {
        private: value,
      }),
    );
  }

  async routing(brandId: string, ticketId: string): Promise<TicketRouting> {
    return ticketRoutingSchema.parse(
      await this.#transport.request('GET', `${this.#ticket(brandId, ticketId)}/routing`),
    );
  }

  async timeEntries(brandId: string, ticketId: string): Promise<TimeEntryList> {
    return timeEntryListSchema.parse(
      await this.#transport.request('GET', `${this.#ticket(brandId, ticketId)}/time-entries`),
    );
  }

  async logTime(
    brandId: string,
    ticketId: string,
    request: TimeEntryCreateRequest,
  ): Promise<TimeEntryList> {
    return timeEntryListSchema.parse(
      await this.#transport.request(
        'POST',
        `${this.#ticket(brandId, ticketId)}/time-entries`,
        request,
      ),
    );
  }

  async removeCc(
    brandId: string,
    ticketId: string,
    participantId: string,
  ): Promise<TicketParticipantList> {
    return ticketParticipantListSchema.parse(
      await this.#transport.request(
        'DELETE',
        `${this.#ticket(brandId, ticketId)}/participants/${encodeURIComponent(participantId)}`,
      ),
    );
  }

  async deleteTimeEntry(
    brandId: string,
    ticketId: string,
    entryId: string,
  ): Promise<TimeEntryList> {
    return timeEntryListSchema.parse(
      await this.#transport.request(
        'DELETE',
        `${this.#ticket(brandId, ticketId)}/time-entries/${encodeURIComponent(entryId)}`,
      ),
    );
  }

  async merge(
    brandId: string,
    ticketId: string,
    request: TicketMergeRequest,
  ): Promise<TicketMergeResult> {
    return ticketMergeResultSchema.parse(
      await this.#transport.request('POST', `${this.#ticket(brandId, ticketId)}/merge`, request),
    );
  }

  async unmerge(brandId: string, ticketId: string): Promise<TicketMergeResult> {
    return ticketMergeResultSchema.parse(
      await this.#transport.request('POST', `${this.#ticket(brandId, ticketId)}/unmerge`),
    );
  }

  async bulk(brandId: string, request: BulkRequest): Promise<BulkResponse> {
    return bulkResponseSchema.parse(
      await this.#transport.request('POST', `${this.#brand(brandId)}/tickets/bulk`, request),
    );
  }

  async undoBulk(brandId: string, operationId: string): Promise<BulkUndoResponse> {
    return bulkUndoResponseSchema.parse(
      await this.#transport.request(
        'POST',
        `${this.#brand(brandId)}/tickets/bulk/${encodeURIComponent(operationId)}/undo`,
      ),
    );
  }

  async aiCalls(brandId: string, ticketId: string): Promise<TicketAiCalls> {
    return ticketAiCallsSchema.parse(
      await this.#transport.request('GET', `${this.#ticket(brandId, ticketId)}/ai-calls`),
    );
  }

  async resumeAssistant(brandId: string, ticketId: string): Promise<TicketAiState> {
    return ticketAiStateSchema.parse(
      await this.#transport.request('POST', `${this.#ticket(brandId, ticketId)}/ai/resume`),
    );
  }

  async split(
    brandId: string,
    ticketId: string,
    request: TicketSplitRequest,
  ): Promise<TicketDetail> {
    return ticketDetailSchema.parse(
      await this.#transport.request('POST', `${this.#ticket(brandId, ticketId)}/split`, request),
    );
  }

  async views(brandId: string): Promise<TicketViewList> {
    return ticketViewListSchema.parse(await this.#transport.request('GET', this.#views(brandId)));
  }

  async viewCounts(brandId: string): Promise<TicketViewCountList> {
    return ticketViewCountListSchema.parse(
      await this.#transport.request('GET', `${this.#views(brandId)}/counts`),
    );
  }

  async createView(brandId: string, request: TicketViewCreateInput): Promise<TicketView> {
    return ticketViewSchema.parse(
      await this.#transport.request('POST', this.#views(brandId), request),
    );
  }

  async updateView(
    brandId: string,
    viewId: string,
    request: TicketViewUpdateInput,
  ): Promise<TicketView> {
    return ticketViewSchema.parse(
      await this.#transport.request(
        'PATCH',
        `${this.#views(brandId)}/${encodeURIComponent(viewId)}`,
        request,
      ),
    );
  }

  async deleteView(brandId: string, viewId: string): Promise<void> {
    await this.#transport.request(
      'DELETE',
      `${this.#views(brandId)}/${encodeURIComponent(viewId)}`,
    );
  }

  async reorderViews(brandId: string, viewIds: readonly string[]): Promise<TicketViewList> {
    return ticketViewListSchema.parse(
      await this.#transport.request('POST', `${this.#views(brandId)}/reorder`, {
        viewIds: [...viewIds],
      }),
    );
  }

  // ---------------------------------------------------------------- M3-06

  async renderMacro(
    brandId: string,
    ticketId: string,
    macroId: string,
    locale?: CustomerLocale,
  ): Promise<RenderedMacro> {
    return renderedMacroSchema.parse(
      await this.#transport.request(
        'GET',
        `${this.#ticket(brandId, ticketId)}/macros/${encodeURIComponent(macroId)}/render${
          locale === undefined ? '' : `?locale=${locale}`
        }`,
      ),
    );
  }

  async mentionCandidates(
    brandId: string,
    ticketId: string,
    query = '',
  ): Promise<MentionCandidateList> {
    const search = query.trim() === '' ? '' : `?q=${encodeURIComponent(query.trim())}`;

    return mentionCandidateListSchema.parse(
      await this.#transport.request(
        'GET',
        `${this.#ticket(brandId, ticketId)}/mention-candidates${search}`,
      ),
    );
  }

  async runMacro(
    brandId: string,
    ticketId: string,
    request: MacroRunRequest,
  ): Promise<MacroRunResponse> {
    return macroRunResponseSchema.parse(
      await this.#transport.request(
        'POST',
        `${this.#ticket(brandId, ticketId)}/macro-runs`,
        request,
      ),
    );
  }

  #views(brandId: string): string {
    return `${this.#brand(brandId)}/views`;
  }

  #brand(brandId: string): string {
    return `/brands/${encodeURIComponent(brandId)}`;
  }

  #ticket(brandId: string, ticketId: string): string {
    return `${this.#brand(brandId)}/tickets/${encodeURIComponent(ticketId)}`;
  }
}

/**
 * The filters as a query string. A repeated key per array member, because that
 * is the shape `ticketListQuerySchema` coerces; an empty array is left off
 * entirely, so "no status chosen" is no parameter rather than a filter that
 * matches nothing.
 */
export const listQueryString = (query: TicketQuery): string => {
  const params = new URLSearchParams();

  for (const [key, value] of Object.entries(query)) {
    if (Array.isArray(value)) {
      for (const member of value) {
        // A filter is an object, and a query string carries it as JSON.
        params.append(key, typeof member === 'object' ? JSON.stringify(member) : String(member));
      }
      continue;
    }

    if (value !== undefined && value !== null && value !== '') {
      params.set(key, String(value));
    }
  }

  const rendered = params.toString();

  return rendered === '' ? '' : `?${rendered}`;
};
