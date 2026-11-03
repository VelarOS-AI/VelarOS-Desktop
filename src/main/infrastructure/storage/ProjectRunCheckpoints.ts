import { createHash, randomUUID } from 'node:crypto'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

import { Log, truncate } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'
import { createKeyedSerialQueue } from '@velaros-ai/velaros/core/utils/KeyedSerialQueue'

import {
  ConversationRunChangesLimits,
  type ConversationRunFileChange,
  isReviewableRunFileChange,
} from '../../../shared/conversation/ConversationRunChanges'
import {
  attachRunChangePatches,
  GitObjectIdPattern,
  parseRunChangeListing,
  RunChangeDiffArgs,
  type RunChangeListing,
  RunCheckpointCommitIdentity,
  runCheckpointRef,
  runCheckpointRefPrefix,
  selectRunChangePatchPaths,
} from '../../domain/rules/ProjectRunChangesRules'
import type { CliCommandResult, CliRunner } from '../../domain/types/CliTypes'

/** 一次运行开跑前拍下的工作区检查点。 */
interface CheckpointWorkspace {
  root: string
  /** 普通目录使用会话私有仓库，不在用户项目中创建 .git。 */
  gitDirectory?: string
}

export interface ProjectRunCheckpoint extends CheckpointWorkspace {
  sessionId: string
  /** 项目根（真实路径）：git 在这里跑，改动的路径相对它。 */
  root: string
  /** 挂着检查点提交的私有 ref；收尾放掉。 */
  ref: string
  commitId: string
}

/** 收尾时比出来的改动：列出的文件，和超出清单上限没列出的个数。 */
export interface ProjectRunDiff {
  files: ConversationRunFileChange[]
  omittedFiles: number
}

export interface ProjectRunCheckpointsApi {
  /** 拍下项目根的样子；普通目录在会话存档区建立私有仓库，拍不成抛错。 */
  capture(sessionId: string, root: string): Promise<Nullable<ProjectRunCheckpoint>>
  /** 此刻的工作树相对检查点的逐文件改动，带有界的补丁；`signal` 中止时停下正在跑的 git。 */
  diff(checkpoint: ProjectRunCheckpoint, signal?: AbortSignal): Promise<ProjectRunDiff>
  /** 删掉检查点的 ref；删不掉只记日志。 */
  release(checkpoint: ProjectRunCheckpoint): Promise<void>
}

interface ProjectRunCheckpointsOptions {
  run: CliRunner
  /** 这个会话的私有存储目录（会话存档区）：影子 index 放在它下面，随会话一起删。 */
  sessionDirectory(sessionId: string): string
}

interface GitCommandOptions {
  env?: Readonly<Record<string, string>>
  signal?: AbortSignal
  timeoutMs?: number
  maxOutputChars?: number
}

const log = Log.tag('ProjectRunCheckpoints')

/** 影子 index 在会话存档区里的目录名。 */
const IndexDirectoryName = 'run-change-indexes'
/** 暂存整棵工作树的时限：大仓库头一次要把每个文件都算一遍哈希。 */
const StageTimeoutMs = 120_000
const CommandTimeoutMs = 30_000
/** 清单输出的上限；本机执行器超出时只留末尾，清单被截就不用了。 */
const ListingOutputChars = 4_000_000
/** 逐文件取补丁时同时跑的 git 进程数。 */
const PatchReadConcurrency = 4

/**
 * 本轮改动的工作区检查点：git「影子快照」，只拍不还原。
 *
 * - 拍：用每个 (会话, 项目根) 一份的持久影子 index（`GIT_INDEX_FILE`）增量暂存项目根之内的工作树（`git add -A`，
 *   遵守 .gitignore），写出 tree 与无父提交，挂到私有 ref 上。持久 index 只是 stat 缓存，让第二次起只重算改过的文件；
 *   同一份 index 上的操作排队执行。全程不动用户的 index、HEAD、分支与 stash，忽略的文件（node_modules 等）
 *   不进快照。
 * - 比：收尾时用同一份 index 把工作树写成 tree（不建提交），拿检查点提交比；`--relative` 只看项目根之内。
 * - 放：比完删掉 ref，对象留给 git 自己回收。拍新检查点时顺手清掉这个会话以前留下的 ref（应用中途退出时没来得及删的）。
 * - 影子 index 读不动（被杀掉的 git 留下的锁、引用了已被 gc 收走的对象）就删掉换一份新的重来一次；超时与中止不重来。
 */
export class ProjectRunCheckpoints implements ProjectRunCheckpointsApi {
  private readonly indexQueue = createKeyedSerialQueue()
  /** 这个进程里还没放掉的检查点 ref：清理旧 ref 时不动它们。 */
  private readonly liveRefs = new Set<string>()

  public constructor(private readonly options: ProjectRunCheckpointsOptions) {}

  public async capture(sessionId: string, root: string): Promise<Nullable<ProjectRunCheckpoint>> {
    const workspace = await this.resolveWorkspace(sessionId, root)
    const tree = await this.snapshotTree(sessionId, workspace)
    // 用户开了 commit.gpgSign 也不签：签名要弹口令框，检查点提交也不该带用户的签名。
    const commitId = (
      await this.git(
        workspace,
        ['commit-tree', '--no-gpg-sign', tree, '-m', 'velaros run checkpoint'],
        {
          env: RunCheckpointCommitIdentity,
        }
      )
    ).stdout.trim()
    if (!GitObjectIdPattern.test(commitId))
      throw new AppError('PLATFORM', 'git commit-tree returned no commit.')
    const ref = runCheckpointRef(sessionId, randomUUID())
    // 单独成 ref，这一轮收尾前对象一定可达；不挂到任何用户分支上。
    await this.git(workspace, ['update-ref', ref, commitId])
    this.liveRefs.add(ref)
    await this.removeStaleRefs(sessionId, workspace)
    return { sessionId, ...workspace, ref, commitId }
  }

  public async diff(
    checkpoint: ProjectRunCheckpoint,
    signal?: AbortSignal
  ): Promise<ProjectRunDiff> {
    const tree = await this.snapshotTree(checkpoint.sessionId, checkpoint, signal)
    const range = [checkpoint.commitId, tree]
    const listing = { signal, maxOutputChars: ListingOutputChars }
    const [raw, numstat] = await Promise.all([
      this.git(checkpoint, [...RunChangeDiffArgs, '-z', '--raw', '--no-abbrev', ...range], listing),
      this.git(checkpoint, [...RunChangeDiffArgs, '-z', '--numstat', ...range], listing),
    ])
    if (raw.truncated || numstat.truncated)
      throw new AppError('LIMIT', 'Too many changed files to list.')
    const files = parseRunChangeListing(raw.stdout, numstat.stdout).filter(
      isReviewableRunFileChange
    )
    const listed = files.slice(0, ConversationRunChangesLimits.files)
    const patches = await this.readPatches(checkpoint, range, listed, signal)
    return {
      files: attachRunChangePatches(listed, patches),
      omittedFiles: files.length - listed.length,
    }
  }

  public async release(checkpoint: ProjectRunCheckpoint): Promise<void> {
    this.liveRefs.delete(checkpoint.ref)
    await this.deleteRef(checkpoint, checkpoint.ref)
  }

  private async resolveWorkspace(sessionId: string, root: string): Promise<CheckpointWorkspace> {
    if (await this.isInsideWorkTree(root)) return { root }
    const digest = createHash('sha1').update(root).digest('hex').slice(0, 16)
    const gitDirectory = join(
      this.options.sessionDirectory(sessionId),
      'run-change-repositories',
      digest
    )
    const workspace = { root, gitDirectory }
    await this.git({ root }, ['init', '--bare', '--quiet', '--template=', gitDirectory])
    // 普通新项目常没有 .gitignore；依赖、缓存和 Git 元数据不参与代码变更快照。
    await mkdir(join(gitDirectory, 'info'), { recursive: true })
    await writeFile(join(gitDirectory, 'info', 'exclude'), '.git/\nnode_modules/\n.velaros/\n')
    return workspace
  }

  private async isInsideWorkTree(root: string): Promise<boolean> {
    const result = await this.options.run({
      executable: 'git',
      args: ['rev-parse', '--is-inside-work-tree'],
      cwd: root,
      env: { GIT_TERMINAL_PROMPT: '0' },
      timeoutMs: CommandTimeoutMs,
    })
    return result.exitCode === 0 && result.stdout.trim() === 'true'
  }

  /** 用这个会话在这个项目根上的影子 index 把项目根之内的工作树写成 tree；index 读不动就换一份新的重来一次。 */
  private snapshotTree(
    sessionId: string,
    workspace: CheckpointWorkspace,
    signal?: AbortSignal
  ): Promise<string> {
    const indexFile = this.indexFile(sessionId, workspace.root)
    return this.indexQueue.run(indexFile, async () => {
      await mkdir(dirname(indexFile), { recursive: true })
      try {
        return await this.writeTree(workspace, indexFile, signal)
      } catch (error) {
        if (signal?.aborted || AppError.from(error).code !== 'PLATFORM') throw error
        log.warn('影子 index 不可用，换一份新的重拍', {
          root: workspace.root,
          error: AppError.getMessage(error),
        })
        await Promise.all([
          rm(indexFile, { force: true }),
          rm(`${indexFile}.lock`, { force: true }),
        ])
        return this.writeTree(workspace, indexFile, signal)
      }
    })
  }

  private async writeTree(
    workspace: CheckpointWorkspace,
    indexFile: string,
    signal?: AbortSignal
  ): Promise<string> {
    const env = { GIT_INDEX_FILE: indexFile }
    // 只暂存项目根之内：比对本来就只看它（`--relative`），项目在更大的仓库里（整个家目录是一个仓库）时也不去算
    // 外面每个文件的哈希、往那个仓库里写对象。
    await this.git(workspace, ['add', '-A', '--', '.'], { env, signal, timeoutMs: StageTimeoutMs })
    const tree = (await this.git(workspace, ['write-tree'], { env, signal })).stdout.trim()
    if (!GitObjectIdPattern.test(tree))
      throw new AppError('PLATFORM', 'git write-tree returned no tree.')
    return tree
  }

  /** 按清单顺序逐文件取补丁，攒够总预算就不再取；单个文件取不到只让它退成只有计数。 */
  private async readPatches(
    workspace: CheckpointWorkspace,
    range: readonly string[],
    files: readonly RunChangeListing[],
    signal?: AbortSignal
  ): Promise<Map<string, string>> {
    const paths = selectRunChangePatchPaths(files)
    const patches = new Map<string, string>()
    let totalChars = 0
    for (let start = 0; start < paths.length; start += PatchReadConcurrency) {
      if (totalChars >= ConversationRunChangesLimits.patchCharsTotal) break
      const batch = paths.slice(start, start + PatchReadConcurrency)
      const results = await Promise.all(
        batch.map((path) => this.readPatch(workspace, range, path, signal))
      )
      batch.forEach((path, index) => {
        const patch = results[index]
        if (!patch) return
        patches.set(path, patch)
        totalChars += patch.length
      })
    }
    return patches
  }

  private async readPatch(
    workspace: CheckpointWorkspace,
    range: readonly string[],
    path: string,
    signal?: AbortSignal
  ): Promise<Nullable<string>> {
    try {
      const result = await this.git(
        workspace,
        [...RunChangeDiffArgs, ...range, '--', `:(literal)${path}`],
        { signal, maxOutputChars: ConversationRunChangesLimits.patchCharsPerFile + 1 }
      )
      return result.truncated ? null : result.stdout
    } catch (error) {
      if (signal?.aborted) throw error
      log.warn('取不到这个文件的补丁，只给计数', { path, error: AppError.getMessage(error) })
      return null
    }
  }

  /** 清掉这个会话以前留下、这个进程里已经没人用的检查点 ref。 */
  private async removeStaleRefs(sessionId: string, workspace: CheckpointWorkspace): Promise<void> {
    try {
      const listed = await this.git(workspace, [
        'for-each-ref',
        '--format=%(refname)',
        runCheckpointRefPrefix(sessionId),
      ])
      const stale = listed.stdout
        .split('\n')
        .map((ref) => ref.trim())
        .filter((ref) => ref && !this.liveRefs.has(ref))
      for (const ref of stale) await this.deleteRef(workspace, ref)
    } catch (error) {
      log.warn('列不出这个会话留下的检查点 ref，下次再清', {
        sessionId,
        error: AppError.getMessage(error),
      })
    }
  }

  private async deleteRef(workspace: CheckpointWorkspace, ref: string): Promise<void> {
    try {
      await this.git(workspace, ['update-ref', '-d', ref])
    } catch (error) {
      log.warn('删不掉检查点 ref', { ref, error: AppError.getMessage(error) })
    }
  }

  /** 影子 index：会话存档区里按项目根分一份。 */
  private indexFile(sessionId: string, root: string): string {
    const digest = createHash('sha1').update(root).digest('hex').slice(0, 16)
    return join(this.options.sessionDirectory(sessionId), IndexDirectoryName, `${digest}.index`)
  }

  /** 跑一条 git；超时、被中止或退出码不为零都抛错，带上 git 自己说的原因。 */
  private async git(
    workspace: CheckpointWorkspace,
    args: readonly string[],
    options: GitCommandOptions = {}
  ): Promise<CliCommandResult> {
    const result = await this.options.run({
      executable: 'git',
      // 用户仓库里的钩子（post-index-change、reference-transaction 等）不为影子 index 与私有 ref 跑。
      args: ['-c', 'core.hooksPath=/dev/null', ...args],
      cwd: workspace.root,
      // 不允许任何交互式凭据提示把进程挂住。
      env: {
        GIT_TERMINAL_PROMPT: '0',
        ...(workspace.gitDirectory
          ? { GIT_DIR: workspace.gitDirectory, GIT_WORK_TREE: workspace.root }
          : {}),
        ...options.env,
      },
      timeoutMs: options.timeoutMs ?? CommandTimeoutMs,
      maxOutputChars: options.maxOutputChars,
      signal: options.signal,
    })
    if (result.exitCode === 0 && !result.timedOut && !result.aborted) return result
    const command = args.find((arg, index) => !arg.startsWith('-') && args[index - 1] !== '-c')
    const reason =
      result.stderr.trim() ||
      (result.timedOut ? 'timed out' : result.aborted ? 'aborted' : `exit code ${result.exitCode}`)
    throw new AppError(
      result.timedOut ? 'TIMEOUT' : result.aborted ? 'CANCELLED' : 'PLATFORM',
      `git ${command ?? ''} failed: ${truncate(reason, 260)}`
    )
  }
}
