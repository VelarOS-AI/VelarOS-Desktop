import assert from 'node:assert/strict'
import test from 'node:test'
import { WorkspaceGitHelper } from '../../../../main/storage/workspace/utils/WorkspaceGitHelper'

test('WorkspaceGitHelper parses numstat line totals', () => {
  const helper = new WorkspaceGitHelper()
  const stats = helper.createLineStatsResult(
    ['12\t3\tsrc/main.ts', '4\t0\tREADME.md', '-\t-\tassets/logo.png'].join('\n')
  )

  assert.deepEqual(stats, {
    additions: 16,
    deletions: 3,
    changedFiles: 3,
    binaryFiles: 1,
  })
})

test('WorkspaceGitHelper creates concise commit messages from staged status', () => {
  const helper = new WorkspaceGitHelper()
  const message = helper.createCommitMessage({
    branch: 'main',
    upstream: 'origin/main',
    ahead: 0,
    behind: 0,
    isClean: false,
    changedFiles: 2,
    stagedFiles: 2,
    unstagedFiles: 0,
    untrackedFiles: 0,
    entries: [
      { indexStatus: 'M', workTreeStatus: ' ', path: 'src/App.tsx' },
      { indexStatus: 'A', workTreeStatus: ' ', path: 'src/styles/TopBar.module.css' },
    ],
  })

  assert.equal(message, 'Update src changes')
})

test('WorkspaceGitHelper parses local branch list', () => {
  const helper = new WorkspaceGitHelper()
  const branches = helper.createBranchListResult(
    ['main\t*\torigin/main', 'feature/git-switch\t\torigin/feature/git-switch'].join('\n')
  )

  assert.deepEqual(branches, [
    {
      name: 'main',
      current: true,
      upstream: 'origin/main',
    },
    {
      name: 'feature/git-switch',
      current: false,
      upstream: 'origin/feature/git-switch',
    },
  ])
})
