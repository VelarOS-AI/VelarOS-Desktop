/**
 * @test-meta
 * title: 聊天记忆后台任务事件注册表
 * summary: 渲染层 · 聊天：验证记忆后台任务完成事件只挂载一个 IPC 监听并按 jobId 分发。
 * area: renderer
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import type { MemoryBackgroundJobFinishedEvent } from '../../../shared/types'
import { createMemoryBackgroundJobFinishedRegistry } from '../../../renderer/src/hooks/chat/messages/memoryBackgroundJobFinishedRegistry'

function createFinishedEvent(jobId: string): MemoryBackgroundJobFinishedEvent {
  return {
    jobId,
    kind: 'chat-qa',
    input: {
      sessionId: 'session-1',
      userMessageId: 'user-1',
      assistantMessageId: 'assistant-1',
    },
    trigger: 'manual',
    ok: true,
    completedAt: 10,
  }
}

test('memory background job registry shares one IPC listener across many job subscribers', () => {
  let sourceListener: Nullable<(event: MemoryBackgroundJobFinishedEvent) => void> = null
  let sourceSubscribeCount = 0
  let sourceDisposeCount = 0
  const emitSourceEvent = (jobId: string): void => {
    const listener = sourceListener
    assert.ok(listener)
    listener(createFinishedEvent(jobId))
  }
  const registry = createMemoryBackgroundJobFinishedRegistry((listener) => {
    sourceSubscribeCount += 1
    sourceListener = listener

    return () => {
      sourceDisposeCount += 1
      sourceListener = null
    }
  })
  const received: string[] = []

  const unsubscribers = Array.from({ length: 12 }, (_, index) =>
    registry.subscribe(`job-${index}`, (event) => {
      received.push(event.jobId)
    })
  )

  assert.equal(sourceSubscribeCount, 1)

  emitSourceEvent('job-3')
  emitSourceEvent('missing-job')

  assert.deepEqual(received, ['job-3'])

  unsubscribers.forEach((unsubscribe) => unsubscribe())

  assert.equal(sourceDisposeCount, 1)
  assert.equal(sourceListener, null)
})

test('memory background job registry shares the source listener with global subscribers', () => {
  let sourceListener: Nullable<(event: MemoryBackgroundJobFinishedEvent) => void> = null
  let sourceSubscribeCount = 0
  let sourceDisposeCount = 0
  const emitSourceEvent = (jobId: string): void => {
    const listener = sourceListener
    assert.ok(listener)
    listener(createFinishedEvent(jobId))
  }
  const registry = createMemoryBackgroundJobFinishedRegistry((listener) => {
    sourceSubscribeCount += 1
    sourceListener = listener

    return () => {
      sourceDisposeCount += 1
      sourceListener = null
    }
  })
  const globalReceived: string[] = []
  const jobReceived: string[] = []

  const unsubscribeGlobal = registry.subscribeAll((event) => {
    globalReceived.push(event.jobId)
  })
  const unsubscribeJob = registry.subscribe('job-1', (event) => {
    jobReceived.push(event.jobId)
  })

  assert.equal(sourceSubscribeCount, 1)

  emitSourceEvent('job-1')
  emitSourceEvent('job-2')

  assert.deepEqual(globalReceived, ['job-1', 'job-2'])
  assert.deepEqual(jobReceived, ['job-1'])

  unsubscribeJob()
  assert.equal(sourceDisposeCount, 0)
  unsubscribeGlobal()
  assert.equal(sourceDisposeCount, 1)
  assert.equal(sourceListener, null)
})
