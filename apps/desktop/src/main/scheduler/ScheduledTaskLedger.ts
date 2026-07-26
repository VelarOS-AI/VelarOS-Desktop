import { isEmpty, isString } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'

import type { ScheduledTask } from '@velaros/ipc'
import { type ScheduledTaskRunStatus, type ScheduledTaskRunTranscript, type ScheduledTaskTranscriptBlock } from '@velaros/ipc'

export type ScheduledTaskLedgerStatus =
  | 'success'
  | 'partial'
  | 'blocked'
  | 'refused'
  | 'aborted'
  | 'failed'

export interface ScheduledTaskLedgerUpdate {
  currentStateMarkdown: string
  runRecordMarkdown: string
}

export interface ScheduledTaskLedgerSummaryInput {
  task: ScheduledTask
  runId: string
  startedAt: number
  finishedAt: number
  runStatus: ScheduledTaskRunStatus
  ledgerStatus: ScheduledTaskLedgerStatus
  detail: Nullable<string>
  previousLedger: Nullable<string>
  transcript: ScheduledTaskRunTranscript
}

const MaxLedgerPromptChars = 4_000
const MaxLedgerDocumentChars = 24_000
const MaxCurrentStateChars = 2_000
const MaxRunRecordChars = 4_000
const MaxTranscriptSummaryChars = 6_000

const CurrentStateHeading = '## 当前状态'
const RunRecordsHeading = '## 运行记录'

const LedgerStatusSet = new Set<ScheduledTaskLedgerStatus>([
  'success',
  'partial',
  'blocked',
  'refused',
  'aborted',
  'failed',
])

export function buildScheduledTaskLedgerPromptContext(
  ledger: Nullable<string>,
  options: { maxRunRecords?: number; maxChars?: number } = {}
): Nullable<string> {
  const content = ledger?.trim()
  if (!content) return null

  const currentState = extractSection(content, CurrentStateHeading, RunRecordsHeading)
  const recentRunRecords = extractRunRecords(content).slice(0, options.maxRunRecords ?? 3)
  const sections = [
    currentState ? `${CurrentStateHeading}\n${currentState}` : null,
    !isEmpty(recentRunRecords)
      ? `## 最近运行记录\n${recentRunRecords.join('\n\n')}`
      : null,
  ].filter((section): section is string => !!section)
  if (isEmpty(sections)) return null

  return truncateText(sections.join('\n\n'), options.maxChars ?? MaxLedgerPromptChars)
}

export function buildScheduledTaskLedgerDocument(
  task: ScheduledTask,
  update: ScheduledTaskLedgerUpdate,
  previousLedger: Nullable<string>,
  options: { expectedRunId?: string } = {}
): string {
  const currentState = normalizeCurrentState(update.currentStateMarkdown)
  const runRecord = normalizeRunRecord(update.runRecordMarkdown, options.expectedRunId)
  const previousRecords = extractRunRecords(previousLedger ?? '')
  const document = [
    '# 任务执行账本',
    '',
    `Task: ${task.name}`,
    `Task ID: ${task.id}`,
    '',
    CurrentStateHeading,
    currentState,
    '',
    RunRecordsHeading,
    '',
    runRecord,
    ...previousRecords.map((record) => `\n${record}`),
  ].join('\n')

  return `${truncateText(document, MaxLedgerDocumentChars).trimEnd()}\n`
}

export function parseScheduledTaskLedgerModelOutput(
  raw: string,
  input: Pick<ScheduledTaskLedgerSummaryInput, 'runId'>
): ScheduledTaskLedgerUpdate {
  const content = raw.trim()
  const currentState = extractSection(content, CurrentStateHeading, /^### /mu)
  const runRecord = extractRunRecords(content)[0] ?? ''
  if (!currentState || !runRecord) {
    throw new AppError('VALIDATION', '账本摘要缺少当前状态或运行记录。')
  }
  const normalizedRunRecord = normalizeRunRecord(runRecord, input.runId)
  if (!normalizedRunRecord.split('\n')[0]?.includes(`| ${input.runId} |`)) {
    throw new AppError('VALIDATION', '账本运行记录没有绑定本次 runId。')
  }

  return {
    currentStateMarkdown: normalizeCurrentState(currentState),
    runRecordMarkdown: normalizedRunRecord,
  }
}

export function buildFallbackScheduledTaskLedgerUpdate(
  input: ScheduledTaskLedgerSummaryInput & { fallbackReason?: string }
): ScheduledTaskLedgerUpdate {
  const status = input.ledgerStatus
  const detail = input.detail?.trim() || statusToDefaultDetail(status)
  const timestamp = formatLedgerTimestamp(input.startedAt)
  const transcriptEvidence = summarizeScheduledTaskTranscriptForLedger(input.transcript)
  const evidence = transcriptEvidence || detail
  const fallbackReason = input.fallbackReason?.trim()
  const currentState = [
    `- 上次已确认：${status === 'success' ? '本次任务已完成' : '本次任务未完整完成'}`,
    `- 仍需关注：${status === 'success' ? '按原计划继续执行' : detail}`,
    '- 已知限制：后台定时任务不能等待用户现场交互',
    `- 下次执行建议：${status === 'success' ? '继续按任务提示词执行' : '先处理本次停止原因后再执行'}`,
  ].join('\n')

  const lines =
    status === 'success'
      ? [
          `### ${timestamp} | ${input.runId} | success`,
          `目标：${input.task.prompt}`,
          '结果：完成。',
          `证据：${evidence}`,
          '变更：未由账本自动判定。',
          '遗留问题：无自动识别项。',
          `下次建议：${fallbackReason ? `账本摘要生成失败：${fallbackReason}；` : ''}继续按任务提示词执行。`,
        ]
      : [
          `### ${timestamp} | ${input.runId} | ${status}`,
          `目标：${input.task.prompt}`,
          `停止原因：${detail}`,
          `已验证事实：${evidence}`,
          `不能继续的依据：${detail}`,
          '需要用户/环境提供：请补齐缺失条件或处理错误后重试。',
          `下次建议：${fallbackReason ? `账本摘要生成失败：${fallbackReason}；` : ''}先处理停止原因。`,
        ]

  return {
    currentStateMarkdown: currentState,
    runRecordMarkdown: lines.join('\n'),
  }
}

export function classifyScheduledTaskLedgerStatus(
  runStatus: ScheduledTaskRunStatus,
  detail: Nullable<string>
): ScheduledTaskLedgerStatus {
  if (runStatus === 'success') return 'success'
  const normalizedDetail = detail?.toLowerCase() ?? ''
  if (runStatus === 'skipped') {
    if (
      normalizedDetail.includes('abort') ||
      normalizedDetail.includes('cancel') ||
      detail?.includes('终止') ||
      detail?.includes('取消')
    ) return 'aborted'
    return 'blocked'
  }
  if (
    normalizedDetail.includes('refuse') ||
    detail?.includes('拒绝') ||
    detail?.includes('不应继续')
  ) return 'refused'
  return 'failed'
}

export function summarizeScheduledTaskTranscriptForLedger(
  transcript: ScheduledTaskRunTranscript
): string {
  const lines: string[] = []
  for (const block of transcript.blocks) {
    const line = summarizeTranscriptBlock(block)
    if (!line) continue
    lines.push(line)
    if (lines.join('\n').length >= MaxTranscriptSummaryChars) break
  }
  return truncateText(lines.join('\n'), MaxTranscriptSummaryChars)
}

function normalizeCurrentState(markdown: string): string {
  const withoutHeading = removeLeadingHeading(markdown, CurrentStateHeading)
  const trimmed = withoutHeading.trim()
  if (!trimmed) throw new AppError('VALIDATION', '账本当前状态不能为空。')
  return truncateText(trimmed, MaxCurrentStateChars)
}

function normalizeRunRecord(markdown: string, expectedRunId?: string): string {
  const firstRecord = extractRunRecords(markdown)[0] ?? markdown
  const trimmed = firstRecord.trim()
  const firstLine = trimmed.split('\n')[0]?.trim() ?? ''
  const match = firstLine.match(/^###\s+.+?\s+\|\s+([^|]+)\s+\|\s+([a-z]+)\s*$/u)
  if (!match) throw new AppError('VALIDATION', '账本运行记录标题格式非法。')
  if (!LedgerStatusSet.has(match[2] as ScheduledTaskLedgerStatus)) {
    throw new AppError('VALIDATION', `账本运行状态非法：${match[2]}`)
  }
  if (!match[1]?.trim()) throw new AppError('VALIDATION', '账本运行记录缺少 runId。')
  if (expectedRunId && match[1].trim() !== expectedRunId) {
    throw new AppError('VALIDATION', '账本运行记录没有绑定本次 runId。')
  }

  return truncateText(trimmed, MaxRunRecordChars)
}

function extractSection(
  content: string,
  start: string,
  end: string | RegExp
): Nullable<string> {
  const startIndex = content.indexOf(start)
  if (startIndex < 0) return null
  const bodyStart = startIndex + start.length
  const rest = content.slice(bodyStart)
  let endIndex = -1
  if (isString(end)) {
    endIndex = rest.indexOf(end)
  } else {
    const match = end.exec(rest)
    endIndex = match?.index ?? -1
  }
  return (endIndex >= 0 ? rest.slice(0, endIndex) : rest).trim()
}

function extractRunRecords(content: string): string[] {
  const runSectionStart = content.indexOf(RunRecordsHeading)
  const runSection = runSectionStart >= 0
    ? content.slice(runSectionStart + RunRecordsHeading.length)
    : content
  return runSection
    .split(/^### /mu)
    .slice(1)
    .map((record) => `### ${record.trim()}`)
    .filter((record) => record.length > '###'.length)
}

function removeLeadingHeading(markdown: string, heading: string): string {
  const trimmed = markdown.trim()
  if (!trimmed.startsWith(heading)) return trimmed
  return trimmed.slice(heading.length).trim()
}

function summarizeTranscriptBlock(block: ScheduledTaskTranscriptBlock): Nullable<string> {
  if (block.kind === 'text') return `助手：${truncateText(block.text.trim(), 800)}`
  if (block.kind === 'thinking') return `思考：${truncateText(block.text.trim(), 500)}`
  const result = block.error
    ? `错误：${block.error}`
    : block.result
      ? `结果：${block.result}`
      : '未完成'
  return `工具 ${block.toolName}：${truncateText(result, 800)}`
}

function statusToDefaultDetail(status: ScheduledTaskLedgerStatus): string {
  switch (status) {
    case 'success':
      return '任务完成。'
    case 'blocked':
      return '任务因缺少权限、配置或环境条件被阻塞。'
    case 'refused':
      return '任务被模型拒绝继续。'
    case 'aborted':
      return '任务被用户或系统中断。'
    case 'partial':
      return '任务只完成了部分目标。'
    case 'failed':
    default:
      return '任务执行失败。'
  }
}

function formatLedgerTimestamp(ms: number): string {
  const date = new Date(ms)
  const pad = (value: number): string => String(value).padStart(2, '0')
  return [
    date.getFullYear(),
    '-',
    pad(date.getMonth() + 1),
    '-',
    pad(date.getDate()),
    ' ',
    pad(date.getHours()),
    ':',
    pad(date.getMinutes()),
  ].join('')
}

function truncateText(value: string, maxChars: number): string {
  if (value.length <= maxChars) return value
  return `${value.slice(0, Math.max(0, maxChars - 3)).trimEnd()}...`
}
