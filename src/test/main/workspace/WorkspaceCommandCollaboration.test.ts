/**
 * @test-meta
 * title: 工作区命令协作门控
 * summary: 主进程 · 工作区命令：验证模型命令执行前会按协作资源阻止危险 Git 操作。
 * area: main
 */
import '@shared/extensions'

import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { test } from 'bun:test'

import { WorkspaceCollaborationCoordinator } from '../../../main/workspace/collaboration'
import { WorkspaceRootService } from '../../../main/workspace/domain/Roots'
import { WorkspacePaths } from '../../../main/workspace/Paths'
import { CommandHelper } from '../../../main/workspace/storage/commands/Helpers'
import { CommandRunner } from '../../../main/workspace/storage/commands/Runner'
import { CommandVerification } from '../../../main/workspace/storage/commands/Verification'

test('Workspace CommandRunner blocks git branch movement before spawning under an active write lease', async () => {
  const rootPath = await mkdtemp(join(tmpdir(), 'velaros-command-collaboration-'))
  const sessionId = 'sess-command-collaboration'
  const filePath = join(rootPath, 'src/file.ts')
  await mkdir(join(rootPath, 'src'), { recursive: true })
  await writeFile(filePath, 'before\n')

  const rootService = new WorkspaceRootService()
  rootService.addRoot(sessionId, rootPath)
  const collaborationCoordinator = new WorkspaceCollaborationCoordinator()
  const lease = collaborationCoordinator.tryAcquireLease({
    actorId: 'agent-edit-1',
    rootPath,
    resourceKind: 'path-write',
    operation: 'edit src/file.ts',
    paths: [filePath],
  })
  assert.equal(lease.ok, true)
  const runner = new CommandRunner(
    new CommandHelper(),
    new WorkspacePaths(rootService),
    new CommandVerification(),
    collaborationCoordinator
  )

  await assert.rejects(
    () =>
      rootService.runWithSessionContext(sessionId, () =>
        runner.runCommand('git switch feature', { timeoutMs: 1000 }, true)
      ),
    /协作冲突|agent-edit-1/
  )

  lease.lease.release()
  await rm(rootPath, { recursive: true, force: true })
})
