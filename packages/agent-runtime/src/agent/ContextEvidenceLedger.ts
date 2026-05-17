import type { ModelMessage } from 'ai'

import type {
  ChatCompactContextWorkspaceTruth,
  ChatContextEvidenceImportance,
  ChatContextEvidenceKind,
  ChatContextEvidenceLifecycle,
  ChatContextEvidenceRecord,
  StreamToolResultEffects,
} from '@velaros/core/types'

import {
  CompactionSummaryMarker,
  PinnedEvidenceInstruction,
  PinnedEvidenceMarker,
} from './history/contextOSMessage'

const MaxEvidencePerTool = 8
const MaxExcerptChars = 1_600
const MaxSummaryChars = 220
const MaxCompactionEvidenceRecords = 24
const MaxCompactionEvidenceExcerptChars = 900
const MaxCompactionEvidenceInlineChars = 14_000

interface ExtractToolEvidenceInput {
  toolCallId: string
  toolName: string
  args?: Record<string, unknown>
  result: unknown
  error?: string
  effects?: StreamToolResultEffects
}

function asRecord(value: unknown): LooseOptional<Record<string, unknown>> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function readString(record: LooseOptional<Record<string, unknown>>, key: string): LooseOptional<string> {
  const value = record?.[key]
  return typeof value === 'string' && value.trim() ? value : null
}

function readNumber(record: LooseOptional<Record<string, unknown>>, key: string): LooseOptional<number> {
  const value = record?.[key]
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function truncate(value: string, maxChars: number): string {
  const trimmed = value.trim()
  return trimmed.length > maxChars ? `${trimmed.slice(0, maxChars).trimEnd()}...` : trimmed
}

function hashText(value: string): string {
  let hash = 0x811c9dc5
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193)
  }
  return `fnv1a32:${(hash >>> 0).toString(16).padStart(8, '0')}`
}

function normalizePathList(value: unknown): string[] {
  if (typeof value === 'string' && value.trim()) {
    return [value]
  }

  if (!Array.isArray(value)) {
    return []
  }

  return value
    .flatMap((item) => {
      if (typeof item === 'string') {
        return item.trim() ? [item] : []
      }

      const record = asRecord(item)
      const path =
        readString(record, 'path') ??
        readString(record, 'file') ??
        readString(record, 'relativePath')
      return path ? [path] : []
    })
    .slice(0, MaxEvidencePerTool)
}

function readSnapshot(record: LooseOptional<Record<string, unknown>>): {
  path: LooseOptional<string>
  revision: LooseOptional<string>
} {
  const snapshot = asRecord(record?.snapshot)
  return {
    path:
      readString(snapshot, 'path') ??
      readString(record, 'path') ??
      readString(record, 'relativePath'),
    revision: readString(snapshot, 'revision') ?? readString(record, 'revision'),
  }
}

function collectWorkspaceReadItems(result: unknown): Array<Record<string, unknown>> {
  const record = asRecord(result)
  if (!record) {
    return []
  }

  const files = record.files
  if (Array.isArray(files)) {
    return files
      .map((item) => asRecord(item))
      .filter((item): item is Record<string, unknown> => Boolean(item))
      .slice(0, MaxEvidencePerTool)
  }

  return [record]
}

function readCommandText(record: LooseOptional<Record<string, unknown>>): string {
  const stdout = readString(record, 'stdout') ?? ''
  const stderr = readString(record, 'stderr') ?? ''
  const output = readString(record, 'output') ?? ''
  return [stdout, stderr, output].filter((item) => item.trim()).join('\n')
}

function readCommandStatus(record: LooseOptional<Record<string, unknown>>, error?: string): string {
  if (error) {
    return 'failed'
  }

  const status = readString(record, 'status')
  if (status) {
    return status
  }

  const exitCode = readNumber(record, 'exitCode')
  return exitCode == null || exitCode === 0 ? 'completed' : `exit ${exitCode}`
}

function normalizeEvidencePath(value: LooseOptional<string>): LooseOptional<string> {
  const normalized = value?.replace(/\\/g, '/').trim()
  return normalized ? normalized : null
}

function stripLeadingSlash(value: string): string {
  return value.replace(/^\/+/, '')
}

function createPathLookup(
  values: Iterable<string>
): { exact: Set<string>; withoutLeadingSlash: Set<string> } {
  const exact = new Set<string>()
  const withoutLeadingSlash = new Set<string>()
  for (const value of values) {
    const normalized = normalizeEvidencePath(value)
    if (!normalized) {
      continue
    }

    exact.add(normalized)
    withoutLeadingSlash.add(stripLeadingSlash(normalized))
  }

  return { exact, withoutLeadingSlash }
}

function createRevisionLookup(
  revisionByPath: Readonly<Record<string, string>>
): Map<string, string> {
  const lookup = new Map<string, string>()
  for (const [rawPath, revision] of Object.entries(revisionByPath)) {
    const normalized = normalizeEvidencePath(rawPath)
    if (!normalized || !revision.trim()) {
      continue
    }

    lookup.set(normalized, revision)
    lookup.set(stripLeadingSlash(normalized), revision)
  }

  return lookup
}

/** 维护模型运行中的证据账本，负责抽取、筛选和注入关键上下文证据。 */
class ContextEvidenceLedger {
  /** 从工具调用结果中抽取可持久化的上下文证据记录。 */
  public extractToolEvidence(input: ExtractToolEvidenceInput): ChatContextEvidenceRecord[] {
    if (
      input.error &&
      input.toolName !== 'run_command' &&
      input.toolName !== 'run_verification_plan'
    ) {
      return []
    }

    if (input.toolName === 'velaros_workspace_read') {
      return this.extractWorkspaceReadEvidence(input)
    }

    if (this.isWorkspaceChangeEvidence(input)) {
      return this.extractWorkspaceChangeEvidence(input)
    }

    if (input.toolName === 'run_command' || input.toolName === 'run_verification_plan') {
      return this.extractCommandEvidence(input)
    }

    return []
  }

  /** 为上下文压缩挑选仍需保留的高价值证据记录。 */
  public selectCompactionEvidence(
    records: ChatContextEvidenceRecord[]
  ): ChatContextEvidenceRecord[] {
    const selected: ChatContextEvidenceRecord[] = []
    const seen = new Set<string>()

    for (let index = records.length - 1; index >= 0; index -= 1) {
      const record = records[index]
      if (!record || !this.shouldRetainEvidence(record)) {
        continue
      }

      const key = [
        record.kind,
        record.path ?? record.toolCallId,
        record.revision ?? record.contentHash ?? record.id,
      ].join(':')
      if (seen.has(key)) {
        continue
      }

      seen.add(key)
      selected.push(this.normalizeCompactionEvidence(record))
      if (selected.length >= MaxCompactionEvidenceRecords) {
        break
      }
    }

    return selected.reverse()
  }

  /** 根据工作区当前事实标记已经过期、需要重新读取的文件证据。 */
  public reconcileEvidenceFreshness(
    records: ChatContextEvidenceRecord[],
    workspaceTruth?: LooseOptional<ChatCompactContextWorkspaceTruth>
  ): ChatContextEvidenceRecord[] {
    if (!workspaceTruth) {
      return records
    }

    const revisionLookup = createRevisionLookup(workspaceTruth.workspaceRevisionByPath)
    const externalTouches = createPathLookup(workspaceTruth.workspaceExternallyTouchedPaths)
    if (!revisionLookup.size && !externalTouches.exact.size) {
      return records
    }

    return records.map((record) => {
      if (record.kind !== 'file-read') {
        return record
      }

      const path = normalizeEvidencePath(record.path)
      if (!path) {
        return record
      }

      const pathWithoutLeadingSlash = stripLeadingSlash(path)
      const externallyTouched =
        externalTouches.exact.has(path) ||
        externalTouches.withoutLeadingSlash.has(pathWithoutLeadingSlash)
      const currentRevision = revisionLookup.get(path) ?? revisionLookup.get(pathWithoutLeadingSlash)
      const obsoleteRevision =
        typeof record.revision === 'string' && record.revision.trim()
          ? record.revision
          : null
      const revisionAdvanced =
        !!obsoleteRevision && !!currentRevision && obsoleteRevision !== currentRevision
      if (!externallyTouched && !revisionAdvanced) {
        return record
      }

      const reason = externallyTouched ? 'external-filesystem-change' : 'workspace-revision-advanced'
      const current = externallyTouched ? 'external-filesystem-change' : currentRevision
      return {
        ...record,
        lifecycle: 'reread-required',
        freshness: 'stale',
        excerpt: null,
        summary: truncate(
          `Reread required ${path}${obsoleteRevision ? ` @ ${obsoleteRevision}` : ''}${
            current ? ` -> ${current}` : ''
          }`,
          MaxSummaryChars
        ),
        metadata: {
          ...(record.metadata ?? {}),
          stale: true,
          staleReason: reason,
          previousLifecycle: record.lifecycle,
          obsoleteRevision,
          currentRevision: (isPresent(current) ? current : null),
        },
      }
    })
  }

  /** 把固定证据注入模型消息历史，确保压缩后仍能保留关键运行事实。 */
  public injectPinnedEvidenceMessage(
    history: ModelMessage[],
    evidenceLedger: ChatContextEvidenceRecord[]
  ): ModelMessage[] {
    const evidenceText = this.buildPinnedEvidenceText(evidenceLedger)
    if (!evidenceText) {
      return history
    }

    const firstMessage = history[0]
    if (
      firstMessage?.role === 'assistant' &&
      typeof firstMessage.content === 'string' &&
      firstMessage.content.includes(CompactionSummaryMarker)
    ) {
      return [
        {
          ...firstMessage,
          content: `${firstMessage.content}\n\n${evidenceText}`,
        },
        ...history.slice(1),
      ]
    }

    return [
      {
        role: 'assistant',
        content: evidenceText,
      },
      ...history,
    ]
  }

  private extractWorkspaceReadEvidence(
    input: ExtractToolEvidenceInput
  ): ChatContextEvidenceRecord[] {
    const now = Date.now()
    return collectWorkspaceReadItems(input.result).flatMap((item, index) => {
      const { path, revision } = readSnapshot(item)
      if (!path) {
        return []
      }

      const content = readString(item, 'content') ?? readString(item, 'text') ?? ''
      const stale = item.stale === true
      const truncated = item.truncated === true
      const totalChars = readNumber(item, 'totalChars')
      const returnedChars = readNumber(item, 'returnedChars')
      const sizeHint =
        totalChars != null && returnedChars != null
          ? ` ${returnedChars}/${totalChars} chars`
          : ''

      return [
        this.createRecord({
          input,
          index,
          now,
          kind: 'file-read',
          importance: stale ? 'high' : 'pinned',
          lifecycle: stale ? 'stale' : 'pinned',
          summary: `${stale ? 'Stale' : 'Fresh'} read ${path}${revision ? ` @ ${revision}` : ''}${sizeHint}${truncated ? ' (truncated)' : ''}`,
          path,
          revision,
          excerpt: content ? truncate(content, MaxExcerptChars) : null,
          contentHash: content ? hashText(content) : null,
          freshness: stale ? 'stale' : 'fresh',
          score: stale ? 0.72 : 0.98,
          metadata: {
            stale,
            truncated,
            totalChars,
            returnedChars,
          },
        }),
      ]
    })
  }

  private isWorkspaceChangeEvidence(input: ExtractToolEvidenceInput): boolean {
    if (input.effects?.fileChanged) {
      return true
    }

    const record = asRecord(input.result)
    if (!record) {
      return false
    }

    return (
      Array.isArray(record.changedFiles) ||
      Array.isArray(record.fileChanges) ||
      Boolean(asRecord(record.newRevisions))
    )
  }

  private extractWorkspaceChangeEvidence(
    input: ExtractToolEvidenceInput
  ): ChatContextEvidenceRecord[] {
    const record = asRecord(input.result)
    if (!record) {
      return []
    }

    const now = Date.now()
    const newRevisions = asRecord(record.newRevisions)
    const changedPaths = [
      ...normalizePathList(record.changedFiles),
      ...normalizePathList(record.fileChanges),
      ...Object.keys(newRevisions ?? {}),
    ]
    const uniquePaths = [...new Set(changedPaths)].slice(0, MaxEvidencePerTool)

    return uniquePaths.map((path, index) =>
      this.createRecord({
        input,
        index,
        now,
        kind: 'file-change',
        importance: 'pinned',
        lifecycle: 'pinned',
        summary: `Changed ${path}`,
        path,
        revision: typeof newRevisions?.[path] === 'string' ? newRevisions[path] : null,
        excerpt: null,
        contentHash: null,
        freshness: 'fresh',
        score: 0.95,
        metadata: {
          status: readString(record, 'status'),
          changedRoot: input.effects?.changedRoot,
        },
      })
    )
  }

  private extractCommandEvidence(input: ExtractToolEvidenceInput): ChatContextEvidenceRecord[] {
    const record = asRecord(input.result)
    const text = input.error ?? readCommandText(record)
    const status = readCommandStatus(record, input.error)
    const isVerification = input.toolName === 'run_verification_plan'
    const command =
      readString(record, 'command') ??
      readString(asRecord(input.args), 'command') ??
      readString(asRecord(input.args), 'cmd') ??
      input.toolName

    if (!text && !isVerification) {
      return []
    }

    const failed =
      Boolean(input.error) || status === 'failed' || status === 'timed-out' || status.startsWith('exit ')

    return [
      this.createRecord({
        input,
        index: 0,
        now: Date.now(),
        kind: isVerification ? 'verification' : 'command-output',
        importance: failed ? 'pinned' : 'high',
        lifecycle: failed ? 'pinned' : 'active',
        summary: `${command} -> ${status}`,
        path: null,
        revision: null,
        excerpt: text ? truncate(text, MaxExcerptChars) : null,
        contentHash: text ? hashText(text) : null,
        freshness: 'fresh',
        score: failed ? 0.92 : 0.76,
        metadata: {
          status,
          exitCode: readNumber(record, 'exitCode'),
          logPath: readString(record, 'logPath'),
        },
      }),
    ]
  }

  private createRecord({
    input,
    index,
    now,
    summary,
    ...record
  }: {
    input: ExtractToolEvidenceInput
    index: number
    now: number
    kind: ChatContextEvidenceKind
    importance: ChatContextEvidenceImportance
    lifecycle: ChatContextEvidenceLifecycle
    summary: string
    path: LooseOptional<string>
    revision: LooseOptional<string>
    excerpt: LooseOptional<string>
    contentHash: LooseOptional<string>
    fullPayloadRef?: LooseOptional<string>
    freshness?: ChatContextEvidenceRecord['freshness']
    score: number
    metadata?: Record<string, unknown>
  }): ChatContextEvidenceRecord {
    const freshness =
      record.freshness ??
      (record.lifecycle === 'stale' || record.lifecycle === 'reread-required' ? 'stale' : 'fresh')

    return {
      ...record,
      id: `${input.toolCallId}:${record.kind}:${index}`,
      toolCallId: input.toolCallId,
      toolName: input.toolName,
      createdAt: now,
      fullPayloadRef: record.fullPayloadRef ?? `tool:${input.toolCallId}`,
      freshness,
      summary: truncate(summary, MaxSummaryChars),
    }
  }

  private shouldRetainEvidence(record: ChatContextEvidenceRecord): boolean {
    if (record.lifecycle === 'consumed' || record.lifecycle === 'demoted') {
      return false
    }

    if (record.importance === 'pinned' || record.importance === 'high') {
      return true
    }

    return record.lifecycle === 'pinned' || record.lifecycle === 'active'
  }

  private normalizeCompactionEvidence(
    record: ChatContextEvidenceRecord
  ): ChatContextEvidenceRecord {
    const stale = record.lifecycle === 'stale' || record.lifecycle === 'reread-required'
    return {
      ...record,
      lifecycle: stale ? 'reread-required' : record.lifecycle,
      freshness: stale ? 'stale' : (record.freshness ?? 'fresh'),
      excerpt: stale
        ? null
        : record.excerpt
          ? truncate(record.excerpt, MaxCompactionEvidenceExcerptChars)
          : null,
      metadata: {
        ...(record.metadata ?? {}),
        compactionRetained: true,
        stale,
      },
    }
  }

  private buildPinnedEvidenceText(evidenceLedger: ChatContextEvidenceRecord[]): LooseOptional<string> {
    if (!evidenceLedger.length) {
      return null
    }

    const lines = [
      PinnedEvidenceMarker,
      PinnedEvidenceInstruction,
    ]
    let inlineChars = lines.join('\n').length

    for (const record of evidenceLedger) {
      const headerParts = [
        record.kind,
        record.importance,
        record.lifecycle,
        record.path ? `path=${record.path}` : null,
        record.revision ? `rev=${record.revision}` : null,
      ].filter((item): item is string => Boolean(item))
      const summary = `- ${headerParts.join(' | ')}: ${record.summary}`
      const excerpt = record.excerpt
        ? `\n  excerpt:\n${this.indentEvidenceExcerpt(record.excerpt)}`
        : ''
      const entry = `${summary}${excerpt}`
      if (inlineChars + entry.length > MaxCompactionEvidenceInlineChars) {
        lines.push('- 证据内联预算已用尽；剩余证据仍保留在账本中，后续可按需检索。')
        break
      }

      lines.push(entry)
      inlineChars += entry.length
    }

    return lines.join('\n')
  }

  private indentEvidenceExcerpt(value: string): string {
    return truncate(value, MaxCompactionEvidenceExcerptChars)
      .split('\n')
      .map((line) => `    ${line}`)
      .join('\n')
  }
}

const contextEvidenceLedger = new ContextEvidenceLedger()

export { ContextEvidenceLedger, contextEvidenceLedger }
export type { ExtractToolEvidenceInput }
