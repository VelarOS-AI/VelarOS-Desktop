// 用途：锁死 folders.json 的写串行化。save() 是标准的读-改-写，中间那个 await 读的是
// 「执行体绑定创建后不可变」这条安全不变量的比对基准。两个 save 并发时若不串行，后写方读到的是
// 前写方落盘**之前**的快照——前写方的绑定在它眼里根本不存在，于是「把既有会话换个执行引擎」
// 这条本该被拒的写入会被放行，并把前写方的改动整体覆盖。
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, test } from 'node:test'

import type { ChatFolderRegistrySnapshot } from '@velaros-ai/agent/protocol'

import { ChatFolderRegistryStore } from '../../../../../../src/main/storage/chat/FolderRegistryStore'

/** 同一个成员会话，被两次并发写分别声明给两个不同的外部引擎。 */
function buildSnapshot(
  folderId: string,
  engineId: 'claude-code' | 'codex',
  workspaceRoot: string
): ChatFolderRegistrySnapshot {
  return {
    version: 1,
    activeFolderId: folderId,
    updatedAt: 1,
    folders: [
      {
        id: folderId,
        title: folderId,
        titleManuallyEdited: false,
        isPinned: false,
        sidebarOrder: null,
        archivedAt: null,
        archivedMembers: [],
        memberExecutionBindings: [
          { memberSessionId: 'shared-member', kind: 'engine', engineId, workspaceRoot },
        ],
        createdAt: 1,
        updatedAt: 1,
        memberSessionIds: ['shared-member'],
        activeMemberSessionId: 'shared-member',
      },
    ],
  }
}

describe('folders.json 并发写', () => {
  test('并发 save 串行落地，绑定不可变校验不会被过时快照绕过', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'velaros-folder-registry-'))
    const registryPath = join(directory, 'folders.json')
    const workspaceRoot = join(directory, 'engine-project')
    await mkdir(workspaceRoot)
    const store = new ChatFolderRegistryStore(() => registryPath)

    try {
      // 两次 save 之间不 await：没有写队列时它们会同时读到「文件不存在」，后写方因此看不到
      // 前写方刚建立的 claude-code 绑定，把同一个成员改判给 codex。
      const [first, second] = await Promise.allSettled([
        store.save(buildSnapshot('folder-a', 'claude-code', workspaceRoot)),
        store.save(buildSnapshot('folder-b', 'codex', workspaceRoot)),
      ])

      assert.equal(first?.status, 'fulfilled', '先入队的写不应失败')
      assert.equal(second?.status, 'rejected', '换执行引擎的并发写必须被不可变性校验拒绝')

      const snapshot = await store.load()
      assert.deepEqual(snapshot?.folders[0]?.memberExecutionBindings, [
        {
          memberSessionId: 'shared-member',
          kind: 'engine',
          engineId: 'claude-code',
          workspaceRoot,
        },
      ])
    } finally {
      await rm(directory, { force: true, recursive: true })
    }
  })
})
