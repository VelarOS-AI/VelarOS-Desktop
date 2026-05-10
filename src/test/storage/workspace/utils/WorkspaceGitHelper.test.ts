import assert from 'node:assert/strict'
import { test } from 'bun:test'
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

test('WorkspaceGitHelper parses compact git log records', () => {
  const helper = new WorkspaceGitHelper()
  const commits = helper.createLogResult(
    [
      'abc123def\x1fabc123d\x1fAdd Git log panel\x1fAda\x1fada@example.com\x1f1714564800\x1fHEAD -> main, origin/main',
      'fed321abc\x1ffed321a\x1fRefine workbench tree\x1fLin\x1flin@example.com\x1f1714478400\x1f',
    ].join('\x1e')
  )

  assert.deepEqual(commits, [
    {
      sha: 'abc123def',
      shortSha: 'abc123d',
      subject: 'Add Git log panel',
      authorName: 'Ada',
      authorEmail: 'ada@example.com',
      authoredAt: 1714564800000,
      refs: ['HEAD -> main', 'origin/main'],
    },
    {
      sha: 'fed321abc',
      shortSha: 'fed321a',
      subject: 'Refine workbench tree',
      authorName: 'Lin',
      authorEmail: 'lin@example.com',
      authoredAt: 1714478400000,
      refs: [],
    },
  ])
})

test('WorkspaceGitHelper marks commit diff scope', () => {
  const helper = new WorkspaceGitHelper()
  const diff = helper.createDiffResult(
    'diff --git a/a.ts b/a.ts\n',
    false,
    undefined,
    1000,
    'commit'
  )

  assert.equal(diff.scope, 'commit')
  assert.equal(diff.truncated, false)
})
