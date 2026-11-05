import { isAbsolute, normalize } from 'node:path'

import { formatPatch, parsePatch, reversePatch } from 'diff'

import type { ActTracePage, ActTraceQuery } from '@velaros-ai/velaros'
import {
  isArray,
  isFalse,
  isNull,
  isPlainObject,
  isPresent,
  isString,
  Log,
} from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'

import {
  ConversationRunChangesLimits as Limits,
  type ConversationRunChangesProjection,
  type ConversationRunFileChange,
  isReviewableRunFileChange,
} from '../../../shared/conversation/ConversationRunChanges'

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
  oldRevisions: Record<string, unknown>
  newRevisions: Record<string, unknown>
}

/** 一次 submit 的受控写入账；不接触工作区文件。 */
export interface ConversationRunChangesTrack {
  ready(signal: AbortSignal, read: TraceReader): Promise<void>
  capture(): Promise<void>
  finish(
    runId: Nullable<string>,
    collect: boolean
  ): Promise<Nullable<ConversationRunChangesProjection>>
}
export interface ConversationRunChangesApi {
  begin(sessionId: string, root: string, rootPath: string): ConversationRunChangesTrack
  beginMany(sessionId: string, roots: readonly BoundRoot[]): ConversationRunChangesTrack
}
const log = Log.tag('ConversationRunChanges')

/** 以运行前的调用身份为边界，只保存本轮权威提交；同文件多次补丁保持独立。 */
export function createConversationRunChanges(): ConversationRunChangesApi {
  return {
    begin: (sessionId, root, rootPath) => new ControlledRunChanges(sessionId, [{ root, rootPath }]),
    beginMany: (sessionId, roots) => new ControlledRunChanges(sessionId, roots),
  }
}

class ControlledRunChanges implements ConversationRunChangesTrack {
  private read?: TraceReader
  private baseline = new Set<string>()
  private commits: Commit[] = []
  private enabled = false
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
      const records = await readInvocations(read, this.sessionId)
      signal.throwIfAborted()
      this.baseline = new Set(
        records.map(({ sessionId, invocation }) => `${sessionId}:${invocation.id}`)
      )
      this.enabled = true
    } catch (error) {
      log.caught('受控写入基线读取失败，本轮不采集', error)
    }
  }

  public async capture(): Promise<void> {
    if (!this.enabled || !this.read) return
    try {
      const records = await readInvocations(this.read, this.sessionId)
      this.commits = records.flatMap(({ sessionId, invocation }) => {
        const commit = readCommit(sessionId, invocation)
        return commit && this.roots.has(rootKey(commit.root)) ? [commit] : []
      })
    } catch (error) {
      log.caught('受控写入回执读取失败', error)
      this.commits = []
    }
  }

  public async finish(
    runId: Nullable<string>,
    collect: boolean
  ): Promise<Nullable<ConversationRunChangesProjection>> {
    if (!this.enabled || !runId || !collect) return null
    const files = new Map<string, ConversationRunFileChange>()
    const originals = new Map<string, Commit>()
    let patchChars = 0
    for (const commit of this.commits) {
      if (commit.lifecycle === 'applied') originals.set(commit.transactionKey, commit)
      if (this.baseline.has(commit.key)) continue
      const original =
        commit.lifecycle === 'rolled_back' ? originals.get(commit.transactionKey) : commit
      const root = this.roots.get(rootKey(commit.root))!
      const patches = splitPatches(original?.diff ?? '', commit.lifecycle === 'rolled_back')
      for (const path of commit.paths) {
        if (!safePath(path) || !isReviewableRunFileChange({ path, binary: false })) continue
        const key = `${root}\0${path}`
        let file = files.get(key)
        if (!file) {
          if (files.size >= Limits.files) continue
          file = {
            root,
            path,
            status: 'modified',
            additions: 0,
            deletions: 0,
            binary: false,
            patch: '',
            patches: [],
            patchOmitted: false,
          }
          files.set(key, file)
        }
        // 状态只表述独立操作；多次操作不伪装为首尾净状态。
        if (file.patches!.length === 0 && original && path in original.newRevisions) {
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
        for (const patch of patches.get(path) ?? []) {
          file.additions += patch.additions
          file.deletions += patch.deletions
          if (
            patch.text.length > Limits.patchCharsPerFile ||
            patchChars + patch.text.length > Limits.patchCharsTotal ||
            file.patches!.length >= Limits.patchFiles
          ) {
            file.patchOmitted = true
            continue
          }
          file.patches!.push(patch.text)
          patchChars += patch.text.length
        }
      }
    }
    if (!files.size) return null
    return {
      source: 'controlled',
      runId,
      root: files.values().next().value!.root!,
      capturedAt: Date.now(),
      files: [...files.values()],
      omittedFiles: 0,
      error: null,
    }
  }
}

/** 两套游标独立推进；同一调用在回合与活动中重复出现时只留一份。 */
async function readInvocations(
  read: TraceReader,
  rootSessionId: string
): Promise<Array<{ sessionId: string; invocation: Invocation }>> {
  const sessions = new Set([rootSessionId])
  const records = new Map<string, { sessionId: string; invocation: Invocation }>()
  for (const sessionId of sessions) {
    let after: number | undefined
    let activityAfter: number | undefined
    let turnsDone = false
    let activityDone = false
    do {
      const page = await read({
        sessionId,
        after,
        activityAfter,
        limit: 32,
        activityLimit: 32,
        fullContent: true,
      })
      if (page.rootSessionId !== rootSessionId || page.sessionId !== sessionId)
        throw new AppError('PERMISSION', 'Trace session ownership does not match')
      for (const branch of page.branches)
        if (branch.rootSessionId === rootSessionId) sessions.add(branch.sessionId)
      const invocations = [
        ...(!turnsDone ? page.turns.flatMap((turn) => turn.invocations) : []),
        ...(!activityDone
          ? page.sessionActivity.entries.flatMap((entry) => entry.invocations)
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
  }
  return [...records.values()]
}

/** 只接受原始领域提交诊断；不从展示摘要、源码或 shell 输出猜测写入。 */
function readCommit(sessionId: string, invocation: Invocation): Nullable<Commit> {
  if (invocation.truncated || !invocation.body) return null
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
      !['edit', 'patch', 'undo'].includes(String(prepared.operation)) ||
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
    return {
      key: `${sessionId}:${invocation.id}`,
      transactionKey: `${sessionId}:${rootKey(fact.root)}:${fact.transactionId}`,
      root: fact.root,
      lifecycle: fact.lifecycle as Commit['lifecycle'],
      paths: fact.changedFiles,
      diff: isString(value.diff) ? value.diff : '',
      oldRevisions: isPlainObject(value.oldRevisions) ? value.oldRevisions : {},
      newRevisions: isPlainObject(value.newRevisions) ? value.newRevisions : {},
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
