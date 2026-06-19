/**
 * @test-meta
 * title: 工作区快照服务
 * summary: 主进程 · 工作区快照：检查点捕获/还原协调与非 git 根的优雅降级。
 * area: main
 */
import '../../../../shared/extensions'

import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { test } from 'bun:test'
import { execa } from 'execa'

Reflect.set(globalThis, 'Log', {
  tag: () => ({
    debug: () => undefined,
    info: () => undefined,
    warn: () => undefined,
    error: () => undefined,
  }),
})

const { GitShadowSnapshotEngine } = await import(
  '../../../../main/workspace/snapshot/GitShadowSnapshotEngine'
)
const { WorkspaceSnapshotService } = await import(
  '../../../../main/workspace/snapshot/WorkspaceSnapshotService'
)

type GitRunner = (root: string, args: string[], extraEnv?: Record<string, string>) => Promise<string>

const runGit: GitRunner = async (root, args, extraEnv) => {
  const { stdout } = await execa('git', args, {
    cwd: root,
    env: { ...process.env, ...extraEnv },
    maxBuffer: 16 * 1024 * 1024,
  })
  return stdout
}

function createService() {
  return new WorkspaceSnapshotService(new GitShadowSnapshotEngine(runGit))
}

function createFakeService(gitEngine: Record<string, unknown>) {
  return new WorkspaceSnapshotService(gitEngine as any)
}

async function withRepo(fn: (root: string) => Promise<void>): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), 'vela-snap-svc-'))
  try {
    await runGit(root, ['init', '-q'])
    await runGit(root, ['config', 'user.email', 'test@velaros.local'])
    await runGit(root, ['config', 'user.name', 'Velaros Test'])
    await fn(root)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

test('WorkspaceSnapshotService 多根原地捕获/还原/删除检查点', async () => {
  await withRepo(async (rootA) => {
    await withRepo(async (rootB) => {
      await writeFile(join(rootA, 'a.txt'), 'A')
      await writeFile(join(rootB, 'b.txt'), 'B')
      const service = createService()

      const snapshot = await service.capture({
        roots: [rootA, rootB],
        sessionId: 's1',
        checkpointId: 'cp1',
      })
      // 两个 git 根各捕获一个影子提交。
      assert.equal(snapshot.roots.length, 2)
      assert.ok(snapshot.roots.every((entry) => isNonBlankString(entry.commitId)))

      await writeFile(join(rootA, 'a.txt'), 'A2')
      await writeFile(join(rootB, 'b.txt'), 'B2')
      const result = await service.restore({ snapshot })
      assert.equal(result.restored, true)
      assert.equal(result.restoredRoots, 2)
      assert.equal(await readFile(join(rootA, 'a.txt'), 'utf8'), 'A')
      assert.equal(await readFile(join(rootB, 'b.txt'), 'utf8'), 'B')

      await service.deleteCheckpoint({ sessionId: 's1', checkpointId: 'cp1', snapshot })
      await assert.rejects(() => runGit(rootA, ['rev-parse', 'refs/velaros/checkpoints/s1/cp1']))
      await assert.rejects(() => runGit(rootB, ['rev-parse', 'refs/velaros/checkpoints/s1/cp1']))
    })
  })
})

test('WorkspaceSnapshotService 跳过非 git 根，多根快照只含可快照根', async () => {
  await withRepo(async (gitRoot) => {
    const plain = await mkdtemp(join(tmpdir(), 'vela-snap-plain-'))
    try {
      await writeFile(join(gitRoot, 'a.txt'), 'A')
      const service = createService()
      assert.equal(await service.isSupported(plain), false)

      const snapshot = await service.capture({
        roots: [plain, gitRoot],
        sessionId: 's1',
        checkpointId: 'cp1',
      })
      // 仅 git 根入快照；非 git 根被跳过。
      assert.equal(snapshot.roots.length, 1)
      assert.equal(snapshot.roots[0]?.root, gitRoot)
    } finally {
      await rm(plain, { recursive: true, force: true })
    }
  })
})

test('WorkspaceSnapshotService 空快照还原为 no-op', async () => {
  const service = createService()
  const result = await service.restore({ snapshot: { roots: [] } })
  assert.equal(result.restored, false)
  assert.equal(result.restoredRoots, 0)
})

test('WorkspaceSnapshotService reports restore failures per root', async () => {
  await withRepo(async (rootA) => {
    await withRepo(async (rootB) => {
      await writeFile(join(rootA, 'a.txt'), 'A')
      await writeFile(join(rootB, 'b.txt'), 'B')
      const service = createService()
      const snapshot = await service.capture({
        roots: [rootA, rootB],
        sessionId: 's1',
        checkpointId: 'cp1',
      })

      await writeFile(join(rootA, 'a.txt'), 'A2')
      await writeFile(join(rootB, 'b.txt'), 'B2')
      const brokenSnapshot = {
        roots: snapshot.roots.map((entry) =>
          entry.root === rootB ? { ...entry, commitId: 'missing-shadow-commit' } : entry
        ),
      }

      const result = await service.restore({ snapshot: brokenSnapshot })

      assert.equal(result.restored, true)
      assert.equal(result.restoredRoots, 1)
      assert.equal((result as any).failedRoots.length, 1)
      assert.equal((result as any).failedRoots[0].root, rootB)
      assert.equal((result as any).failedRoots[0].commitId, 'missing-shadow-commit')
      assert.equal(await readFile(join(rootA, 'a.txt'), 'utf8'), 'A')
      assert.equal(await readFile(join(rootB, 'b.txt'), 'utf8'), 'B2')
    })
  })
})

test('WorkspaceSnapshotService captures supported roots concurrently', async () => {
  let activeCaptures = 0
  let maxActiveCaptures = 0
  const service = createFakeService({
    isAvailable: async () => true,
    capture: async (input: { root: string }) => {
      activeCaptures += 1
      maxActiveCaptures = Math.max(maxActiveCaptures, activeCaptures)
      await new Promise((resolve) => setTimeout(resolve, 20))
      activeCaptures -= 1
      return { commitId: `commit:${input.root}` }
    },
  })

  const snapshot = await service.capture({
    roots: ['root-a', 'root-b', 'root-c'],
    sessionId: 's1',
    checkpointId: 'cp1',
  })

  assert.equal(snapshot.roots.length, 3)
  assert.ok(maxActiveCaptures > 1)
})

test('WorkspaceSnapshotService diffs matching roots across two checkpoints', async () => {
  await withRepo(async (rootA) => {
    await withRepo(async (rootB) => {
      await writeFile(join(rootA, 'a.txt'), 'A\n')
      await writeFile(join(rootB, 'b.txt'), 'B\n')
      const service = createService()
      const before = await service.capture({
        roots: [rootA, rootB],
        sessionId: 's1',
        checkpointId: 'before',
      })

      await writeFile(join(rootA, 'a.txt'), 'A\nA2\n')
      await writeFile(join(rootB, 'c.txt'), 'C\n')
      const after = await service.capture({
        roots: [rootA, rootB],
        sessionId: 's1',
        checkpointId: 'after',
      })

      const diff = await service.diff({ before, after })

      assert.equal(diff.changes.length, 2)
      assert.equal(diff.failedRoots.length, 0)
      assert.ok(diff.changes.some((entry) =>
        entry.root === rootA &&
        entry.path === 'a.txt' &&
        entry.status === 'modified' &&
        entry.additions === 1
      ))
      assert.ok(diff.changes.some((entry) =>
        entry.root === rootB &&
        entry.path === 'c.txt' &&
        entry.status === 'added' &&
        entry.additions === 1
      ))
    })
  })
})

test('WorkspaceSnapshotService reports diff failures per root without dropping successful roots', async () => {
  const service = createFakeService({
    isAvailable: async () => true,
    diff: async (input: { root: string }) => {
      if (input.root === 'root-b') throw new Error('missing checkpoint')
      return [
        {
          root: input.root,
          path: 'a.txt',
          patch: '@@\n+ok\n',
          additions: 1,
          deletions: 0,
          status: 'added',
          binary: false,
        },
      ]
    },
  })

  const diff = await service.diff({
    before: { roots: [
      { root: 'root-a', commitId: 'before-a' },
      { root: 'root-b', commitId: 'before-b' },
    ] },
    after: { roots: [
      { root: 'root-a', commitId: 'after-a' },
      { root: 'root-b', commitId: 'after-b' },
    ] },
  })

  assert.equal(diff.changes.length, 1)
  assert.equal(diff.changes[0]?.root, 'root-a')
  assert.equal(diff.failedRoots.length, 1)
  assert.equal(diff.failedRoots[0]?.root, 'root-b')
  assert.equal(diff.failedRoots[0]?.fromCommitId, 'before-b')
  assert.equal(diff.failedRoots[0]?.toCommitId, 'after-b')
  assert.match(diff.failedRoots[0]?.error ?? '', /missing checkpoint/)
})
