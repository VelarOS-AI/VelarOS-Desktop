import { isAbsolute, normalize, relative, sep } from 'node:path'

import {
  ProjectChanges,
  type ProjectReceipt as Commit,
} from '@velaros-ai/host-runtime/ProjectChanges'

import { runtimeReports } from '@velaros-ai/velaros'
import type { ActTracePage, ActTraceQuery, RuntimeSessionBinding } from '@velaros-ai/velaros'
import { Log } from '@velaros-ai/velaros/core'

import {
  type ConversationRunChangesProjection,
  type ProjectRunChanges,
} from '../../../shared/conversation/ConversationRunChanges'

/** 只读完整追踪；调用方必须持有当前根会话的句柄。 */
type TraceReader = (query: ActTraceQuery) => Promise<ActTracePage>
type Invocation = ActTracePage['turns'][number]['invocations'][number]
type BoundRoot = { root: string; rootPath: string }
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
        const commit = runtimeReports.readProjectCommitReceipt(sessionId, invocation)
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
        const commit = runtimeReports.readProjectCommitReceipt(sessionId, invocation)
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
    const changes = new ProjectChanges()
    const { files, omittedFiles } = changes
    const seen = new Set(this.previousTransactions)
    for (const commit of this.commits) {
      // 重试可能有新调用号，同一事务在本轮和历史记录中只计一次。
      if (seen.has(commit.transactionKey)) continue
      seen.add(commit.transactionKey)
      const { root, prefix } = this.bindingFor(commit.root)!
      changes.add(root, prefix, commit.paths, commit.patchOmitted ? '' : commit.diff, commit)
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
  // 分页、去重与游标推进由平台统一实现；这里只把宿主的游标表传进去再写回。
  const result = await runtimeReports.readTraceInvocations({
    read,
    rootSessionId,
    cursors: new Map(cursors),
    baseline,
    signal,
    turnIds,
  })
  cursors.clear()
  for (const [sessionId, cursor] of result.cursors) cursors.set(sessionId, cursor)
  return result.records
}

/** 优先用完整领域回执；正文被裁剪时只读 Runtime 从同一诊断提取的独立提交事实。 */
function rootKey(root: string): string {
  const value = normalize(root)
  return process.platform === 'win32' ? value.toLowerCase() : value
}
