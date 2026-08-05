// 用途：锁死「surfaceScope 死轴删除」的存量兼容判决（主进程半边）——磁盘上带该字段的
// folders.json 必须照常读入（不炸、不丢 folder），且该字段被读时丢弃，不迁移文件。
// renderer 侧的同一判决在 tests/maintained/src/renderer/hooks/chat/。
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, test } from 'node:test'

import { ChatFolderRegistryStore } from '../../../../../../apps/desktop/src/main/storage/chat/FolderRegistryStore'

/** 旧版落盘形状：folder 上带 surfaceScope（含更旧的 `projectRoot` 拼写）。 */
const legacyRegistryJson = JSON.stringify({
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

describe('存量 folders.json 的 surfaceScope 死轴', () => {
  test('注册表读入不炸，且丢弃 surfaceScope 字段', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'velaros-folder-registry-'))
    const registryPath = join(directory, 'folders.json')
    await writeFile(registryPath, legacyRegistryJson, 'utf-8')
    const store = new ChatFolderRegistryStore(() => registryPath)

    try {
      const snapshot = await store.load()
      assert.ok(snapshot, 'folders.json 必须照常读入')
      assert.deepEqual(
        snapshot.folders.map((folder) => folder.id),
        ['legacy-folder', 'plain-folder']
      )
      for (const folder of snapshot.folders) {
        assert.equal(
          Object.hasOwn(folder, 'surfaceScope'),
          false,
          `${folder.id} 仍带 surfaceScope，死轴没有被读时丢弃`
        )
      }

      // 同步路径（beforeunload 落盘前的读取）走同一条归一化。
      const sync = store.loadSync()
      assert.ok(sync)
      assert.equal(
        sync.folders.some((folder) => Object.hasOwn(folder, 'surfaceScope')),
        false
      )
    } finally {
      await rm(directory, { force: true, recursive: true })
    }
  })
})
