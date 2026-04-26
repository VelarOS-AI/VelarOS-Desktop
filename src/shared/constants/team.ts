import type {
  TeamModelMatrix,
  TeamModelProviderTarget,
  TeamStrategy,
  TeamStrategyModelConfig,
  TeamWorkerModelConfig,
  TeamWorkerType,
} from '@shared/types'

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

function createWorkerConfig(
  provider: TeamModelProviderTarget,
  maxSteps: number,
  model = ''
): TeamWorkerModelConfig {
  return {
    provider,
    model,
    maxSteps,
  }
}

function createStrategyConfig(
  overrides: Partial<Record<TeamWorkerType, Partial<TeamWorkerModelConfig>>>
): TeamStrategyModelConfig {
  const defaults: TeamStrategyModelConfig = {
    intake: createWorkerConfig('chat-config', 4),
    planner: createWorkerConfig('auto', 5),
    scout: createWorkerConfig('auto', 4),
    browser: createWorkerConfig('auto', 5),
    executor: createWorkerConfig('chat-config', 8),
    coder: createWorkerConfig('chat-config', 12),
    verifier: createWorkerConfig('chat-config', 6),
    synthesizer: createWorkerConfig('auto', 5),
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
