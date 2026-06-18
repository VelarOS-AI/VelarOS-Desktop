/**
 * @test-meta
 * title: 工作区 Sandbox 服务
 * summary: 领域 · 工作区：验证 Git worktree sandbox 的创建、变更收集与清理。
 * area: domain
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'
import { existsSync, realpathSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { test } from 'bun:test'
import { execa } from 'execa'

import { storagePathService } from '../../../main/storage/core/PathService'

Reflect.set(globalThis, 'Log', {
  tag: () => ({
    debug: () => undefined,
    info: () => undefined,
    warn: () => undefined,
    error: () => undefined,
  }),
})

const { WorkspaceSandboxService } = await import(
  '../../../main/workspace/sandbox'
)

async function runGit(root: string, args: string[]): Promise<string> {
  const { stdout } = await execa('git', args, {
    cwd: root,
    env: process.env,
    maxBuffer: 16 * 1024 * 1024,
  })
  return stdout
}

async function withRepo(fn: (root: string, sandboxBaseDir: string) => Promise<void>): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), 'vela-workspace-sandbox-'))
  const originalGetSandboxWorktreesBaseDir =
    storagePathService.getSandboxWorktreesBaseDir.bind(storagePathService)

  try {
    const sandboxBaseDir = join(dirname(root), `${root.split('/').at(-1)}-sandboxes`)
    storagePathService.getSandboxWorktreesBaseDir = () => sandboxBaseDir
    await runGit(root, ['init', '-q'])
    await runGit(root, ['config', 'user.email', 'test@velaros.local'])
    await runGit(root, ['config', 'user.name', 'Velaros Test'])
    await fn(root, sandboxBaseDir)
  } finally {
    storagePathService.getSandboxWorktreesBaseDir = originalGetSandboxWorktreesBaseDir
    await rm(root, { recursive: true, force: true })
  }
}

test('WorkspaceSandboxService creates a worktree from the dirty source snapshot and collects changes', async () => {
  await withRepo(async (root) => {
    await writeFile(join(root, 'tracked.txt'), 'committed\n')
    await mkdir(join(root, 'nested'), { recursive: true })
    await writeFile(join(root, 'nested', 'kept.txt'), 'kept\n')
    await runGit(root, ['add', '.'])
    await runGit(root, ['commit', '-q', '-m', 'init'])

    await writeFile(join(root, 'tracked.txt'), 'dirty-source\n')
    await writeFile(join(root, 'untracked.txt'), 'new-source\n')

    const service = new WorkspaceSandboxService()
    const sandbox = await service.createSandbox({
      sourceRoot: root,
      sessionId: 'session-1',
      ownerExecutionId: 'execution-1',
      ownerAgentId: 'agent-1',
    })

    const sourceRoot = realpathSync(root)
    assert.equal(sandbox.sourceRoot, sourceRoot)
    assert.equal(sandbox.sessionId, 'session-1')
    assert.equal(sandbox.ownerExecutionId, 'execution-1')
    assert.ok(sandbox.id.startsWith('sandbox-'))
    assert.ok(existsSync(sandbox.root))
    assert.ok(isNonBlankString(sandbox.baseCommit))
    assert.ok(isNonBlankString(sandbox.baseFingerprint.pathHashes['tracked.txt']))
    assert.ok(isNonBlankString(sandbox.baseFingerprint.pathHashes['untracked.txt']))
    assert.equal(await readFile(join(sandbox.root, 'tracked.txt'), 'utf8'), 'dirty-source\n')
    assert.equal(await readFile(join(sandbox.root, 'untracked.txt'), 'utf8'), 'new-source\n')

    await writeFile(join(sandbox.root, 'tracked.txt'), 'sandbox-change\n')
    await writeFile(join(sandbox.root, 'created.txt'), 'created\n')
    await rm(join(sandbox.root, 'untracked.txt'))

    const changes = await service.collectChanges(sandbox)
    assert.deepEqual(changes.changedPaths.sort(), [
      'created.txt',
      'tracked.txt',
      'untracked.txt',
    ])
    assert.match(changes.diff, /tracked\.txt/)
    assert.match(changes.diff, /created\.txt/)
    assert.match(changes.diff, /deleted file mode/)

    await service.cleanupSandbox(sandbox)
    assert.equal(existsSync(sandbox.root), false)
  })
})

test('WorkspaceSandboxService records source branch for an unborn git repository', async () => {
  await withRepo(async (root) => {
    await writeFile(join(root, 'package.json'), '{"name":"unborn"}\n')
    const sourceBranch = (await runGit(root, ['symbolic-ref', '--short', 'HEAD'])).trim()

    const service = new WorkspaceSandboxService()
    const sandbox = await service.createSandbox({
      sourceRoot: root,
      sessionId: 'session-unborn',
      ownerExecutionId: 'execution-unborn',
      ownerAgentId: 'agent-unborn',
    })

    assert.equal(sandbox.sourceBranch, sourceBranch)
    assert.equal(sandbox.baseFingerprint.sourceHead, null)

    await service.cleanupSandbox(sandbox)
  })
})
