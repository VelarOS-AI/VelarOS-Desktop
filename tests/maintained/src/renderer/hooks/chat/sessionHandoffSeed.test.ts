import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  acknowledgeSessionHandoffSeed,
  readSessionHandoffSeed,
  writeSessionHandoffSeed,
} from '../../../../../../src/renderer/src/hooks/chat/runtime/hooks/useChat/sessionHandoffStore'

test('pending handoff seeds survive reload time and are acknowledged by exact seed identity', () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window')
  const values = new Map<string, string>()
  const localStorage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  }
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { localStorage, dispatchEvent() {} },
  })
  try {
    const first = writeSessionHandoffSeed({
      targetMemberSessionId: 'target',
      sourceSessionId: 'source',
      prompt: 'Continue with the persisted current task state',
      autorun: true,
    })!
    const key = 'velaros.session-handoff-seed.v1'
    const stored = JSON.parse(localStorage.getItem(key)!)
    stored.target.createdAt = 1
    localStorage.setItem(key, JSON.stringify(stored))
    // 尚未接收的交接种子跨时间保留，写入其他任务后重读也不能丢失。
    writeSessionHandoffSeed({
      targetMemberSessionId: 'other',
      sourceSessionId: 'source',
      prompt: 'Other task',
      autorun: true,
    })
    assert.equal(readSessionHandoffSeed('target')?.id, first.id)
    const replacement = writeSessionHandoffSeed({
      targetMemberSessionId: 'target',
      sourceSessionId: 'source',
      prompt: 'Updated continuation',
      autorun: true,
    })!
    acknowledgeSessionHandoffSeed('target', first.id)
    assert.equal(readSessionHandoffSeed('target')?.id, replacement.id)
    acknowledgeSessionHandoffSeed('target', replacement.id)
    assert.equal(readSessionHandoffSeed('target'), null)
    assert.notEqual(readSessionHandoffSeed('other'), null)
  } finally {
    if (previous) Object.defineProperty(globalThis, 'window', previous)
    else Reflect.deleteProperty(globalThis, 'window')
  }
})
