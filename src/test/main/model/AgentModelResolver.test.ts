/**
 * @test-meta
 * title: Agent model resolver
 * summary: 主进程 · 模型：验证模型运行时解析和 run profile 派生请求参数一致。
 * area: main
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { DefaultSystemConfig } from '@velaros/core/constants/config'
import { AgentModelResolver } from '@velaros/model-runtime'

test('AgentModelResolver derives provider reasoning from auto run profile before model calls', async () => {
  const resolver = new AgentModelResolver()

  const runtime = await resolver.resolve(
    {
      provider: 'anthropic',
      model: 'claude-sonnet-4-6',
      apiKey: 'test-key',
      baseURL: '',
      thinkingDepth: 'balanced',
      runProfile: 'auto',
    },
    {
      providerRuntimeConfigs: DefaultSystemConfig.providerRuntimeConfigs,
      openRouter: DefaultSystemConfig.openRouter,
    }
  )

  const anthropicOptions = runtime.modelRequestOptions?.providerOptions?.anthropic as
    | { effort?: string }
    | undefined

  assert.equal(runtime.runProfilePolicy?.profile, 'expanded')
  assert.equal(runtime.runProfilePolicy?.defaults.thinkingDepth, 'deep')
  assert.equal(anthropicOptions?.effort, 'high')
})
