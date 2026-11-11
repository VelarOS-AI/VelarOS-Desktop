import { isAbsolute, normalize } from 'node:path'

import { formatPatch, parsePatch, reversePatch } from 'diff'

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
  type RunFileChanges,
} from '../../../shared/conversation/ConversationRunChanges'
import { ProjectRunSnapshot } from '../../infrastructure/storage/ProjectRunSnapshot'

/** 只读完整追踪；调用方必须持有当前根会话的句柄。 */
type TraceReader = (query: ActTraceQuery) => Promise<ActTracePage>
type Invocation = ActTracePage['turns'][number]['invocations'][number]
type BoundRoot = { root: string; rootPath: string }
interface Commit {
  key: string
  transactionKey: string
  root: string
  lifecycle: 'applied' | 'rolled_back'
  paths: string[]
  diff: string
  patchOmitted: boolean
  oldRevisions: Record<string, unknown>
  newRevisions: Record<string, unknown>
  fileStats: Record<string, { additions: number; deletions: number }>
}

/** 一轮的文件观察与事务证据；capture 必须在下一轮取得执行权前完成。 */
export interface ConversationRunChangesTrack {
  ready(
    signal: AbortSignal,
    read: TraceReader,
    context?: { dataDir: string; binding: RuntimeSessionBinding }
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
const ProjectWriteOperations = ['commit', 'edit', 'patch', 'undo']

/** 对开始时绑定的项目采集文件净变化，并单独保留本轮主、子任务的事务依据。 */
export function createConversationRunChanges(): ConversationRunChangesApi {
  return {
    begin: (sessionId, root, rootPath) => new RunChanges(sessionId, [{ root, rootPath }]),
    beginMany: (sessionId, roots) => new RunChanges(sessionId, roots),
  }
}

class RunChanges implements ConversationRunChangesTrack {
  private readonly controlled: ControlledRunChanges
  private readonly projects: Array<{ root: string; snapshot: ProjectRunSnapshot }>

  public constructor(sessionId: string, roots: readonly BoundRoot[]) {
    const uniqueRoots = [...new Map(roots.map((root) => [rootKey(root.root), root])).values()]
    this.controlled = new ControlledRunChanges(sessionId, uniqueRoots)
    this.projects = uniqueRoots.map(({ rootPath }) => ({
      root: rootPath,
      snapshot: new ProjectRunSnapshot(rootPath),
    }))
  }

  public async ready(signal: AbortSignal, read: TraceReader): Promise<void> {
    await Promise.all([
      this.controlled.ready(signal, read),
      ...this.projects.map(({ snapshot }) => snapshot.ready(signal)),
    ])
  }

  public async capture(
    signal?: AbortSignal,
    scope?: { turnIds?: readonly string[] }
  ): Promise<void> {
    await Promise.all([
      this.controlled.capture(signal, scope),
      ...this.projects.map(({ snapshot }) => snapshot.capture(signal)),
    ])
  }

  public async finish(
    runId: Nullable<string>,
    collect: boolean
  ): Promise<Nullable<ConversationRunChangesProjection>> {
    if (!runId || !collect) return null
    const controlled = await this.controlled.finish()
    const projects = this.projects
      .map(({ root, snapshot }) => ({
        root,
        ...snapshot.finish(),
        controlled: controlled.get(root)!,
      }))
      .filter(
        ({ observed, controlled }) =>
          observed.files.length ||
          observed.omittedFiles ||
          observed.error ||
          controlled.files.length ||
          controlled.omittedFiles ||
          controlled.error
      )
    return projects.length ? { runId, capturedAt: Date.now(), projects } : null
  }
}

class ControlledRunChanges {
  private read?: TraceReader
  private baseline = new Set<string>()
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

  public async ready(signal: AbortSignal, read: TraceReader): Promise<void> {
    if (!this.roots.size || signal.aborted) return
    this.read = read
    try {
      const records = await readInvocations(read, this.sessionId, this.cursors, true)
      signal.throwIfAborted()
      this.baseline = new Set(
        records.map(({ sessionId, invocation }) => `${sessionId}:${invocation.id}`)
      )
      // 保留旧事务原件供本轮 undo 反向展示；收尾只读基线尾部和新记录。
      this.commits = records.flatMap(({ sessionId, invocation }) => {
        const commit = readCommit(sessionId, invocation)
        return commit && this.roots.has(rootKey(commit.root)) ? [commit] : []
      })
      this.enabled = true
    } catch (error) {
      log.caught('受控写入基线读取失败，本轮不采集', error)
      this.error = 'Controlled write baseline is unavailable.'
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
        if (commit && this.roots.has(rootKey(commit.root))) commits.set(commit.key, commit)
      }
      this.commits = [...commits.values()]
    } catch (error) {
      if (!signal?.aborted) log.caught('受控写入回执读取失败', error)
      this.commits = []
      this.error = 'Controlled write receipts are unavailable.'
    }
  }

  public async finish(): Promise<Map<string, RunFileChanges>> {
    const groups = new Map<string, RunFileChanges>(
      [...this.roots.values()].map((root) => [
        root,
        { files: [], omittedFiles: 0, error: this.error },
      ])
    )
    if (!this.enabled) return groups
    const files = new Map<string, ConversationRunFileChange>()
    const originals = new Map<string, Commit>()
    const seen = new Set<string>()
    const omittedFiles = new Set<string>()
    const patchedFiles = new Set<string>()
    let patchChars = 0
    for (const commit of this.commits) {
      // 传输重试可以有新的调用号，同一次提交或撤回只计一次（包括本轮之前的记录）。
      const eventKey = JSON.stringify([commit.transactionKey, commit.lifecycle])
      if (seen.has(eventKey)) continue
      seen.add(eventKey)
      if (commit.lifecycle === 'applied') originals.set(commit.transactionKey, commit)
      if (this.baseline.has(commit.key)) continue
      const original =
        commit.lifecycle === 'rolled_back' ? originals.get(commit.transactionKey) : commit
      const root = this.roots.get(rootKey(commit.root))!
      const patches = splitPatches(
        original?.patchOmitted ? '' : (original?.diff ?? ''),
        commit.lifecycle === 'rolled_back'
      )
      for (const path of commit.paths) {
        if (!safePath(path)) continue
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
        if (isFirstChange && original && path in original.newRevisions) {
          const added = !(path in original.oldRevisions)
          const deleted = original.newRevisions[path] === 'deleted'
          file.status =
            commit.lifecycle === 'rolled_back'
              ? added
                ? 'deleted'
                : deleted
                  ? 'added'
                  : 'modified'
              : deleted
                ? 'deleted'
                : added
                  ? 'added'
                  : 'modified'
        } else file.status = 'modified'
        if (!original || original.patchOmitted) file.patchOmitted = true
        const stats = commit.fileStats[path] ?? original?.fileStats[path]
        if (stats) {
          const reversed = commit.lifecycle === 'rolled_back' && !commit.fileStats[path]
          file.additions += reversed ? stats.deletions : stats.additions
          file.deletions += reversed ? stats.additions : stats.deletions
        } else if (!patches.has(path)) file.statsOmitted = true
        const filePatches = patches.get(path) ?? []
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
    return groups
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
      !ProjectWriteOperations.includes(operation)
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
      lifecycle: projectChange.lifecycle,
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
      !ProjectWriteOperations.includes(String(prepared.operation)) ||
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
      !['applied', 'rolled_back'].includes(String(fact.lifecycle)) ||
      !isArray(fact.changedFiles) ||
      !fact.changedFiles.every(isString)
    )
      return null
    const value = isPlainObject(receipt.value) ? receipt.value : {}
    if (value.alreadyUndone || isFalse(value.changed)) return null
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
      lifecycle: fact.lifecycle as Commit['lifecycle'],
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
  undo: boolean
): Map<string, Array<{ text: string; additions: number; deletions: number }>> {
  const result = new Map<string, Array<{ text: string; additions: number; deletions: number }>>()
  if (!diff) return result
  try {
    const parsed = parsePatch(diff)
    for (const forward of undo ? [...parsed].reverse() : parsed) {
      const path = forward.newFileName?.replace(/^b\//u, '')
      if (!path || !safePath(path)) continue
      const patch = undo ? reversePatch(forward) : forward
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
