/**
 * @test-meta
 * title: 聊天状态工具函数
 * summary: 渲染层 · 工具函数工具函数：聊天状态的纯函数逻辑、输入输出与边界条件。
 * area: renderer
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import type { TeamExecutionPhase } from '@velaros/core/types'

import type { ChatRuntimeState } from '../../../renderer/src/hooks/chat'
import type { MessageKey } from '../../../renderer/src/i18n'
import { interpolate, readMessage } from '../../../renderer/src/i18n/core/i18n.shared'
import {
  getChatInlineNoticeMeta,
  getChatNoticeMeta,
} from '../../../renderer/src/utils/chat/chatStatus.utils'

const baseStartedAt = 1_000
const now = 14_000

function t(key: MessageKey, params?: Record<string, string | number>): string {
  return interpolate(readMessage('zh-CN', key), params)
}

function createRuntime(input: Partial<ChatRuntimeState> = {}): ChatRuntimeState {
  const { contextCompaction, ...runtimeInput } = input
  return {
    status: 'running',
    teamPhase: 'executing' as TeamExecutionPhase,
    activeTurn: 1,
    completedTurns: 0,
    isContextCompacting: false,
    lastContextCompactionAt: null,
    lastContextUsageEstimate: null,
    usageTelemetry: [],
    evidenceLedger: [],
    lastError: null,
    connectionRetryAttempt: null,
    connectionRetryMaxAttempts: null,
    connectionRetryMessage: null,
    lastRunStartedAt: baseStartedAt,
    lastRunFinishedAt: null,
    awaitingConfirmationExecutionId: null,
    awaitingConfirmationMessage: null,
    awaitingConfirmationUserActionCards: [],
    awaitingInputExecutionId: null,
    awaitingInputQuestion: null,
    ...runtimeInput,
    stickyDockItems: runtimeInput.stickyDockItems ?? [],
    contextCompaction: {
      status: 'idle',
      requestedAt: null,
      startedAt: null,
      finishedAt: null,
      error: null,
      ...contextCompaction,
    },
  }
}

test('running inline notice does not repeat generic live summary and phase', () => {
  const notice = getChatInlineNoticeMeta(createRuntime(), t, {
    liveTraceSummary: '处理中 · 第 1 轮',
    now,
  })

  assert.equal(notice?.text, '处理中 · 第 1 轮 · 13秒')
})

test('running inline notice shows phase and turn when no live summary exists', () => {
  const notice = getChatInlineNoticeMeta(createRuntime(), t, { now })

  assert.equal(notice?.text, '思考中 · 第 1 轮 · 13秒')
})

test('running inline notice shows preparing phase before planning starts', () => {
  const notice = getChatInlineNoticeMeta(createRuntime({ teamPhase: 'preparing' }), t, { now })

  assert.equal(notice?.text, '准备中 · 第 1 轮 · 13秒')
})

test('running inline notice shows granular runtime phases', () => {
  const notice = getChatInlineNoticeMeta(createRuntime({ teamPhase: 'building-prompt' }), t, {
    now,
  })

  assert.equal(notice?.text, '准备中 · 第 1 轮 · 13秒')
})

test('running inline notice folds pre-model phases into preparing', () => {
  const notice = getChatInlineNoticeMeta(
    createRuntime({ teamPhase: 'collecting-context' as TeamExecutionPhase }),
    t,
    { now }
  )

  assert.equal(notice?.text, '准备中 · 第 1 轮 · 13秒')
})

test('running inline notice shows the tool preparation phase independently', () => {
  const notice = getChatInlineNoticeMeta(
    createRuntime({ teamPhase: 'preparing-tools' as TeamExecutionPhase }),
    t,
    { now }
  )

  assert.equal(notice?.text, '准备中 · 第 1 轮 · 13秒')
})

test('running inline notice shows browser user wait phase independently', () => {
  const notice = getChatInlineNoticeMeta(
    createRuntime({ teamPhase: 'waiting-user-browser' as TeamExecutionPhase }),
    t,
    { now }
  )

  assert.equal(notice?.text, '等待浏览器操作中 · 第 1 轮 · 13秒')
})

test('running inline notice shows tool execution as executing', () => {
  const notice = getChatInlineNoticeMeta(
    createRuntime({ teamPhase: 'executing-tool' as TeamExecutionPhase }),
    t,
    { now }
  )

  assert.equal(notice?.text, '执行中 · 第 1 轮 · 13秒')
})

test('running inline notice keeps seconds visible after elapsed time reaches a minute', () => {
  const notice = getChatInlineNoticeMeta(createRuntime({ teamPhase: null, activeTurn: null }), t, {
    liveTraceSummary: '处理中',
    now: baseStartedAt + 65_000,
  })

  assert.equal(notice?.text, '处理中 · 1分5秒')
})

test('reconnecting notice hides low-level network errors while retrying indefinitely', () => {
  const runtime = createRuntime({
    connectionRetryAttempt: 2,
    connectionRetryMaxAttempts: null,
    connectionRetryMessage:
      'Cannot connect to API: Client network socket disconnected before secure TLS connection was established',
  })
  const inlineNotice = getChatInlineNoticeMeta(runtime, t, { now })
  const cardNotice = getChatNoticeMeta(runtime, t)

  assert.equal(inlineNotice?.text, '等待网络恢复 · 第 2 次重连')
  assert.equal(cardNotice?.description, '网络连接暂时不可用，后台会继续等待并进行第 2 次重连。')
  assert.doesNotMatch(inlineNotice?.text ?? '', /Cannot connect/)
  assert.doesNotMatch(cardNotice?.description ?? '', /Cannot connect/)
})
