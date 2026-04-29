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
