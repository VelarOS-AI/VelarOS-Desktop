import { join, resolve } from 'node:path'

import { isEmpty, toNullable } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import type {
  ProjectSandbox,
  ProjectWritebackConflict,
  ProjectWritebackInput,
  ProjectWritebackResult,
} from '@velaros-ai/project'

import {
  storagePathExistsSync,
  writeStorageTextFile,
} from '../../../../main/storage/core/FileSystem'
import { KeyedSerialQueue } from '../../../../main/storage/core/SerialQueue'
import { withTempScratchDir } from '../../../../main/storage/core/TempScratch'
import { GitShadowSnapshotEngine } from '../snapshot/GitShadowSnapshotEngine'

import { ProjectSandboxGit } from './Git'
import { type ProjectSandboxService } from './Service'

class ProjectWritebackCoordinator {
  private readonly queues = new KeyedSerialQueue()

  constructor(
    private readonly sandboxService: ProjectSandboxService,
    private readonly gitEngine: GitShadowSnapshotEngine = new GitShadowSnapshotEngine(),
    private readonly git: ProjectSandboxGit = new ProjectSandboxGit()
  ) {}

  public async writeBack(input: ProjectWritebackInput): Promise<ProjectWritebackResult> {
    return this.queues.run(resolve(input.sandbox.sourceRoot), () => this.writeBackNow(input))
  }

  private async writeBackNow(input: ProjectWritebackInput): Promise<ProjectWritebackResult> {
    const sandbox = input.sandbox
    const changes = await this.sandboxService.collectChanges(sandbox)
    if (!changes.hasChanges)
      return {
        status: 'noop',
        changedPaths: [],
        conflicts: [],
      }

    const conflicts = await this.detectConflicts(sandbox, changes.changedPaths)
    if (!isEmpty(conflicts))
      return {
        status: 'conflict',
        changedPaths: changes.changedPaths,
        conflicts,
      }

    if (!input.verify)
      return {
        status: 'verification_failed',
        changedPaths: changes.changedPaths,
        conflicts: [],
        verification: {
          passed: false,
          summary: 'verification callback is required before sandbox writeback',
        },
      }

    const verification = await input.verify({
      sourceRoot: sandbox.sourceRoot,
      sandbox,
      changedPaths: changes.changedPaths,
    })
    if (!verification.passed)
      return {
        status: 'verification_failed',
        changedPaths: changes.changedPaths,
        conflicts: [],
        verification,
      }

    const rollbackCheckpointId = `${sandbox.id}-writeback-${Date.now()}`
    const rollback = await this.gitEngine.capture({
      root: sandbox.sourceRoot,
      sessionId: sandbox.sessionId,
      checkpointId: rollbackCheckpointId,
      message: `velaros writeback rollback ${sandbox.id}`,
    })

    try {
      await this.applyDiff(sandbox.sourceRoot, changes.diff)
      return {
        status: 'applied',
        changedPaths: changes.changedPaths,
        conflicts: [],
        verification,
      }
    } catch (error) {
      await this.gitEngine.restore({
        root: sandbox.sourceRoot,
        commitId: rollback.commitId,
      })
      return {
        status: 'apply_failed',
        changedPaths: changes.changedPaths,
        conflicts: [],
        errorMessage: AppError.getMessage(error),
      }
    } finally {
      await this.gitEngine.deleteCheckpoint({
        root: sandbox.sourceRoot,
        sessionId: sandbox.sessionId,
        checkpointId: rollbackCheckpointId,
      })
    }
  }

  private async detectConflicts(
    sandbox: ProjectSandbox,
    changedPaths: string[]
  ): Promise<ProjectWritebackConflict[]> {
    const conflicts: ProjectWritebackConflict[] = []

    for (const path of changedPaths) {
      const baseHash = toNullable(sandbox.baseFingerprint.pathHashes[path])
      const sourceHash = await this.hashSourcePath(sandbox.sourceRoot, path)
      if (sourceHash !== baseHash) {
        conflicts.push({
          path,
          baseHash,
          sourceHash,
          reason: 'source-changed-since-sandbox-base',
        })
      }
    }

    return conflicts
  }

  private async hashSourcePath(root: string, path: string): Promise<Nullable<string>> {
    const absolutePath = resolve(root, path)
    if (!storagePathExistsSync(absolutePath)) return null
    const out = await this.git.tryRun(root, ['hash-object', '--no-filters', '--', path])
    return out?.trim() || null
  }

  private async applyDiff(root: string, diff: string): Promise<void> {
    await withTempScratchDir('velaros-sandbox-patch-', async (dir) => {
      const patchPath = join(dir, 'changes.patch')
      await writeStorageTextFile(patchPath, diff)
      await this.git.run(root, ['apply', '--binary', '--whitespace=nowarn', patchPath])
    })
  }
}

export { ProjectWritebackCoordinator }
