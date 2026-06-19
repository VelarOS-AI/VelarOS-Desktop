/**
 * @test-meta
 * title: 单人执行服务
 * summary: 服务 · 单人：验证单人执行服务的核心行为与回归场景。
 * area: services
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import type { ModelMessage } from 'ai'
import { test } from 'bun:test'

import type { AgentConfig, ExecutionRecord, ToolExecutionApi } from '@velaros/core/types'

import { ExecutionEventBus } from '../../../main/execution/Events'
import { SoloExecutionService } from '../../../main/execution/Solo'

const RootDir = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..')
const ExecutionServiceSourcePath = resolve(RootDir, 'src/main/execution/domain/ExecutionService.ts')
const AgentRunnerSourcePath = resolve(RootDir, 'src/main/agent/AgentRunner.ts')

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
    managedExecutionParams?: {
      collaborationActor?: {
        kind?: string
        operation?: string
        summary?: string
      }
    }
  } = {}
  const service = new SoloExecutionService(
    {
      runManagedExecution: async (params: {
        collaborationActor?: {
          kind?: string
          operation?: string
          summary?: string
        }
        run: (controller: {
          execution: ExecutionRecord
          abortController: AbortController
          executionApi: ToolExecutionApi
          events: ExecutionEventBus
        }) => Promise<void>
      }) => {
        captured.managedExecutionParams = params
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
  assert.equal(captured.managedExecutionParams?.collaborationActor?.kind, 'main-agent')
})

test('SoloExecutionService is the only chat-to-agent execution entry', () => {
  const executionServiceSource = readFileSync(ExecutionServiceSourcePath, 'utf8')
  const agentRunnerSource = readFileSync(AgentRunnerSourcePath, 'utf8')

  assert.doesNotMatch(executionServiceSource, /\brunChatExecution\b/)
  assert.doesNotMatch(agentRunnerSource, /\bpublic\s+async\s+stream\s*\(/)
  assert.doesNotMatch(agentRunnerSource, /return\s+this\.streamSoloWorker\s*\(/)
})
