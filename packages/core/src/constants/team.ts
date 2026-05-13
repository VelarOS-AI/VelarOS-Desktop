import type {
  TeamModelMatrix,
  TeamModelProviderTarget,
  TeamStrategy,
  TeamStrategyModelConfig,
  TeamWorkerModelConfig,
  TeamWorkerType,
} from '@velaros/core/types'

export const TeamStrategyOrder: TeamStrategy[] = ['fast', 'balanced', 'deep']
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
  maxSteps: number,
  model = '',
  allowedModels = DefaultOpenRouterAllowedModelsByWorker[workerType]
): TeamWorkerModelConfig {
  return {
    provider,
    model,
    allowedModels: [...allowedModels],
    maxSteps,
  }
}

function createStrategyConfig(
  overrides: Partial<Record<TeamWorkerType, Partial<TeamWorkerModelConfig>>>
): TeamStrategyModelConfig {
  const defaults: TeamStrategyModelConfig = {
    intake: createWorkerConfig('intake', 'chat-config', 4),
    planner: createWorkerConfig('planner', 'auto', 5),
    scout: createWorkerConfig('scout', 'auto', 4),
    browser: createWorkerConfig('browser', 'auto', 5),
    executor: createWorkerConfig('executor', 'chat-config', 8),
    coder: createWorkerConfig('coder', 'chat-config', 12),
    verifier: createWorkerConfig('verifier', 'chat-config', 6),
    synthesizer: createWorkerConfig('synthesizer', 'auto', 5),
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
      intake: { provider: 'chat-config', maxSteps: 3 },
      planner: { provider: 'chat-config', maxSteps: 3 },
      scout: { provider: 'chat-config', maxSteps: 3 },
      browser: { provider: 'chat-config', maxSteps: 4 },
      executor: { provider: 'chat-config', maxSteps: 6 },
      coder: { provider: 'chat-config', maxSteps: 8 },
      verifier: { provider: 'chat-config', maxSteps: 4 },
      synthesizer: { provider: 'chat-config', maxSteps: 4 },
    }),
    balanced: createStrategyConfig({}),
    deep: createStrategyConfig({
      intake: { provider: 'chat-config', maxSteps: 5 },
      planner: { provider: 'auto', maxSteps: 8 },
      scout: { provider: 'auto', maxSteps: 6 },
      browser: { provider: 'auto', maxSteps: 8 },
      executor: { provider: 'chat-config', maxSteps: 10 },
      coder: { provider: 'chat-config', maxSteps: 16 },
      verifier: { provider: 'auto', maxSteps: 10 },
      synthesizer: { provider: 'auto', maxSteps: 6 },
    }),
  }
}
