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

test('WorkspaceSnapshotService 在 git 根捕获/还原/删除检查点', async () => {
  await withRepo(async (root) => {
    await writeFile(join(root, 'a.txt'), 'A')
    const service = createService()

    assert.equal(await service.isSupported(root), true)
    const ref = await service.capture({ root, sessionId: 's1', checkpointId: 'cp1' })
    assert.equal(ref.kind, 'git')

    await writeFile(join(root, 'a.txt'), 'A2')
    const result = await service.restore({ root, ref })
    assert.equal(result.restored, true)
    assert.equal(await readFile(join(root, 'a.txt'), 'utf8'), 'A')

    await service.deleteCheckpoint({ root, sessionId: 's1', checkpointId: 'cp1', ref })
    await assert.rejects(() => runGit(root, ['rev-parse', 'refs/velaros/checkpoints/s1/cp1']))
  })
})

test('WorkspaceSnapshotService 非 git 根降级为 unsupported（不报错）', async () => {
  const plain = await mkdtemp(join(tmpdir(), 'vela-snap-plain-'))
  try {
    const service = createService()
    assert.equal(await service.isSupported(plain), false)

    const ref = await service.capture({ root: plain, sessionId: 's1', checkpointId: 'cp1' })
    assert.equal(ref.kind, 'unsupported')

    const result = await service.restore({ root: plain, ref })
    assert.equal(result.restored, false)
  } finally {
    await rm(plain, { recursive: true, force: true })
  }
})
