import type { ChatPromptFeatureId } from './agent'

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

export type ToolOsState = 'resident' | 'loadable' | 'needs_setup' | 'unavailable'

export type ToolCategoryDomainId =
  | 'core'
  | 'workspace'
  | 'research'
  | 'memory'
  | 'artifacts'
  | 'browser'
  | 'system'

export interface ToolCategoryOsDefinition {
  /** Product-domain grouping for ToolOS v2. This is not a permission boundary. */
  domain: ToolCategoryDomainId
  /** Coarse state AI should reason about before looking at per-page runtime gates. */
  defaultState: ToolOsState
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
  | 'transaction-amend'
  | 'transaction-commit'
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
  /** 虚拟总开关：在 tool_replace 中展开为 workspace-inspect / edit / execute。 */
  | 'workspace'
  | 'workspace-inspect'
  | 'workspace-edit'
  | 'workspace-execute'
  /** 代码智能（CodeGraph）：仅 Workbench 场景启用，聊天页不暴露。 */
  | 'code-intelligence'

export type ToolCategoryGroupId =
  | 'tool-os-core'
  | 'workspace-code'
  | 'workspace-read'
  | 'workspace-write'
  | 'workspace-run'
  | 'web-research'
  | 'context-memory'
  | 'knowledge-base'
  | 'office-docs'
  | 'browser-automation'
  | 'system-ops'

export type ToolAvailabilityScope = 'enabled' | 'all' | 'system-enabled' | 'catalog'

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
  toolOs: ToolCategoryOsDefinition
  /** Compatibility flag. Prefer toolOs.defaultState for new ToolOS decisions. */
  defaultEnabled: boolean
  /** Compatibility flag. Prefer ToolOS page state and activation dependencies. */
  requiresExplicitEnable: boolean
}

export interface ToolCategoryGroupDefinition {
  id: ToolCategoryGroupId
  label: string
  description: string
  categoryIds: readonly ToolCategoryId[]
  aliases: readonly string[]
  searchHints: readonly string[]
  /** Taxonomy groups are discovery/import hints, not runtime permission boundaries. */
  permissionBoundary: boolean
}

export type ToolExposureTier =
  | 'essential'
  | 'common'
  | 'situational'
  | 'specialized'
  | 'experimental'

export type ToolExposureProfileId = 'tiny' | 'compact' | 'balanced' | 'expanded'

export interface ToolExposureProfilePolicy {
  /** false/discoverable 表示该 profile 下不直接暴露给模型，只能通过其它工具发现或切换模式。 */
  expose?: boolean | 'discoverable'
  /** 在该 profile 下预驻留到模型外层工具空间，不参与普通 page budget 裁剪。 */
  alwaysResident?: boolean
  /** 在该 profile 下调整排序；负数更靠前，正数更靠后。 */
  rankBoost?: number
}

export interface ToolExposurePolicy {
  /** 粗粒度使用频率/稳定性分层；运行模式预算优先保留更高层级。 */
  tier?: ToolExposureTier
  /** 同 tier 内的稳定排序；数字越小越优先。 */
  rank?: number
  /**
   * 运行态内核工具：已授权时始终直接暴露完整 schema，不参与普通工具页 maxToolCount 裁剪。
   * 适用于 tool_map/tool_find/tool_page/tool_read/tool_replace 和 tool_reflect 这类工具空间启动盘；其它 profile 级 resident 工具通过 profiles[].alwaysResident 预留。
   */
  alwaysResident?: boolean
  /** 针对某个运行模式的直接暴露/排序覆盖。 */
  profiles?: Partial<Record<ToolExposureProfileId, ToolExposureProfilePolicy>>
}

export type ToolRenderKind =
  | 'command'
  | 'file-change'
  | 'edit-preview'
  | 'edit-apply'
  | 'edit-diff'
  | 'edit-validate'
  | 'edit-rollback'
  | 'batch-run'
  | 'file-move'
  | 'refactor'
  | 'plan'
  | 'search'
  | 'browse-remote'
  | 'browser'
  | 'memory'
  | 'knowledge'
  | 'git'
  | 'office-doc'
  | 'artifact'
  | 'widget'
  | 'read-local'
  | 'install'
  | 'system-tools'
  | 'tool-catalog'
  | 'tool-map'
  | 'tool-find'
  | 'tool-page'
  | 'tool-read'
  | 'tool-replace'
  | 'tool-reflect'
  | 'workspace-draft'
  | 'target-resolve'
  | 'evidence'
  | 'active-project-infer'
  | 'dev-environment-summary'
  | 'project-discovery-rescan'
  | 'workspace-roots'
  | 'project-catalog'
  | 'project-metadata'
  | 'generic'

export type ToolActivityKind =
  | 'file-change'
  | 'command'
  | 'direct-file-read'
  | 'multi-file-read'
  | 'search'
  | 'file-move'
  | 'user-input'
  | 'user-confirmation'
  | 'verification-command'

export interface ToolRenderMetadata {
  /** 紧凑工具行 / 默认工具渲染主图标的视觉语义。 */
  leadingKind?: ToolRenderKind
  /** 对话聚合摘要使用的活动语义，同一工具可同时属于多个摘要类别。 */
  activityKinds?: readonly ToolActivityKind[]
  /** 是否使用专用工具渲染器，而不是普通工具行。 */
  dedicatedRender?: boolean
}

export interface ToolOrchestrationMetadata {
  /** 事务型 workspace 写入，可在 orchestrator Mutate 阶段运行。 */
  transactionWrite?: boolean
  /** 未走 workspace transaction 的写入能力，orchestrator 下应拒绝。 */
  nonTransactionalWorkspaceWrite?: boolean
  /** 明确不暴露给 orchestrator 自动执行。 */
  disabledInOrchestrator?: boolean
}

export interface ToolMetadata {
  /** 工具的产品归属类别；用于覆盖物理集合带来的默认分类。 */
  categoryId?: ToolCategoryId
  /** 内部工具的统一暴露策略；provider 仍可通过 descriptor.exposure 覆盖。 */
  exposure?: ToolExposurePolicy
  /** UI 展示、图标和工具活动摘要语义。 */
  render?: ToolRenderMetadata
  /** 该工具需要的聊天输入 feature / 插件开关。 */
  promptFeatureGate?: ChatPromptFeatureId
  /** 编排器策略需要的补充语义；优先使用 capabilities，metadata 用作产品级兜底。 */
  orchestration?: ToolOrchestrationMetadata
}

/**
 * 工具角色：刻画工具对外部世界的作用面，用于子 Agent 暴露收窄与读改分离归类。
 * 与 tool-contract 的 ToolContractRole 同源（后者直接别名到此），避免 core 内部循环依赖。
 */
export type ToolRole = 'inspect' | 'edit' | 'execute' | 'control' | 'render' | 'memory'

export interface ToolDescriptor {
  descriptorId?: string
  name: string
  description: string
  /** 工具角色；control 类（如派发子 Agent）不会暴露给子 Agent。 */
  role?: ToolRole
  permissions: ToolPermission[]
  capabilities?: ToolCapabilitySchema
  /** 内置工具默认走 ToolMetadataCatalog；provider 可用此字段覆盖或补充暴露策略。 */
  exposure?: ToolExposurePolicy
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
export type UserActionCardIcon =
  | 'info'
  | 'warning'
  | 'success'
  | 'danger'
  | 'plugin'
  | 'tool'
  | 'workspace'
  | 'memory'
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
  actionKind: UserActionCardAction['kind'] | 'timeout' | 'skip'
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
