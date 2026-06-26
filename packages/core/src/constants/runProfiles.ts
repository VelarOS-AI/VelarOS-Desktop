import type {
  ExperimentalRunFeatureDefinition,
  ExperimentalRunFeatureId,
  RunProfileBudget,
  RunProfileDefaults,
  RunProfileDefinition,
  RunProfileId,
  RunProfileRuntimePolicy,
  RunProfileSelectionId,
  ToolCategoryId,
} from '../types'

import { resolveModelContextWindow } from './modelCatalog'
import {
  assertRunProfileId,
  parseOptionalRunProfileSelectionId,
} from './typedFieldAsserts'

const AutoRunProfileSelectionId: RunProfileSelectionId = 'auto'
const TinyRunProfileContextWindowThreshold = 128_000
const BalancedRunProfileContextWindowThreshold = 192_000
const ExpandedRunProfileContextWindowThreshold = 1_000_000

const RunProfileIds = [
  'tiny',
  'compact',
  'balanced',
  'expanded',
] as const satisfies readonly RunProfileId[]

const DefaultRunProfileId: RunProfileId = 'balanced'
const RunProfileSelectionIds = [
  AutoRunProfileSelectionId,
  ...RunProfileIds,
] as const satisfies readonly RunProfileSelectionId[]
const DefaultRunProfileSelectionId: RunProfileSelectionId = AutoRunProfileSelectionId

const ExperimentalRunFeatureDefinitions: Record<
  ExperimentalRunFeatureId,
  ExperimentalRunFeatureDefinition
> = {
  orchestrator: {
    id: 'orchestrator',
    label: 'Orchestrator',
    requiredRunProfile: 'expanded',
  },
}

const RunProfileDefinitions: Record<
  RunProfileId,
  RunProfileDefinition
> = {
  tiny: {
    id: 'tiny',
    label: 'Tiny',
    description:
      'For models below 128k context. Keeps the bootstrap set compact while preserving common routing guidance.',
    budget: {
      maxToolCount: 20,
      maxSystemPromptChars: 24_000,
      maxToolSchemaChars: 96_000,
    },
    defaults: {
      thinkingDepth: 'fast',
      toolSurfaceProfile: 'preset',
      modelRequestPolicy: {
        temperature: 0.1,
        topP: 0.8,
        maxOutputTokens: 4096,
      },
    },
    automaticToolCategories: [],
  },
  compact: {
    id: 'compact',
    label: 'Compact',
    description:
      'For 128k-192k context models. Keeps common capabilities with moderate prompt and schema budgets.',
    budget: {
      maxToolCount: 64,
      maxSystemPromptChars: 80_000,
      maxToolSchemaChars: 220_000,
    },
    defaults: {
      thinkingDepth: 'fast',
      toolSurfaceProfile: 'guided',
      modelRequestPolicy: {
        temperature: 0.15,
        topP: 0.85,
        maxOutputTokens: 8192,
      },
    },
    automaticToolCategories: [],
  },
  balanced: {
    id: 'balanced',
    label: 'Balanced',
    description:
      'Stable automatic profile for 192k-1M context models. Preserves most context without fully opening experimental scale.',
    budget: {
      maxToolCount: 160,
      maxSystemPromptChars: 220_000,
      // 以工具 schema 字节空间为主约束，数量上限只是软护栏：
      // 这样无论启用多少插件/工具，单轮工具暴露占用的上下文都有硬上限。
      maxToolSchemaChars: 360_000,
    },
    defaults: {
      thinkingDepth: 'balanced',
      toolSurfaceProfile: 'direct',
      modelRequestPolicy: {
        temperature: 0.2,
        topP: 0.9,
        maxOutputTokens: 32_768,
      },
    },
    automaticToolCategories: [],
  },
  expanded: {
    id: 'expanded',
    label: 'Experimental',
    description:
      'Largest automatic profile for 1M+ context models and explicit experimental use. Removes run-profile budget limits and allows less certain experimental run features.',
    budget: {
      maxToolCount: null,
      maxSystemPromptChars: null,
      maxToolSchemaChars: null,
    },
    defaults: {
      thinkingDepth: 'deep',
      toolSurfaceProfile: 'expert',
      modelRequestPolicy: {
        temperature: 0.25,
        topP: 0.95,
        maxOutputTokens: 32_768,
      },
    },
    automaticToolCategories: ['web', 'knowledge'],
  },
}

function getRunProfileDefinition(
  profile: RunProfileId
): RunProfileDefinition {
  return RunProfileDefinitions[profile]
}

function getRunProfileBudget(
  profile: RunProfileId
): RunProfileBudget {
  return getRunProfileDefinition(profile).budget
}

function getRunProfileDefaults(
  profile: RunProfileId
): RunProfileDefaults {
  return getRunProfileDefinition(profile).defaults
}

function getRunProfileSelectionDefaults(
  profile: RunProfileSelectionId
): Nullable<RunProfileDefaults> {
  if (profile === AutoRunProfileSelectionId) return null

  return getRunProfileDefaults(assertRunProfileId(profile, 'runProfile.defaults'))
}

function getRunProfileAutomaticToolCategories(
  profile: RunProfileId
): readonly ToolCategoryId[] {
  return getRunProfileDefinition(profile).automaticToolCategories
}

function isRunProfileExperimentalFeatureAllowed(
  profile: RunProfileSelectionId,
  feature: ExperimentalRunFeatureId
): boolean {
  return profile === ExperimentalRunFeatureDefinitions[feature].requiredRunProfile
}

function resolveRunProfileContextWindow(input: {
  contextWindow?: LooseOptional<number>
  model?: LooseOptional<string>
}): { contextWindow: number; reasonPrefix: string } {
  if (isNumber(input.contextWindow)) return {
      contextWindow: input.contextWindow,
      reasonPrefix: 'context-window',
    }

  if (isString(input.model) && !input.model.trim().isBlank) return {
      contextWindow: resolveModelContextWindow(input.model),
      reasonPrefix: 'model-context-window',
    }

  return {
    contextWindow: TinyRunProfileContextWindowThreshold,
    reasonPrefix: 'fallback-context-window',
  }
}

function resolveRunProfileForRuntime(input: {
  requested?: LooseOptional<unknown>
  contextWindow?: LooseOptional<number>
  model?: LooseOptional<string>
}): { profile: RunProfileId; reason: string } {
  const policy = resolveRunProfilePolicyForRuntime(input)

  return {
    profile: policy.profile,
    reason: policy.reason,
  }
}

function resolveRunProfilePolicyForRuntime(input: {
  requested?: LooseOptional<unknown>
  contextWindow?: LooseOptional<number>
  model?: LooseOptional<string>
}): RunProfileRuntimePolicy {
  const explicitSelection = parseOptionalRunProfileSelectionId(
    input.requested,
    'runProfile.requested'
  )
  const requested = explicitSelection ?? DefaultRunProfileSelectionId
  const resolvedContext = resolveRunProfileContextWindow(input)

  if (isNotUndefined(explicitSelection) && explicitSelection !== AutoRunProfileSelectionId) {
    const profile = assertRunProfileId(explicitSelection, 'runProfile.requested')

    return {
      requested,
      profile,
      reason: 'explicit',
      contextWindow: resolvedContext.contextWindow,
      defaults: getRunProfileDefaults(profile),
      budget: getRunProfileBudget(profile),
    }
  }

  const { contextWindow, reasonPrefix } = resolvedContext
  let profile: RunProfileId
  let reason: string

  if (contextWindow < TinyRunProfileContextWindowThreshold) {
    profile = 'tiny'
    reason = `${reasonPrefix}<${TinyRunProfileContextWindowThreshold}`
  } else if (contextWindow < BalancedRunProfileContextWindowThreshold) {
    profile = 'compact'
    reason = `${reasonPrefix}<${BalancedRunProfileContextWindowThreshold}`
  } else if (contextWindow >= ExpandedRunProfileContextWindowThreshold) {
    profile = 'expanded'
    reason = `${reasonPrefix}>=${ExpandedRunProfileContextWindowThreshold}`
  } else {
    profile = DefaultRunProfileId
    reason = `${reasonPrefix}-default`
  }

  return {
    requested,
    profile,
    reason,
    contextWindow,
    defaults: getRunProfileDefaults(profile),
    budget: getRunProfileBudget(profile),
  }
}

export {
  AutoRunProfileSelectionId,
  DefaultRunProfileId,
  DefaultRunProfileSelectionId,
  ExperimentalRunFeatureDefinitions,
  getRunProfileAutomaticToolCategories,
  getRunProfileBudget,
  getRunProfileDefaults,
  getRunProfileDefinition,
  getRunProfileSelectionDefaults,
  isRunProfileExperimentalFeatureAllowed,
  resolveRunProfileForRuntime,
  resolveRunProfilePolicyForRuntime,
  RunProfileDefinitions,
  RunProfileIds,
  RunProfileSelectionIds,
}

export {
  assertRunProfileSelectionId,
  isRunProfileId,
  isRunProfileSelectionId,
  resolveRunProfileSelectionId,
} from './typedFieldAsserts'
