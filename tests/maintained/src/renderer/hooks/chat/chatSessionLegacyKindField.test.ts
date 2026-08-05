// 用途：锁死「ChatSessionKind 死枚举删除」的存量兼容判决（renderer 半边）——
// (1) 注册表快照里带 `kind` 的 folder 必须照常恢复，且恢复出的运行态 folder 不再带该字段；
// (2) 磁盘会话 JSON 里带 `kind` 的 StoredChatSession 必须照常恢复（不炸），
//     且恢复出的运行态 ChatSession 不再带该字段。
// 主进程半边（folders.json 读时丢弃）在 tests/maintained/src/main/storage/chat/。
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import type { ChatFolderRegistrySnapshot } from '@velaros-ai/agent/protocol'

import type { StoredChatSession } from '../../../../../../apps/desktop/src/renderer/src/hooks/chat/runtime/models/chatTypes'
import { createSession } from '../../../../../../apps/desktop/src/renderer/src/hooks/chat/state/session/chatSessionFactories'
import {
  restoreFoldersFromRegistry,
  restoreSessionFromDisk,
  serializeSessionForDisk,
} from '../../../../../../apps/desktop/src/renderer/src/hooks/chat/state/session/chatSessionPersistence'

/** 旧版落盘形状：folder 上带 `kind`（当年区分 chat/dev，现在只可能是 'chat')。 */
function createLegacyFolderSnapshot(): ChatFolderRegistrySnapshot {
  return JSON.parse(
    JSON.stringify({
      version: 1,
      activeFolderId: 'legacy-folder',
      updatedAt: 1,
      folders: [
        {
          id: 'legacy-folder',
          kind: 'chat',
          title: 'Legacy kinded folder',
          titleManuallyEdited: false,
          isPinned: false,
          sidebarOrder: null,
          archivedAt: null,
          archivedMembers: [],
          createdAt: 1,
          updatedAt: 1,
          memberSessionIds: ['legacy-member'],
          activeMemberSessionId: 'legacy-member',
        },
      ],
    })
  ) as ChatFolderRegistrySnapshot
}

describe('存量注册表快照的 ChatSessionKind 死轴', () => {
  test('恢复 folder 时既不丢 folder，也不再产生 kind 字段', () => {
    const sessions = [createSession({ id: 'legacy-member', folderId: 'legacy-folder' })]
    const folders = restoreFoldersFromRegistry(createLegacyFolderSnapshot(), sessions)

    assert.deepEqual(
      folders.map((folder) => folder.id),
      ['legacy-folder']
    )
    for (const folder of folders) {
      assert.equal(Object.hasOwn(folder, 'kind'), false, `${folder.id} 恢复后仍带 kind`)
    }
  })
})

describe('存量磁盘会话的 ChatSessionKind 死轴', () => {
  test('新写入的会话快照本就不再含 kind 字段', () => {
    const session = createSession({ id: 'session-1' })
    const stored = JSON.parse(serializeSessionForDisk(session)) as Record<string, unknown>

    assert.equal(Object.hasOwn(stored, 'kind'), false)
  })

  test('存量带 kind 字段的会话读入不炸，且字段被丢弃', () => {
    const session = createSession({ id: 'session-1' })
    const stored = {
      ...(JSON.parse(serializeSessionForDisk(session)) as StoredChatSession),
      // 旧版磁盘形状：显式带回已删除的 kind 字段（历史值域含已退役的 'dev'）。
      kind: 'chat',
    } as StoredChatSession & { kind: string }

    const restored = restoreSessionFromDisk(stored)

    assert.equal(restored.id, 'session-1')
    assert.equal(Object.hasOwn(restored, 'kind'), false, '恢复后的会话仍带 kind')
  })
})
