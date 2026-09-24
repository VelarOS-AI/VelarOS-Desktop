import { mkdir } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { join, resolve } from 'node:path'

import { isEmpty, isObject, Log, toNullable, truncate } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { execa } from 'execa'

import type {
  ProjectCheckpointFileDiff,
  ProjectCheckpointPathRestore,
  ProjectCheckpointTreeEntry,
} from '@velaros/ipc'

import { storagePathService } from '../../../../main/platform/bootstrap/assembly/SharedResources'
import { shellEnvironment } from '../../../../main/platform/bootstrap/assembly/SharedResources'
import { withProjectTemporaryDirectory } from '../storage/temporaryDirectory'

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

/** 一个文件的改动，连同它在两边快照里的样子（不存在为 null）：按路径撤回时靠它认「还是不是 Agent 留下的样子」。 */
interface GitSnapshotFileChange extends ProjectCheckpointFileDiff {
  before: Nullable<ProjectCheckpointTreeEntry>
  after: Nullable<ProjectCheckpointTreeEntry>
}

interface GitSnapshotDiffInput {
  root: string
  fromCommitId: string
  /** 比到哪里：另一个检查点提交，或 {@link GitShadowSnapshotEngine.snapshotTree} 拍下的工作树。 */
  toTreeish: string
  /** 先筛出要留的文件（改动归属），补丁只给留下的取——别人的大改动不白跑 git。 */
  select?: (changes: GitSnapshotFileChange[]) => Promise<GitSnapshotFileChange[]>
}

interface GitSnapshotPathRestoreInput {
  root: string
  /** 相对这个根的路径（`root` 字段不读）。 */
  paths: readonly Omit<ProjectCheckpointPathRestore, 'root'>[]
}

interface GitSnapshotPathRestoreResult {
  /** 写回、重建或删掉了的路径。 */
  restoredPaths: string[]
  /** 此刻已经不是期望的样子（回退前被改过），没有动它的路径。 */
  changedSince: string[]
}

/** 低层 git 执行器签名（可注入，便于测试与按平台解析 PATH）。 */
type GitRunner = (
  root: string,
  args: string[],
  extraEnv?: Record<string, string>,
  options?: { input?: string }
) => Promise<string>

/**
 * 生产默认 git 执行器：通过登录 shell 环境解析 PATH（macOS GUI 进程 PATH 极简），
 * 失败时把 stderr/stdout 翻成结构化 AppError。
 */
const defaultGitRunner: GitRunner = async (root, args, extraEnv, options) => {
  const shellEnv = await shellEnvironment.getEnvironment()
  try {
    const { stdout } = await execa('git', args, {
      cwd: root,
      env: { ...shellEnv, ...extraEnv },
      maxBuffer: 64 * 1024 * 1024,
      input: options?.input,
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

/**
 * 检查点 diff 的公共参数：不走外部 diff / textconv、不认改名；`--relative` 让从子目录跑的 diff 只看这个根
 * 之内的文件，路径也相对这个根（项目可能只是某个大仓的子目录）——与改动归属、按路径撤回同一口径。
 */
const CheckpointDiffArgs = [
  '-c',
  'core.quotepath=false',
  'diff',
  '--no-color',
  '--no-ext-diff',
  '--no-textconv',
  '--no-renames',
  '--relative',
]
/** git 对象 id（sha1 40 位 / sha256 64 位）。 */
const ObjectIdPattern = /^[0-9a-f]{40,64}$/u
/** git 文件模式（普通文件、可执行、符号链接、子模块）。 */
const FileModePattern = /^[0-7]{6}$/u

function parseDiffStatus(code: string): ProjectCheckpointFileDiff['status'] {
  if (code.startsWith('A')) return 'added'
  if (code.startsWith('D')) return 'deleted'
  return 'modified'
}

function parseNonNegativeInteger(value: string): number {
  const parsed = Number.parseInt(value, 10)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0
}

function readTreeEntry(mode: string, oid: string): Nullable<ProjectCheckpointTreeEntry> {
  if (!FileModePattern.test(mode) || /^0+$/u.test(mode) || !ObjectIdPattern.test(oid)) return null
  return { mode, oid }
}

function isSameTreeEntry(
  left: Nullable<ProjectCheckpointTreeEntry>,
  right: Nullable<ProjectCheckpointTreeEntry>
): boolean {
  if (!left || !right) return left === right
  return left.mode === right.mode && left.oid === right.oid
}

/** 相对根的路径：拒绝越出根与空段，分隔符统一成 `/`。 */
function readRelativePath(value: string): string {
  const path = value.replaceAll('\\', '/')
  if (
    !path ||
    path.includes('\0') ||
    path.startsWith('/') ||
    path.split('/').some((segment) => segment === '..' || segment === '')
  )
    throw new AppError('VALIDATION', `Invalid checkpoint path: ${truncate(value, 200)}`)
  return path
}

/**
 * `-z --raw --no-abbrev` 输出：每项是 `:旧模式 新模式 旧对象 新对象 状态` 加 NUL 分隔的路径（原样，不转义）；
 * 全零的模式表示那一边没有这个文件。
 */
function parseRawDiff(
  rawText: string
): Map<string, Pick<GitSnapshotFileChange, 'status' | 'before' | 'after'>> {
  const entries = new Map<string, Pick<GitSnapshotFileChange, 'status' | 'before' | 'after'>>()
  const fields = rawText.split('\0')
  for (let index = 0; index + 1 < fields.length; index += 2) {
    const meta = fields[index]
    const path = fields[index + 1]
    if (!meta?.startsWith(':') || !path) continue
    const [oldMode = '', newMode = '', oldOid = '', newOid = '', code = ''] = meta
      .slice(1)
      .split(' ')
    entries.set(path, {
      status: parseDiffStatus(code),
      before: readTreeEntry(oldMode, oldOid),
      after: readTreeEntry(newMode, newOid),
    })
  }
  return entries
}

/** `-z --numstat` 输出：`增加\t删除\t路径` 以 NUL 分隔；二进制文件的增删是 `-`。 */
function parseNumstatDiff(
  numstatText: string,
  rawByPath: ReadonlyMap<string, Pick<GitSnapshotFileChange, 'status' | 'before' | 'after'>>,
  root: string
): GitSnapshotFileChange[] {
  const changes: GitSnapshotFileChange[] = []
  for (const record of numstatText.split('\0')) {
    // 路径本身可以含制表符，所以只切前两刀。
    const firstTab = record.indexOf('\t')
    const secondTab = firstTab < 0 ? -1 : record.indexOf('\t', firstTab + 1)
    if (secondTab < 0) continue
    const path = record.slice(secondTab + 1)
    if (!path) continue
    const adds = record.slice(0, firstTab)
    const dels = record.slice(firstTab + 1, secondTab)
    const binary = adds === '-' && dels === '-'
    const raw = rawByPath.get(path)
    changes.push({
      root,
      path,
      patch: '',
      additions: binary ? 0 : parseNonNegativeInteger(adds),
      deletions: binary ? 0 : parseNonNegativeInteger(dels),
      status: raw?.status ?? 'modified',
      binary,
      before: toNullable(raw?.before),
      after: toNullable(raw?.after),
    })
  }
  return changes
}

/** `ls-files -s -z`：`模式 对象 暂存号\t路径`，NUL 分隔；从子目录跑时路径相对这个子目录。 */
function parseIndexEntries(text: string): Map<string, ProjectCheckpointTreeEntry> {
  const entries = new Map<string, ProjectCheckpointTreeEntry>()
  for (const record of text.split('\0')) {
    const tab = record.indexOf('\t')
    if (tab < 0) continue
    const [mode = '', oid = ''] = record.slice(0, tab).split(' ')
    const entry = readTreeEntry(mode, oid)
    if (entry) entries.set(record.slice(tab + 1), entry)
  }
  return entries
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
 *   按路径撤回（{@link GitShadowSnapshotEngine.restorePaths}）用同一套两路合并，只是 target 只换掉要撤回的那几个路径。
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

  /**
   * 两个快照之间的逐文件改动，带着每个文件在两边的样子；`select` 先筛出要留的文件，补丁只给留下的取。
   * 路径相对这个根（见 {@link CheckpointDiffArgs}）。
   */
  public async diff(input: GitSnapshotDiffInput): Promise<GitSnapshotFileChange[]> {
    if (!ObjectIdPattern.test(input.fromCommitId) || !ObjectIdPattern.test(input.toTreeish))
      throw new AppError('VALIDATION', 'Invalid checkpoint commit.')
    const range = [input.fromCommitId, input.toTreeish]
    const [rawText, numstatText] = await Promise.all([
      this.runGit(input.root, [...CheckpointDiffArgs, '-z', '--raw', '--no-abbrev', ...range]),
      this.runGit(input.root, [...CheckpointDiffArgs, '-z', '--numstat', ...range]),
    ])
    const listed = parseNumstatDiff(numstatText, parseRawDiff(rawText), input.root)
    const selected = input.select ? await input.select(listed) : listed

    const changes: GitSnapshotFileChange[] = []
    for (const change of selected) {
      const patch = change.binary
        ? ''
        : await this.runGit(input.root, [
            ...CheckpointDiffArgs,
            ...range,
            '--',
            `:(literal)${change.path}`,
          ])
      changes.push({ ...change, patch: patch.trimEnd() })
    }
    return changes
  }

  /**
   * 把当前工作树写成 tree 对象（收尾采集那一刻的工作区），用这个会话的持久影子 index——不建提交、
   * 不挂 ref，比完就不再需要。
   */
  public async snapshotTree(input: { root: string; sessionId: string }): Promise<string> {
    const env = { GIT_INDEX_FILE: await this.getPersistentCaptureIndexFile(input) }
    await this.runGit(input.root, ['add', '-A'], env)
    const tree = (await this.runGit(input.root, ['write-tree'], env)).trim()
    if (!ObjectIdPattern.test(tree))
      throw new AppError('PLATFORM', 'git write-tree returned no tree.')
    return tree
  }

  /**
   * 按路径撤回：只把给定的这些路径写回目标内容（目标为 null 就删掉），工作树里别的文件一概不碰。
   *
   * 每一项带着「此刻应当是的样子」（Agent 最后留下的样子）：工作树里它已经不是这个样子——撤回之前被
   * AI 之外改过——就不动它，放进 `changedSince` 交回。临时 index 里先把当前工作树写成 cur-tree，另一份
   * 临时 index 在它上面只换掉要撤回的路径得到 target-tree，再 `read-tree -m -u cur target`：只有这些
   * 路径被写回、重建或删掉（删空的目录一并删掉），用户的 index、HEAD 与其余文件原样。
   */
  public async restorePaths(
    input: GitSnapshotPathRestoreInput
  ): Promise<GitSnapshotPathRestoreResult> {
    const items = input.paths.map((item) => {
      for (const entry of [item.expected, item.target])
        if (entry && (!FileModePattern.test(entry.mode) || !ObjectIdPattern.test(entry.oid)))
          throw new AppError('VALIDATION', 'Invalid checkpoint tree entry.')
      return { ...item, path: readRelativePath(item.path) }
    })
    return withProjectTemporaryDirectory('velaros-snap-', async (scratch) => {
      const current = { GIT_INDEX_FILE: join(scratch, 'index') }
      await this.runGit(input.root, ['add', '-A'], current)
      const currentTree = (await this.runGit(input.root, ['write-tree'], current)).trim()
      // 从子目录跑的 ls-files 只列这个根之内的文件，路径相对这个根——与撤回清单同一口径。
      const entries = parseIndexEntries(
        await this.runGit(input.root, ['ls-files', '-s', '-z'], current)
      )
      const changedSince: string[] = []
      const updates: typeof items = []
      for (const item of items) {
        const now = toNullable(entries.get(item.path))
        if (!isSameTreeEntry(now, item.expected)) changedSince.push(item.path)
        else if (!isSameTreeEntry(now, item.target)) updates.push(item)
      }
      if (isEmpty(updates)) return { restoredPaths: [], changedSince }

      // index-info 里的路径相对仓库顶层：项目可能只是大仓的一个子目录。
      const prefix = (await this.runGit(input.root, ['rev-parse', '--show-prefix'])).trim()
      const target = { GIT_INDEX_FILE: join(scratch, 'target') }
      await this.runGit(input.root, ['read-tree', currentTree], target)
      const removed = `0 ${'0'.repeat(currentTree.length)}`
      const info = updates
        .map(
          ({ path, target: entry }) =>
            `${entry ? `${entry.mode} ${entry.oid}` : removed}\t${prefix}${path}\0`
        )
        .join('')
      await this.runGit(input.root, ['update-index', '-z', '--index-info'], target, { input: info })
      const targetTree = (await this.runGit(input.root, ['write-tree'], target)).trim()
      await this.runGit(input.root, ['read-tree', '-m', '-u', currentTree, targetTree], current)
      this.log.debug('restored agent paths from workspace checkpoints', {
        root: input.root,
        restored: updates.length,
        changedSince: changedSince.length,
      })
      return { restoredPaths: updates.map(({ path }) => path), changedSince }
    })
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
    return withProjectTemporaryDirectory('velaros-snap-', (dir) => fn(join(dir, 'index')))
  }

  private async getPersistentCaptureIndexFile(
    input: Pick<GitSnapshotCaptureInput, 'root' | 'sessionId'>
  ): Promise<string> {
    const digest = createHash('sha1').update(resolve(input.root)).digest('hex').slice(0, 12)
    const dir = join(
      storagePathService.getSessionArchiveDir(input.sessionId),
      ShadowIndexDirectoryName,
      `repo-${digest}`
    )
    await mkdir(dir, { recursive: true })
    return join(dir, 'index')
  }
}

export { GitShadowSnapshotEngine, isSameTreeEntry }
export type { GitSnapshotFileChange }
