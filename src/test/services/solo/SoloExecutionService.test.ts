/**
 * @test-meta
 * title: 单人执行服务
 * summary: 服务 · 单人：验证单人执行服务的核心行为与回归场景。
 * area: services
 */
import assert from 'node:assert/strict'

import type { ModelMessage } from 'ai'
import { test } from 'bun:test'

import { ExecutionEventBus } from '../../../main/execution/Events'
import { SoloExecutionService } from '../../../main/execution/Solo'
import type { AgentConfig, ExecutionRecord, ToolExecutionApi } from '../../../shared/types'

function setTestLogger(): void {
  Reflect.set(globalThis, 'Log', {
    tag: () => ({
      debug: () => undefined,
      info: () => undefined,
      warn: () => undefined,
      error: () => undefined,
    }),
  })
}

test('SoloExecutionService runs the request through a solo worker context', async () => {
  setTestLogger()
  const execution = {
    id: 'execution-solo',
    sourceSessionId: 'session-solo',
  } as ExecutionRecord
  const executionApi = {} as ToolExecutionApi
  const captured: {
    messages?: ModelMessage[]
    config?: AgentConfig
    events?: ExecutionEventBus
  } = {}
  const service = new SoloExecutionService(
    {
      runManagedExecution: async (params: {
        run: (controller: {
          execution: ExecutionRecord
          abortController: AbortController
          executionApi: ToolExecutionApi
          events: ExecutionEventBus
        }) => Promise<void>
      }) => {
        await params.run({
          execution,
          abortController: new AbortController(),
          executionApi,
          events: ExecutionEventBus.noop(),
        })
        return execution
      },
    } as any,
    {
      streamSoloWorker: async (
        messages: ModelMessage[],
        config: AgentConfig,
        events: ExecutionEventBus
      ) => {
        captured.messages = messages
        captured.config = config
        captured.events = events
      },
    } as any
  )

  await service.run({
    sourceSessionId: 'session-solo',
    messages: [{ role: 'user', content: 'hello solo' }],
    config: {
      provider: 'openrouter',
      model: 'test-model',
      apiKey: '',
      baseURL: '',
      sessionId: 'wrong-session',
    },
    events: ExecutionEventBus.noop(),
  })

  assert.equal(captured.messages?.[0]?.role, 'user')
  assert.equal(captured.config?.sessionId, 'session-solo')
  assert.equal(captured.config?.execution, executionApi)
  assert.ok(captured.config?.abortController)
  assert.ok(captured.events)
})
