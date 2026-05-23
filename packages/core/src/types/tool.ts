export type ToolPermission =
  | 'fs:read'
  | 'fs:write'
  | 'process:exec'
  | 'process:exec:unsafe'
  | 'system:open'
  | 'system:app'
  | 'workspace:root'
  | 'screen:capture'
  | 'window:track'
  | 'input:control'
  | 'network'
  | 'memory:read'
  | 'memory:write'

export type ToolSurfaceProfileId = 'preset' | 'guided' | 'direct' | 'expert'

export interface ToolSurfaceProfileDefinition {
  id: ToolSurfaceProfileId
  label: string
  description: string
}

export type ToolCapabilityEffectKind =
  | 'read'
  | 'write'
  | 'execute'
  | 'memory'
  | 'browser'
  | 'plan'
  | 'transaction_inspect'

export type ToolCapabilitySourceScope =
  | 'none'
  | 'conversation'
  | 'workspace'
  | 'browser'
  | 'system'
  | 'memory'
  | 'any'

export type ToolCapabilityFilesystemScope = 'none' | 'workspace' | 'browser' | 'system' | 'any'

export type ToolCapabilityConcurrency = 'safe' | 'unsafe' | 'input-dependent'

export type ToolCapabilityPhaseHint = 'Discovery' | 'Replay' | 'Mutate' | 'Verify' | 'Synthesis'

export type ToolEffectKind = ToolCapabilityEffectKind

export type MemoryToolAccess = 'read' | 'write'

export interface ToolEffectDescriptor {
  /** 粗粒度副作用类型；最终准入仍由运行时策略决定。 */
  effectKind: ToolEffectKind
  /** memory 工具的读/写方向；仅当 effectKind='memory' 时有意义。 */
  memoryAccess?: MemoryToolAccess
  /** 是否可能读取任意工作区/source 内容，而不是只查看本轮事务产物。 */
  canReadArbitrarySource?: boolean
  /** 是否会修改工作区。 */
  canMutateWorkspace?: boolean
  /** 是否只读取显式事务 scope。 */
  transactionScoped?: boolean
  /** 当前调用声明的事务 scope。 */
  scopedTransactionIds?: string[]
  /** 是否是 prepare/apply 之间的事务校验。 */
  preApplyValidation?: boolean
  /** 是否是未走 workspace transaction 的写入能力。 */
  nonTransactionalWorkspaceWrite?: boolean
  /** 是否在 orchestrator mode 下整体禁用。 */
  disabledInOrchestrator?: boolean
  /**
   * 弱提示：resolver 可以表达工具通常适合哪些阶段。
   * 这不构成权限，且不得跳过运行时准入策略。
   */
  phaseHints?: ToolCapabilityPhaseHint[]
  /** 给 ledger / 错误文案的简短解释。 */
  reason?: string
}

export type ToolWorkspaceMutationKind =
  | 'none'
  | 'transaction-prepare'
  | 'transaction-apply'
  | 'transaction-rollback'
  | 'transaction-inspect'
  | 'transaction-validate'
  | 'transaction-batch'
  | 'non-transactional'
  | 'command-dependent'

export interface ToolCapabilityTransactionSchema {
  /** 参数里承载 transaction id 的字段名；用于动态判断是否声明了事务 scope。 */
  scopeFields?: readonly string[]
  /** scoped validate 是否视为 apply 前校验。 */
  preApplyValidationWhenScoped?: boolean
}

export interface ToolCapabilitySchema {
  /** 工具的主要副作用类别。 */
  effectKind: ToolCapabilityEffectKind
  /** 工具可能读取的信息域。 */
  readScopes?: readonly ToolCapabilitySourceScope[]
  /** 工具可能写入或控制的信息域。 */
  writeScopes?: readonly ToolCapabilitySourceScope[]
  /** 文件系统读写边界；any 只应用于显式系统文件读写能力。 */
  filesystem?: {
    read?: ToolCapabilityFilesystemScope
    write?: ToolCapabilityFilesystemScope
  }
  /** 工作区相关约束。 */
  workspace?: {
    requiresActiveProject?: boolean
    requiresWorkspaceSwitchForExternalCwd?: boolean
    mutation?: ToolWorkspaceMutationKind
    arbitraryRead?: boolean
  }
  /** 事务型 workspace 工具的动态 scope 说明。 */
  transaction?: ToolCapabilityTransactionSchema
  /** 进程执行形态。 */
  process?: {
    execution?: 'none' | 'short' | 'long-running' | 'dangerous' | 'input-dependent'
  }
  memoryAccess?: 'read' | 'write'
  browserAccess?: 'observe' | 'control' | 'artifact'
  concurrency?: ToolCapabilityConcurrency
  canReadArbitrarySource?: boolean
  canMutateWorkspace?: boolean
  disabledInOrchestrator?: boolean
  phaseHints?: readonly ToolCapabilityPhaseHint[]
  reason?: string
}

export type ToolCategoryId =
  | 'general'
  | 'web'
  | 'browser'
  | 'memory'
  | 'knowledge'
  | 'office'
  | 'system-control'
  /** 虚拟总开关：在 enable_tool_categories 中展开为 workspace-inspect / edit / execute。 */
  | 'workspace'
  | 'workspace-inspect'
  | 'workspace-edit'
  | 'workspace-execute'

export type ToolAvailabilityScope = 'enabled' | 'all'

export type ToolProviderKind =
  | 'builtin'
  | 'mcp'
  | 'browser'
  | 'app-connector'
  | 'project-local'
  | 'plugin'

export interface ToolProviderDescriptor {
  id: string
  kind: ToolProviderKind
  label: string
  enabled: boolean
  toolCount: number
}

export interface ToolCategoryDefinition {
  id: ToolCategoryId
  label: string
  description: string
  defaultEnabled: boolean
  requiresExplicitEnable: boolean
}

export interface ToolDescriptor {
  descriptorId?: string
  name: string
  description: string
  permissions: ToolPermission[]
  capabilities?: ToolCapabilitySchema
  categoryId: ToolCategoryId
  systemEnabled: boolean
  providerId?: string
  providerKind?: ToolProviderKind
  registrationStatus?: 'active' | 'overridden'
  overriddenByProviderId?: string
  overriddenByProviderKind?: ToolProviderKind
}

export interface ToolCategoryOverview {
  category: ToolCategoryDefinition
  enabled: boolean
  tools: ToolDescriptor[]
}

export interface ToolOverview {
  enabledCategories: ToolCategoryId[]
  disabledToolNames: string[]
  providers: ToolProviderDescriptor[]
  categories: ToolCategoryOverview[]
  totalTools: number
}

export interface CapabilityAutoApprovalNotice {
  id: string
  categories: ToolCategoryId[]
  promptFeatures: string[]
  reason: string
  message: string
  approvedAt: number
}

export interface CapabilityAutoApprovalNoticeBlock {
  type: 'capability-auto-approval'
  notice: CapabilityAutoApprovalNotice
}

export type UserActionCardTone = 'info' | 'warning' | 'success' | 'danger'
export type UserActionCardIcon = 'info' | 'warning' | 'plugin' | 'tool' | 'workspace' | 'memory'
export type UserActionCardActionIcon =
  | 'confirm'
  | 'plugin'
  | 'open'
  | 'send'
  | 'reject'
  | 'input'
  | 'tool'
  | 'workspace'
  | 'memory'

export interface UserActionCardTextInput {
  placeholder?: string
  required?: boolean
  maxLength?: number
}

export type UserActionFormFieldType =
  | 'text'
  | 'textarea'
  | 'number'
  | 'select'
  | 'radio'
  | 'checkbox'
  | 'checkboxes'

export type UserActionFormValue = string | number | boolean | string[]

export interface UserActionFormOption {
  value: string
  label: string
  description?: string
}

export interface UserActionFormField {
  id: string
  type: UserActionFormFieldType
  label: string
  required?: boolean
  placeholder?: string
  help?: string
  options?: UserActionFormOption[]
  min?: number
  max?: number
  step?: number
  maxLength?: number
  defaultValue?: UserActionFormValue
}

export interface UserActionForm {
  layout?: 'stack' | 'grid'
  submitLabel?: string
  cancelLabel?: string
  fields: UserActionFormField[]
}

export interface UserActionCardEnablePromptFeaturesAction {
  kind: 'enable_prompt_features'
  label: string
  completedLabel?: string
  icon?: UserActionCardActionIcon
  promptFeatures: string[]
  completedDescription?: string
  disableAfterClick?: boolean
}

export interface UserActionCardAcknowledgeAction {
  kind: 'acknowledge'
  label: string
  completedLabel?: string
  icon?: UserActionCardActionIcon
  completedDescription?: string
  disableAfterClick?: boolean
}

export interface UserActionCardRejectAction {
  kind: 'reject'
  label: string
  completedLabel?: string
  icon?: UserActionCardActionIcon
  completedDescription?: string
  disableAfterClick?: boolean
  input?: UserActionCardTextInput
}

export interface UserActionCardSubmitInputAction {
  kind: 'submit_input'
  label: string
  completedLabel?: string
  icon?: UserActionCardActionIcon
  completedDescription?: string
  disableAfterClick?: boolean
  input: UserActionCardTextInput
}

export interface UserActionCardSubmitFormAction {
  kind: 'submit_form'
  label: string
  completedLabel?: string
  icon?: UserActionCardActionIcon
  completedDescription?: string
  disableAfterClick?: boolean
}

export type UserActionCardAction =
  | UserActionCardEnablePromptFeaturesAction
  | UserActionCardAcknowledgeAction
  | UserActionCardRejectAction
  | UserActionCardSubmitInputAction
  | UserActionCardSubmitFormAction

export interface UserActionCardResult {
  cardId: string
  actionKind: UserActionCardAction['kind'] | 'timeout'
  approved: boolean
  message?: string
  values?: Record<string, UserActionFormValue>
  timedOut?: boolean
}

export interface UserActionCard {
  id: string
  title: string
  description: string
  tone: UserActionCardTone
  icon: UserActionCardIcon
  blocking: boolean
  actions: UserActionCardAction[]
  form?: UserActionForm
  timeoutMs?: number
  createdAt: number
}

export interface UserActionCardBlock {
  type: 'user-action-card'
  card: UserActionCard
}
