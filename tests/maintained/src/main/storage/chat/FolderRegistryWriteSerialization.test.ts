// 用途：锁死 folders.json 的写串行化。save() 是标准的读-改-写，中间那个 await 读的是
// 「执行体绑定创建后不可变」这条安全不变量的比对基准。两个 save 并发时若不串行，后写方读到的是
// 前写方落盘**之前**的快照——前写方的绑定在它眼里根本不存在，于是「把既有会话换个执行引擎」
// 这条本该被拒的写入会被放行，并把前写方的改动整体覆盖。
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, test } from 'node:test'

import type { ChatFolderRegistrySnapshot } from '@velaros-ai/agent/protocol'

import { ChatFolderRegistryStore } from '../../../../../../src/main/platform/application/state/ChatFolderRegistryStore'
import { createSnapshotWriteQueue } from '../../../../../../src/main/platform/infrastructure/storage/SnapshotWriteQueue'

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

  test('同步快照提交后，较早的在途和排队快照均不能覆盖它', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'velaros-folder-sync-'))
    const workspaceRoot = join(directory, 'project')
    await mkdir(workspaceRoot)
    const store = new ChatFolderRegistryStore(() => join(directory, 'folders.json'))
    const originalRead = Reflect.get(store, 'loadAuthoritativeSnapshot').bind(store)
    let resume!: () => void
    let entered!: () => void
    const gate = new Promise<void>((resolve) => {
      resume = resolve
    })
    const ready = new Promise<void>((resolve) => {
      entered = resolve
    })
    Reflect.set(store, 'loadAuthoritativeSnapshot', async () => {
      const snapshot = await originalRead()
      entered()
      await gate
      return snapshot
    })
    try {
      const first = store.save(buildSnapshot('old-a', 'claude-code', workspaceRoot))
      const queued = store.save(buildSnapshot('old-b', 'claude-code', workspaceRoot))
      await ready
      store.saveSync(buildSnapshot('latest', 'claude-code', workspaceRoot))
      resume()
      await Promise.all([first, queued])
      assert.equal((await store.load())?.activeFolderId, 'latest')
      await store.save(buildSnapshot('next', 'claude-code', workspaceRoot))
      assert.equal((await store.load())?.activeFolderId, 'next')
    } finally {
      resume()
      await rm(directory, { recursive: true, force: true })
    }
  })

  test('已暂存的旧文件与GC不会穿过同步提交边界', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'velaros-snapshot-commit-'))
    const target = join(directory, 'state.json')
    const retained = join(directory, 'new-blob.json')
    const queue = createSnapshotWriteQueue()
    let resume!: () => void
    let entered!: () => void
    const gate = new Promise<void>((resolve) => {
      resume = resolve
    })
    const ready = new Promise<void>((resolve) => {
      entered = resolve
    })
    try {
      const stale = queue.run('session', async (batch) => {
        await batch.stageJson(target, { value: 'old' })
        batch.remove(retained)
        entered()
        await gate
      })
      await ready
      await writeFile(retained, 'keep')
      queue.runSync('session', () => {
        // 同步入口即正式落盘边界；暂存旧文件尚未触碰正式路径。
        writeFileSync(target, JSON.stringify({ value: 'new' }))
      })
      resume()
      assert.equal(await stale, false)
      assert.deepEqual(JSON.parse(await readFile(target, 'utf8')), { value: 'new' })
      assert.equal(await readFile(retained, 'utf8'), 'keep')
      await assert.rejects(
        queue.run('session', async (batch) => {
          await batch.stageJson(join(retained, 'invalid.json'), {})
        })
      )
      assert.equal(
        await queue.run('session', async (batch) => {
          await batch.stageJson(target, { value: 'next' })
        }),
        true
      )
      const valid = queue.run('session', async (batch) => {
        await batch.stageJson(target, { value: 'valid' })
        assert.equal(
          queue.runSync('session', () => false),
          false
        )
      })
      assert.equal(await valid, true, '校验拒绝的同步快照不能取消有效的在途保存')
      assert.deepEqual(JSON.parse(await readFile(target, 'utf8')), { value: 'valid' })
    } finally {
      resume()
      await rm(directory, { recursive: true, force: true })
    }
  })
})
