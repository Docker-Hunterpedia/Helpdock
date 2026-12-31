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
  TicketingRefusal,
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

/**
 * Everything the Ticketing settings screens need, and nothing else.
 * `MockTicketingApi` is the fixture the unit tests and the mock Playwright
 * projects run against; `HttpTicketingApi` is the real service (M1-01).
 *
 * The shape mirrors `StaffApi`: one interface, two adapters, and failures that
 * cross as a code rather than as a message, so the sentence a person reads is
 * always a translated string (packages/i18n README).
 */
export interface TicketingApi {
  departments(brandId: string): Promise<DepartmentSummaryList>;
  createDepartment(brandId: string, request: DepartmentCreateRequest): Promise<DepartmentSummary>;
  updateDepartment(
    brandId: string,
    departmentId: string,
    request: DepartmentUpdateRequest,
  ): Promise<DepartmentSummary>;
  deleteDepartment(brandId: string, departmentId: string): Promise<void>;
  /** The whole list in its new order; the server refuses a partial one. */
  reorderDepartments(brandId: string, departmentIds: string[]): Promise<DepartmentSummaryList>;

  teams(brandId: string, departmentId: string): Promise<TeamList>;
  createTeam(brandId: string, departmentId: string, name: string): Promise<TeamList>;
  renameTeam(
    brandId: string,
    departmentId: string,
    teamId: string,
    name: string,
  ): Promise<TeamList>;
  deleteTeam(brandId: string, departmentId: string, teamId: string): Promise<TeamList>;

  eligibleMembers(brandId: string, departmentId: string): Promise<EligibleMemberList>;
  addMember(
    brandId: string,
    departmentId: string,
    teamId: string,
    userId: string,
  ): Promise<TeamList>;
  removeMember(
    brandId: string,
    departmentId: string,
    teamId: string,
    userId: string,
  ): Promise<TeamList>;

  /** The brand's own fields. The Settings screen edits these; M1-01 ships the call. */
  brand(brandId: string): Promise<Brand>;
  updateBrand(brandId: string, request: BrandUpdateRequest): Promise<Brand>;
  /** The languages customers are offered (M17-01); changed through `updateBrand`. */
  brandLanguages(brandId: string): Promise<BrandLanguages>;

  // ---------------------------------------------------------------- M1-14

  /**
   * The Data retention card of `Admin/Brand · Danger zone`: the windows, what
   * the next run would purge, and what the last one did. Admin only.
   */
  retention(brandId: string): Promise<RetentionOverview>;
  /** The whole form; the api refuses a partial one. */
  updateRetention(brandId: string, request: RetentionUpdateRequest): Promise<RetentionOverview>;

  // ---------------------------------------------------------------- M1-08

  /** The brand's statuses, in their own order (DOMAIN-RULES §2.1). */
  statuses(brandId: string): Promise<TicketStatusList>;
  createStatus(brandId: string, request: TicketStatusCreateRequest): Promise<TicketStatus>;
  updateStatus(
    brandId: string,
    statusId: string,
    request: TicketStatusUpdateRequest,
  ): Promise<TicketStatus>;
  /**
   * What the confirmation prints before it asks: how many tickets would move,
   * and which status they move to.
   */
  statusUsage(brandId: string, statusId: string): Promise<TicketStatusUsage>;
  deleteStatus(brandId: string, statusId: string): Promise<void>;
  /** The whole list in its new order; the server refuses a partial one. */
  reorderStatuses(brandId: string, statusIds: string[]): Promise<TicketStatusList>;

  /** The two settings of DOMAIN-RULES §2.3 a Team Leader may change. */
  updateReplyBehaviour(
    brandId: string,
    request: ReplyBehaviourUpdateRequest,
  ): Promise<BrandSettings>;

  // ---------------------------------------------------------------- M1-12

  /** The Feedback tab's three toggles: CSAT, time tracking, the composer timer. */
  updateFeedback(brandId: string, request: FeedbackSettingsUpdateRequest): Promise<BrandSettings>;
  // ---------------------------------------------------------------- M21-06

  /** Channels › Customer portal: the whole `settings.portal` block replaces the stored one. */
  updatePortalSettings(brandId: string, request: PortalSettingsUpdate): Promise<PortalSettings>;

  // ---------------------------------------------------------------- M1-02

  /** The Priorities page: the whole four-row map replaces the stored names. */
  updatePriorityLabels(
    brandId: string,
    request: PriorityLabelsUpdateRequest,
  ): Promise<BrandSettings>;
  // ---------------------------------------------------------------- M1-06

  tags(brandId: string): Promise<TagList>;
  createTag(brandId: string, request: TagCreateRequest): Promise<TagSummary>;
  updateTag(brandId: string, tagId: string, request: TagUpdateRequest): Promise<TagSummary>;
  /** The whole list in its new order; the server refuses a partial one. */
  reorderTags(brandId: string, tagIds: string[]): Promise<TagList>;
  /** Read before the confirmation, so the dialog can say what the delete costs. */
  tagUsage(brandId: string, tagId: string): Promise<TagUsage>;
  deleteTag(brandId: string, tagId: string): Promise<void>;

  customFields(brandId: string, target?: CustomFieldTarget): Promise<CustomFieldDefList>;
  createCustomField(brandId: string, request: CustomFieldCreateRequest): Promise<CustomFieldDef>;
  updateCustomField(
    brandId: string,
    fieldId: string,
    request: CustomFieldUpdateRequest,
  ): Promise<CustomFieldDef>;
  reorderCustomFields(
    brandId: string,
    target: CustomFieldTarget,
    fieldIds: string[],
  ): Promise<CustomFieldDefList>;
  /** The brand's own name for "Customer id" (M23-02); `customFields` reads it. */
  updateCustomerIdLabel(
    brandId: string,
    request: CustomerIdLabelUpdateRequest,
  ): Promise<CustomerIdLabel>;
  /** The staff a `person` field can name, by public name (M14-27). */
  customFieldPeople(brandId: string): Promise<CustomFieldPeople>;
  customFieldUsage(brandId: string, fieldId: string): Promise<CustomFieldUsage>;
  deleteCustomField(brandId: string, fieldId: string): Promise<void>;

  ticketTemplates(brandId: string): Promise<TicketTemplateList>;
  createTicketTemplate(
    brandId: string,
    request: TicketTemplateCreateRequest,
  ): Promise<TicketTemplate>;
  updateTicketTemplate(
    brandId: string,
    templateId: string,
    request: TicketTemplateUpdateRequest,
  ): Promise<TicketTemplate>;
  deleteTicketTemplate(brandId: string, templateId: string): Promise<void>;
  /** The template with its placeholders filled, rendered by the api. */
  previewTicketTemplate(brandId: string, templateId: string): Promise<TicketTemplatePreview>;

  // ---------------------------------------------------------------- M1-11

  /** The brand's sender block list, newest first, with each row's dropped count. */
  blockedSenders(brandId: string): Promise<BlockedSenderList>;
  blockSender(brandId: string, request: BlockedSenderCreateRequest): Promise<BlockedSender>;
  unblockSender(brandId: string, blockedSenderId: string): Promise<void>;
  /** The Spam tab's one setting: whether "Mark as spam" offers "Block sender". */
  updateSpamSettings(brandId: string, request: SpamSettingsUpdateRequest): Promise<BrandSettings>;

  // ---------------------------------------------------------------- M1-07

  /** Every department the viewer leads, with how it assigns tickets. */
  assignment(brandId: string): Promise<DepartmentAssignmentList>;
  updateAssignment(
    brandId: string,
    departmentId: string,
    request: DepartmentAssignmentUpdateRequest,
  ): Promise<DepartmentAssignment>;
  /** Who can work the department: rotation, skills, presence and load. */
  assignmentAgents(brandId: string, departmentId: string): Promise<AssignmentAgentList>;
  updateAssignmentAgent(
    brandId: string,
    departmentId: string,
    userId: string,
    request: AssignmentAgentUpdateRequest,
  ): Promise<AssignmentAgent>;

  // ---------------------------------------------------------------- M3-01

  /** The Business hours tab in one read: the brand's week, each department's override, holidays. */
  businessHours(brandId: string): Promise<BusinessHoursOverview>;
  /** The tab's Save: the brand's hours and every override, together. */
  updateBusinessHours(
    brandId: string,
    request: BusinessHoursUpdateRequest,
  ): Promise<BusinessHoursOverview>;
  createHoliday(brandId: string, request: HolidayCreateRequest): Promise<Holiday>;
  deleteHoliday(brandId: string, holidayId: string): Promise<void>;

  // ---------------------------------------------------------------- M3-02

  /** The brand's SLA policies, in the order they are tried. */
  slaPolicies(brandId: string): Promise<SlaPolicyList>;
  createSlaPolicy(brandId: string, request: SlaPolicyCreateRequest): Promise<SlaPolicy>;
  updateSlaPolicy(
    brandId: string,
    policyId: string,
    request: SlaPolicyCreateRequest,
  ): Promise<SlaPolicy>;
  deleteSlaPolicy(brandId: string, policyId: string): Promise<void>;
  /** The whole list in its new order. */
  reorderSlaPolicies(brandId: string, policyIds: string[]): Promise<SlaPolicyList>;
  /** "For every policy": the AI toggle and "count reopens". */
  updateSlaSettings(brandId: string, request: SlaSettingsUpdateRequest): Promise<BrandSettings>;
  // ---------------------------------------------------------------- M3-06

  /** The macros and canned responses the reader may see: shared with them, and their own. */
  macros(brandId: string, query?: MacroListQuery): Promise<MacroList>;
  createMacro(brandId: string, request: MacroCreateRequest): Promise<Macro>;
  updateMacro(brandId: string, macroId: string, request: MacroUpdateRequest): Promise<Macro>;
  deleteMacro(brandId: string, macroId: string): Promise<void>;
}

/**
 * A ticketing action refused by a rule rather than by a permission. The
 * `reason` picks the catalog key, so the toast a person reads is a translated
 * string and never an api string.
 */
export class TicketingError extends Error {
  readonly reason: TicketingRefusal;
  /** #361. The live tickets a refused status state change would have touched. */
  readonly count: number | undefined;

  constructor(reason: TicketingRefusal, count?: number) {
    super(`ticketing: ${reason}`);
    this.name = 'TicketingError';
    this.reason = reason;
    this.count = count;
  }
}

export const isTicketingError = (error: unknown): error is TicketingError =>
  error instanceof TicketingError;
