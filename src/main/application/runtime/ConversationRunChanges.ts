import { isAbsolute, normalize, relative, sep } from 'node:path'

import { formatPatch, parsePatch } from 'diff'

import type { ActTracePage, ActTraceQuery, RuntimeSessionBinding } from '@velaros-ai/velaros'
import {
  isArray,
  isFalse,
  isFiniteNumber,
  isNull,
  isPlainObject,
  isPresent,
  isString,
  isTrue,
  Log,
} from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'

import {
  ConversationRunChangesLimits as Limits,
  type ConversationRunChangesProjection,
  type ConversationRunFileChange,
  type ProjectRunChanges,
} from '../../../shared/conversation/ConversationRunChanges'

/** 只读完整追踪；调用方必须持有当前根会话的句柄。 */
type TraceReader = (query: ActTraceQuery) => Promise<ActTracePage>
type Invocation = ActTracePage['turns'][number]['invocations'][number]
type BoundRoot = { root: string; rootPath: string }
interface Commit {
  key: string
  transactionKey: string
  root: string
  paths: string[]
  diff: string
  patchOmitted: boolean
  oldRevisions: Record<string, unknown>
  newRevisions: Record<string, unknown>
  fileStats: Record<string, { additions: number; deletions: number }>
}

/** 跟踪本轮主任务和子任务的项目提交回执。 */
export interface ConversationRunChangesTrack {
  ready(
    signal: AbortSignal,
    read: TraceReader,
    context?: { dataDir: string; binding: RuntimeSessionBinding },
    checkpoints?: ReadonlyMap<string, number>
  ): Promise<void>
  dispose?(): Promise<void>
  capture(signal?: AbortSignal, scope?: { turnIds?: readonly string[] }): Promise<void>
  finish(
    runId: Nullable<string>,
    collect: boolean,
    signal?: AbortSignal
  ): Promise<Nullable<ConversationRunChangesProjection>>
}
export interface ConversationRunChangesApi {
  begin(sessionId: string, root: string, rootPath: string): ConversationRunChangesTrack
  beginMany(sessionId: string, roots: readonly BoundRoot[]): ConversationRunChangesTrack
}
const log = Log.tag('ConversationRunChanges')

/** 对本轮开始时绑定的项目收集提交回执与补丁。 */
export function createConversationRunChanges(): ConversationRunChangesApi {
  return {
    begin: (sessionId, root, rootPath) => new RunChanges(sessionId, [{ root, rootPath }]),
    beginMany: (sessionId, roots) => new RunChanges(sessionId, roots),
  }
}

class RunChanges implements ConversationRunChangesTrack {
  private read?: TraceReader
  private readonly previousInvocations = new Set<string>()
  private readonly previousTransactions = new Set<string>()
  private readonly cursors = new Map<string, TraceCursor>()
  private commits: Commit[] = []
  private enabled = false
  private error: Nullable<string> = null
  private readonly roots: Map<string, string>

  public constructor(
    private readonly sessionId: string,
    roots: readonly BoundRoot[]
  ) {
    this.roots = new Map(roots.map(({ root, rootPath }) => [rootKey(root), rootPath]))
  }

  /** 回执给出事务真实根，不一定就是注册目录。只向上匹配路径段，保留注册别名与子路径大小写。 */
  private bindingFor(directory: string): Nullable<{ root: string; prefix: string }> {
    if (!isAbsolute(directory) || directory.includes('\0')) return null
    const exact = this.roots.get(rootKey(directory))
    if (exact) return { root: exact, prefix: '' }
    let match: Nullable<{ root: string; prefix: string }> = null
    for (const [parent, root] of this.roots) {
      const suffix = relative(parent, directory)
      if (isAbsolute(suffix) || suffix === '..' || suffix.startsWith(`..${sep}`)) continue
      const prefix = suffix ? `${suffix.split(sep).join('/')}/` : ''
      if (!match || prefix.length < match.prefix.length) match = { root, prefix }
    }
    return match
  }

  public async ready(
    signal: AbortSignal,
    read: TraceReader,
    _context?: { dataDir: string; binding: RuntimeSessionBinding },
    checkpoints?: ReadonlyMap<string, number>
  ): Promise<void> {
    if (!this.roots.size || signal.aborted) return
    this.read = read
    if (checkpoints) {
      for (const [id, sequence] of checkpoints)
        this.cursors.set(id, { after: sequence, activityAfter: sequence })
      this.enabled = true
      return
    }
    try {
      const records = await readInvocations(read, this.sessionId, this.cursors, true)
      signal.throwIfAborted()
      for (const { sessionId, invocation } of records) {
        const commit = readCommit(sessionId, invocation)
        if (commit && this.bindingFor(commit.root))
          this.previousTransactions.add(commit.transactionKey)
        else this.previousInvocations.add(`${sessionId}:${invocation.id}`)
      }
      this.enabled = true
    } catch (error) {
      log.caught('历史项目提交读取失败，本轮不采集', error)
      this.error = 'Project commit baseline is unavailable.'
    }
  }

  public async capture(
    signal?: AbortSignal,
    scope?: { turnIds?: readonly string[] }
  ): Promise<void> {
    if (!this.enabled || !this.read) return
    try {
      const records = await readInvocations(
        this.read,
        this.sessionId,
        this.cursors,
        false,
        signal,
        scope?.turnIds
      )
      const commits = new Map(this.commits.map((commit) => [commit.key, commit]))
      for (const { sessionId, invocation } of records) {
        const commit = readCommit(sessionId, invocation)
        if (commit && !this.previousInvocations.has(commit.key) && this.bindingFor(commit.root))
          commits.set(commit.key, commit)
      }
      this.commits = [...commits.values()]
    } catch (error) {
      signal?.throwIfAborted()
      log.caught('项目提交回执读取失败', error)
      this.commits = []
      this.error = 'Project commit receipts are unavailable.'
    }
  }

  public async finish(
    runId: Nullable<string>,
    collect: boolean
  ): Promise<Nullable<ConversationRunChangesProjection>> {
    if (!runId || !collect) return null
    const groups = new Map<string, ProjectRunChanges>(
      [...this.roots.values()].map((root) => [
        root,
        { root, files: [], omittedFiles: 0, error: this.error },
      ])
    )
    const files = new Map<string, ConversationRunFileChange>()
    const seen = new Set(this.previousTransactions)
    const omittedFiles = new Set<string>()
    const patchedFiles = new Set<string>()
    let patchChars = 0
    for (const commit of this.commits) {
      // 重试可能有新调用号，同一事务在本轮和历史记录中只计一次。
      if (seen.has(commit.transactionKey)) continue
      seen.add(commit.transactionKey)
      const { root, prefix } = this.bindingFor(commit.root)!
      const patches = splitPatches(commit.patchOmitted ? '' : commit.diff, prefix)
      // 统计与版本键沿用回执原路径，卡片身份和打开路径相对于绑定根。
      for (const local of commit.paths) {
        const path = prefix + local
        if (!safePath(local) || !safePath(path)) continue
        const key = `${root}\0${path}`
        let file = files.get(key)
        const isFirstChange = !file
        if (!file) {
          if (files.size >= Limits.files) {
            omittedFiles.add(key)
            continue
          }
          file = {
            root,
            path,
            status: 'modified',
            additions: 0,
            deletions: 0,
            binary: false,
            patches: [],
            patchOmitted: false,
            statsOmitted: false,
          }
          files.set(key, file)
        }
        // 状态只表述独立操作；多次操作不伪装为首尾净状态。
        if (isFirstChange && local in commit.newRevisions) {
          const added = !(local in commit.oldRevisions)
          const deleted = commit.newRevisions[local] === 'deleted'
          file.status = deleted ? 'deleted' : added ? 'added' : 'modified'
        } else file.status = 'modified'
        if (commit.patchOmitted) file.patchOmitted = true
        const stats = commit.fileStats[local]
        if (stats) {
          file.additions += stats.additions
          file.deletions += stats.deletions
        } else if (!patches.has(local)) file.statsOmitted = true
        const filePatches = patches.get(local) ?? []
        if (!stats)
          for (const patch of filePatches) {
            file.additions += patch.additions
            file.deletions += patch.deletions
          }
        let filePatchChars = file.patches.reduce((total, patch) => total + patch.length, 0)
        if (file.additions + file.deletions > Limits.patchLinesPerFile) {
          patchChars -= filePatchChars
          file.patches = []
          patchedFiles.delete(key)
          file.patchOmitted = true
          continue
        }
        for (const patch of filePatches) {
          if (
            filePatchChars + patch.text.length > Limits.patchCharsPerFile ||
            patchChars + patch.text.length > Limits.patchCharsTotal ||
            (!patchedFiles.has(key) && patchedFiles.size >= Limits.patchFiles)
          ) {
            file.patchOmitted = true
            continue
          }
          file.patches.push(patch.text)
          patchedFiles.add(key)
          filePatchChars += patch.text.length
          patchChars += patch.text.length
        }
      }
    }
    for (const file of files.values()) groups.get(file.root)!.files.push(file)
    for (const key of omittedFiles) groups.get(key.split('\0')[0]!)!.omittedFiles++
    const projects = [...groups.values()].filter(
      ({ files, omittedFiles, error }) => files.length || omittedFiles || error
    )
    return projects.length ? { runId, capturedAt: Date.now(), projects } : null
  }
}

/** 基线尾记录重读一次以接住迟到回执；模型请求与活动各自保持游标。 */
interface TraceCursor {
  after?: number
  activityAfter?: number
}

/** 两套游标独立推进；同一调用在回合与活动中重复出现时只留一份。 */
async function readInvocations(
  read: TraceReader,
  rootSessionId: string,
  cursors: Map<string, TraceCursor>,
  baseline = false,
  signal?: AbortSignal,
  turnIds?: readonly string[]
): Promise<Array<{ sessionId: string; invocation: Invocation }>> {
  const sessions = new Set([rootSessionId])
  const records = new Map<string, { sessionId: string; invocation: Invocation }>()
  const childSessions = new Set<string>()
  const executionIds = new Set<string>()
  for (const sessionId of sessions) {
    const cursor = cursors.get(sessionId)
    let after = cursor?.after
    let activityAfter = cursor?.activityAfter
    let lastTurn = 0
    let lastActivity = 0
    let pendingActivity = Number.POSITIVE_INFINITY
    let turnsDone = false
    let activityDone = false
    do {
      signal?.throwIfAborted()
      const page = await read({
        sessionId,
        after: turnsDone ? Number.MAX_SAFE_INTEGER : after,
        activityAfter: activityDone ? Number.MAX_SAFE_INTEGER : activityAfter,
        limit: 32,
        activityLimit: 32,
        fullContent: true,
      })
      if (page.rootSessionId !== rootSessionId || page.sessionId !== sessionId)
        throw new AppError('PERMISSION', 'Trace session ownership does not match')
      for (const turn of page.turns) lastTurn = Math.max(lastTurn, turn.request.sequence)
      for (const entry of page.sessionActivity.entries) {
        lastActivity = Math.max(lastActivity, entry.startedSequence)
        if (!entry.resultRef) pendingActivity = Math.min(pendingActivity, entry.startedSequence)
      }
      const selectedTurns =
        turnIds && sessionId === rootSessionId
          ? page.turns.filter((turn) => turnIds.includes(turn.turnId))
          : page.turns
      for (const turn of selectedTurns) {
        for (const execution of turn.executions ?? []) executionIds.add(execution.executionId)
        for (const agent of turn.agents ?? []) {
          childSessions.add(agent.sessionId)
          if (turnIds) sessions.add(agent.sessionId)
        }
      }
      for (const branch of page.branches)
        if (
          branch.rootSessionId === rootSessionId &&
          (!turnIds || childSessions.has(branch.sessionId))
        )
          sessions.add(branch.sessionId)
      const invocations = [
        ...(!turnsDone ? selectedTurns.flatMap((turn) => turn.invocations) : []),
        ...(!activityDone
          ? page.sessionActivity.entries
              .filter(
                (entry) =>
                  !turnIds || sessionId !== rootSessionId || executionIds.has(entry.executionId)
              )
              .flatMap((entry) => entry.invocations)
          : []),
      ]
      for (const invocation of invocations)
        records.set(`${sessionId}:${invocation.id}`, { sessionId, invocation })
      if (!turnsDone) {
        const next = page.nextAfter
        if (isNull(next)) turnsDone = true
        else if (isPresent(after) && next <= after)
          throw new AppError('PROTOCOL', 'Trace turn cursor did not advance')
        else after = next
      }
      if (!activityDone) {
        const next = page.sessionActivity.nextAfter
        if (isNull(next)) activityDone = true
        else if (isPresent(activityAfter) && next <= activityAfter)
          throw new AppError('PROTOCOL', 'Trace activity cursor did not advance')
        else activityAfter = next
      }
    } while (!turnsDone || !activityDone)
    if (baseline)
      cursors.set(sessionId, {
        after: lastTurn ? lastTurn - 1 : undefined,
        activityAfter: lastActivity ? Math.min(lastActivity, pendingActivity) - 1 : undefined,
      })
  }
  return [...records.values()]
}

/** 优先用完整领域回执；正文被裁剪时只读 Runtime 从同一诊断提取的独立提交事实。 */
function readCommit(sessionId: string, invocation: Invocation): Nullable<Commit> {
  if (invocation.truncated || !invocation.body) {
    const { projectChange, moduleId, operation, effect } = invocation.summary
    if (
      !projectChange ||
      moduleId !== 'velaros:project' ||
      effect !== 'committed' ||
      operation !== 'commit' ||
      projectChange.lifecycle !== 'applied'
    )
      return null
    return {
      key: `${sessionId}:${invocation.id}`,
      transactionKey: JSON.stringify([
        sessionId,
        rootKey(projectChange.root),
        projectChange.transactionId,
      ]),
      root: projectChange.root,
      paths: [...projectChange.changedFiles],
      diff: projectChange.diff,
      patchOmitted: projectChange.patchOmitted,
      oldRevisions: {},
      newRevisions: {},
      fileStats: readFileStats(projectChange.fileStats),
    }
  }
  try {
    const record: unknown = JSON.parse(invocation.body)
    if (!isPlainObject(record) || !isPlainObject(record.prepared) || !isPlainObject(record.receipt))
      return null
    const { prepared, receipt } = record
    if (
      prepared.sessionId !== sessionId ||
      prepared.id !== invocation.id ||
      prepared.executionId !== invocation.executionId ||
      !isPlainObject(prepared.binding) ||
      prepared.binding.moduleId !== 'velaros:project' ||
      prepared.operation !== 'commit' ||
      receipt.effect !== 'committed'
    )
      return null
    const diagnostic = receipt.diagnostic
    if (
      !isPlainObject(diagnostic) ||
      diagnostic.code !== 'PROJECT_TRANSACTION_COMMITTED' ||
      diagnostic.truncated ||
      !isString(diagnostic.message)
    )
      return null
    const fact: unknown = JSON.parse(diagnostic.message)
    if (
      !isPlainObject(fact) ||
      !isString(fact.root) ||
      !isString(fact.transactionId) ||
      fact.lifecycle !== 'applied' ||
      !isArray(fact.changedFiles) ||
      !fact.changedFiles.every(isString)
    )
      return null
    const value = isPlainObject(receipt.value) ? receipt.value : {}
    if (isFalse(value.changed)) return null
    // 领域诊断有独立的字符上限。完整成功回执仍在时，用它恢复被该上限省掉的路径。
    const completePaths = value.changedFiles
    const paths =
      isArray(completePaths) &&
      completePaths.every(isString) &&
      completePaths.length === fact.changedFiles.length + Number(fact.omittedFiles) &&
      fact.changedFiles.every((path, index) => path === completePaths[index])
        ? completePaths
        : fact.changedFiles
    return {
      key: `${sessionId}:${invocation.id}`,
      transactionKey: JSON.stringify([sessionId, rootKey(fact.root), fact.transactionId]),
      root: fact.root,
      paths,
      diff: isString(value.diff) ? value.diff : '',
      patchOmitted: isTrue(value.diffTruncated) || !value.diff,
      oldRevisions: isPlainObject(value.oldRevisions) ? value.oldRevisions : {},
      newRevisions: isPlainObject(value.newRevisions) ? value.newRevisions : {},
      fileStats: readFileStats(fact.fileStats),
    }
  } catch (error) {
    log.caught('忽略无效的受控事务回执', error)
    return null
  }
}

function rootKey(root: string): string {
  const value = normalize(root)
  return process.platform === 'win32' ? value.toLowerCase() : value
}

/** 行数独立于补丁正文保存；无完整统计的历史回执继续使用实际补丁。 */
function readFileStats(value: unknown): Commit['fileStats'] {
  if (!isPlainObject(value)) return {}
  return Object.fromEntries(
    Object.entries(value).flatMap(([path, stats]) => {
      if (
        !isPlainObject(stats) ||
        !isFiniteNumber(stats.additions) ||
        !Number.isSafeInteger(stats.additions) ||
        stats.additions < 0 ||
        !isFiniteNumber(stats.deletions) ||
        !Number.isSafeInteger(stats.deletions) ||
        stats.deletions < 0
      )
        return []
      return [[path, { additions: stats.additions, deletions: stats.deletions }]]
    })
  )
}
function safePath(path: string): boolean {
  return (
    Boolean(path) &&
    path.length <= Limits.pathChars &&
    !isAbsolute(path) &&
    !path.includes('\\') &&
    !path.split('/').includes('..') &&
    !path.includes('\0')
  )
}
function splitPatches(
  diff: string,
  prefix: string
): Map<string, Array<{ text: string; additions: number; deletions: number }>> {
  const result = new Map<string, Array<{ text: string; additions: number; deletions: number }>>()
  if (!diff) return result
  try {
    for (const patch of parsePatch(diff)) {
      const path = patch.newFileName?.replace(/^b\//u, '')
      if (!path || !safePath(path)) continue
      if (prefix) {
        if (patch.oldFileName === 'a/' + path) patch.oldFileName = 'a/' + prefix + path
        patch.newFileName = 'b/' + prefix + path
      }
      const lines = patch.hunks.flatMap((hunk) => hunk.lines)
      const parts = result.get(path) ?? []
      parts.push({
        text: formatPatch(patch),
        additions: lines.filter((line) => line.startsWith('+')).length,
        deletions: lines.filter((line) => line.startsWith('-')).length,
      })
      result.set(path, parts)
    }
  } catch (error) {
    log.caught('受控事务补丁无法解析，保留提交文件身份', error)
  }
  return result
}
