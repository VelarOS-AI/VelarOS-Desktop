import type {
  ExperimentalRunFeatureDefinition,
  ExperimentalRunFeatureId,
  RunProfileBudget,
  RunProfileDefaults,
  RunProfileDefinition,
  RunProfileId,
  RunProfileSelectionId,
  ToolCategoryId,
} from '../types'

import {
  assertRunProfileId,
  parseOptionalRunProfileSelectionId,
} from './typedFieldAsserts'

const AutoRunProfileSelectionId: RunProfileSelectionId = 'auto'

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
      'For models below 120k context. Keeps the bootstrap set compact while preserving common routing guidance.',
    budget: {
      maxToolCount: 12,
      maxSystemPromptChars: 12_000,
      maxToolSchemaChars: 64_000,
    },
    defaults: {
      thinkingDepth: 'fast',
      toolSurfaceProfile: 'preset',
      orchestratorMode: 'off',
    },
    automaticToolCategories: [],
  },
  compact: {
    id: 'compact',
    label: 'Compact',
    description:
      'For 120k-240k context models. Keeps common capabilities with moderate prompt and schema budgets.',
    budget: {
      maxToolCount: 36,
      maxSystemPromptChars: 40_000,
      maxToolSchemaChars: 140_000,
    },
    defaults: {
      thinkingDepth: 'fast',
      toolSurfaceProfile: 'guided',
      orchestratorMode: 'off',
    },
    automaticToolCategories: [],
  },
  balanced: {
    id: 'balanced',
    label: 'Balanced',
    description:
      'Highest stable automatic profile for general chat and coding work. Preserves most context without enabling experimental behavior.',
    budget: {
      maxToolCount: 96,
      maxSystemPromptChars: 140_000,
      // 以工具 schema 字节空间为主约束，数量上限只是软护栏：
      // 这样无论启用多少插件/工具，单轮工具暴露占用的上下文都有硬上限。
      maxToolSchemaChars: 240_000,
    },
    defaults: {
      thinkingDepth: 'balanced',
      toolSurfaceProfile: 'direct',
      orchestratorMode: 'off',
    },
    automaticToolCategories: [],
  },
  expanded: {
    id: 'expanded',
    label: 'Experimental',
    description:
      'Explicit experimental mode. Removes run-profile budget limits and allows less certain experimental run features.',
    budget: {
      maxToolCount: null,
      maxSystemPromptChars: null,
      maxToolSchemaChars: null,
    },
    defaults: {
      thinkingDepth: 'deep',
      toolSurfaceProfile: 'expert',
      orchestratorMode: 'on',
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
  if (profile === AutoRunProfileSelectionId) {
    return null
  }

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

function resolveRunProfileForRuntime(input: {
  requested?: LooseOptional<unknown>
  contextWindow?: LooseOptional<number>
}): { profile: RunProfileId; reason: string } {
  const explicitSelection = parseOptionalRunProfileSelectionId(
    input.requested,
    'runProfile.requested'
  )
  if (explicitSelection !== undefined && explicitSelection !== AutoRunProfileSelectionId) {
    return {
      profile: assertRunProfileId(explicitSelection, 'runProfile.requested'),
      reason: 'explicit',
    }
  }

  const contextWindow = input.contextWindow
  if (!isNumber(contextWindow)) {
    return {
      profile: DefaultRunProfileId,
      reason: 'default',
    }
  }

  if (contextWindow < 120_000) {
    return {
      profile: 'tiny',
      reason: 'context-window<120000',
    }
  }

  if (contextWindow < 240_000) {
    return {
      profile: 'compact',
      reason: 'context-window<240000',
    }
  }

  return {
    profile: DefaultRunProfileId,
    reason: 'context-window-default',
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
