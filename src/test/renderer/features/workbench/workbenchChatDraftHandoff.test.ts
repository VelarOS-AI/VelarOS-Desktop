/**
 * @test-meta
 * title: 聊天草稿交接
 * summary: 渲染层 · 功能：验证聊天草稿交接的核心行为与回归场景。
 * area: renderer
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  takeWorkbenchChatDraftHandoff,
  WORKBENCH_CHAT_DRAFT_HANDOFF_STORAGE_KEY,
  writeWorkbenchChatDraftHandoff,
} from '../../../../renderer/src/features/workbench/models/actions/workbenchChatDraftHandoff'

class MemoryLocalStorage {
  private readonly values = new Map<string, string>()

  public getItem(key: string): Nullable<string> {
    return this.values.get(key) ?? null
  }

  public removeItem(key: string): void {
    this.values.delete(key)
  }

  public setItem(key: string, value: string): void {
    this.values.set(key, value)
  }
}

function storage(): Storage {
  return new MemoryLocalStorage() as any
}

test('workbench chat draft handoff writes workbench agent surface metadata', () => {
  const localStorage = storage()
  const handoff = writeWorkbenchChatDraftHandoff(
    '  Continue from workbench  ',
    'run-1',
    'workbench-ai',
    localStorage
  )

  assert.equal(handoff?.prompt, 'Continue from workbench')
  assert.equal(handoff?.actionRunId, 'run-1')
  assert.equal(handoff?.agentSurfaceId, 'workbench-ai')
  assert.equal(handoff?.developerContext, null)

  const consumed = takeWorkbenchChatDraftHandoff(Date.now(), 60_000, localStorage)
  assert.equal(consumed?.prompt, 'Continue from workbench')
  assert.equal(consumed?.actionRunId, 'run-1')
  assert.equal(consumed?.agentSurfaceId, 'workbench-ai')
  assert.equal(consumed?.developerContext, null)
  assert.equal(localStorage.getItem(WORKBENCH_CHAT_DRAFT_HANDOFF_STORAGE_KEY), null)
})

test('workbench chat draft handoff maps legacy dev-workbench context to workbench surface', () => {
  const localStorage = storage()
  const createdAt = Date.now()
  localStorage.setItem(
    WORKBENCH_CHAT_DRAFT_HANDOFF_STORAGE_KEY,
    JSON.stringify({
      id: 'legacy-handoff',
      prompt: 'Legacy workbench task',
      actionRunId: 'run-legacy',
      developerContext: 'dev-workbench',
      createdAt,
    })
  )

  const consumed = takeWorkbenchChatDraftHandoff(createdAt, 60_000, localStorage)

  assert.equal(consumed?.id, 'legacy-handoff')
  assert.equal(consumed?.agentSurfaceId, 'workbench-ai')
  assert.equal(consumed?.developerContext, null)
})
