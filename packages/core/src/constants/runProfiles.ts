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
  team: {
    id: 'team',
    label: 'Team',
    requiredRunProfile: 'expanded',
  },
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
      'For local or very small context models. Keeps only global basics and trims prompt aggressively.',
    budget: {
      maxToolCount: 6,
      maxSystemPromptChars: 4_000,
      maxToolSchemaChars: null,
    },
    defaults: {
      thinkingDepth: 'fast',
      toolSurfaceProfile: 'preset',
      agentExperienceMode: 'solo',
      orchestratorMode: 'off',
    },
    automaticToolCategories: [],
  },
  compact: {
    id: 'compact',
    label: 'Compact',
    description:
      'For cost-sensitive or mid-size models. Keeps common capabilities and trims low-priority prompt.',
    budget: {
      maxToolCount: 18,
      maxSystemPromptChars: 16_000,
      maxToolSchemaChars: null,
    },
    defaults: {
      thinkingDepth: 'fast',
      toolSurfaceProfile: 'guided',
      agentExperienceMode: 'solo',
      orchestratorMode: 'off',
    },
    automaticToolCategories: [],
  },
  balanced: {
    id: 'balanced',
    label: 'Balanced',
    description: 'Stable default for general chat and coding work.',
    budget: {
      maxToolCount: null,
      maxSystemPromptChars: 60_000,
      // 不限制工具“数量”，但限制工具 schema“字节总量”（约 30K tokens）：
      // 这样无论启用多少插件/工具，单轮工具暴露占用的上下文都有硬上限。
      maxToolSchemaChars: 120_000,
    },
    defaults: {
      thinkingDepth: 'balanced',
      toolSurfaceProfile: 'direct',
      agentExperienceMode: 'solo',
      orchestratorMode: 'off',
    },
    automaticToolCategories: [],
  },
  expanded: {
    id: 'expanded',
    label: 'Experimental',
    description:
      'For large-context models and experimental workflows. Maximizes non-safety controls and allows experimental run features.',
    budget: {
      maxToolCount: null,
      maxSystemPromptChars: null,
      // 大窗口实验档放宽到约 80K tokens 的工具 schema 预算，但仍保留硬上限以防无界增长。
      maxToolSchemaChars: 320_000,
    },
    defaults: {
      thinkingDepth: 'deep',
      toolSurfaceProfile: 'expert',
      agentExperienceMode: 'solo',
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

function isRunProfileId(value: unknown): value is RunProfileId {
  return isString(value) && RunProfileIds.includes(value as RunProfileId)
}

function normalizeRunProfileId(value: unknown): RunProfileId {
  return isRunProfileId(value) ? value : DefaultRunProfileId
}

function isRunProfileSelectionId(value: unknown): value is RunProfileSelectionId {
  return isString(value) && RunProfileSelectionIds.includes(value as RunProfileSelectionId)
}

function normalizeRunProfileSelectionId(value: unknown): RunProfileSelectionId {
  return isRunProfileSelectionId(value) ? value : DefaultRunProfileSelectionId
}

function resolveRunProfileForRuntime(input: {
  requested?: LooseOptional<unknown>
  contextWindow?: LooseOptional<number>
}): { profile: RunProfileId; reason: string } {
  if (isRunProfileId(input.requested)) {
    return {
      profile: input.requested,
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

  if (contextWindow <= 32_768) {
    return {
      profile: 'tiny',
      reason: 'context-window<=32768',
    }
  }

  if (contextWindow <= 128_000) {
    return {
      profile: 'compact',
      reason: 'context-window<=128000',
    }
  }

  if (contextWindow > 400_000) {
    return {
      profile: 'expanded',
      reason: 'context-window>400000',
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
  isRunProfileExperimentalFeatureAllowed,
  isRunProfileId,
  isRunProfileSelectionId,
  normalizeRunProfileId,
  normalizeRunProfileSelectionId,
  resolveRunProfileForRuntime,
  RunProfileDefinitions,
  RunProfileIds,
  RunProfileSelectionIds,
}
