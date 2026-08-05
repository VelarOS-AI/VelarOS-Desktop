// 用途：锁死「surfaceScope 死轴删除」的存量兼容判决（renderer 半边）——注册表快照里带
// surfaceScope 的 folder 必须照常恢复，且恢复出的运行态 folder 不再带该字段。
// 主进程半边（folders.json 读时丢弃）在 tests/maintained/src/main/storage/chat/。
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import type { ChatFolderRegistrySnapshot } from '@velaros-ai/agent/protocol'

import { createSession } from '../../../../../../apps/desktop/src/renderer/src/hooks/chat/state/session/chatSessionFactories'
import { restoreFoldersFromRegistry } from '../../../../../../apps/desktop/src/renderer/src/hooks/chat/state/session/chatSessionPersistence'

/** 旧版落盘形状：folder 上带 surfaceScope（含更旧的 `projectRoot` 拼写）。 */
function createLegacySnapshot(): ChatFolderRegistrySnapshot {
  return JSON.parse(
    JSON.stringify({
      version: 1,
      activeFolderId: 'legacy-folder',
      updatedAt: 1,
      folders: [
        {
          id: 'legacy-folder',
          kind: 'chat',
          title: 'Legacy scoped folder',
          titleManuallyEdited: false,
          isPinned: false,
          sidebarOrder: null,
          archivedAt: null,
          archivedMembers: [],
          surfaceScope: { surface: 'workbench', projectRoot: '/tmp/legacy-project' },
          createdAt: 1,
          updatedAt: 1,
          memberSessionIds: ['legacy-member'],
          activeMemberSessionId: 'legacy-member',
        },
        {
          id: 'plain-folder',
          kind: 'chat',
          title: 'Plain folder',
          titleManuallyEdited: false,
          isPinned: false,
          sidebarOrder: null,
          archivedAt: null,
          archivedMembers: [],
          surfaceScope: null,
          createdAt: 2,
          updatedAt: 2,
          memberSessionIds: ['plain-member'],
          activeMemberSessionId: 'plain-member',
        },
      ],
    })
  ) as ChatFolderRegistrySnapshot
}

describe('存量注册表快照的 surfaceScope 死轴', () => {
  test('恢复 folder 时既不丢 folder，也不再产生 surfaceScope', () => {
    const sessions = [
      createSession({ id: 'legacy-member', folderId: 'legacy-folder' }),
      createSession({ id: 'plain-member', folderId: 'plain-folder' }),
    ]
    const folders = restoreFoldersFromRegistry(createLegacySnapshot(), sessions)

    assert.deepEqual(
      folders.map((folder) => folder.id),
      ['legacy-folder', 'plain-folder']
    )
    for (const folder of folders) {
      assert.equal(
        Object.hasOwn(folder, 'surfaceScope'),
        false,
        `${folder.id} 恢复后仍带 surfaceScope`
      )
    }
  })
})
