// 用途：锁死 folders.json 的写串行化。并发的 save 必须按调用顺序整份落盘，同步提交（beforeunload）
// 之后，较早的在途或排队快照不能再把它覆盖；同一成员会话只能归一个 folder。
import assert from 'node:assert/strict'
import { rmSync, writeFileSync } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, test } from 'node:test'

import type { ChatFolderRegistrySnapshot } from '@velaros/ipc/protocol'

import { ChatFolderRegistryStore } from '../../../../../src/main/application/state/ChatFolderRegistryStore'
import { createSnapshotWriteQueue } from '../../../../../src/main/infrastructure/storage/SnapshotWriteQueue'

function buildFolder(folderId: string, memberSessionIds: string[]) {
  return {
    id: folderId,
    title: folderId,
    titleManuallyEdited: false,
    isPinned: false,
    sidebarOrder: null,
    archivedAt: null,
    archivedMembers: [],
    createdAt: 1,
    updatedAt: 1,
    memberSessionIds,
    activeMemberSessionId: memberSessionIds[0] ?? '',
  }
}

function buildSnapshot(
  folderId: string,
  folders = [buildFolder(folderId, ['shared-member'])]
): ChatFolderRegistrySnapshot {
  return { version: 2, activeSessionId: folderId, updatedAt: 1, folders }
}

void describe('folders.json 并发写', () => {
  void test('并发 save 按调用顺序串行落地，后一次整份覆盖前一次', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'velaros-folder-registry-'))
    const store = new ChatFolderRegistryStore(() => join(directory, 'folders.json'))

    try {
      const results = await Promise.allSettled([
        store.save(buildSnapshot('folder-a')),
        store.save(buildSnapshot('folder-b')),
      ])

      assert.deepEqual(
        results.map((result) => result.status),
        ['fulfilled', 'fulfilled']
      )
      const snapshot = await store.load()
      assert.equal(snapshot?.activeSessionId, 'folder-b')
      assert.deepEqual(
        snapshot?.folders.map((folder) => folder.id),
        ['folder-b']
      )
    } finally {
      await rm(directory, { force: true, recursive: true })
    }
  })

  void test('同一成员会话归两个 folder 的快照被拒绝，文件保持原样', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'velaros-folder-ownership-'))
    const store = new ChatFolderRegistryStore(() => join(directory, 'folders.json'))

    try {
      await store.save(buildSnapshot('folder-a'))
      const duplicated = buildSnapshot('folder-a', [
        buildFolder('folder-a', ['shared-member']),
        buildFolder('folder-b', ['shared-member']),
      ])
      await assert.rejects(store.save(duplicated), { code: 'VALIDATION' })
      assert.throws(() => store.saveSync(duplicated), { code: 'VALIDATION' })
      assert.deepEqual(
        (await store.load())?.folders.map((folder) => folder.id),
        ['folder-a']
      )
    } finally {
      await rm(directory, { force: true, recursive: true })
    }
  })

  void test('同步快照提交后，较早的在途和排队快照均不能覆盖它', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'velaros-folder-sync-'))
    const store = new ChatFolderRegistryStore(() => join(directory, 'folders.json'))
    try {
      // 两次 save 之间不 await：同步提交发生时它们都还没落盘。
      const first = store.save(buildSnapshot('old-a'))
      const queued = store.save(buildSnapshot('old-b'))
      store.saveSync(buildSnapshot('latest'))
      await Promise.all([first, queued])
      assert.equal((await store.load())?.activeSessionId, 'latest')
      await store.save(buildSnapshot('next'))
      assert.equal((await store.load())?.activeSessionId, 'next')
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })

  void test('已暂存的旧文件与其提交后清理不会穿过同步提交边界', async () => {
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
        batch.afterCommit(() => queue.deferCleanup('session', () => rmSync(retained)))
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
        batch.afterCommit(() => queue.deferCleanup('session', () => rmSync(retained)))
        assert.equal(
          queue.runSync('session', () => false),
          false
        )
      })
      assert.equal(await valid, true, '校验拒绝的同步快照不能取消有效的在途保存')
      assert.deepEqual(JSON.parse(await readFile(target, 'utf8')), { value: 'valid' })
      await assert.rejects(readFile(retained, 'utf8'), { code: 'ENOENT' })
    } finally {
      resume()
      await rm(directory, { recursive: true, force: true })
    }
  })
})
