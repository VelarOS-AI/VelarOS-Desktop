/**
 * @test-meta
 * title: Workspace Git tools
 * summary: 工具 · 工作区 Git 工具的 sandbox 结果标注。
 * area: tools
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { codingGitTools } from '../../../main/tools/collections/workspace/Git.tool'

test('git_status includes source root branch when running inside a workspace sandbox', async () => {
  const result = await codingGitTools.git_status.execute({}, {
    abortSignal: new AbortController().signal,
    workspaceSandbox: {
      current: {
        id: 'sandbox-1',
        root: '/repo/.velaros-sandbox-worktrees/sandbox-1',
        sourceRoot: '/repo',
        sourceBranch: 'master',
        baseFingerprint: {
          sourceHead: 'abc123',
        },
      },
    },
    workspace: {
      getGitStatus: async () => ({
        branch: 'velaros-sandbox/session-1/sandbox-1',
        upstream: null,
        ahead: 0,
        behind: 0,
        isClean: true,
        changedFiles: 0,
        stagedFiles: 0,
        unstagedFiles: 0,
        untrackedFiles: 0,
        entries: [],
      }),
      getRootPath: () => '/repo/.velaros-sandbox-worktrees/sandbox-1',
    },
  } as any)

  assert.equal((result as any).branch, 'velaros-sandbox/session-1/sandbox-1')
  assert.equal((result as any).executionRootBranch, 'velaros-sandbox/session-1/sandbox-1')
  assert.equal((result as any).sourceRootBranch, 'master')
  assert.equal((result as any).sourceRootHead, 'abc123')
})
