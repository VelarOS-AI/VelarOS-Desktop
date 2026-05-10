import assert from 'node:assert/strict'
import { test } from 'bun:test'
import { DefaultChatConfig, getChatProviderPreset } from '../../../shared/constants/chat'
import { DefaultSystemConfig } from '../../../shared/constants/config'
import { DefaultOpenRouterAllowedModelsByWorker } from '../../../shared/constants/team'
import {
  OpenRouterAutoModelId,
  OpenRouterFreeModelId,
} from '../../../shared/constants/modelCatalog'
import type { ChatConfig, SystemConfig } from '../../../shared/types'
import { TeamModelRouter } from '../../../main/services/team/TeamModelRouter'

const OpenRouterChatConfig = {
  ...DefaultChatConfig,
  provider: 'openrouter',
  apiKey: '',
  baseURL: getChatProviderPreset('openrouter').defaultBaseURL,
  model: OpenRouterAutoModelId,
} satisfies ChatConfig

function createSystemConfig(patch?: Partial<SystemConfig>): SystemConfig {
  return {
    ...DefaultSystemConfig,
    providerRuntimeConfigs: DefaultSystemConfig.providerRuntimeConfigs.map((config) =>
      config.provider === 'openrouter'
        ? {
            ...config,
            apiKey: 'test-openrouter-key',
          }
        : config
    ),
    ...patch,
  }
}

test('TeamModelRouter routes OpenRouter workers through auto-router allowed model patterns', () => {
  const router = new TeamModelRouter()
  const route = router.resolve('coder', 'writer', OpenRouterChatConfig, createSystemConfig())

  assert.equal(route.runtimeOverride.provider, 'openrouter')
  assert.equal(route.runtimeOverride.model, OpenRouterAutoModelId)
  assert.deepEqual(
    route.runtimeOverride.modelRequestOptions?.openRouter?.allowedModels,
    DefaultOpenRouterAllowedModelsByWorker.coder
  )
  assert.ok(route.trace.reason.includes('allowed models'))
})

test('TeamModelRouter applies fast OpenRouter provider sorting preferences', () => {
  const router = new TeamModelRouter()
  const writerRoute = router.resolve(
    'coder',
    'writer',
    OpenRouterChatConfig,
    createSystemConfig({
      teamStrategy: 'fast',
    })
  )
  const classifierRoute = router.resolve(
    'intake',
    'classifier',
    OpenRouterChatConfig,
    createSystemConfig({
      teamStrategy: 'fast',
    })
  )

  assert.deepEqual(
    writerRoute.runtimeOverride.modelRequestOptions?.openRouter?.providerPreferences,
    {
      sort: {
        by: 'throughput',
        partition: 'none',
      },
    }
  )
  assert.deepEqual(
    classifierRoute.runtimeOverride.modelRequestOptions?.openRouter?.providerPreferences,
    {
      sort: {
        by: 'latency',
        partition: 'none',
      },
    }
  )
})

test('TeamModelRouter can relax constrained OpenRouter auto routes after failure', () => {
  const router = new TeamModelRouter()
  const route = router.resolve('coder', 'writer', OpenRouterChatConfig, createSystemConfig())
  const relaxedRoute = router.createRelaxedOpenRouterRoute(
    route,
    'No allowed providers are available'
  )

  assert.ok(relaxedRoute)
  assert.equal(relaxedRoute.runtimeOverride.provider, 'openrouter')
  assert.equal(relaxedRoute.runtimeOverride.model, OpenRouterAutoModelId)
  assert.deepEqual(relaxedRoute.runtimeOverride.modelRequestOptions?.openRouter?.allowedModels, [])
  assert.deepEqual(relaxedRoute.trace.allowedModels, [])
  assert.ok(relaxedRoute.trace.reason.includes('Relaxed OpenRouter allowed_models'))
})

test('TeamModelRouter routes OpenRouter workers to the free router when debug mode is enabled', () => {
  const router = new TeamModelRouter()
  const route = router.resolve(
    'coder',
    'writer',
    OpenRouterChatConfig,
    createSystemConfig({
      openRouter: {
        useFreeModelsForDebug: true,
      },
    })
  )

  assert.equal(route.runtimeOverride.provider, 'openrouter')
  assert.equal(route.runtimeOverride.model, OpenRouterFreeModelId)
  assert.equal(router.createRelaxedOpenRouterRoute(route, 'rate limit'), null)
})

test('TeamModelRouter routes OpenRouter workers to the free router when selected as the chat model', () => {
  const router = new TeamModelRouter()
  const route = router.resolve(
    'coder',
    'writer',
    {
      ...OpenRouterChatConfig,
      model: OpenRouterFreeModelId,
    },
    createSystemConfig()
  )

  assert.equal(route.runtimeOverride.provider, 'openrouter')
  assert.equal(route.runtimeOverride.model, OpenRouterFreeModelId)
  assert.equal(router.createRelaxedOpenRouterRoute(route, 'rate limit'), null)
})
