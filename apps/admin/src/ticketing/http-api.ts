import type {
  AssignmentAgent,
  AssignmentAgentList,
  AssignmentAgentUpdateRequest,
  BlockedSender,
  BlockedSenderCreateRequest,
  BlockedSenderList,
  Brand,
  BrandLanguages,
  BrandSettings,
  BrandUpdateRequest,
  BusinessHoursOverview,
  BusinessHoursUpdateRequest,
  CustomerIdLabel,
  CustomerIdLabelUpdateRequest,
  CustomFieldCreateRequest,
  CustomFieldDef,
  CustomFieldDefList,
  CustomFieldPeople,
  CustomFieldTarget,
  CustomFieldUpdateRequest,
  CustomFieldUsage,
  DepartmentAssignment,
  DepartmentAssignmentList,
  DepartmentAssignmentUpdateRequest,
  DepartmentCreateRequest,
  DepartmentSummary,
  DepartmentSummaryList,
  DepartmentUpdateRequest,
  EligibleMemberList,
  FeedbackSettingsUpdateRequest,
  Holiday,
  HolidayCreateRequest,
  Macro,
  MacroCreateRequest,
  MacroList,
  MacroListQuery,
  MacroUpdateRequest,
  PortalSettings,
  PortalSettingsUpdate,
  PriorityLabelsUpdateRequest,
  ReplyBehaviourUpdateRequest,
  RetentionOverview,
  RetentionUpdateRequest,
  SlaPolicy,
  SlaPolicyCreateRequest,
  SlaPolicyList,
  SlaSettingsUpdateRequest,
  SpamSettingsUpdateRequest,
  TagCreateRequest,
  TagList,
  TagSummary,
  TagUpdateRequest,
  TagUsage,
  TeamList,
  TicketStatus,
  TicketStatusCreateRequest,
  TicketStatusList,
  TicketStatusUpdateRequest,
  TicketStatusUsage,
  TicketTemplate,
  TicketTemplateCreateRequest,
  TicketTemplateList,
  TicketTemplatePreview,
  TicketTemplateUpdateRequest,
} from '@helpdock/schemas';
import {
  assignmentAgentListSchema,
  assignmentAgentSchema,
  blockedSenderListSchema,
  blockedSenderSchema,
  brandLanguagesSchema,
  brandSchema,
  brandSettingsSchema,
  businessHoursOverviewSchema,
  customerIdLabelSchema,
  customFieldDefListSchema,
  customFieldDefSchema,
  customFieldPeopleSchema,
  customFieldUsageSchema,
  departmentAssignmentListSchema,
  departmentAssignmentSchema,
  departmentSummaryListSchema,
  departmentSummarySchema,
  eligibleMemberListSchema,
  holidaySchema,
  macroListSchema,
  macroSchema,
  portalSettingsSchema,
  retentionOverviewSchema,
  slaPolicyListSchema,
  slaPolicySchema,
  tagListSchema,
  tagSummarySchema,
  tagUsageSchema,
  teamListSchema,
  ticketStatusListSchema,
  ticketStatusSchema,
  ticketStatusUsageSchema,
  ticketTemplateListSchema,
  ticketTemplatePreviewSchema,
  ticketTemplateSchema,
} from '@helpdock/schemas';
import { HttpTransport } from '../auth/http-transport.js';
import type { TicketingApi } from './api.js';

/**
 * The real ticketing settings service (M1-01). It shares its
 * {@link HttpTransport} with `HttpAuthApi` and `HttpStaffApi`, so there is one
 * access token and one refresh in the app.
 *
 * Every response is parsed through the schema `apps/api` declared it with, so a
 * shape the two disagree about fails here rather than three components deep.
 */
export class HttpTicketingApi implements TicketingApi {
  readonly #transport: HttpTransport;

  constructor(transport: HttpTransport = new HttpTransport()) {
    this.#transport = transport;
  }

  async departments(brandId: string): Promise<DepartmentSummaryList> {
    return departmentSummaryListSchema.parse(
      await this.#transport.request('GET', this.#departments(brandId)),
    );
  }

  async createDepartment(
    brandId: string,
    request: DepartmentCreateRequest,
  ): Promise<DepartmentSummary> {
    return departmentSummarySchema.parse(
      await this.#transport.request('POST', this.#departments(brandId), request),
    );
  }

  async updateDepartment(
    brandId: string,
    departmentId: string,
    request: DepartmentUpdateRequest,
  ): Promise<DepartmentSummary> {
    return departmentSummarySchema.parse(
      await this.#transport.request('PATCH', this.#department(brandId, departmentId), request),
    );
  }

  async deleteDepartment(brandId: string, departmentId: string): Promise<void> {
    await this.#transport.request('DELETE', this.#department(brandId, departmentId));
  }

  async reorderDepartments(
    brandId: string,
    departmentIds: string[],
  ): Promise<DepartmentSummaryList> {
    return departmentSummaryListSchema.parse(
      await this.#transport.request('POST', `${this.#departments(brandId)}/reorder`, {
        departmentIds,
      }),
    );
  }

  async teams(brandId: string, departmentId: string): Promise<TeamList> {
    return teamListSchema.parse(
      await this.#transport.request('GET', `${this.#department(brandId, departmentId)}/teams`),
    );
  }

  async createTeam(brandId: string, departmentId: string, name: string): Promise<TeamList> {
    return teamListSchema.parse(
      await this.#transport.request('POST', `${this.#department(brandId, departmentId)}/teams`, {
        name,
      }),
    );
  }

  async renameTeam(
    brandId: string,
    departmentId: string,
    teamId: string,
    name: string,
  ): Promise<TeamList> {
    return teamListSchema.parse(
      await this.#transport.request('PATCH', this.#team(brandId, departmentId, teamId), { name }),
    );
  }

  async deleteTeam(brandId: string, departmentId: string, teamId: string): Promise<TeamList> {
    return teamListSchema.parse(
      await this.#transport.request('DELETE', this.#team(brandId, departmentId, teamId)),
    );
  }

  async eligibleMembers(brandId: string, departmentId: string): Promise<EligibleMemberList> {
    return eligibleMemberListSchema.parse(
      await this.#transport.request(
        'GET',
        `${this.#department(brandId, departmentId)}/eligible-members`,
      ),
    );
  }

  async addMember(
    brandId: string,
    departmentId: string,
    teamId: string,
    userId: string,
  ): Promise<TeamList> {
    return teamListSchema.parse(
      await this.#transport.request(
        'POST',
        `${this.#team(brandId, departmentId, teamId)}/members`,
        { userId },
      ),
    );
  }

  async removeMember(
    brandId: string,
    departmentId: string,
    teamId: string,
    userId: string,
  ): Promise<TeamList> {
    return teamListSchema.parse(
      await this.#transport.request(
        'DELETE',
        `${this.#team(brandId, departmentId, teamId)}/members/${encodeURIComponent(userId)}`,
      ),
    );
  }

  async brand(brandId: string): Promise<Brand> {
    return brandSchema.parse(await this.#transport.request('GET', this.#brand(brandId)));
  }

  async updateBrand(brandId: string, request: BrandUpdateRequest): Promise<Brand> {
    return brandSchema.parse(await this.#transport.request('PATCH', this.#brand(brandId), request));
  }

  async brandLanguages(brandId: string): Promise<BrandLanguages> {
    return brandLanguagesSchema.parse(
      await this.#transport.request('GET', `${this.#brand(brandId)}/languages`),
    );
  }

  // ------------------------------------------------------------------ M1-14

  async retention(brandId: string): Promise<RetentionOverview> {
    return retentionOverviewSchema.parse(
      await this.#transport.request('GET', `${this.#brand(brandId)}/retention`),
    );
  }

  async updateRetention(
    brandId: string,
    request: RetentionUpdateRequest,
  ): Promise<RetentionOverview> {
    return retentionOverviewSchema.parse(
      await this.#transport.request('PUT', `${this.#brand(brandId)}/retention`, request),
    );
  }

  // ------------------------------------------------------------------ M1-08

  async statuses(brandId: string): Promise<TicketStatusList> {
    return ticketStatusListSchema.parse(
      await this.#transport.request('GET', this.#statuses(brandId)),
    );
  }

  async createStatus(brandId: string, request: TicketStatusCreateRequest): Promise<TicketStatus> {
    return ticketStatusSchema.parse(
      await this.#transport.request('POST', this.#statuses(brandId), request),
    );
  }

  async updateStatus(
    brandId: string,
    statusId: string,
    request: TicketStatusUpdateRequest,
  ): Promise<TicketStatus> {
    return ticketStatusSchema.parse(
      await this.#transport.request('PATCH', this.#status(brandId, statusId), request),
    );
  }

  async statusUsage(brandId: string, statusId: string): Promise<TicketStatusUsage> {
    return ticketStatusUsageSchema.parse(
      await this.#transport.request('GET', `${this.#status(brandId, statusId)}/usage`),
    );
  }

  async deleteStatus(brandId: string, statusId: string): Promise<void> {
    await this.#transport.request('DELETE', this.#status(brandId, statusId));
  }

  async reorderStatuses(brandId: string, statusIds: string[]): Promise<TicketStatusList> {
    return ticketStatusListSchema.parse(
      await this.#transport.request('POST', `${this.#statuses(brandId)}/reorder`, { statusIds }),
    );
  }

  async updateReplyBehaviour(
    brandId: string,
    request: ReplyBehaviourUpdateRequest,
  ): Promise<BrandSettings> {
    return brandSettingsSchema.parse(
      await this.#transport.request(
        'PATCH',
        `${this.#brand(brandId)}/ticketing/reply-behaviour`,
        request,
      ),
    );
  }

  // ---------------------------------------------------------------- M1-12

  async updateFeedback(
    brandId: string,
    request: FeedbackSettingsUpdateRequest,
  ): Promise<BrandSettings> {
    return brandSettingsSchema.parse(
      await this.#transport.request('PATCH', `${this.#brand(brandId)}/ticketing/feedback`, request),
    );
  }

  // ---------------------------------------------------------------- M21-06

  async updatePortalSettings(
    brandId: string,
    request: PortalSettingsUpdate,
  ): Promise<PortalSettings> {
    return portalSettingsSchema.parse(
      await this.#transport.request('PUT', `${this.#brand(brandId)}/portal-settings`, request),
    );
  }

  // ---------------------------------------------------------------- M1-02

  async updatePriorityLabels(
    brandId: string,
    request: PriorityLabelsUpdateRequest,
  ): Promise<BrandSettings> {
    return brandSettingsSchema.parse(
      await this.#transport.request('PUT', `${this.#brand(brandId)}/priority-labels`, request),
    );
  }

  // ---------------------------------------------------------------- M1-06

  async tags(brandId: string): Promise<TagList> {
    return tagListSchema.parse(await this.#transport.request('GET', this.#tags(brandId)));
  }

  async createTag(brandId: string, request: TagCreateRequest): Promise<TagSummary> {
    return tagSummarySchema.parse(
      await this.#transport.request('POST', this.#tags(brandId), request),
    );
  }

  async updateTag(brandId: string, tagId: string, request: TagUpdateRequest): Promise<TagSummary> {
    return tagSummarySchema.parse(
      await this.#transport.request('PATCH', this.#tag(brandId, tagId), request),
    );
  }

  async reorderTags(brandId: string, tagIds: string[]): Promise<TagList> {
    return tagListSchema.parse(
      await this.#transport.request('POST', `${this.#tags(brandId)}/reorder`, { tagIds }),
    );
  }

  async tagUsage(brandId: string, tagId: string): Promise<TagUsage> {
    return tagUsageSchema.parse(
      await this.#transport.request('GET', `${this.#tag(brandId, tagId)}/usage`),
    );
  }

  async deleteTag(brandId: string, tagId: string): Promise<void> {
    await this.#transport.request('DELETE', this.#tag(brandId, tagId));
  }

  async customFields(brandId: string, target?: CustomFieldTarget): Promise<CustomFieldDefList> {
    const query = target === undefined ? '' : `?target=${encodeURIComponent(target)}`;

    return customFieldDefListSchema.parse(
      await this.#transport.request('GET', `${this.#fields(brandId)}${query}`),
    );
  }

  async updateCustomerIdLabel(
    brandId: string,
    request: CustomerIdLabelUpdateRequest,
  ): Promise<CustomerIdLabel> {
    return customerIdLabelSchema.parse(
      await this.#transport.request('PATCH', `${this.#fields(brandId)}/customer-id-label`, request),
    );
  }

  async customFieldPeople(brandId: string): Promise<CustomFieldPeople> {
    return customFieldPeopleSchema.parse(
      await this.#transport.request('GET', `${this.#fields(brandId)}/people`),
    );
  }

  async createCustomField(
    brandId: string,
    request: CustomFieldCreateRequest,
  ): Promise<CustomFieldDef> {
    return customFieldDefSchema.parse(
      await this.#transport.request('POST', this.#fields(brandId), request),
    );
  }

  async updateCustomField(
    brandId: string,
    fieldId: string,
    request: CustomFieldUpdateRequest,
  ): Promise<CustomFieldDef> {
    return customFieldDefSchema.parse(
      await this.#transport.request('PATCH', this.#field(brandId, fieldId), request),
    );
  }

  async reorderCustomFields(
    brandId: string,
    target: CustomFieldTarget,
    fieldIds: string[],
  ): Promise<CustomFieldDefList> {
    return customFieldDefListSchema.parse(
      await this.#transport.request('POST', `${this.#fields(brandId)}/reorder`, {
        target,
        fieldIds,
      }),
    );
  }

  async customFieldUsage(brandId: string, fieldId: string): Promise<CustomFieldUsage> {
    return customFieldUsageSchema.parse(
      await this.#transport.request('GET', `${this.#field(brandId, fieldId)}/usage`),
    );
  }

  async deleteCustomField(brandId: string, fieldId: string): Promise<void> {
    await this.#transport.request('DELETE', this.#field(brandId, fieldId));
  }

  async ticketTemplates(brandId: string): Promise<TicketTemplateList> {
    return ticketTemplateListSchema.parse(
      await this.#transport.request('GET', this.#templates(brandId)),
    );
  }

  async createTicketTemplate(
    brandId: string,
    request: TicketTemplateCreateRequest,
  ): Promise<TicketTemplate> {
    return ticketTemplateSchema.parse(
      await this.#transport.request('POST', this.#templates(brandId), request),
    );
  }

  async updateTicketTemplate(
    brandId: string,
    templateId: string,
    request: TicketTemplateUpdateRequest,
  ): Promise<TicketTemplate> {
    return ticketTemplateSchema.parse(
      await this.#transport.request('PATCH', this.#template(brandId, templateId), request),
    );
  }

  async deleteTicketTemplate(brandId: string, templateId: string): Promise<void> {
    await this.#transport.request('DELETE', this.#template(brandId, templateId));
  }

  async previewTicketTemplate(brandId: string, templateId: string): Promise<TicketTemplatePreview> {
    return ticketTemplatePreviewSchema.parse(
      await this.#transport.request('GET', `${this.#template(brandId, templateId)}/preview`),
    );
  }

  // ---------------------------------------------------------------- M1-11

  async blockedSenders(brandId: string): Promise<BlockedSenderList> {
    return blockedSenderListSchema.parse(
      await this.#transport.request('GET', this.#blockedSenders(brandId)),
    );
  }

  async blockSender(brandId: string, request: BlockedSenderCreateRequest): Promise<BlockedSender> {
    return blockedSenderSchema.parse(
      await this.#transport.request('POST', this.#blockedSenders(brandId), request),
    );
  }

  async unblockSender(brandId: string, blockedSenderId: string): Promise<void> {
    await this.#transport.request(
      'DELETE',
      `${this.#blockedSenders(brandId)}/${encodeURIComponent(blockedSenderId)}`,
    );
  }

  async updateSpamSettings(
    brandId: string,
    request: SpamSettingsUpdateRequest,
  ): Promise<BrandSettings> {
    return brandSettingsSchema.parse(
      await this.#transport.request(
        'PATCH',
        `${this.#brand(brandId)}/ticketing/spam-settings`,
        request,
      ),
    );
  }

  // ------------------------------------------------------------------

  #blockedSenders(brandId: string): string {
    return `${this.#brand(brandId)}/blocked-senders`;
  }

  #statuses(brandId: string): string {
    return `${this.#brand(brandId)}/ticket-statuses`;
  }

  #status(brandId: string, statusId: string): string {
    return `${this.#statuses(brandId)}/${encodeURIComponent(statusId)}`;
  }

  #brand(brandId: string): string {
    return `/brands/${encodeURIComponent(brandId)}`;
  }

  #departments(brandId: string): string {
    return `${this.#brand(brandId)}/departments`;
  }

  #department(brandId: string, departmentId: string): string {
    return `${this.#departments(brandId)}/${encodeURIComponent(departmentId)}`;
  }

  #team(brandId: string, departmentId: string, teamId: string): string {
    return `${this.#department(brandId, departmentId)}/teams/${encodeURIComponent(teamId)}`;
  }

  #tags(brandId: string): string {
    return `${this.#brand(brandId)}/tags`;
  }

  #tag(brandId: string, tagId: string): string {
    return `${this.#tags(brandId)}/${encodeURIComponent(tagId)}`;
  }

  // ---------------------------------------------------------------- M1-07

  async assignment(brandId: string): Promise<DepartmentAssignmentList> {
    return departmentAssignmentListSchema.parse(
      await this.#transport.request('GET', this.#assignment(brandId)),
    );
  }

  async updateAssignment(
    brandId: string,
    departmentId: string,
    request: DepartmentAssignmentUpdateRequest,
  ): Promise<DepartmentAssignment> {
    return departmentAssignmentSchema.parse(
      await this.#transport.request(
        'PATCH',
        `${this.#assignment(brandId)}/${encodeURIComponent(departmentId)}`,
        request,
      ),
    );
  }

  async assignmentAgents(brandId: string, departmentId: string): Promise<AssignmentAgentList> {
    return assignmentAgentListSchema.parse(
      await this.#transport.request(
        'GET',
        `${this.#assignment(brandId)}/${encodeURIComponent(departmentId)}/agents`,
      ),
    );
  }

  async updateAssignmentAgent(
    brandId: string,
    departmentId: string,
    userId: string,
    request: AssignmentAgentUpdateRequest,
  ): Promise<AssignmentAgent> {
    return assignmentAgentSchema.parse(
      await this.#transport.request(
        'PATCH',
        `${this.#assignment(brandId)}/${encodeURIComponent(departmentId)}/agents/${encodeURIComponent(userId)}`,
        request,
      ),
    );
  }

  // ---------------------------------------------------------------- M3-01

  async businessHours(brandId: string): Promise<BusinessHoursOverview> {
    return businessHoursOverviewSchema.parse(
      await this.#transport.request('GET', `${this.#brand(brandId)}/business-hours`),
    );
  }

  async updateBusinessHours(
    brandId: string,
    request: BusinessHoursUpdateRequest,
  ): Promise<BusinessHoursOverview> {
    return businessHoursOverviewSchema.parse(
      await this.#transport.request('PUT', `${this.#brand(brandId)}/business-hours`, request),
    );
  }

  async createHoliday(brandId: string, request: HolidayCreateRequest): Promise<Holiday> {
    return holidaySchema.parse(
      await this.#transport.request('POST', `${this.#brand(brandId)}/holidays`, request),
    );
  }

  async deleteHoliday(brandId: string, holidayId: string): Promise<void> {
    await this.#transport.request(
      'DELETE',
      `${this.#brand(brandId)}/holidays/${encodeURIComponent(holidayId)}`,
    );
  }

  // ---------------------------------------------------------------- M3-02

  async slaPolicies(brandId: string): Promise<SlaPolicyList> {
    return slaPolicyListSchema.parse(await this.#transport.request('GET', this.#policies(brandId)));
  }

  async createSlaPolicy(brandId: string, request: SlaPolicyCreateRequest): Promise<SlaPolicy> {
    return slaPolicySchema.parse(
      await this.#transport.request('POST', this.#policies(brandId), request),
    );
  }

  async updateSlaPolicy(
    brandId: string,
    policyId: string,
    request: SlaPolicyCreateRequest,
  ): Promise<SlaPolicy> {
    return slaPolicySchema.parse(
      await this.#transport.request(
        'PUT',
        `${this.#policies(brandId)}/${encodeURIComponent(policyId)}`,
        request,
      ),
    );
  }

  async deleteSlaPolicy(brandId: string, policyId: string): Promise<void> {
    await this.#transport.request(
      'DELETE',
      `${this.#policies(brandId)}/${encodeURIComponent(policyId)}`,
    );
  }

  async reorderSlaPolicies(brandId: string, policyIds: string[]): Promise<SlaPolicyList> {
    return slaPolicyListSchema.parse(
      await this.#transport.request('POST', `${this.#policies(brandId)}/reorder`, { policyIds }),
    );
  }

  async updateSlaSettings(
    brandId: string,
    request: SlaSettingsUpdateRequest,
  ): Promise<BrandSettings> {
    return brandSettingsSchema.parse(
      await this.#transport.request(
        'PATCH',
        `${this.#brand(brandId)}/ticketing/sla-settings`,
        request,
      ),
    );
  }

  #policies(brandId: string): string {
    return `${this.#brand(brandId)}/sla-policies`;
  }

  #assignment(brandId: string): string {
    return `${this.#brand(brandId)}/assignment`;
  }

  #fields(brandId: string): string {
    return `${this.#brand(brandId)}/custom-fields`;
  }

  #field(brandId: string, fieldId: string): string {
    return `${this.#fields(brandId)}/${encodeURIComponent(fieldId)}`;
  }

  // ---------------------------------------------------------------- M3-06

  async macros(brandId: string, query: MacroListQuery = {}): Promise<MacroList> {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined && value !== '') {
        params.set(key, String(value));
      }
    }
    const search = params.toString();

    return macroListSchema.parse(
      await this.#transport.request(
        'GET',
        `${this.#macros(brandId)}${search === '' ? '' : `?${search}`}`,
      ),
    );
  }

  async createMacro(brandId: string, request: MacroCreateRequest): Promise<Macro> {
    return macroSchema.parse(await this.#transport.request('POST', this.#macros(brandId), request));
  }

  async updateMacro(brandId: string, macroId: string, request: MacroUpdateRequest): Promise<Macro> {
    return macroSchema.parse(
      await this.#transport.request(
        'PATCH',
        `${this.#macros(brandId)}/${encodeURIComponent(macroId)}`,
        request,
      ),
    );
  }

  async deleteMacro(brandId: string, macroId: string): Promise<void> {
    await this.#transport.request(
      'DELETE',
      `${this.#macros(brandId)}/${encodeURIComponent(macroId)}`,
    );
  }

  #macros(brandId: string): string {
    return `${this.#brand(brandId)}/macros`;
  }

  #templates(brandId: string): string {
    return `${this.#brand(brandId)}/ticket-templates`;
  }

  #template(brandId: string, templateId: string): string {
    return `${this.#templates(brandId)}/${encodeURIComponent(templateId)}`;
  }
}
