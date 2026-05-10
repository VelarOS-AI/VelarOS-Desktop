import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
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

    // Run1 分支应含 session slug
    assert.ok(ws1.branchName?.includes('run0001'), `run1 branch should include runId slug: ${ws1.branchName}`)
    // session 主分支名应含 session slug
    assert.ok(ws1.sessionBranchName?.includes('sessionabc'), `sessionBranchName=${ws1.sessionBranchName}`)

    // Run2 分支应含 session slug
    assert.ok(ws2.branchName?.includes('run0002'), `run2 branch should include runId slug: ${ws2.branchName}`)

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

test('promote: run分支先合并到session主分支，再快进合并回源工作区', async () => {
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
  const tempRoot = mkdtempSync(join(tmpdir(), 'velaros-self-iteration-promote-'))
  const sourceRoot = join(tempRoot, 'project')
  try {
    const { SelfIterationTargetWorkspaceStore } = await import(
      '../../../main/storage/selfIteration/SelfIterationTargetWorkspaceStore'
    )
    setupSourceRepo(sourceRoot)

    const store = new SelfIterationTargetWorkspaceStore()
    const sessionId = 'session-test42'

    const ws = await store.prepare({
      sourceRoot,
      sessionId,
      runId: 'run-xyz',
      objective: 'Add feature',
    })

    // 在 run 分支写入文件
    writeFileSync(join(ws.targetRoot, 'feature.ts'), 'export const x = 1\n')

    const promotion = await store.promote({
      sourceRoot,
      workspace: ws,
      runId: 'run-xyz',
      commitMessage: 'Add feature via self-iteration',
    })

    // 结果中包含改动文件
    assert.ok(promotion.changedFiles.includes('feature.ts'), `changedFiles: ${JSON.stringify(promotion.changedFiles)}`)

    // 改动已合并到源工作区
    assert.ok(existsSync(join(sourceRoot, 'feature.ts')), 'feature.ts should exist in source after promotion')

    // 源工作区 HEAD 等于目标 worktree 的 session 主分支 HEAD
    const sourceHead = git(sourceRoot, ['rev-parse', 'HEAD']).trim()
    const sessionBranch = ws.sessionBranchName
    assert.ok(sessionBranch, 'workspace should have sessionBranchName')
    const sessionHead = git(ws.targetRoot, ['rev-parse', sessionBranch!]).trim()
    assert.equal(sourceHead, sessionHead, 'source HEAD should equal session branch HEAD after promotion')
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
