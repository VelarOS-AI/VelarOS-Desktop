import { compact, isEmpty, isPresent, Log, toNullable } from '@velaros-ai/core'
import { TimerScope } from '@velaros-ai/core/utils/TimerScope'

import type {
  DesktopProjectCheckpointDiffResult,
  DesktopProjectCheckpointPathRestoreResult,
  DesktopProjectCheckpointRestoreResult,
  DesktopProjectRunChangesCaptureResult,
  ProjectCheckpointDiffFailure,
  ProjectCheckpointPathRestore,
  ProjectCheckpointRestoreFailure,
  ProjectCheckpointSnapshot,
  ProjectRunAttributionBasis,
  ProjectRunChangeFile,
} from '@velaros/ipc'

import { GitShadowSnapshotEngine, type GitSnapshotFileChange } from './GitShadowSnapshotEngine'
import type { WorkspaceRunAttribution } from './WorkspaceRunAttribution'

interface CaptureCheckpointInput {
  /** 会话当时的全部候选根（非 git 根会被自动跳过）。 */
  roots: string[]
  sessionId: string
  checkpointId: string
  label?: LooseOptional<string>
  /** 一轮开跑前的检查点：同时为这一轮在每个根上开改动归属账本（检查点 id 就是记录 id）。 */
  openRun?: LooseOptional<boolean>
}

interface RestoreCheckpointInput {
  snapshot: ProjectCheckpointSnapshot
}

interface DiffCheckpointInput {
  before: ProjectCheckpointSnapshot
  after: ProjectCheckpointSnapshot
}

interface DeleteCheckpointInput {
  sessionId: string
  checkpointId: string
  snapshot: ProjectCheckpointSnapshot
}

interface CaptureRunChangesInput {
  sessionId: string
  checkpointId: string
  before: ProjectCheckpointSnapshot
}

interface RestorePathsInput {
  paths: readonly ProjectCheckpointPathRestore[]
}

/**
 * 工作区快照服务：线性回退的「文件层」协调器（原地多根）。
 *
 * 职责：对会话当时的**每个 `git` 根**各做一次影子快照（私有 `ref`），把多根结果聚合成一个
 * {@link ProjectCheckpointSnapshot} 返回；还原 / 删除时按快照里记录的根逐个原地操作。
 * 非 `git` 根自动跳过（退化为仅对话）。本服务无状态，检查点元数据由会话持久化层拥有。
 *
 * 「本轮改动」只认 Agent 的改动：一轮开跑前的检查点同时在每个根上开改动归属账本
 * （{@link WorkspaceRunAttribution}），收尾采集拿检查点 diff 按账本筛出 Agent 改过的文件、采完关账；
 * 回溯按路径撤回这些文件，AI 之外的改动一概不碰。没有接归属（探针、测试）时收尾采集认不出谁改的，
 * 差异里的文件一律按混改算。
 *
 * 安全：底层 `git` 引擎只写私有 `ref`、用隔离 `index`，绝不触碰用户分支/`HEAD`/`index`/`stash`（见引擎注释）。
 * 原地语义：还原直接改对应仓库的真实工作树（不建 `worktree`、不切活动根、不碰 `node_modules`）。
 */
class WorkspaceSnapshotService {
  private readonly log = Log.tag('WorkspaceSnapshotService')
  private readonly availability = new Map<string, boolean>()

  constructor(
    private readonly gitEngine: GitShadowSnapshotEngine = new GitShadowSnapshotEngine(),
    private readonly runAttribution?: WorkspaceRunAttribution
  ) {}

  /** 某根是否支持文件级快照（是否 git 工作树；结果按根目录缓存）。 */
  public async isSupported(root: string): Promise<boolean> {
    const cached = this.availability.get(root)
    if (isPresent(cached)) return cached
    const available = await this.gitEngine.isAvailable(root)
    this.availability.set(root, available)
    return available
  }

  /**
   * 对所有候选根逐个捕获影子快照，聚合成多根快照。
   *
   * 非 git 根跳过；单根捕获失败不阻断其余根（记录原因）。返回的 `roots` 为空表示无任何可快照根。
   * 开账在拍快照之前：快照之后的每一笔写入都有人记；这个根没拍成就没有改动可比，账本随即作废。
   */
  public async capture(input: CaptureCheckpointInput): Promise<ProjectCheckpointSnapshot> {
    const roots = compact(
      await Promise.all(
        input.roots.map(async (root) => {
          if (!(await this.isSupported(root))) return null
          const ledger = {
            workspaceRoot: root,
            sessionId: input.sessionId,
            recordId: input.checkpointId,
          }
          if (input.openRun) await this.runAttribution?.begin(ledger)
          try {
            const { commitId } = await this.gitEngine.capture({
              root,
              sessionId: input.sessionId,
              checkpointId: input.checkpointId,
              message: input.label,
            })
            return { root, commitId }
          } catch (error) {
            this.runAttribution?.discard({ ...ledger, recordIds: [input.checkpointId] })
            // 单根捕获失败不应阻断对话或其余根，跳过并记录原因。
            this.log.warn('workspace checkpoint capture failed for root; skipping', {
              sessionId: input.sessionId,
              checkpointId: input.checkpointId,
              root,
              error: String(error),
            })
            return null
          }
        })
      )
    )
    return { roots }
  }

  /**
   * 按多根快照原地还原各仓库工作树；单根失败不阻断其余根，返回成功还原的根数。
   * 整根还原是用户的操作：同一项目里别的会话正在记的账不把这期间变的文件算成它们 Agent 的。
   */
  public async restore(
    input: RestoreCheckpointInput
  ): Promise<DesktopProjectCheckpointRestoreResult> {
    let restoredRoots = 0
    const failedRoots: ProjectCheckpointRestoreFailure[] = []
    for (const entry of input.snapshot.roots) {
      const endUserActivity = this.runAttribution?.beginUserActivity(entry.root)
      try {
        await this.gitEngine.restore({ root: entry.root, commitId: entry.commitId })
        restoredRoots += 1
      } catch (error) {
        const errorMessage = String(error)
        failedRoots.push({
          root: entry.root,
          commitId: entry.commitId,
          error: errorMessage,
        })
        this.log.warn('workspace checkpoint restore failed for root; skipping', {
          root: entry.root,
          commitId: entry.commitId,
          error: errorMessage,
        })
      } finally {
        endUserActivity?.()
      }
    }
    return {
      restored: restoredRoots > 0,
      restoredRoots,
      failedRoots,
    }
  }

  public async diff(input: DiffCheckpointInput): Promise<DesktopProjectCheckpointDiffResult> {
    const afterByRoot = new Map(input.after.roots.map((entry) => [entry.root, entry]))
    const results = await Promise.all(
      input.before.roots.map(async (beforeEntry) => {
        const afterEntry = afterByRoot.get(beforeEntry.root)
        if (!afterEntry) return null
        try {
          const changes = await this.gitEngine.diff({
            root: beforeEntry.root,
            fromCommitId: beforeEntry.commitId,
            toTreeish: afterEntry.commitId,
          })
          return {
            changes: changes.map(({ before: _before, after: _after, ...change }) => change),
            failure: null,
          }
        } catch (error) {
          const failure: ProjectCheckpointDiffFailure = {
            root: beforeEntry.root,
            fromCommitId: beforeEntry.commitId,
            toCommitId: afterEntry.commitId,
            error: String(error),
          }
          this.log.warn('workspace checkpoint diff failed for root; skipping', failure)
          return {
            changes: [],
            failure,
          }
        }
      })
    )

    return {
      changes: results.flatMap((entry) => entry?.changes ?? []),
      failedRoots: compact(results.map((entry) => toNullable(entry?.failure))),
    }
  }

  /**
   * 一轮收尾的「本轮改动」：每个根等最后一条 Agent 命令的余量走完，拍下工作树与这一轮开跑前的检查点比，
   * 按这一轮的改动归属只留 Agent 改过的文件（两边都改过的标 `mixed`），采完关账。
   *
   * 这个根上没有账本（应用中途重启、没接归属）时认不出谁改的：差异里的文件一律按混改算——列出来、
   * 回溯不碰。单根失败不阻断其余根。
   */
  public async captureRunChanges(
    input: CaptureRunChangesInput
  ): Promise<DesktopProjectRunChangesCaptureResult> {
    const results = await Promise.all(
      input.before.roots.map((entry) =>
        this.captureRootRunChanges(input.sessionId, input.checkpointId, entry)
      )
    )
    return {
      basis: combineAttributionBases(compact(results.map((result) => toNullable(result.basis)))),
      changes: results.flatMap((result) => result.changes),
      failedRoots: compact(results.map((result) => toNullable(result.failure))),
    }
  }

  /**
   * 回溯时按路径撤回 Agent 的改动：按根分组，每个根只动给定的路径（此刻已不是 Agent 留下的样子的不动，
   * 交回 `changedSince`）。单根失败不阻断其余根，失败如实交回。撤回是用户的操作：同一项目里别的会话
   * 正在记的账把这些路径算作 AI 之外的改动。
   */
  public async restorePaths(
    input: RestorePathsInput
  ): Promise<DesktopProjectCheckpointPathRestoreResult> {
    const byRoot = new Map<string, ProjectCheckpointPathRestore[]>()
    for (const item of input.paths) {
      const items = byRoot.get(item.root)
      if (items) items.push(item)
      else byRoot.set(item.root, [item])
    }

    const result: DesktopProjectCheckpointPathRestoreResult = {
      restoredPaths: [],
      changedSince: [],
      failedRoots: [],
    }
    for (const [root, items] of byRoot) {
      try {
        const restored = await this.gitEngine.restorePaths({ root, paths: items })
        this.runAttribution?.recordUserWrites({
          workspaceRoot: root,
          paths: restored.restoredPaths,
        })
        result.restoredPaths.push(...restored.restoredPaths.map((path) => ({ root, path })))
        result.changedSince.push(...restored.changedSince.map((path) => ({ root, path })))
      } catch (error) {
        const errorMessage = String(error)
        result.failedRoots.push({ root, error: errorMessage })
        this.log.warn('workspace checkpoint path restore failed for root; skipping', {
          root,
          paths: items.length,
          error: errorMessage,
        })
      }
    }
    return result
  }

  /** 删除多根快照对应的底层影子 ref（会话/分支删除或超出保留上限时调用，逐根幂等）；这一轮还开着的归属账本一并作废。 */
  public async deleteCheckpoint(input: DeleteCheckpointInput): Promise<void> {
    this.runAttribution?.discard({ sessionId: input.sessionId, recordIds: [input.checkpointId] })
    for (const entry of input.snapshot.roots) {
      await this.gitEngine.deleteCheckpoint({
        root: entry.root,
        sessionId: input.sessionId,
        checkpointId: input.checkpointId,
      })
    }
  }

  private async captureRootRunChanges(
    sessionId: string,
    checkpointId: string,
    entry: ProjectCheckpointSnapshot['roots'][number]
  ): Promise<{
    basis: Nullable<ProjectRunAttributionBasis>
    changes: ProjectRunChangeFile[]
    failure: Nullable<ProjectCheckpointDiffFailure>
  }> {
    const ledger = { workspaceRoot: entry.root, sessionId, recordId: checkpointId }
    let basis: ProjectRunAttributionBasis = 'unknown'
    let tree = ''
    try {
      const settleMs = this.runAttribution?.settleDelayMs(ledger) ?? 0
      if (settleMs > 0)
        await TimerScope.sleep(settleMs, { label: 'WorkspaceSnapshotService.settle' })
      tree = await this.gitEngine.snapshotTree({ root: entry.root, sessionId })
      const changes = await this.gitEngine.diff({
        root: entry.root,
        fromCommitId: entry.commitId,
        toTreeish: tree,
        select: async (listed) => {
          const attribution = await this.runAttribution?.resolve(ledger, listed, { final: true })
          if (!attribution)
            return listed.map((change) => ({ ...change, attribution: 'mixed' as const }))
          basis = attribution.basis
          return listed.flatMap((change) => {
            const origin = attribution.origins.get(change.path)
            return origin ? [{ ...change, attribution: origin }] : []
          })
        },
      })
      return { basis, changes: changes.map(toRunChangeFile), failure: null }
    } catch (error) {
      const failure: ProjectCheckpointDiffFailure = {
        root: entry.root,
        fromCommitId: entry.commitId,
        toCommitId: tree,
        error: String(error),
      }
      this.log.warn('workspace run changes capture failed for root; skipping', failure)
      return { basis: null, changes: [], failure }
    } finally {
      // 收尾采集之后这一轮不会再有采集（失败了也一样）：关账。
      this.runAttribution?.finish(ledger)
    }
  }
}

/** 选过归属的改动交给 renderer：归属缺席（不该出现）按混改算，宁可不回退。 */
function toRunChangeFile(change: GitSnapshotFileChange): ProjectRunChangeFile {
  return { ...change, attribution: change.attribution ?? 'mixed' }
}

/** 多个根的认定依据取最弱的一个。 */
function combineAttributionBases(
  bases: readonly ProjectRunAttributionBasis[]
): ProjectRunAttributionBasis {
  if (isEmpty(bases) || bases.includes('unknown')) return 'unknown'
  return bases.includes('unwatched') ? 'unwatched' : 'observed'
}

export { WorkspaceSnapshotService }
