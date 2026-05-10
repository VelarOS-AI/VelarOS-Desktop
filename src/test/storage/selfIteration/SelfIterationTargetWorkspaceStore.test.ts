import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

function git(cwd: string, args: string[]): string {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
  })
}

function setupSourceRepo(sourceRoot: string): void {
  git(sourceRoot.replace(/\/[^/]+$/, ''), ['init', sourceRoot])
  git(sourceRoot, ['config', 'user.email', 'self-iteration@example.test'])
  git(sourceRoot, ['config', 'user.name', 'Self Iteration Test'])
  writeFileSync(join(sourceRoot, 'package.json'), '{"scripts":{"check":"echo ok"}}\n')
  writeFileSync(join(sourceRoot, '.gitignore'), 'node_modules/\n')
  git(sourceRoot, ['add', 'package.json', '.gitignore'])
  git(sourceRoot, ['commit', '-m', 'initial'])
  mkdirSync(join(sourceRoot, 'node_modules', '.bin'), { recursive: true })
}

test('session共用同一 worktree 目录，不同 run 使用不同分支', async () => {
  const testGlobal = globalThis as unknown as { Log?: unknown }
  const previousLog = testGlobal.Log
  testGlobal.Log = {
    tag: () => ({
      debug: () => undefined,
      error: () => undefined,
      info: () => undefined,
      warn: () => undefined,
    }),
  }
  const tempRoot = mkdtempSync(join(tmpdir(), 'velaros-self-iteration-worktree-'))
  const sourceRoot = join(tempRoot, 'project')
  try {
    const { SelfIterationTargetWorkspaceStore } = await import(
      '../../../main/storage/selfIteration/SelfIterationTargetWorkspaceStore'
    )
    setupSourceRepo(sourceRoot)

    const store = new SelfIterationTargetWorkspaceStore()
    const sessionId = 'session-abc123'

    // Run 1
    const ws1 = await store.prepare({
      sourceRoot,
      sessionId,
      runId: 'run-0001',
      objective: 'Fix layout',
    })

    // Run 2 - 同一 session
    const ws2 = await store.prepare({
      sourceRoot,
      sessionId,
      runId: 'run-0002',
      objective: 'Fix search',
    })

    // 两次 run 的 worktree 目录相同（session 共用）
    assert.equal(ws1.targetRoot, ws2.targetRoot, 'same session must share worktree dir')

    // 两次 run 的分支名不同（per-run 隔离）
    assert.notEqual(ws1.branchName, ws2.branchName, 'different runs must have different branches')

    // Run1 分支应含 runId
    assert.ok(ws1.branchName?.includes('run-0001'), `run1 branch should include runId: ${ws1.branchName}`)
    // session 主分支名应含 sessionId
    assert.ok(ws1.sessionBranchName?.includes('session-abc123'), `sessionBranchName=${ws1.sessionBranchName}`)

    // Run2 分支应含 runId
    assert.ok(ws2.branchName?.includes('run-0002'), `run2 branch should include runId: ${ws2.branchName}`)

    // worktree 当前分支是 run2 的分支（最后一次 prepare）
    const currentBranch = git(ws2.targetRoot, ['branch', '--show-current']).trim()
    assert.equal(currentBranch, ws2.branchName)

    // worktree 内 run1 分支也存在
    const allBranches = git(ws1.targetRoot, ['branch']).trim()
    assert.ok(allBranches.includes(ws1.branchName!), `run1 branch should exist in worktree: ${allBranches}`)
  } finally {
    testGlobal.Log = previousLog
    rmSync(tempRoot, { recursive: true, force: true })
  }
})

test('复用同一 session 的已有 worktree', async () => {
  const testGlobal = globalThis as unknown as { Log?: unknown }
  const previousLog = testGlobal.Log
  testGlobal.Log = {
    tag: () => ({
      debug: () => undefined,
      error: () => undefined,
      info: () => undefined,
      warn: () => undefined,
    }),
  }
  const tempRoot = mkdtempSync(join(tmpdir(), 'velaros-self-iteration-reuse-'))
  const sourceRoot = join(tempRoot, 'project')
  try {
    const { SelfIterationTargetWorkspaceStore } = await import(
      '../../../main/storage/selfIteration/SelfIterationTargetWorkspaceStore'
    )
    setupSourceRepo(sourceRoot)

    const store = new SelfIterationTargetWorkspaceStore()
    const sessionId = 'session-reuse99'

    // 同一 run 两次 prepare
    const ws1 = await store.prepare({ sourceRoot, sessionId, runId: 'run-aaa', objective: 'Test reuse' })
    const ws2 = await store.prepare({ sourceRoot, sessionId, runId: 'run-aaa', objective: 'Test reuse' })

    assert.equal(ws1.targetRoot, ws2.targetRoot)
    assert.equal(ws1.branchName, ws2.branchName)
    assert.equal(ws2.reused, true)
  } finally {
    testGlobal.Log = previousLog
    rmSync(tempRoot, { recursive: true, force: true })
  }
})
