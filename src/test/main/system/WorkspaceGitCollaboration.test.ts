/**
 * @test-meta
 * title: 工作区 Git 协作门控
 * summary: 主进程 · System Git：验证分支/索引类 Git 操作会经过中心协作租约。
 * area: main
 */
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { test } from 'bun:test'

import { WorkspaceRootSource } from '@velaros/core/constants/workspaceSpaces'

import { WorkspaceGitService } from '../../../main/system/service/WorkspaceGit'
import { WorkspaceCollaborationCoordinator } from '../../../main/workspace/collaboration'

test('WorkspaceGitService blocks branch switching while another actor holds a workspace write lease', async () => {
  const rootPath = await mkdtemp(join(tmpdir(), 'velaros-git-collaboration-'))
  const collaborationCoordinator = new WorkspaceCollaborationCoordinator()
  const lease = collaborationCoordinator.tryAcquireLease({
    actorId: 'agent-edit-1',
    rootPath,
    resourceKind: 'path-write',
    operation: 'edit files',
    paths: [join(rootPath, 'src/file.ts')],
  })
  assert.equal(lease.ok, true)
  let gitStatusRead = false
  const service = new WorkspaceGitService(
    {
      getOverview: () => ({
        activeWorkspaceRoot: rootPath,
        workspaceRoots: [
          {
            path: rootPath,
            active: true,
            exists: true,
            removable: false,
            source: WorkspaceRootSource.Project,
          },
        ],
      }),
    } as any,
    {
      runWithSessionContext: (_sessionId: string, callback: () => unknown) => callback(),
    } as any,
    {
      getGitStatus: () => {
        gitStatusRead = true
        return { branch: 'main', isClean: true }
      },
      listGitBranches: () => [{ name: 'main' }, { name: 'feature' }],
    } as any,
    {
      systemConfig: { git: { sshKeyPath: '' } },
    } as any,
    collaborationCoordinator,
  )

  await assert.rejects(
    () => service.switchWorkspaceGitBranch('sess-a', 'feature'),
    /协作冲突|agent-edit-1/
  )
  assert.equal(gitStatusRead, false)

  lease.lease.release()
  await rm(rootPath, { recursive: true, force: true })
})
