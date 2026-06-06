/**
 * @test-meta
 * title: 团队模型路由器
 * summary: 服务 · 团队：验证团队模型路由器的核心行为与回归场景。
 * area: services
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { TeamModelRouter } from '@velaros/agent-runtime'

import { DefaultChatConfig, getModelProviderManifest } from '../../../shared/constants/chat'
import { DefaultSystemConfig } from '../../../shared/constants/config'
import {
  OpenRouterAutoModelId,
  OpenRouterFreeModelId,
} from '../../../shared/constants/modelCatalog'
import { DefaultOpenRouterAllowedModelsByWorker } from '../../../shared/constants/team'
import type { ChatConfig, SystemConfig } from '../../../shared/types'

const OpenRouterChatConfig = {
  ...DefaultChatConfig,
  provider: 'openrouter',
  apiKey: '',
  baseURL: getModelProviderManifest('openrouter').defaultBaseURL,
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
  assert.ok(route.trace.reason.includes('does not switch providers'))
})

test('TeamModelRouter applies fast OpenRouter provider sorting preferences', () => {
  const router = new TeamModelRouter()
  const writerRoute = router.resolve(
    'coder',
    'writer',
    OpenRouterChatConfig,
    createSystemConfig({
      thinkingDepth: 'fast',
    })
  )
  const classifierRoute = router.resolve(
    'intake',
    'classifier',
    OpenRouterChatConfig,
    createSystemConfig({
      thinkingDepth: 'fast',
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

test('TeamModelRouter reuses one chat model for non-OpenRouter sub-agent routing', () => {
  const router = new TeamModelRouter()
  const route = router.resolve(
    'planner',
    'planner',
    {
      ...DefaultChatConfig,
      provider: 'deepseek',
      apiKey: 'test-deepseek-key',
      baseURL: getModelProviderManifest('deepseek').defaultBaseURL,
      model: 'deepseek-chat',
    },
    createSystemConfig()
  )

  assert.equal(route.runtimeOverride.provider, 'deepseek')
  assert.equal(route.runtimeOverride.model, 'deepseek-chat')
  assert.equal(route.runtimeOverride.modelRequestOptions, undefined)
  assert.ok(route.trace.reason.includes('shared chat model'))
})
