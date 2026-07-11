import { describe, expect, test } from 'bun:test'

import {
  consumePendingDisabledPromptFeatures,
  recordPendingDisabledPromptFeatures,
} from '../../../src/renderer/src/hooks/chat/runtime/models/pendingDisabledPromptFeatures'

describe('pending disabled prompt features ledger', () => {
  test('records per session and consumes exactly once', () => {
    recordPendingDisabledPromptFeatures('session-a', ['proposal'])

    expect(consumePendingDisabledPromptFeatures('session-a')).toEqual(['proposal'])
    // 一次性语义:消费后再取为空,用户手动重开的 feature 不会被旧账本再次剥除。
    expect(consumePendingDisabledPromptFeatures('session-a')).toEqual([])
  })

  test('keeps sessions isolated', () => {
    recordPendingDisabledPromptFeatures('session-b', ['proposal'])

    expect(consumePendingDisabledPromptFeatures('session-c')).toEqual([])
    expect(consumePendingDisabledPromptFeatures('session-b')).toEqual(['proposal'])
  })

  test('merges repeated records before consumption', () => {
    recordPendingDisabledPromptFeatures('session-d', ['proposal'])
    recordPendingDisabledPromptFeatures('session-d', ['proposal', 'plan'])

    expect(consumePendingDisabledPromptFeatures('session-d').sort()).toEqual(['plan', 'proposal'])
  })

  test('ignores empty input', () => {
    recordPendingDisabledPromptFeatures('session-e', [])
    recordPendingDisabledPromptFeatures('', ['proposal'])

    expect(consumePendingDisabledPromptFeatures('session-e')).toEqual([])
    expect(consumePendingDisabledPromptFeatures('')).toEqual([])
  })
})
