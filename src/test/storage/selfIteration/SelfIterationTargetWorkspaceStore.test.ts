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

test('SelfIterationTargetWorkspaceStore creates and reuses an isolated branch worktree', async () => {
  const testGlobal = globalThis as unknown as {
    Log?: unknown
  }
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
    const { SelfIterationTargetWorkspaceStore } =
      await import('../../../main/storage/selfIteration/SelfIterationTargetWorkspaceStore')
    git(tempRoot, ['init', sourceRoot])
    git(sourceRoot, ['config', 'user.email', 'self-iteration@example.test'])
    git(sourceRoot, ['config', 'user.name', 'Self Iteration Test'])
    writeFileSync(join(sourceRoot, 'package.json'), '{"scripts":{"check":"echo ok"}}\n')
    writeFileSync(join(sourceRoot, '.gitignore'), 'node_modules/\n')
    git(sourceRoot, ['add', 'package.json', '.gitignore'])
    git(sourceRoot, ['commit', '-m', 'initial'])
    mkdirSync(join(sourceRoot, 'node_modules', '.bin'), { recursive: true })
    writeFileSync(join(sourceRoot, 'dirty.txt'), 'dirty source change\n')

    const store = new SelfIterationTargetWorkspaceStore()
    const workspace = await store.prepare({
      sourceRoot,
      runId: 'run-1234',
      objective: 'Fix Dev Console layout',
    })

    assert.equal(workspace.mode, 'worktree')
    assert.equal(workspace.sourceRoot, realpathSync(sourceRoot))
    assert.ok(workspace.branchName?.startsWith('self-iteration/run1234'))
    assert.ok(workspace.targetRoot.includes('project.self-iteration-worktrees'))
    assert.equal(workspace.dirtySource, true)
    assert.equal(workspace.reused, false)
    assert.ok(existsSync(join(workspace.targetRoot, '.git')))
    assert.equal(
      realpathSync(join(workspace.targetRoot, 'node_modules')),
      realpathSync(join(sourceRoot, 'node_modules'))
    )
    assert.equal(
      git(workspace.targetRoot, ['branch', '--show-current']).trim(),
      workspace.branchName
    )

    const reused = await store.prepare({
      sourceRoot,
      runId: 'run-1234',
      objective: 'Fix Dev Console layout',
    })

    assert.equal(reused.targetRoot, workspace.targetRoot)
    assert.equal(reused.branchName, workspace.branchName)
    assert.equal(reused.reused, true)

    rmSync(join(sourceRoot, 'dirty.txt'), { force: true })
    writeFileSync(join(workspace.targetRoot, 'feature.txt'), 'verified in target\n')
    const promotion = await store.promote({
      sourceRoot,
      workspace,
      runId: 'run-1234',
      commitMessage: 'Promote self iteration test',
    })

    assert.equal(promotion.branchName, workspace.branchName)
    assert.ok(promotion.commitSha)
    assert.deepEqual(promotion.changedFiles, ['feature.txt'])
    assert.ok(existsSync(join(sourceRoot, 'feature.txt')))
    assert.equal(
      git(sourceRoot, ['rev-parse', 'HEAD']).trim(),
      git(workspace.targetRoot, ['rev-parse', 'HEAD']).trim()
    )
  } finally {
    testGlobal.Log = previousLog
    rmSync(tempRoot, {
      recursive: true,
      force: true,
    })
  }
})
