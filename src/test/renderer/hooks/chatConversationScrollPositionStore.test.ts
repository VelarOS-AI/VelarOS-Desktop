/**
 * @test-meta
 * title: 聊天会话滚动位置存储
 * summary: 渲染层 · 聊天：按 sessionId 将消息列表滚动位置持久化到 localStorage，并清理异常值。
 * area: renderer
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  readChatConversationScrollPosition,
  saveChatConversationScrollPosition,
} from '../../../renderer/src/hooks/chat/conversation/chatConversationScrollPositionStore'

class MemoryStorage implements Storage {
  private readonly values = new Map<string, string>()

  public get length(): number {
    return this.values.size
  }

  public clear(): void {
    this.values.clear()
  }

  public getItem(key: string): Nullable<string> {
    return this.values.get(key) ?? null
  }

  public key(index: number): Nullable<string> {
    return Array.from(this.values.keys())[index] ?? null
  }

  public removeItem(key: string): void {
    this.values.delete(key)
  }

  public setItem(key: string, value: string): void {
    this.values.set(key, value)
  }
}

test('chat conversation scroll positions are persisted per session', () => {
  const storage = new MemoryStorage()

  saveChatConversationScrollPosition('session-a', 420, storage)
  saveChatConversationScrollPosition('session-b', 72, storage)

  assert.equal(readChatConversationScrollPosition('session-a', storage), 420)
  assert.equal(readChatConversationScrollPosition('session-b', storage), 72)
})

test('chat conversation scroll position storage normalizes invalid values', () => {
  const storage = new MemoryStorage()

  saveChatConversationScrollPosition('session-negative', -50, storage)
  saveChatConversationScrollPosition('', 120, storage)

  assert.equal(readChatConversationScrollPosition('session-negative', storage), 0)
  assert.equal(readChatConversationScrollPosition('', storage), null)
})
