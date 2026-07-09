import { describe, expect, test } from 'bun:test'

import { AppError } from '@velaros/core/error'
import type { WorkspaceGitLineStats } from '@velaros/core/types'

import { GitLineStats } from '../../main/workspace/storage/git/LineStats'

function emptyLineStats(): WorkspaceGitLineStats {
  return {
    additions: 0,
    deletions: 0,
    changedFiles: 0,
    binaryFiles: 0,
  }
}

describe('GitLineStats non-repository handling', () => {
  test('does not fall through to cached diff when rev-parse reports a non-repository', async () => {
    const commands: string[][] = []
    const runner = {
      runGit: async (args: string[]) => {
        commands.push(args)

        if (args[0] === 'rev-parse') {
          throw new AppError('VALIDATION', '当前工作区不是 Git 仓库')
        }

        if (args[0] === 'diff' && args.includes('--cached')) {
          throw new AppError('PLATFORM', 'git diff --cached should not run outside a repository')
        }

        return ''
      },
    }

    const service = new GitLineStats(
      runner as any,
      {
        createLineStatsResult: () => emptyLineStats(),
      } as any,
      {
        resolveWithinRoot: (path: string) => path,
      } as any
    )

    let failure: Nullable<AppError> = null
    try {
      await service.getLineStats()
    } catch (error) {
      failure = AppError.from(error)
    }

    expect(failure?.code).toBe('VALIDATION')
    expect(commands.some((args) => args[0] === 'diff' && args.includes('--cached'))).toBe(false)
  })
})
