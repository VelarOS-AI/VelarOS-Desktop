import { MemoryKinds } from '@velaros/core/constants/storage'
import type { MemoryKind, MemoryRecord } from '@velaros/core/types'

/**
 * 进入「常驻记忆总览」的记忆类型：跨会话、描述用户是谁 / 该怎么协作 / 外部资源在哪，
 * 而不是某个项目或任务的具体上下文（那些走按需召回，不常驻）。
 */
export const MemoryOverviewKinds: readonly MemoryKind[] = [
  MemoryKinds.PREFERENCE,
  MemoryKinds.FEEDBACK,
  MemoryKinds.REFERENCE,
]

const DefaultMaxLines = 60
const DefaultMaxBytes = 8_000
const DefaultSummaryMaxChars = 140

const KindLabels: Record<string, string> = {
  [MemoryKinds.PREFERENCE]: 'preference',
  [MemoryKinds.FEEDBACK]: 'feedback',
  [MemoryKinds.REFERENCE]: 'reference',
}

const OverviewHeaderLines: readonly string[] = [
  '## Long-term memory index',
  '',
  'Durable memories about the user, your working agreements (feedback), and external references.',
  'Use them to tailor your behavior. They are write-time snapshots — verify specifics before relying on them, and search memories for full detail when a line looks relevant.',
  '',
]

export interface BuildMemoryOverviewOptions {
  maxLines?: number
  maxBytes?: number
  summaryMaxChars?: number
}

/**
 * 把一批常驻记忆压成「一行一条」的紧凑索引段，带行数 + 字节双上限截断守卫
 * （借鉴真实 Claude Code 的 MEMORY.md truncateEntrypointContent）。
 *
 * 始终常驻在 system prompt 里，所以必须小而稳定：每条只放 kind/title/一句话摘要。
 * 没有可展示记忆时返回 null（调用方据此跳过该段）。
 */
export function buildMemoryOverviewSection(
  memories: readonly MemoryRecord[],
  options: BuildMemoryOverviewOptions = {}
): Nullable<string> {
  const summaryMaxChars = options.summaryMaxChars ?? DefaultSummaryMaxChars
  const entries = memories
    .filter((memory) => !memory.archived)
    .map((memory) => formatOverviewEntry(memory, summaryMaxChars))
    .filter((line) => !line.isBlank)

  if (entries.isEmpty) return null

  const body = truncateOverviewBody(
    entries,
    options.maxLines ?? DefaultMaxLines,
    options.maxBytes ?? DefaultMaxBytes
  )

  return [...OverviewHeaderLines, body].join('\n')
}

function formatOverviewEntry(memory: MemoryRecord, summaryMaxChars: number): string {
  const label = KindLabels[memory.kind] ?? memory.kind
  const title = collapseWhitespace(memory.title)
  const summarySource = memory.summary || firstLine(memory.content)
  const summary = truncate(collapseWhitespace(summarySource), summaryMaxChars)
  const displayTitle = title || '(untitled)'
  return summary ? `- [${label}] ${displayTitle} — ${summary}` : `- [${label}] ${displayTitle}`
}

/**
 * 行数优先截断（自然边界），再按字节在最后一个换行处截断，避免截到半行；
 * 任一上限触发都追加一行说明，提示这是被截断的索引。
 */
function truncateOverviewBody(entries: string[], maxLines: number, maxBytes: number): string {
  let lines = entries
  let truncated = false

  if (lines.length > maxLines) {
    lines = lines.slice(0, maxLines)
    truncated = true
  }

  let body = lines.join('\n')
  if (body.length > maxBytes) {
    const cutAt = body.lastIndexOf('\n', maxBytes)
    body = body.slice(0, cutAt > 0 ? cutAt : maxBytes)
    truncated = true
  }

  if (!truncated) return body

  return `${body}\n> Showing part of ${entries.length} memories — search memories for the rest.`
}

function collapseWhitespace(value: string): string {
  return value.replace(/\s+/g, ' ').trim()
}

function firstLine(value: string): string {
  return (
    value
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find((line) => !line.isBlank) ?? ''
  )
}

function truncate(value: string, maxChars: number): string {
  if (value.length <= maxChars) return value

  return `${value.slice(0, Math.max(0, maxChars - 1)).trimEnd()}…`
}
