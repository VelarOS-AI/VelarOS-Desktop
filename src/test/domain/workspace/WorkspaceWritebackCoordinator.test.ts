/**
 * @test-meta
 * title: 工作区 Sandbox 写回协调器
 * summary: 领域 · 工作区：验证 sandbox diff 自动写回、冲突拒绝、验证门禁与同根串行化。
 * area: domain
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'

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

const {
  WorkspaceSandboxService,
  WorkspaceWritebackCoordinator,
} = await import('../../../main/workspace/sandbox')

async function runGit(root: string, args: string[]): Promise<string> {
  const { stdout } = await execa('git', args, {
    cwd: root,
    env: process.env,
    maxBuffer: 16 * 1024 * 1024,
  })
  return stdout
}

async function withRepo(fn: (root: string) => Promise<void>): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), 'vela-workspace-writeback-'))
  const originalGetSandboxWorktreesBaseDir =
    storagePathService.getSandboxWorktreesBaseDir.bind(storagePathService)

  try {
    storagePathService.getSandboxWorktreesBaseDir = () =>
      join(dirname(root), `${basename(root)}-sandboxes`)
    await runGit(root, ['init', '-q'])
    await runGit(root, ['config', 'user.email', 'test@velaros.local'])
    await runGit(root, ['config', 'user.name', 'Velaros Test'])
    await fn(root)
  } finally {
    storagePathService.getSandboxWorktreesBaseDir = originalGetSandboxWorktreesBaseDir
    await rm(root, { recursive: true, force: true })
  }
}

async function seedRepo(root: string): Promise<void> {
  await writeFile(join(root, 'a.txt'), 'A\n')
  await mkdir(join(root, 'nested'), { recursive: true })
  await writeFile(join(root, 'nested', 'b.txt'), 'B\n')
  await runGit(root, ['add', '.'])
  await runGit(root, ['commit', '-q', '-m', 'init'])
}

test('WorkspaceWritebackCoordinator applies a clean sandbox diff to the source workspace', async () => {
  await withRepo(async (root) => {
    await seedRepo(root)
    const sandboxService = new WorkspaceSandboxService()
    const coordinator = new WorkspaceWritebackCoordinator(sandboxService)
    const sandbox = await sandboxService.createSandbox({
      sourceRoot: root,
      sessionId: 'session-1',
      ownerExecutionId: 'execution-1',
    })

    await writeFile(join(sandbox.root, 'a.txt'), 'A from sandbox\n')
    await writeFile(join(sandbox.root, 'created.txt'), 'created\n')

    const result = await coordinator.writeBack({
      sandbox,
      verify: async () => ({ passed: true, summary: 'ok' }),
    })

    assert.equal(result.status, 'applied')
    assert.deepEqual(result.changedPaths.sort(), ['a.txt', 'created.txt'])
    assert.equal(await readFile(join(root, 'a.txt'), 'utf8'), 'A from sandbox\n')
    assert.equal(await readFile(join(root, 'created.txt'), 'utf8'), 'created\n')

    await sandboxService.cleanupSandbox(sandbox)
  })
})

test('WorkspaceWritebackCoordinator preserves unrelated source workspace changes', async () => {
  await withRepo(async (root) => {
    await seedRepo(root)
    const sandboxService = new WorkspaceSandboxService()
    const coordinator = new WorkspaceWritebackCoordinator(sandboxService)
    const sandbox = await sandboxService.createSandbox({
      sourceRoot: root,
      sessionId: 'session-1',
      ownerExecutionId: 'execution-1',
    })

    await writeFile(join(sandbox.root, 'a.txt'), 'A from sandbox\n')
    await writeFile(join(root, 'unrelated.txt'), 'source-only\n')

    const result = await coordinator.writeBack({
      sandbox,
      verify: async () => ({ passed: true, summary: 'ok' }),
    })

    assert.equal(result.status, 'applied')
    assert.equal(await readFile(join(root, 'a.txt'), 'utf8'), 'A from sandbox\n')
    assert.equal(await readFile(join(root, 'unrelated.txt'), 'utf8'), 'source-only\n')

    await sandboxService.cleanupSandbox(sandbox)
  })
})

test('WorkspaceWritebackCoordinator refuses changed sandbox writeback without verification', async () => {
  await withRepo(async (root) => {
    await seedRepo(root)
    const sandboxService = new WorkspaceSandboxService()
    const coordinator = new WorkspaceWritebackCoordinator(sandboxService)
    const sandbox = await sandboxService.createSandbox({
      sourceRoot: root,
      sessionId: 'session-1',
      ownerExecutionId: 'execution-1',
    })

    await writeFile(join(sandbox.root, 'a.txt'), 'A from sandbox\n')

    const result = await coordinator.writeBack({ sandbox })

    assert.equal(result.status, 'verification_failed')
    assert.equal(result.verification?.passed, false)
    assert.equal(await readFile(join(root, 'a.txt'), 'utf8'), 'A\n')

    await sandboxService.cleanupSandbox(sandbox)
  })
})

test('WorkspaceWritebackCoordinator rejects overlapping same-file source changes', async () => {
  await withRepo(async (root) => {
    await seedRepo(root)
    const sandboxService = new WorkspaceSandboxService()
    const coordinator = new WorkspaceWritebackCoordinator(sandboxService)
    const sandbox = await sandboxService.createSandbox({
      sourceRoot: root,
      sessionId: 'session-1',
      ownerExecutionId: 'execution-1',
    })

    await writeFile(join(sandbox.root, 'a.txt'), 'A from sandbox\n')
    await writeFile(join(root, 'a.txt'), 'A from source\n')

    const result = await coordinator.writeBack({ sandbox })

    assert.equal(result.status, 'conflict')
    assert.deepEqual(result.conflicts.map((entry) => entry.path), ['a.txt'])
    assert.equal(await readFile(join(root, 'a.txt'), 'utf8'), 'A from source\n')

    await sandboxService.cleanupSandbox(sandbox)
  })
})

test('WorkspaceWritebackCoordinator does not apply sandbox changes when verification fails', async () => {
  await withRepo(async (root) => {
    await seedRepo(root)
    const sandboxService = new WorkspaceSandboxService()
    const coordinator = new WorkspaceWritebackCoordinator(sandboxService)
    const sandbox = await sandboxService.createSandbox({
      sourceRoot: root,
      sessionId: 'session-1',
      ownerExecutionId: 'execution-1',
    })

    await writeFile(join(sandbox.root, 'a.txt'), 'A from sandbox\n')
    const result = await coordinator.writeBack({
      sandbox,
      verify: async () => ({ passed: false, summary: 'tests failed' }),
    })

    assert.equal(result.status, 'verification_failed')
    assert.equal(result.verification?.summary, 'tests failed')
    assert.equal(await readFile(join(root, 'a.txt'), 'utf8'), 'A\n')

    await sandboxService.cleanupSandbox(sandbox)
  })
})

test('WorkspaceWritebackCoordinator serializes concurrent writebacks for the same source root', async () => {
  await withRepo(async (root) => {
    await seedRepo(root)
    const sandboxService = new WorkspaceSandboxService()
    const coordinator = new WorkspaceWritebackCoordinator(sandboxService)
    const first = await sandboxService.createSandbox({
      sourceRoot: root,
      sessionId: 'session-1',
      ownerExecutionId: 'execution-1',
    })
    const second = await sandboxService.createSandbox({
      sourceRoot: root,
      sessionId: 'session-1',
      ownerExecutionId: 'execution-2',
    })

    await writeFile(join(first.root, 'a.txt'), 'A first\n')
    await writeFile(join(second.root, 'nested', 'b.txt'), 'B second\n')

    let activeVerifications = 0
    let maxActiveVerifications = 0
    const verify = async () => {
      activeVerifications += 1
      maxActiveVerifications = Math.max(maxActiveVerifications, activeVerifications)
      await new Promise((resolve) => setTimeout(resolve, 20))
      activeVerifications -= 1
      return { passed: true, summary: 'ok' }
    }

    const [firstResult, secondResult] = await Promise.all([
      coordinator.writeBack({ sandbox: first, verify }),
      coordinator.writeBack({ sandbox: second, verify }),
    ])

    assert.equal(firstResult.status, 'applied')
    assert.equal(secondResult.status, 'applied')
    assert.equal(maxActiveVerifications, 1)
    assert.equal(await readFile(join(root, 'a.txt'), 'utf8'), 'A first\n')
    assert.equal(await readFile(join(root, 'nested', 'b.txt'), 'utf8'), 'B second\n')

    await sandboxService.cleanupSandbox(first)
    await sandboxService.cleanupSandbox(second)
  })
})
