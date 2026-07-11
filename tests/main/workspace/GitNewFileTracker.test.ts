import '../../setup/bunExtensions'

import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, test } from 'bun:test'

import { GitNewFileTracker } from '../../../src/main/workspace/storage/git/NewFileTracker'

describe('GitNewFileTracker', () => {
  test('skips non-repositories and stages untracked files when a repository exists', async () => {
    const root = mkdtempSync(join(tmpdir(), 'velaros-git-new-file-tracker-'))
    const tracker = new GitNewFileTracker()

    try {
      const outsideRepositoryPath = join(root, 'outside.txt')
      writeFileSync(outsideRepositoryPath, 'outside')
      const skipped = await tracker.trackNewFiles(root, [outsideRepositoryPath])
      expect(skipped.repository).toBe(false)
      expect(skipped.trackedPaths).toEqual([])

      execFileSync('git', ['init', '--quiet'], { cwd: root })
      const trackedPath = join(root, 'tracked.txt')
      writeFileSync(trackedPath, 'tracked')
      const tracked = await tracker.trackNewFiles(root, [trackedPath])

      expect(tracked.repository).toBe(true)
      expect(tracked.trackedPaths).toEqual(['tracked.txt'])
      expect(
        execFileSync('git', ['diff', '--cached', '--name-only'], { cwd: root, encoding: 'utf8' })
          .trim()
          .split('\n')
      ).toContain('tracked.txt')
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})
