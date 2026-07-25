import { createHash } from 'node:crypto'
import { join, resolve } from 'node:path'

import { isEmpty, isObject, Log,truncate } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import type { WorkspaceCheckpointFileDiff } from '@velaros-ai/core/types'
import { execa } from 'execa'

import { ensureStorageDirectory } from '../../storage/core/FileSystem'
import { storagePathService } from '../../storage/core/PathService'
import { shellEnvService } from '../../storage/core/ShellEnv'
import { withTempScratchDir } from '../../storage/core/TempScratch'

/**
 * 私有 ref 命名空间：会话级检查点的工作区快照只写进这里，绝不触碰用户的分支、HEAD、index、stash。
 * 每个检查点单独成一个 ref（指向一个 root commit），便于按 id 还原与按会话清理。
 */
const ShadowRefNamespace = 'refs/velaros/checkpoints'
const ShadowIndexDirectoryName = 'workspace-snapshot-indexes'
const ShadowCommitIdentityEnv = {
  GIT_AUTHOR_NAME: 'VelarOS',
  GIT_AUTHOR_EMAIL: 'velaros@local',
  GIT_COMMITTER_NAME: 'VelarOS',
  GIT_COMMITTER_EMAIL: 'velaros@local',
}

function shadowRef(sessionId: string, checkpointId: string): string {
  return `${ShadowRefNamespace}/${sanitizeRefSegment(sessionId)}/${sanitizeRefSegment(checkpointId)}`
}

/** git ref 段不允许空格、`~^:?*[\\` 等字符；这里做一次保守清洗，避免拼出非法 ref。 */
function sanitizeRefSegment(value: string): string {
  const cleaned = value.replaceAll(/[^A-Za-z0-9._-]/g, '-').replace(/^[.-]+/, '')
  return isEmpty(cleaned) ? 'x' : cleaned
}

interface GitSnapshotCaptureInput {
  root: string
  sessionId: string
  checkpointId: string
  message?: LooseOptional<string>
}

interface GitSnapshotRestoreInput {
  root: string
  commitId: string
}

interface GitSnapshotDiffInput {
  root: string
  fromCommitId: string
  toCommitId: string
}

/** 低层 git 执行器签名（可注入，便于测试与按平台解析 PATH）。 */
type GitRunner = (root: string, args: string[], extraEnv?: Record<string, string>) => Promise<string>

/**
 * 生产默认 git 执行器：通过登录 shell 环境解析 PATH（macOS GUI 进程 PATH 极简），
 * 失败时把 stderr/stdout 翻成结构化 AppError。
 */
const defaultGitRunner: GitRunner = async (root, args, extraEnv) => {
  const shellEnv = await shellEnvService.getShellEnv()
  try {
    const { stdout } = await execa('git', args, {
      cwd: root,
      env: { ...shellEnv, ...extraEnv },
      maxBuffer: 64 * 1024 * 1024,
    })
    return stdout
  } catch (error) {
    const record = isObject(error) ? (error as { stderr?: unknown; stdout?: unknown }) : {}
    const detail = String(record.stderr ?? record.stdout ?? '').trim()
    throw new AppError(
      'PLATFORM',
      detail ? `git ${args[0]} 执行失败：${truncate(detail, 260)}` : `git ${args[0]} 执行失败`,
      error
    )
  }
}

function parseDiffStatus(code: string): WorkspaceCheckpointFileDiff['status'] {
  if (code.startsWith('A')) return 'added'
  if (code.startsWith('D')) return 'deleted'
  return 'modified'
}

function parseNonNegativeInteger(value: string): number {
  const parsed = Number.parseInt(value, 10)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0
}

/**
 * 基于 git「影子快照」的工作区线性回退引擎。
 *
 * 设计要点（安全隔离）：
 * - 捕获时用每个 `(session, root)` 独立的持久 `GIT_INDEX_FILE` 增量暂存整棵工作树（`git add -A`，遵守 .gitignore），写出 tree 与 commit
 *   对象，再把 commit 挂到私有 ref `refs/velaros/checkpoints/<session>/<id>` 上；**全程不动用户的
 *   真实 index、HEAD、分支与 stash**。
 * - 还原时同样用临时 index：先把当前工作树写成 cur-tree，再 `read-tree -m -u cur target` 把工作树
 *   切到目标快照——会精确地写回修改/删除、并移除「检查点之后新增」的文件，且不改用户 index/HEAD。
 * - 忽略文件（node_modules 等）不进快照、也不会被还原动到。
 */
class GitShadowSnapshotEngine {
  private readonly log = Log.tag('GitShadowSnapshotEngine')

  constructor(private readonly runGit: GitRunner = defaultGitRunner) {}

  /** 判断某个根目录是否处于 git 工作树内（决定是否启用影子快照引擎）。 */
  public async isAvailable(root: string): Promise<boolean> {
    try {
      const out = await this.runGit(root, ['rev-parse', '--is-inside-work-tree'])
      return out.trim() === 'true'
    } catch (error) {
      this.log.debug('git shadow snapshot unavailable', { root, error: String(error) })
      return false
    }
  }

  /**
   * 把当前整棵工作树捕获为一个检查点提交，返回提交 id。
   *
   * 用持久影子 index 暂存，绝不污染用户的真实 index/HEAD。
   */
  public async capture(input: GitSnapshotCaptureInput): Promise<{ commitId: string }> {
    const indexFile = await this.getPersistentCaptureIndexFile(input)
    const env = { GIT_INDEX_FILE: indexFile }
    await this.runGit(input.root, ['add', '-A'], env)
    const tree = (await this.runGit(input.root, ['write-tree'], env)).trim()
    if (isEmpty(tree)) {
      throw new AppError('PLATFORM', 'git write-tree 未返回 tree 对象')
    }
    const message = input.message?.trim() || `velaros-checkpoint ${input.checkpointId}`
    const commitId = (
      await this.runGit(input.root, ['commit-tree', tree, '-m', message], {
        ...env,
        ...ShadowCommitIdentityEnv,
      })
    ).trim()
    if (isEmpty(commitId)) {
      throw new AppError('PLATFORM', 'git commit-tree 未返回提交对象')
    }
    // 单独成 ref，保证对象可达不被 GC；不挂到任何用户分支上。
    await this.runGit(input.root, [
      'update-ref',
      shadowRef(input.sessionId, input.checkpointId),
      commitId,
    ])
    this.log.debug('captured workspace checkpoint', {
      sessionId: input.sessionId,
      checkpointId: input.checkpointId,
      commitId,
    })
    return { commitId }
  }

  /**
   * 把工作树还原到目标检查点提交的状态。
   *
   * 会移除「该检查点之后新增」的文件、写回被修改/删除的文件；忽略文件不受影响。
   * 不触碰用户 index/HEAD（仅工作树）。
   */
  public async restore(input: GitSnapshotRestoreInput): Promise<void> {
    await this.withTempIndex(async (indexFile) => {
      const env = { GIT_INDEX_FILE: indexFile }
      // 先把当前工作树写成 cur-tree，并让临时 index 与之一致，作为两路合并的「源」。
      await this.runGit(input.root, ['add', '-A'], env)
      const curTree = (await this.runGit(input.root, ['write-tree'], env)).trim()
      // read-tree -m -u cur target：把工作树从 cur 切到 target（写回差异、删除多余文件）。
      await this.runGit(
        input.root,
        ['read-tree', '-m', '-u', curTree, `${input.commitId}^{tree}`],
        env
      )
      this.log.debug('restored workspace checkpoint', {
        root: input.root,
        commitId: input.commitId,
      })
    })
  }

  public async diff(input: GitSnapshotDiffInput): Promise<WorkspaceCheckpointFileDiff[]> {
    const baseArgs = [
      '-c',
      'core.quotepath=false',
      'diff',
      '--no-ext-diff',
      '--no-renames',
      input.fromCommitId,
      input.toCommitId,
      '--',
    ]
    const statusText = await this.runGit(input.root, [
      ...baseArgs.slice(0, 4),
      '--name-status',
      ...baseArgs.slice(4),
      '.',
    ])
    const statusByPath = new Map<string, WorkspaceCheckpointFileDiff['status']>()
    for (const line of statusText.split('\n')) {
      const trimmed = line.trim()
      if (isEmpty(trimmed)) continue
      const [code, filePath] = trimmed.split('\t')
      if (!code || !filePath) continue
      statusByPath.set(filePath, parseDiffStatus(code))
    }

    const numstatText = await this.runGit(input.root, [
      ...baseArgs.slice(0, 4),
      '--numstat',
      ...baseArgs.slice(4),
      '.',
    ])
    const rows = numstatText
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
      .flatMap((line) => {
        const [adds, dels, filePath] = line.split('\t')
        if (!filePath) return []
        const binary = adds === '-' && dels === '-'
        return [{
          additions: binary ? 0 : parseNonNegativeInteger(adds ?? '0'),
          binary,
          deletions: binary ? 0 : parseNonNegativeInteger(dels ?? '0'),
          path: filePath,
          status: statusByPath.get(filePath) ?? 'modified',
        }]
      })

    const changes: WorkspaceCheckpointFileDiff[] = []
    for (const row of rows) {
      const patch = row.binary
        ? ''
        : await this.runGit(input.root, [
            ...baseArgs,
            row.path,
          ])
      changes.push({
        root: input.root,
        path: row.path,
        patch: row.binary ? '' : patch.trimEnd(),
        additions: row.additions,
        deletions: row.deletions,
        status: row.status,
        binary: row.binary,
      })
    }
    return changes
  }

  /** 删除某会话的全部影子 ref（会话删除或检查点超出保留上限时调用）。 */
  public async deleteCheckpoint(input: {
    root: string
    sessionId: string
    checkpointId: string
  }): Promise<void> {
    try {
      await this.runGit(input.root, [
        'update-ref',
        '-d',
        shadowRef(input.sessionId, input.checkpointId),
      ])
    } catch (error) {
      // ref 已不存在等情况按幂等处理。
      this.log.debug('delete shadow ref skipped', {
        sessionId: input.sessionId,
        checkpointId: input.checkpointId,
        error: String(error),
      })
    }
  }

  private async withTempIndex<T>(fn: (indexFile: string) => Promise<T>): Promise<T> {
    return withTempScratchDir('velaros-snap-', (dir) => fn(join(dir, 'index')))
  }

  private async getPersistentCaptureIndexFile(input: GitSnapshotCaptureInput): Promise<string> {
    const digest = createHash('sha1').update(resolve(input.root)).digest('hex').slice(0, 12)
    const dir = join(
      storagePathService.getSessionArchiveDir(input.sessionId),
      ShadowIndexDirectoryName,
      `repo-${digest}`
    )
    await ensureStorageDirectory(dir)
    return join(dir, 'index')
  }
}

export { defaultGitRunner, GitShadowSnapshotEngine, ShadowRefNamespace }
export type { GitRunner, GitSnapshotCaptureInput, GitSnapshotDiffInput, GitSnapshotRestoreInput }
