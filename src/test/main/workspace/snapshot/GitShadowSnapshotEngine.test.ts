/**
 * @test-meta
 * title: Git 影子快照引擎
 * summary: 主进程 · 工作区快照：会话级时间旅行的 git 影子快照捕获/还原与隔离性。
 * area: main
 */
import '../../../../shared/extensions'

import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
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
const { storagePathService } = await import('../../../../main/storage/core/PathService')

type GitRunner = (root: string, args: string[], extraEnv?: Record<string, string>) => Promise<string>

const runGit: GitRunner = async (root, args, extraEnv) => {
  const { stdout } = await execa('git', args, {
    cwd: root,
    env: { ...process.env, ...extraEnv },
    maxBuffer: 16 * 1024 * 1024,
  })
  return stdout
}

async function withRepo(fn: (root: string) => Promise<void>): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), 'vela-shadow-snap-'))
  try {
    await runGit(root, ['init', '-q'])
    await runGit(root, ['config', 'user.email', 'test@velaros.local'])
    await runGit(root, ['config', 'user.name', 'Velaros Test'])
    await fn(root)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

async function read(root: string, rel: string): Promise<string> {
  return readFile(join(root, rel), 'utf8')
}

test('GitShadowSnapshotEngine 捕获并在检查点之间来回还原（改/增/删全部精确复原）', async () => {
  await withRepo(async (root) => {
    await writeFile(join(root, 'a.txt'), 'A')
    await mkdir(join(root, 'dir'), { recursive: true })
    await writeFile(join(root, 'dir', 'b.txt'), 'B')

    const engine = new GitShadowSnapshotEngine(runGit)
    const cp1 = await engine.capture({ root, sessionId: 's1', checkpointId: 'cp1' })

    // 改 a、增 c、删 dir/b
    await writeFile(join(root, 'a.txt'), 'A2')
    await writeFile(join(root, 'c.txt'), 'C')
    await rm(join(root, 'dir', 'b.txt'))
    const cp2 = await engine.capture({ root, sessionId: 's1', checkpointId: 'cp2' })

    // 回到 cp1：a 复原、c 被移除、dir/b 复原
    await engine.restore({ root, commitId: cp1.commitId })
    assert.equal(await read(root, 'a.txt'), 'A')
    assert.equal(existsSync(join(root, 'c.txt')), false)
    assert.equal(await read(root, 'dir/b.txt'), 'B')

    // 往前跳回 cp2：改动重新出现
    await engine.restore({ root, commitId: cp2.commitId })
    assert.equal(await read(root, 'a.txt'), 'A2')
    assert.equal(await read(root, 'c.txt'), 'C')
    assert.equal(existsSync(join(root, 'dir', 'b.txt')), false)
  })
})

test('GitShadowSnapshotEngine 不触碰用户的 HEAD / 分支 / stash / index', async () => {
  await withRepo(async (root) => {
    await writeFile(join(root, 'tracked.txt'), 'v1')
    await runGit(root, ['add', 'tracked.txt'])
    await runGit(root, ['commit', '-q', '-m', 'init'])
    const headBefore = (await runGit(root, ['rev-parse', 'HEAD'])).trim()
    const branchBefore = (await runGit(root, ['rev-parse', '--abbrev-ref', 'HEAD'])).trim()
    // 制造一个暂存改动，验证 index 不被影子快照动到。
    await writeFile(join(root, 'tracked.txt'), 'v2')
    await runGit(root, ['add', 'tracked.txt'])
    const stagedBefore = (await runGit(root, ['diff', '--cached', '--name-only'])).trim()

    const engine = new GitShadowSnapshotEngine(runGit)
    const cp1 = await engine.capture({ root, sessionId: 's1', checkpointId: 'cp1' })
    await writeFile(join(root, 'tracked.txt'), 'v3-working')
    await engine.capture({ root, sessionId: 's1', checkpointId: 'cp2' })
    await engine.restore({ root, commitId: cp1.commitId })

    assert.equal((await runGit(root, ['rev-parse', 'HEAD'])).trim(), headBefore)
    assert.equal((await runGit(root, ['rev-parse', '--abbrev-ref', 'HEAD'])).trim(), branchBefore)
    assert.equal((await runGit(root, ['diff', '--cached', '--name-only'])).trim(), stagedBefore)
    assert.equal((await runGit(root, ['stash', 'list'])).trim(), '')
    // 影子 ref 存在且指向捕获的提交。
    assert.equal(
      (await runGit(root, ['rev-parse', 'refs/velaros/checkpoints/s1/cp1'])).trim(),
      cp1.commitId
    )
  })
})

test('GitShadowSnapshotEngine 忽略文件不进快照、还原时不被删除', async () => {
  await withRepo(async (root) => {
    await writeFile(join(root, '.gitignore'), 'ignored.log\n')
    await writeFile(join(root, 'a.txt'), 'A')
    const engine = new GitShadowSnapshotEngine(runGit)
    const cp1 = await engine.capture({ root, sessionId: 's1', checkpointId: 'cp1' })

    // 之后才出现的忽略文件，在还原到 cp1 时应保持原样（不被当作「新增」删掉）。
    await writeFile(join(root, 'ignored.log'), 'noise')
    await writeFile(join(root, 'a.txt'), 'A2')
    await engine.restore({ root, commitId: cp1.commitId })

    assert.equal(await read(root, 'a.txt'), 'A')
    assert.equal(existsSync(join(root, 'ignored.log')), true)
    assert.equal(await read(root, 'ignored.log'), 'noise')
  })
})

test('GitShadowSnapshotEngine.isAvailable 区分 git 工作树与普通目录', async () => {
  await withRepo(async (root) => {
    const engine = new GitShadowSnapshotEngine(runGit)
    assert.equal(await engine.isAvailable(root), true)
  })
  const plain = await mkdtemp(join(tmpdir(), 'vela-shadow-plain-'))
  try {
    const engine = new GitShadowSnapshotEngine(runGit)
    assert.equal(await engine.isAvailable(plain), false)
  } finally {
    await rm(plain, { recursive: true, force: true })
  }
})

test('GitShadowSnapshotEngine reuses a persistent shadow index per session and root', async () => {
  const storageRoot = await mkdtemp(join(tmpdir(), 'vela-shadow-index-'))
  const originalGetSessionWorkspaceDir =
    storagePathService.getSessionWorkspaceDir.bind(storagePathService)
  try {
    storagePathService.getSessionWorkspaceDir = (sessionId: string) => join(storageRoot, sessionId)
    const addIndexFiles: string[] = []
    const engine = new GitShadowSnapshotEngine(async (_root, args, extraEnv) => {
      if (args[0] === 'add') {
        addIndexFiles.push(extraEnv?.GIT_INDEX_FILE ?? '')
        return ''
      }
      if (args[0] === 'write-tree') return `tree-${addIndexFiles.length}`
      if (args[0] === 'commit-tree') return `commit-${args[1]}`
      if (args[0] === 'update-ref') return ''
      throw new Error(`unexpected git args: ${args.join(' ')}`)
    })

    await engine.capture({ root: '/repo/a', sessionId: 's1', checkpointId: 'cp1' })
    await engine.capture({ root: '/repo/a', sessionId: 's1', checkpointId: 'cp2' })
    await engine.capture({ root: '/repo/a', sessionId: 's2', checkpointId: 'cp1' })
    await engine.capture({ root: '/repo/b', sessionId: 's1', checkpointId: 'cp1' })

    assert.equal(addIndexFiles[0], addIndexFiles[1])
    assert.notEqual(addIndexFiles[0], addIndexFiles[2])
    assert.notEqual(addIndexFiles[0], addIndexFiles[3])
  } finally {
    storagePathService.getSessionWorkspaceDir = originalGetSessionWorkspaceDir
    await rm(storageRoot, { recursive: true, force: true })
  }
})

test('GitShadowSnapshotEngine uses stable VelarOS identity for shadow commits', async () => {
  const commitEnv: Array<Record<string, string> | undefined> = []
  const engine = new GitShadowSnapshotEngine(async (_root, args, extraEnv) => {
    if (args[0] === 'add') return ''
    if (args[0] === 'write-tree') return 'tree-id'
    if (args[0] === 'commit-tree') {
      commitEnv.push(extraEnv)
      return 'commit-id'
    }
    if (args[0] === 'update-ref') return ''
    throw new Error(`unexpected git args: ${args.join(' ')}`)
  })

  await engine.capture({ root: '/repo/a', sessionId: 's1', checkpointId: 'cp1' })

  assert.equal(commitEnv[0]?.GIT_AUTHOR_NAME, 'VelarOS')
  assert.equal(commitEnv[0]?.GIT_AUTHOR_EMAIL, 'velaros@local')
  assert.equal(commitEnv[0]?.GIT_COMMITTER_NAME, 'VelarOS')
  assert.equal(commitEnv[0]?.GIT_COMMITTER_EMAIL, 'velaros@local')
})

test('GitShadowSnapshotEngine diffs two checkpoints with file status and line stats', async () => {
  await withRepo(async (root) => {
    await writeFile(join(root, 'grow.txt'), 'one\n')
    await writeFile(join(root, 'trim.txt'), 'line1\nline2\n')
    await writeFile(join(root, 'delete.txt'), 'gone\n')
    await writeFile(join(root, 'binary.bin'), Buffer.from([0, 1, 2]))
    const engine = new GitShadowSnapshotEngine(runGit)
    const before = await engine.capture({ root, sessionId: 's1', checkpointId: 'before' })

    await writeFile(join(root, 'grow.txt'), 'one\ntwo\n')
    await writeFile(join(root, 'trim.txt'), 'line1\n')
    await rm(join(root, 'delete.txt'))
    await writeFile(join(root, 'added.txt'), 'new\n')
    await writeFile(join(root, 'binary.bin'), Buffer.from([0, 9, 2]))
    const after = await engine.capture({ root, sessionId: 's1', checkpointId: 'after' })

    const diffs = await engine.diff({
      root,
      fromCommitId: before.commitId,
      toCommitId: after.commitId,
    })
    const byPath = new Map(diffs.map((entry) => [entry.path, entry]))

    assert.equal(diffs.length, 5)
    assert.equal(byPath.get('added.txt')?.status, 'added')
    assert.equal(byPath.get('added.txt')?.additions, 1)
    assert.equal(byPath.get('added.txt')?.deletions, 0)
    assert.match(byPath.get('added.txt')?.patch ?? '', /\+new/)
    assert.equal(byPath.get('delete.txt')?.status, 'deleted')
    assert.equal(byPath.get('delete.txt')?.additions, 0)
    assert.equal(byPath.get('delete.txt')?.deletions, 1)
    assert.match(byPath.get('delete.txt')?.patch ?? '', /-gone/)
    assert.equal(byPath.get('grow.txt')?.status, 'modified')
    assert.equal(byPath.get('grow.txt')?.additions, 1)
    assert.equal(byPath.get('grow.txt')?.deletions, 0)
    assert.equal(byPath.get('trim.txt')?.status, 'modified')
    assert.equal(byPath.get('trim.txt')?.additions, 0)
    assert.equal(byPath.get('trim.txt')?.deletions, 1)
    assert.equal(byPath.get('binary.bin')?.binary, true)
    assert.equal(byPath.get('binary.bin')?.patch, '')
    assert.ok(diffs.every((entry) => entry.root === root))
  })
})
