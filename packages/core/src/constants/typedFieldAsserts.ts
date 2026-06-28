import { AppError } from '../error'
import { isString } from '../typeGuards'
import type { RunProfileId, RunProfileSelectionId, ToolSurfaceProfileId } from '../types'
import type {
  BrowserControlMode,
  ChatPromptFeatureId,
  CodingOrchestratorMode,
} from '../types/agent'
import type { AutoVerificationMode, ReasoningLevel, ThinkingDepth } from '../types/team'

import { WorkspaceSpaceKind, type WorkspaceSpaceKind as WorkspaceSpaceKindValue } from './workspaceSpaces'

/** 磁盘 session kind：`chat` 普通会话，`dev` 开发工作台会话，`memory` 记忆页图谱问答。 */
export type StoredChatSessionKind = 'chat' | 'dev' | 'memory'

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
    if (is(value)) return value

    throw new AppError('VALIDATION', `无效的 ${field}：${String(value)}`)
  }

  function parseOptional(value: unknown, field = defaultFieldName): T | undefined {
    if (!isPresent(value)) return undefined

    return assert(value, field)
  }

  function resolve(value: unknown, fallback: T, field = defaultFieldName): T {
    return parseOptional(value, field) ?? fallback
  }

  return { values, is, assert, parseOptional, resolve }
}

const ThinkingDepthValues = ['fast', 'balanced', 'deep'] as const satisfies readonly ThinkingDepth[]
const thinkingDepthField = createTypedEnumAsserts(ThinkingDepthValues, 'thinkingDepth')

const ReasoningLevelValues = ['off', 'low', 'medium', 'high', 'ultra'] as const satisfies readonly ReasoningLevel[]
const reasoningLevelField = createTypedEnumAsserts(ReasoningLevelValues, 'reasoningLevel')

/** 把 Composer 的 5 档思考力度映射到团队 3 档 ThinkingDepth（用于 prompt 段/编码追踪等既有运行时消费方）。 */
function reasoningLevelToThinkingDepth(level?: LooseOptional<ReasoningLevel>): ThinkingDepth {
  switch (level) {
    case 'off':
    case 'low':
      return 'fast'
    case 'high':
    case 'ultra':
      return 'deep'
    default:
      return 'balanced'
  }
}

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

const StoredChatSessionKindValues = [
  'chat',
  'dev',
  'memory',
] as const satisfies readonly StoredChatSessionKind[]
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

const WorkspaceSpaceKindValues = [
  WorkspaceSpaceKind.System,
  WorkspaceSpaceKind.Project,
  WorkspaceSpaceKind.Browser,
] as const satisfies readonly WorkspaceSpaceKindValue[]
const workspaceSpaceKindField = createTypedEnumAsserts(
  WorkspaceSpaceKindValues,
  'space'
)

const SubAgentTypeIdValues = [
  'explore',
  'edit',
  'verify',
  'general',
  'browser',
  'shell',
  'review',
  'ci',
  'experiment',
  'office',
  'recipe',
  'memory',
] as const
type SubAgentTypeId = (typeof SubAgentTypeIdValues)[number]
const subAgentTypeIdField = createTypedEnumAsserts(SubAgentTypeIdValues, 'subAgentType')

const {
  is: isThinkingDepth,
  assert: assertThinkingDepth,
  parseOptional: parseOptionalThinkingDepth,
  resolve: resolveThinkingDepth,
} = thinkingDepthField

const {
  is: isReasoningLevel,
  assert: assertReasoningLevel,
  parseOptional: parseOptionalReasoningLevel,
  resolve: resolveReasoningLevel,
} = reasoningLevelField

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
  is: isWorkspaceSpaceKind,
  assert: assertWorkspaceSpaceKind,
  parseOptional: parseOptionalWorkspaceSpaceKind,
  resolve: resolveWorkspaceSpaceKind,
} = workspaceSpaceKindField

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
  if (!isPresent(value)) return []

  if (!isArray(value)) {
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
  assertAutoVerificationMode,
  assertBrowserControlMode,
  assertChatPromptFeatureIds,
  assertCodingOrchestratorMode,
  assertReasoningLevel,
  assertRunProfileId,
  assertRunProfileSelectionId,
  assertStoredChatSessionKind,
  assertSubAgentTypeId,
  assertThinkingDepth,
  assertToolSurfaceProfileId,
  assertWorkspaceSpaceKind,
  AutoVerificationModeValues,
  BrowserControlModeValues,
  CodingOrchestratorModeValues,
  createTypedEnumAsserts,
  isAutoVerificationMode,
  isBrowserControlMode,
  isCodingOrchestratorMode,
  isReasoningLevel,
  isRunProfileId,
  isRunProfileSelectionId,
  isStoredChatSessionKind,
  isSubAgentTypeId,
  isThinkingDepth,
  isToolSurfaceProfileId,
  isWorkspaceSpaceKind,
  parseOptionalAutoVerificationMode,
  parseOptionalBrowserControlMode,
  parseOptionalCodingOrchestratorMode,
  parseOptionalReasoningLevel,
  parseOptionalRunProfileId,
  parseOptionalRunProfileSelectionId,
  parseOptionalStoredChatSessionKind,
  parseOptionalSubAgentTypeId,
  parseOptionalThinkingDepth,
  parseOptionalToolSurfaceProfileId,
  parseOptionalWorkspaceSpaceKind,
  resolveAutoVerificationMode,
  resolveBrowserControlMode,
  resolveCodingOrchestratorMode,
  reasoningLevelToThinkingDepth,
  ReasoningLevelValues,
  resolveReasoningLevel,
  resolveRunProfileId,
  resolveRunProfileSelectionId,
  resolveStoredChatSessionKind,
  resolveSubAgentTypeId,
  resolveThinkingDepth,
  resolveToolSurfaceProfileId,
  resolveWorkspaceSpaceKind,
  RunProfileIdValues,
  RunProfileSelectionIdValues,
  StoredChatSessionKindValues,
  SubAgentTypeIdValues,
  ThinkingDepthValues,
  ToolSurfaceProfileIdValues,
  WorkspaceSpaceKindValues,
}

export type { SubAgentTypeId, TypedEnumAsserts }
