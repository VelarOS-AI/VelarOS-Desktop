/**
 * @test-meta
 * title: 聊天 folder 注册表存储
 * summary: 持久化 · 聊天持久化：folder 注册表的 active member 恢复契约。
 * area: storage
 */
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { test } from 'bun:test'

import { ChatFolderRegistryStore } from '../../../main/storage/chat/FolderRegistryStore'
import { storagePathService } from '../../../main/storage/core/PathService'

test('loadActiveMemberSessionId keeps empty active folder as no active member', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'velaros-folder-registry-'))
  const registryPath = join(rootDir, 'folders.json')
  const originalGetChatFoldersRegistryPath =
    storagePathService.getChatFoldersRegistryPath.bind(storagePathService)

  try {
    storagePathService.getChatFoldersRegistryPath = () => registryPath
    await mkdir(dirname(registryPath), { recursive: true })
    await writeFile(
      registryPath,
      JSON.stringify({
        version: 1,
        activeFolderId: '',
        updatedAt: 1,
        folders: [
          {
            id: 'folder-history',
            kind: 'chat',
            title: '',
            titleManuallyEdited: false,
            isPinned: false,
            sidebarOrder: null,
            createdAt: 1,
            updatedAt: 1,
            memberSessionIds: ['session-history'],
            activeMemberSessionId: 'session-history',
          },
        ],
      }),
      'utf-8'
    )

    const store = new ChatFolderRegistryStore()

    assert.equal(await store.loadActiveMemberSessionId(), null)
  } finally {
    storagePathService.getChatFoldersRegistryPath = originalGetChatFoldersRegistryPath
    await rm(rootDir, { recursive: true, force: true })
  }
})
