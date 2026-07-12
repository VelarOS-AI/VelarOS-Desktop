import '../../setup/bunExtensions'

import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, test } from 'bun:test'

import type { WorkspacePaths } from '../../../src/main/workspace/Paths'
import { GitParser } from '../../../src/main/workspace/storage/git/Parser'
import { GitStore } from '../../../src/main/workspace/storage/git/Store'

function runGit(cwd: string, args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()
}

describe('Git branch menu backend', () => {
  test('parses local and remote refs while excluding symbolic remote HEAD', () => {
    const parser = new GitParser()
    const branches = parser.createBranchListResult(
      [
        'main\trefs/heads/main\t*\torigin/main\t1710000000\t',
        'origin\trefs/remotes/origin/HEAD\t \t\t1710000000\trefs/remotes/origin/main',
        'origin/main\trefs/remotes/origin/main\t \t\t1710000000\t',
      ].join('\n')
    )

    expect(branches).toEqual([
      {
        name: 'main',
        current: true,
        upstream: 'origin/main',
        kind: 'local',
        lastCommitAt: 1_710_000_000_000,
      },
      {
        name: 'origin/main',
        current: false,
        upstream: null,
        kind: 'remote',
        lastCommitAt: 1_710_000_000_000,
      },
    ])
  })

  test('checks out a remote ref as a local tracking branch', async () => {
    const root = mkdtempSync(join(tmpdir(), 'velaros-git-branches-'))
    const repository = join(root, 'repository')
    const remote = join(root, 'remote.git')

    try {
      runGit(root, ['init', '--bare', '--quiet', remote])
      runGit(root, ['init', '--quiet', '--initial-branch=main', repository])
      runGit(repository, ['config', 'user.name', 'VelarOS Test'])
      runGit(repository, ['config', 'user.email', 'test@velaros.local'])
      writeFileSync(join(repository, 'README.md'), 'VelarOS')
      runGit(repository, ['add', 'README.md'])
      runGit(repository, ['commit', '--quiet', '-m', 'initial'])
      runGit(repository, ['remote', 'add', 'origin', remote])
      runGit(repository, ['push', '--quiet', '--set-upstream', 'origin', 'main'])
      runGit(repository, ['branch', 'feature/remote-menu'])
      runGit(repository, ['push', '--quiet', 'origin', 'feature/remote-menu'])
      runGit(repository, ['branch', '--delete', '--force', 'feature/remote-menu'])

      const workspacePaths = {
        getRootPath: () => repository,
      } as WorkspacePaths
      const store = new GitStore(new GitParser(), workspacePaths)
      const branches = await store.listBranches()

      expect(branches.some((entry) => entry.name === 'origin/feature/remote-menu')).toBe(true)
      expect((await store.fetchRemotes()).action).toBe('fetch')

      await store.switchBranch('feature/remote-menu', {
        create: true,
        startPoint: 'origin/feature/remote-menu',
      })

      expect(runGit(repository, ['branch', '--show-current'])).toBe('feature/remote-menu')
      expect(runGit(repository, ['rev-parse', '--abbrev-ref', '@{upstream}'])).toBe(
        'origin/feature/remote-menu'
      )
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})
