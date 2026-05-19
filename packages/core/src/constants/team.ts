import type {
  TeamModelMatrix,
  TeamModelProviderTarget,
  TeamWorkerModelConfig,
  TeamWorkerType,
  ThinkingDepth,
  ThinkingDepthModelConfig,
} from '@velaros/core/types'

export const ThinkingDepthOrder: ThinkingDepth[] = ['fast', 'balanced', 'deep']
export const TeamWorkerOrder: TeamWorkerType[] = [
  'intake',
  'planner',
  'scout',
  'browser',
  'executor',
  'coder',
  'verifier',
  'synthesizer',
]

export const DefaultOpenRouterAllowedModelsByWorker: Record<TeamWorkerType, string[]> = {
  intake: ['deepseek/*', 'stepfun/*flash*', 'z-ai/glm-*'],
  planner: [
    'anthropic/claude-*',
    'openai/gpt-5*',
    'google/gemini-*pro*',
    'deepseek/*r1*',
    'qwen/*thinking*',
    'moonshotai/*thinking*',
  ],
  scout: ['google/gemini-*pro*', 'anthropic/claude-*', 'deepseek/*', 'moonshotai/*thinking*'],
  browser: ['google/gemini-*', 'anthropic/claude-*', 'deepseek/*'],
  executor: ['deepseek/*', 'minimax/*', 'z-ai/glm-*'],
  coder: ['qwen/*coder*', 'openai/gpt-oss-*', 'deepseek/*', 'anthropic/claude-*'],
  verifier: [
    'deepseek/*r1*',
    'qwen/*thinking*',
    'moonshotai/*thinking*',
    'anthropic/claude-*',
  ],
  synthesizer: ['anthropic/claude-*', 'deepseek/*', 'moonshotai/kimi-*', 'z-ai/glm-*'],
}

function createWorkerConfig(
  workerType: TeamWorkerType,
  provider: TeamModelProviderTarget,
  model = '',
  allowedModels = DefaultOpenRouterAllowedModelsByWorker[workerType]
): TeamWorkerModelConfig {
  return {
    provider,
    model,
    allowedModels: [...allowedModels],
  }
}

function createStrategyConfig(
  overrides: Partial<Record<TeamWorkerType, Partial<TeamWorkerModelConfig>>>
): ThinkingDepthModelConfig {
  const defaults: ThinkingDepthModelConfig = {
    intake: createWorkerConfig('intake', 'chat-config'),
    planner: createWorkerConfig('planner', 'auto'),
    scout: createWorkerConfig('scout', 'auto'),
    browser: createWorkerConfig('browser', 'auto'),
    executor: createWorkerConfig('executor', 'chat-config'),
    coder: createWorkerConfig('coder', 'chat-config'),
    verifier: createWorkerConfig('verifier', 'chat-config'),
    synthesizer: createWorkerConfig('synthesizer', 'auto'),
  }

  TeamWorkerOrder.forEach((workerType) => {
    const override = overrides[workerType]
    if (!override) {
      return
    }

    defaults[workerType] = {
      ...defaults[workerType],
      ...override,
    }
  })

  return defaults
}

export function createDefaultTeamModelMatrix(): TeamModelMatrix {
  return {
    fast: createStrategyConfig({
      intake: { provider: 'chat-config' },
      planner: { provider: 'chat-config' },
      scout: { provider: 'chat-config' },
      browser: { provider: 'chat-config' },
      executor: { provider: 'chat-config' },
      coder: { provider: 'chat-config' },
      verifier: { provider: 'chat-config' },
      synthesizer: { provider: 'chat-config' },
    }),
    balanced: createStrategyConfig({}),
    deep: createStrategyConfig({
      intake: { provider: 'chat-config' },
      planner: { provider: 'auto' },
      scout: { provider: 'auto' },
      browser: { provider: 'auto' },
      executor: { provider: 'chat-config' },
      coder: { provider: 'chat-config' },
      verifier: { provider: 'auto' },
      synthesizer: { provider: 'auto' },
    }),
  }
}
