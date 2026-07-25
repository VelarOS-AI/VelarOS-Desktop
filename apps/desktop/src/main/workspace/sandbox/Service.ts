import { randomUUID } from 'node:crypto'
import { join, resolve } from 'node:path'

import { isEmpty,toNullable } from '@velaros-ai/core'

import { storageRealpathSync } from '../../storage/core/FileSystem'
import { storagePathService } from '../../storage/core/PathService'
import { withTempScratchDir } from '../../storage/core/TempScratch'
import { RuntimeWorkspaceStore } from '../RuntimeWorkspaceStore'
import { GitShadowSnapshotEngine } from '../snapshot/GitShadowSnapshotEngine'

import { splitGitZeroOutput, WorkspaceSandboxGit } from './Git'
import type {
  WorkspaceSandbox,
  WorkspaceSandboxBaseFingerprint,
  WorkspaceSandboxChanges,
  WorkspaceSandboxCreateInput,
} from './Types'

class WorkspaceSandboxService {
  private readonly store = new RuntimeWorkspaceStore({
    displayName: 'workspace sandbox',
    branchPrefix: 'velaros-sandbox',
    worktreeDirSuffix: '.velaros-sandbox-worktrees',
    resolveContainerDir: (sourceRoot) =>
      storagePathService.getSandboxWorktreesBaseDir(sourceRoot),
  })

  constructor(
    private readonly gitEngine: GitShadowSnapshotEngine = new GitShadowSnapshotEngine(),
    private readonly git: WorkspaceSandboxGit = new WorkspaceSandboxGit()
  ) {}

  public async createSandbox(input: WorkspaceSandboxCreateInput): Promise<WorkspaceSandbox> {
    const sourceRoot = storageRealpathSync(resolve(input.sourceRoot))
    const id = `sandbox-${randomUUID()}`
    const createdAt = Date.now()
    const checkpoint = await this.gitEngine.capture({
      root: sourceRoot,
      sessionId: input.sessionId,
      checkpointId: id,
      message: `velaros sandbox base ${id}`,
    })
    const sandboxRoot = await this.store.ensureWorktree(
      sourceRoot,
      input.sessionId,
      id,
      checkpoint.commitId
    )
    const sourceBranch = await this.getSourceBranch(sourceRoot)
    const baseFingerprint = await this.captureBaseFingerprint({
      sourceRoot,
      baseCommit: checkpoint.commitId,
      capturedAt: createdAt,
    })

    return {
      id,
      branchKey: id,
      root: sandboxRoot,
      sourceRoot,
      sourceBranch,
      sessionId: input.sessionId,
      ownerExecutionId: input.ownerExecutionId,
      ownerAgentId: toNullable(input.ownerAgentId),
      ownerTaskId: toNullable(input.ownerTaskId),
      parentSandboxId: toNullable(input.parentSandboxId),
      baseCommit: checkpoint.commitId,
      baseFingerprint,
      createdAt,
    }
  }

  public async collectChanges(sandbox: WorkspaceSandbox): Promise<WorkspaceSandboxChanges> {
    return withTempScratchDir('velaros-sandbox-index-', async (dir) => {
      const env = { GIT_INDEX_FILE: join(dir, 'index') }
      await this.git.run(sandbox.root, ['read-tree', 'HEAD'], env)
      await this.git.run(sandbox.root, ['add', '-A'], env)
      const changedPaths = splitGitZeroOutput(
        await this.git.run(
          sandbox.root,
          ['diff', '--cached', '--name-only', '-z', 'HEAD', '--'],
          env
        )
      ).sort()
      const diff = !isEmpty(changedPaths)
        ? await this.git.run(
          sandbox.root,
          ['diff', '--cached', '--binary', 'HEAD', '--'],
          env
        )
        : ''

      return {
        sandboxId: sandbox.id,
        sandboxRoot: sandbox.root,
        sourceRoot: sandbox.sourceRoot,
        baseCommit: sandbox.baseCommit,
        changedPaths,
        diff,
        hasChanges: !isEmpty(changedPaths),
      }
    })
  }

  public async cleanupSandbox(sandbox: WorkspaceSandbox): Promise<void> {
    await this.store.removeWorktree(
      sandbox.sourceRoot,
      sandbox.sessionId,
      sandbox.branchKey,
      true
    )
    await this.gitEngine.deleteCheckpoint({
      root: sandbox.sourceRoot,
      sessionId: sandbox.sessionId,
      checkpointId: sandbox.id,
    })
  }

  private async captureBaseFingerprint(input: {
    sourceRoot: string
    baseCommit: string
    capturedAt: number
  }): Promise<WorkspaceSandboxBaseFingerprint> {
    const sourceHead = (await this.git.tryRun(input.sourceRoot, ['rev-parse', 'HEAD']))?.trim() || null
    const pathHashes = await this.listCommitPathHashes(input.sourceRoot, input.baseCommit)

    return {
      sourceRoot: input.sourceRoot,
      sourceHead,
      baseCommit: input.baseCommit,
      pathHashes,
      capturedAt: input.capturedAt,
    }
  }

  private async getSourceBranch(sourceRoot: string): Promise<Nullable<string>> {
    const branch =
      (await this.git.tryRun(sourceRoot, ['rev-parse', '--abbrev-ref', 'HEAD']))?.trim() ||
      (await this.git.tryRun(sourceRoot, ['symbolic-ref', '--short', 'HEAD']))?.trim()
    return branch && branch !== 'HEAD' ? branch : null
  }

  private async listCommitPathHashes(root: string, commitId: string): Promise<Record<string, string>> {
    const output = await this.git.run(root, ['ls-tree', '-r', '-z', commitId])
    const pathHashes: Record<string, string> = {}

    for (const record of output.split('\0')) {
      if (!record.trim()) continue
      const tabIndex = record.indexOf('\t')
      if (tabIndex < 0) continue
      const metadata = record.slice(0, tabIndex)
      const path = record.slice(tabIndex + 1)
      const [, type, objectId] = metadata.split(' ')
      if (type !== 'blob' || !objectId || !path) continue
      pathHashes[path] = objectId
    }

    return pathHashes
  }
}

export { WorkspaceSandboxService }
