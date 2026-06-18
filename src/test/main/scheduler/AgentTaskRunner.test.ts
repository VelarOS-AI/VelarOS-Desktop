/**
 * @test-meta
 * title: 定时任务执行器
 * summary: 主进程 · scheduler：无头执行器在缺配置/异常时返回 skipped/failed，绝不抛错。
 * area: main
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import type {
  ChatConfig,
  ScheduledTask,
  ScheduledTaskRunTranscript,
  SystemConfig,
} from '@velaros/core/types'

import { AgentScheduledTaskRunner } from '../../../main/scheduler/AgentTaskRunner'
import type { ScheduledTaskTranscriptStore } from '../../../main/storage/scheduler/ScheduledTaskTranscriptStore'

function createFakeTranscriptStore(): {
  store: ScheduledTaskTranscriptStore
  saved: ScheduledTaskRunTranscript[]
} {
  const saved: ScheduledTaskRunTranscript[] = []
  const store: ScheduledTaskTranscriptStore = {
    save: (transcript) => saved.push(transcript),
    load: () => null,
    delete: () => undefined,
    prune: () => undefined,
  }
  return { store, saved }
}

interface FakeConfig {
  chatConfig: ChatConfig
  systemConfig: SystemConfig
}

function createConfigService(overrides: Partial<ChatConfig> = {}): FakeConfig {
  return {
    chatConfig: {
      provider: 'anthropic',
      apiKey: 'key',
      baseURL: '',
      model: 'claude',
      systemPromptAppend: '',
      ...overrides,
    } as ChatConfig,
    systemConfig: {
      advancedRuntime: { permissionConfirmationMode: 'standard-open' },
    } as unknown as SystemConfig,
  }
}

function createTask(): ScheduledTask {
  const now = Date.now()
  return {
    id: 'task-1',
    name: '巡检',
    prompt: '检查仓库状态',
    schedule: { kind: 'interval', everyMs: 60_000 },
    workspaceRoot: null,
    enabled: true,
    nextRunAt: now,
    lastRunAt: null,
    lastRunStatus: null,
    createdAt: now,
    updatedAt: now,
  }
}

test('returns success when the solo execution resolves', async () => {
  const calls: unknown[] = []
  const solo = {
    run: async (params: unknown) => {
      calls.push(params)
      return {} as never
    },
  }
  const { store, saved } = createFakeTranscriptStore()
  const runner = new AgentScheduledTaskRunner(
    solo as never,
    createConfigService() as never,
    store
  )
  const result = await runner.run(createTask(), new AbortController().signal, 'run-1')
  assert.equal(result.status, 'success')
  assert.equal(calls.length, 1)
  // 成功执行也应持久化一份 transcript（即便没有事件，区块为空）。
  assert.equal(saved.length, 1)
  assert.equal(saved[0]?.runId, 'run-1')
  assert.equal(saved[0]?.status, 'success')
})

test('returns skipped when no model is configured, without invoking execution', async () => {
  let invoked = false
  const solo = {
    run: async () => {
      invoked = true
      return {} as never
    },
  }
  const runner = new AgentScheduledTaskRunner(
    solo as never,
    createConfigService({ model: '' }) as never
  )
  const result = await runner.run(createTask(), new AbortController().signal, 'run-2')
  assert.equal(result.status, 'skipped')
  assert.equal(invoked, false)
})

test('returns skipped when the signal is already aborted', async () => {
  const controller = new AbortController()
  controller.abort()
  const solo = { run: async () => ({}) as never }
  const runner = new AgentScheduledTaskRunner(solo as never, createConfigService() as never)
  const result = await runner.run(createTask(), controller.signal, 'run-3')
  assert.equal(result.status, 'skipped')
})

test('catches execution errors and returns failed with detail, never throwing', async () => {
  const solo = {
    run: async () => {
      throw new Error('boom')
    },
  }
  const { store, saved } = createFakeTranscriptStore()
  const runner = new AgentScheduledTaskRunner(
    solo as never,
    createConfigService() as never,
    store
  )
  const result = await runner.run(createTask(), new AbortController().signal, 'run-4')
  assert.equal(result.status, 'failed')
  assert.match(result.detail ?? '', /boom/)
  // 失败也要落 transcript，便于回放排错。
  assert.equal(saved.length, 1)
  assert.equal(saved[0]?.status, 'failed')
})
