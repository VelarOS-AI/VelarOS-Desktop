import {
  isArray,
  isBoolean,
  isNonBlankString,
  isNotNull,
  isNull,
  isNumber,
  isPlainObject,
  isPresent,
  isString,
  isUndefined,
} from '@velaros-ai/core'
import type { ChatPromptFeatureId, ReasoningLevel } from '@velaros-ai/core/types'
import type { ChatProviderId } from '@velaros-ai/model-runtime/contracts'

import {
  isWorkspaceSpaceKind,
  type WorkspaceSpaceKind,
} from '@shared/capabilities/DesktopCapabilityScopes'
import type {
  ProductConversationBlock,
  ProductConversationFlaggedTaskSuggestion,
  ProductConversationLocalizedText,
  ProductConversationScheduledTaskProposal,
  ProductConversationSystemToolAlternative,
  ProductConversationSystemToolInstallSuggestion,
  ProductConversationWorkspaceAutoApprovalNotice,
} from '@shared/conversation/ProductConversation'

const PromptFeatureIds = new Set<string>([
  'plan',
  'proposal',
  'office',
  'office-document',
  'office-spreadsheet',
  'office-presentation',
  'office-pdf-convert',
  'office-pdf-edit',
  'office-latex-pdf',
  'computer-use',
  'html-artifact',
  'workbench-editor',
  'widget',
])

const ReasoningLevels = new Set<string>(['off', 'low', 'medium', 'high', 'ultra'])

function isRecord(value: unknown): value is Record<string, unknown> {
  return isPlainObject(value)
}

function isNullableString(value: unknown): value is Nullable<string> {
  return isNull(value) || isString(value)
}

function isOptionalString(value: unknown): value is LooseOptional<string> {
  return isUndefined(value) || isNullableString(value)
}

function isOptionalBoolean(value: unknown): value is LooseOptional<boolean> {
  return isUndefined(value) || isNull(value) || isBoolean(value)
}

function isProviderId(value: unknown): value is ChatProviderId {
  return isNonBlankString(value)
}

function isOptionalProviderId(value: unknown): value is LooseOptional<ChatProviderId> {
  return isUndefined(value) || isNull(value) || isProviderId(value)
}

function isReasoningLevel(value: unknown): value is ReasoningLevel {
  return isString(value) && ReasoningLevels.has(value)
}

function isOptionalReasoningLevel(value: unknown): value is LooseOptional<ReasoningLevel> {
  return isUndefined(value) || isNull(value) || isReasoningLevel(value)
}

function isPromptFeatureId(value: unknown): value is ChatPromptFeatureId {
  return isString(value) && PromptFeatureIds.has(value)
}

function readOptionalPromptFeatures(value: unknown): LooseOptional<ChatPromptFeatureId[]> {
  if (isUndefined(value) || isNull(value)) return value
  if (!isArray(value) || !value.every(isPromptFeatureId)) return undefined
  return value
}

function isOptionalWorkspaceSpace(value: unknown): value is LooseOptional<WorkspaceSpaceKind> {
  return isUndefined(value) || isNull(value) || isWorkspaceSpaceKind(value)
}

function readLocalizedText(value: unknown): Nullable<ProductConversationLocalizedText> {
  if (!isRecord(value) || !isString(value['zh-CN']) || !isString(value['en-US'])) return null

  return {
    'zh-CN': value['zh-CN'],
    'en-US': value['en-US'],
  }
}

function readSystemToolAlternative(
  value: unknown
): Nullable<ProductConversationSystemToolAlternative> {
  if (!isRecord(value) || !isString(value.id)) return null
  const label = readLocalizedText(value.label)
  const description = readLocalizedText(value.description)
  const draft = readLocalizedText(value.draft)
  if (!label || !description || !draft) return null
  return { id: value.id, label, description, draft }
}

function readSystemToolInstallSuggestion(
  value: unknown
): Nullable<ProductConversationSystemToolInstallSuggestion> {
  if (!isRecord(value) || !isRecord(value.triggeredBy)) return null
  if (
    !isString(value.id) ||
    !isString(value.toolId) ||
    !isString(value.label) ||
    !isString(value.command) ||
    !isString(value.packageName) ||
    !isString(value.reason) ||
    !isString(value.triggeredBy.command) ||
    !isNullableString(value.installCommand) ||
    !isBoolean(value.installAvailable) ||
    !isNumber(value.detectedAt) ||
    (value.triggeredBy.scope !== 'workspace' && value.triggeredBy.scope !== 'system')
  )
    return null

  const alternatives = isArray(value.alternatives)
    ? value.alternatives.map(readSystemToolAlternative)
    : []
  if (alternatives.some(isNull)) return null

  return {
    id: value.id,
    toolId: value.toolId,
    label: value.label,
    command: value.command,
    packageName: value.packageName,
    reason: value.reason,
    installCommand: value.installCommand,
    installAvailable: value.installAvailable,
    detectedAt: value.detectedAt,
    triggeredBy: {
      scope: value.triggeredBy.scope,
      command: value.triggeredBy.command,
    },
    ...(alternatives.length > 0 ? { alternatives: alternatives.filter(isNotNull) } : {}),
  }
}

function readScheduledTaskProposal(
  value: unknown
): Nullable<ProductConversationScheduledTaskProposal> {
  if (
    !isRecord(value) ||
    !isString(value.id) ||
    !isString(value.name) ||
    !isString(value.prompt) ||
    !isNumber(value.createdAt) ||
    !isOptionalString(value.scheduleText) ||
    !isOptionalString(value.rrule) ||
    !isOptionalString(value.timezone) ||
    !isOptionalString(value.workspaceRoot) ||
    !isOptionalWorkspaceSpace(value.space) ||
    !isOptionalString(value.browserUrl) ||
    !isOptionalProviderId(value.provider) ||
    !isOptionalString(value.model) ||
    !isOptionalReasoningLevel(value.reasoningLevel) ||
    !isOptionalBoolean(value.goalMode)
  )
    return null

  const promptFeatures = readOptionalPromptFeatures(value.promptFeatures)
  if (isPresent(value.promptFeatures) && !promptFeatures) return null

  return {
    id: value.id,
    name: value.name,
    prompt: value.prompt,
    scheduleText: value.scheduleText,
    rrule: value.rrule,
    timezone: value.timezone,
    workspaceRoot: value.workspaceRoot,
    space: value.space,
    browserUrl: value.browserUrl,
    provider: value.provider,
    model: value.model,
    reasoningLevel: value.reasoningLevel,
    promptFeatures,
    goalMode: value.goalMode,
    createdAt: value.createdAt,
  }
}

function readFlaggedTaskSuggestion(
  value: unknown
): Nullable<ProductConversationFlaggedTaskSuggestion> {
  if (
    !isRecord(value) ||
    !isString(value.id) ||
    !isString(value.title) ||
    !isString(value.tldr) ||
    !isString(value.prompt) ||
    !isArray(value.files) ||
    !value.files.every(isString) ||
    !isNullableString(value.workspaceRoot) ||
    (isNotNull(value.space) && !isWorkspaceSpaceKind(value.space)) ||
    !isNumber(value.createdAt)
  )
    return null

  return {
    id: value.id,
    title: value.title,
    tldr: value.tldr,
    prompt: value.prompt,
    files: value.files,
    workspaceRoot: value.workspaceRoot,
    space: value.space,
    createdAt: value.createdAt,
  }
}

function readWorkspaceAutoApprovalNotice(
  value: unknown
): Nullable<ProductConversationWorkspaceAutoApprovalNotice> {
  if (
    !isRecord(value) ||
    !isString(value.id) ||
    !isString(value.path) ||
    !isString(value.reason) ||
    (value.action !== 'add' && value.action !== 'mutation') ||
    !isString(value.message) ||
    !isNumber(value.approvedAt)
  )
    return null

  return {
    id: value.id,
    path: value.path,
    reason: value.reason,
    action: value.action,
    message: value.message,
    approvedAt: value.approvedAt,
  }
}

/**
 * Agent/Kernel 的 notice 是 `{ kind: string, payload: unknown }`；这里只允许四类 Desktop
 * 产品 payload 穿过。无效或其它 notice 返回 null，由通用 notice 分支继续处理。
 */
export function projectProductConversationNotice(
  kind: string,
  payload: unknown
): Nullable<ProductConversationBlock> {
  switch (kind) {
    case 'system-tool-install': {
      const suggestion = readSystemToolInstallSuggestion(payload)
      return suggestion ? { type: 'system-tool-install-suggestion', suggestion } : null
    }
    case 'scheduled-task-proposal': {
      const proposal = readScheduledTaskProposal(payload)
      return proposal ? { type: 'scheduled-task-proposal', proposal } : null
    }
    case 'flagged-task': {
      const suggestion = readFlaggedTaskSuggestion(payload)
      return suggestion ? { type: 'flagged-task', suggestion } : null
    }
    case 'workspace-auto-approval': {
      const notice = readWorkspaceAutoApprovalNotice(payload)
      return notice ? { type: 'workspace-auto-approval', notice } : null
    }
    default:
      return null
  }
}
