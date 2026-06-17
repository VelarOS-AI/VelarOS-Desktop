import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { test } from 'bun:test'

function setTestLogger(): void {
  Reflect.set(globalThis, 'Log', {
    tag: () => ({
      trace: () => undefined,
      debug: () => undefined,
      info: () => undefined,
      warn: () => undefined,
      error: () => undefined,
    }),
  })
}

async function initEmptyGitRepo(root: string): Promise<void> {
  execFileSync('git', ['init', '--quiet'], { cwd: root })
}

test('GitLineStats 在无 HEAD 的初始仓库跳过 diff HEAD 并统计未跟踪文件', async () => {
  setTestLogger()
  const { GitParser } = await import('../../../../../main/workspace/storage/git/Parser')
  const { GitLineStats } = await import('../../../../../main/workspace/storage/git/LineStats')
  const { GitCommandRunner } = await import('../../../../../main/workspace/storage/git/CommandRunner')
  const { WorkspacePaths } = await import('../../../../../main/workspace/Paths')

  const root = await mkdtemp(join(tmpdir(), 'velaros-git-line-stats-'))

  try {
    await initEmptyGitRepo(root)
    await writeFile(join(root, 'hello.txt'), 'line one\nline two\n')

    const workspaceRootService = {
      getExecutionRootPath: () => root,
      canAccessOutsideRoot: () => false,
    } as any
    const workspacePaths = new WorkspacePaths(workspaceRootService)
    const gitCommandRunner = new GitCommandRunner(workspacePaths)
    const gitParser = new GitParser()
    const lineStats = new GitLineStats(gitCommandRunner, gitParser, workspacePaths)

    const stats = await lineStats.getLineStats()

    assert.ok(stats.changedFiles >= 1)
    assert.ok(stats.additions >= 2)
    assert.equal(stats.deletions, 0)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
