import { AppError } from '../error'
import { isString } from '../typeGuards'
import type {
  BrowserControlMode,
  ChatPromptFeatureId,
  CodingOrchestratorMode,
} from '../types/agent'
import type { RunProfileId, RunProfileSelectionId, ToolSurfaceProfileId } from '../types'
import type { SessionPermissionApprovalMode } from '../types/system'
import type { AgentExperienceMode, AutoVerificationMode, ThinkingDepth } from '../types/team'

/** 磁盘 session kind：`chat` 普通会话，`dev` 开发工作台会话。 */
export type StoredChatSessionKind = 'chat' | 'dev'

interface TypedEnumAsserts<T extends string> {
  values: readonly T[]
  is: (value: unknown) => value is T
  assert: (value: unknown, field?: string) => T
  parseOptional: (value: unknown, field?: string) => T | undefined
  resolve: (value: unknown, fallback: T, field?: string) => T
}

function createTypedEnumAsserts<const T extends string>(
  values: readonly T[],
  defaultFieldName: string
): TypedEnumAsserts<T> {
  const allowed = new Set<string>(values)

  function is(value: unknown): value is T {
    return isString(value) && allowed.has(value)
  }

  function assert(value: unknown, field = defaultFieldName): T {
    if (is(value)) {
      return value
    }

    throw new AppError('VALIDATION', `无效的 ${field}：${String(value)}`)
  }

  function parseOptional(value: unknown, field = defaultFieldName): T | undefined {
    if (value === undefined || value === null) {
      return undefined
    }

    return assert(value, field)
  }

  function resolve(value: unknown, fallback: T, field = defaultFieldName): T {
    return parseOptional(value, field) ?? fallback
  }

  return { values, is, assert, parseOptional, resolve }
}

const ThinkingDepthValues = ['fast', 'balanced', 'deep'] as const satisfies readonly ThinkingDepth[]
const thinkingDepthField = createTypedEnumAsserts(ThinkingDepthValues, 'thinkingDepth')

const SessionPermissionApprovalModeValues = ['low-risk', 'full-access'] as const satisfies readonly SessionPermissionApprovalMode[]
const permissionApprovalModeField = createTypedEnumAsserts(
  SessionPermissionApprovalModeValues,
  'permissionApprovalMode'
)

const AgentExperienceModeValues = ['solo', 'team'] as const satisfies readonly AgentExperienceMode[]
const agentExperienceModeField = createTypedEnumAsserts(
  AgentExperienceModeValues,
  'agentExperienceMode'
)

const AutoVerificationModeValues = ['off', 'remind', 'quick', 'standard'] as const satisfies readonly AutoVerificationMode[]
const autoVerificationModeField = createTypedEnumAsserts(
  AutoVerificationModeValues,
  'autoVerificationMode'
)

const BrowserControlModeValues = ['code-first', 'screen-first'] as const satisfies readonly BrowserControlMode[]
const browserControlModeField = createTypedEnumAsserts(
  BrowserControlModeValues,
  'browserControlMode'
)

const CodingOrchestratorModeValues = ['off', 'on'] as const satisfies readonly CodingOrchestratorMode[]
const orchestratorModeField = createTypedEnumAsserts(
  CodingOrchestratorModeValues,
  'orchestratorMode'
)

const StoredChatSessionKindValues = ['chat', 'dev'] as const satisfies readonly StoredChatSessionKind[]
const storedChatSessionKindField = createTypedEnumAsserts(
  StoredChatSessionKindValues,
  'sessionKind'
)

const RunProfileIdValues = ['tiny', 'compact', 'balanced', 'expanded'] as const satisfies readonly RunProfileId[]
const runProfileIdField = createTypedEnumAsserts(RunProfileIdValues, 'runProfile')

const RunProfileSelectionIdValues = [
  'auto',
  ...RunProfileIdValues,
] as const satisfies readonly RunProfileSelectionId[]
const runProfileSelectionIdField = createTypedEnumAsserts(
  RunProfileSelectionIdValues,
  'runProfile'
)

const ToolSurfaceProfileIdValues = ['preset', 'guided', 'direct', 'expert'] as const satisfies readonly ToolSurfaceProfileId[]
const toolSurfaceProfileIdField = createTypedEnumAsserts(
  ToolSurfaceProfileIdValues,
  'toolSurfaceProfile'
)

const SubAgentTypeIdValues = ['explore', 'edit', 'verify', 'general', 'browser'] as const
type SubAgentTypeId = (typeof SubAgentTypeIdValues)[number]
const subAgentTypeIdField = createTypedEnumAsserts(SubAgentTypeIdValues, 'subAgentType')

const {
  is: isThinkingDepth,
  assert: assertThinkingDepth,
  parseOptional: parseOptionalThinkingDepth,
  resolve: resolveThinkingDepth,
} = thinkingDepthField

const {
  is: isSessionPermissionApprovalMode,
  assert: assertSessionPermissionApprovalMode,
  parseOptional: parseOptionalSessionPermissionApprovalMode,
  resolve: resolveSessionPermissionApprovalMode,
} = permissionApprovalModeField

const {
  is: isAgentExperienceMode,
  assert: assertAgentExperienceMode,
  parseOptional: parseOptionalAgentExperienceMode,
  resolve: resolveAgentExperienceMode,
} = agentExperienceModeField

const {
  is: isAutoVerificationMode,
  assert: assertAutoVerificationMode,
  parseOptional: parseOptionalAutoVerificationMode,
  resolve: resolveAutoVerificationMode,
} = autoVerificationModeField

const {
  is: isBrowserControlMode,
  assert: assertBrowserControlMode,
  parseOptional: parseOptionalBrowserControlMode,
  resolve: resolveBrowserControlMode,
} = browserControlModeField

const {
  is: isCodingOrchestratorMode,
  assert: assertCodingOrchestratorMode,
  parseOptional: parseOptionalCodingOrchestratorMode,
  resolve: resolveCodingOrchestratorMode,
} = orchestratorModeField

const {
  is: isStoredChatSessionKind,
  assert: assertStoredChatSessionKind,
  parseOptional: parseOptionalStoredChatSessionKind,
  resolve: resolveStoredChatSessionKind,
} = storedChatSessionKindField

const {
  is: isRunProfileId,
  assert: assertRunProfileId,
  parseOptional: parseOptionalRunProfileId,
  resolve: resolveRunProfileId,
} = runProfileIdField

const {
  is: isRunProfileSelectionId,
  assert: assertRunProfileSelectionId,
  parseOptional: parseOptionalRunProfileSelectionId,
  resolve: resolveRunProfileSelectionId,
} = runProfileSelectionIdField

const {
  is: isToolSurfaceProfileId,
  assert: assertToolSurfaceProfileId,
  parseOptional: parseOptionalToolSurfaceProfileId,
  resolve: resolveToolSurfaceProfileId,
} = toolSurfaceProfileIdField

const {
  is: isSubAgentTypeId,
  assert: assertSubAgentTypeId,
  parseOptional: parseOptionalSubAgentTypeId,
  resolve: resolveSubAgentTypeId,
} = subAgentTypeIdField

/** 校验 prompt feature 数组元素为非空字符串；未知 id 由上层 feature manifest 再过滤。 */
function assertChatPromptFeatureIds(
  value: unknown,
  field = 'promptFeatures'
): ChatPromptFeatureId[] {
  if (value === undefined || value === null) {
    return []
  }

  if (!Array.isArray(value)) {
    throw new AppError('VALIDATION', `无效的 ${field}：必须是数组`)
  }

  return value.map((entry, index) => {
    if (!isString(entry) || entry.isBlank) {
      throw new AppError('VALIDATION', `无效的 ${field}[${index}]：${String(entry)}`)
    }

    return entry as ChatPromptFeatureId
  })
}

export {
  AgentExperienceModeValues,
  assertAgentExperienceMode,
  assertAutoVerificationMode,
  assertBrowserControlMode,
  assertChatPromptFeatureIds,
  assertCodingOrchestratorMode,
  assertRunProfileId,
  assertRunProfileSelectionId,
  assertSessionPermissionApprovalMode,
  assertStoredChatSessionKind,
  assertSubAgentTypeId,
  assertThinkingDepth,
  assertToolSurfaceProfileId,
  AutoVerificationModeValues,
  BrowserControlModeValues,
  CodingOrchestratorModeValues,
  createTypedEnumAsserts,
  isAgentExperienceMode,
  isAutoVerificationMode,
  isBrowserControlMode,
  isCodingOrchestratorMode,
  isRunProfileId,
  isRunProfileSelectionId,
  isSessionPermissionApprovalMode,
  isStoredChatSessionKind,
  isSubAgentTypeId,
  isThinkingDepth,
  isToolSurfaceProfileId,
  parseOptionalAgentExperienceMode,
  parseOptionalAutoVerificationMode,
  parseOptionalBrowserControlMode,
  parseOptionalCodingOrchestratorMode,
  parseOptionalRunProfileId,
  parseOptionalRunProfileSelectionId,
  parseOptionalSessionPermissionApprovalMode,
  parseOptionalStoredChatSessionKind,
  parseOptionalSubAgentTypeId,
  parseOptionalThinkingDepth,
  parseOptionalToolSurfaceProfileId,
  resolveAgentExperienceMode,
  resolveAutoVerificationMode,
  resolveBrowserControlMode,
  resolveCodingOrchestratorMode,
  resolveRunProfileId,
  resolveRunProfileSelectionId,
  resolveSessionPermissionApprovalMode,
  resolveStoredChatSessionKind,
  resolveSubAgentTypeId,
  resolveThinkingDepth,
  resolveToolSurfaceProfileId,
  RunProfileIdValues,
  RunProfileSelectionIdValues,
  StoredChatSessionKindValues,
  SubAgentTypeIdValues,
  ThinkingDepthValues,
  ToolSurfaceProfileIdValues,
}

export type { SubAgentTypeId, TypedEnumAsserts }
