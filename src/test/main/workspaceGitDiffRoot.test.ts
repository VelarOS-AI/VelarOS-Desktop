import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

import { describe, expect, test } from 'bun:test'

import { WorkspaceRootSource } from '@velaros/core/constants/workspaceSpaces'

import { WorkspaceGitService } from '../../main/system/service/WorkspaceGit'

describe('WorkspaceGitService diff root selection', () => {
  test('runs diff at the explicit request root when workbench supplies a rootPath', async () => {
    const requestedRootPath = await mkdtemp(join(tmpdir(), 'velaros-git-diff-root-'))
    let runWithSessionContextCalls = 0
    let rootOverridePath: Nullable<string> = null

    try {
      const service = new WorkspaceGitService(
        {
          getOverview: () => ({
            activeWorkspaceRoot: '/repo-a',
            workspaceRoots: [
              {
                path: '/repo-a',
                active: true,
                exists: true,
                removable: false,
                source: WorkspaceRootSource.Project,
              },
            ],
          }),
        } as any,
        {
          runWithSessionContext: async (_sessionId: string, action: () => Promise<unknown>) => {
            runWithSessionContextCalls += 1
            return action()
          },
          runWithRootOverride: async (
            _sessionId: string,
            rootPath: string,
            action: () => Promise<unknown>
          ) => {
            rootOverridePath = rootPath
            return action()
          },
        } as any,
        {
          getGitDiff: async (options: { path?: string; staged?: boolean }) => ({
            scope: options.staged ? 'staged' : 'working',
            path: options.path,
            diff: 'diff --git a/src/app.ts b/src/app.ts',
            truncated: false,
          }),
        } as any,
        {} as any
      )

      const result = await service.getWorkspaceGitDiff({
        sessionId: 'workbench:project-b',
        rootPath: requestedRootPath,
        path: 'src/app.ts',
        staged: true,
      } as any)

      expect(rootOverridePath).toBe(requestedRootPath)
      expect(runWithSessionContextCalls).toBe(0)
      expect(result.rootPath).toBe(requestedRootPath)
    } finally {
      await rm(requestedRootPath, { recursive: true, force: true })
    }
  })
})
