// 用途：锁死「evidence 流协议链下线」的存量兼容判决——
// 磁盘会话 JSON 里 `runtime.evidenceLedger` 是 2026-08-06 下线前的运行态账本
// （见 docs/context-governance-v2-design.md §18 ⑥）。存量存档必须照常恢复（不炸），
// 且恢复出的运行态不得再带该字段，重新序列化后也不得把它写回磁盘。
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import type { StoredChatSession } from '../../../../../../apps/desktop/src/renderer/src/hooks/chat/runtime/models/chatTypes'
import { createSession } from '../../../../../../apps/desktop/src/renderer/src/hooks/chat/state/session/chatSessionFactories'
import {
  restoreSessionFromDisk,
  serializeSessionForDisk,
} from '../../../../../../apps/desktop/src/renderer/src/hooks/chat/state/session/chatSessionPersistence'

/**
 * 下线前的落盘形状：`runtime.evidenceLedger` 带一条形状完整的记录。
 *
 * 真实存量里这本账**恒为空**（采集面 `evidenceExtractors` 两仓零注册），这里刻意塞一条
 * 非空记录——存量兼容要扛的是「字段在」，不是「字段恰好是空数组」。
 */
function createStoredSessionWithLegacyEvidenceLedger(): StoredChatSession {
  const stored = JSON.parse(
    serializeSessionForDisk(createSession({ id: 'legacy-evidence-session' }))
  ) as StoredChatSession

  return {
    ...stored,
    runtime: {
      ...stored.runtime,
      evidenceLedger: [
        {
          id: 'call_1:file-read:0',
          toolCallId: 'call_1',
          toolName: 'project:read',
          kind: 'file-read',
          importance: 'pinned',
          lifecycle: 'active',
          createdAt: 1,
          summary: '下线前的证据记录',
        },
      ],
    },
  } as StoredChatSession
}

describe('存量磁盘会话的 evidence 运行态账本死轴', () => {
  test('新写入的会话快照本就不再含 runtime.evidenceLedger', () => {
    const stored = JSON.parse(
      serializeSessionForDisk(createSession({ id: 'session-1' }))
    ) as StoredChatSession

    assert.equal(Object.hasOwn(stored.runtime, 'evidenceLedger'), false)
  })

  test('存量带 runtime.evidenceLedger 的会话读入不炸，且字段被丢弃', () => {
    const restored = restoreSessionFromDisk(createStoredSessionWithLegacyEvidenceLedger())

    assert.equal(restored.id, 'legacy-evidence-session')
    assert.equal(
      Object.hasOwn(restored.runtime, 'evidenceLedger'),
      false,
      '恢复后的运行态仍带 evidenceLedger'
    )
  })

  test('存量字段不会被重新写回磁盘', () => {
    const restored = restoreSessionFromDisk(createStoredSessionWithLegacyEvidenceLedger())
    const rewritten = JSON.parse(serializeSessionForDisk(restored)) as StoredChatSession

    assert.equal(Object.hasOwn(rewritten.runtime, 'evidenceLedger'), false)
  })
})
