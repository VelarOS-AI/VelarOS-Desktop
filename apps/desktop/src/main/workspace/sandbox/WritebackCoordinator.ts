import { join, resolve } from 'node:path'

import { isEmpty, toNullable } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'

import { storagePathExistsSync, writeStorageTextFile } from '../../storage/core/FileSystem'
import { withTempScratchDir } from '../../storage/core/TempScratch'
import { GitShadowSnapshotEngine } from '../snapshot/GitShadowSnapshotEngine'

import { WorkspaceSandboxGit } from './Git'
import { type WorkspaceSandboxService } from './Service'
import type {
  WorkspaceSandbox,
  WorkspaceWritebackConflict,
  WorkspaceWritebackInput,
  WorkspaceWritebackResult,
} from './Types'

class WorkspaceWritebackCoordinator {
  private readonly queues = new Map<string, Promise<void>>()

  constructor(
    private readonly sandboxService: WorkspaceSandboxService,
    private readonly gitEngine: GitShadowSnapshotEngine = new GitShadowSnapshotEngine(),
    private readonly git: WorkspaceSandboxGit = new WorkspaceSandboxGit()
  ) {}

  public async writeBack(input: WorkspaceWritebackInput): Promise<WorkspaceWritebackResult> {
    return this.runSerialized(input.sandbox.sourceRoot, () => this.writeBackNow(input))
  }

  private async writeBackNow(input: WorkspaceWritebackInput): Promise<WorkspaceWritebackResult> {
    const sandbox = input.sandbox
    const changes = await this.sandboxService.collectChanges(sandbox)
    if (!changes.hasChanges) return {
        status: 'noop',
        changedPaths: [],
        conflicts: [],
      }

    const conflicts = await this.detectConflicts(sandbox, changes.changedPaths)
    if (!isEmpty(conflicts)) return {
        status: 'conflict',
        changedPaths: changes.changedPaths,
        conflicts,
      }

    if (!input.verify) return {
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
    if (!verification.passed) return {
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
    sandbox: WorkspaceSandbox,
    changedPaths: string[]
  ): Promise<WorkspaceWritebackConflict[]> {
    const conflicts: WorkspaceWritebackConflict[] = []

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

  private async runSerialized<T>(root: string, fn: () => Promise<T>): Promise<T> {
    const key = resolve(root)
    const previous = this.queues.get(key) ?? Promise.resolve()
    let release!: () => void
    const current = new Promise<void>((resolvePromise) => {
      release = resolvePromise
    })
    const queued = previous.catch(() => undefined /* arch-guard:silent-catch-ok 串行写队列链：前序 rejection 由其自身 awaiter 上报，此处吞掉仅为保持队列续跑 */).then(() => current)
    this.queues.set(key, queued)

    await previous.catch(() => undefined /* arch-guard:silent-catch-ok 等待前序任务落定即可，其 rejection 已由自身 awaiter 上报 */)
    try {
      return await fn()
    } finally {
      release()
      if (this.queues.get(key) === queued) {
        this.queues.delete(key)
      }
    }
  }
}

export { WorkspaceWritebackCoordinator }
