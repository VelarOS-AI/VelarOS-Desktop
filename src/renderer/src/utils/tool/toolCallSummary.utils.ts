import { isFileChangeToolName as isRenderedFileChangeToolName } from '@shared/constants/toolRendering'
import type { AppLocale, ToolCallBlock, ToolCategoryId } from '@shared/types'
import { platformCompatibility } from '@shared/utils/PlatformCompatibilityHelper'
import { isAbsoluteWorkspacePath } from '@utils/workspace/workspacePath.utils'
import { translateMessage } from '@/i18n'

import {
  getToolCategoryLabel,
  getToolDescriptionText,
  getToolDisplayName as getLocalizedToolDisplayName,
  humanizeToolName,
} from './toolPresentation.utils'

type PathDisplayFormatter = (path: string) => string

/**
 * 把相对路径先 join 到 cwd 再交给 formatter，使路径显示与实际工作目录对齐。
 * 只有当 cwd 是绝对路径且 path 是相对路径时才 join，其余直接透传。
 */
function wrapFormatterWithCwd(
  formatter: PathDisplayFormatter | undefined,
  cwd: LooseOptional<string>
): PathDisplayFormatter | undefined {
  if (!formatter || cwd == null || !cwd.trim() || !isAbsoluteWorkspacePath(cwd.trim())) {
    return formatter
  }

  const normalizedCwd = cwd.trim()

  return (path: string) => {
    const normalizedPath = path.trim()
    const resolved =
      !normalizedPath || isAbsoluteWorkspacePath(normalizedPath) || /^~[\\/]/.test(normalizedPath)
        ? normalizedPath
        : platformCompatibility.joinPathText(
            normalizedCwd,
            platformCompatibility.stripLeadingPathTextSeparators(normalizedPath)
          )

    return formatter(resolved)
  }
}

function asRecord(value: unknown): Nullable<Record<string, unknown>> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function readString(record: Nullable<Record<string, unknown>>, key: string): Nullable<string> {
  if (!record || typeof record[key] !== 'string') {
    return null
  }

  const value = String(record[key]).trim()
  return value.isBlank ? null : value
}

function readNumber(record: Nullable<Record<string, unknown>>, key: string): Nullable<number> {
  return record && typeof record[key] === 'number' && Number.isFinite(record[key])
    ? record[key]
    : null
}

function readBoolean(record: Nullable<Record<string, unknown>>, key: string): Nullable<boolean> {
  return record && typeof record[key] === 'boolean' ? record[key] : null
}

function readStringArray(record: Nullable<Record<string, unknown>>, key: string): string[] {
  if (!record || !Array.isArray(record[key])) {
    return []
  }

  return (record[key] as unknown[])
    .filter((value): value is string => typeof value === 'string')
    .map((value) => value.trim())
    .filter((value) => !value.isBlank)
}

function truncateInline(text: string, maxLength = 64): string {
  const normalized = text.replaceAll(/\s+/g, ' ').trim()
  if (normalized.length <= maxLength) {
    return normalized
  }

  return `${normalized.slice(0, maxLength - 1)}…`
}

/** Collapse runs of whitespace to single spaces and trim (shared tool/debug display helper). */
export function normalizeInline(text: string): string {
  return text.replaceAll(/\s+/g, ' ').trim()
}

function compactPath(path: string, maxSegments = 2): string {
  const normalized = platformCompatibility.normalizePathTextForComparison(path)
  const segments = normalized.split('/').filter((value) => !!value)

  if (!segments.length) {
    return path
  }

  if (segments.length <= maxSegments) {
    return segments.join('/')
  }

  return `…/${segments.slice(-maxSegments).join('/')}`
}

function formatPath(path: string, formatter?: PathDisplayFormatter): string {
  return formatter ? formatter(path) : compactPath(path, 3)
}

function formatCommand(command: string, formatter?: PathDisplayFormatter): string {
  return formatter ? formatter(command) : command
}

function formatCategory(categoryId: string, locale?: AppLocale): string {
  return locale ? getToolCategoryLabel(categoryId as ToolCategoryId, locale) : categoryId
}

function formatCategories(categories: string[], locale?: AppLocale): Nullable<string> {
  if (!categories.length) {
    return null
  }

  const separator = locale ? translateMessage(locale, 'common.shortListSeparator') : ', '
  return categories.map((category) => formatCategory(category, locale)).join(separator)
}

function getPrimaryArgPreview(
  args: Nullable<Record<string, unknown>>,
  pathFormatter?: PathDisplayFormatter,
  locale?: AppLocale
): Nullable<string> {
  const pathPreview = [
    readString(args, 'path'),
    readString(args, 'targetPath'),
    readString(args, 'rootPath'),
    readString(args, 'fromPath'),
    readString(args, 'toPath'),
  ]
    .filter((value): value is string => !!value && !value.isBlank)
    .map((value) => formatPath(value, pathFormatter))[0]

  if (pathPreview) {
    return pathPreview
  }

  const commandPreview = readString(args, 'command')
  const textPreview = [
    readString(args, 'query'),
    readString(args, 'symbol'),
    commandPreview ? formatCommand(commandPreview, pathFormatter) : null,
    readString(args, 'url'),
    readString(args, 'application'),
    readString(args, 'title'),
  ].find((value): value is string => !!value && !value.isBlank)

  if (textPreview) {
    return normalizeInline(textPreview)
  }

  const paths = readStringArray(args, 'paths')
  if (paths.length) {
    return formatPath(paths[0], pathFormatter)
  }

  const categoriesPreview = formatCategories(readStringArray(args, 'categories'), locale)
  if (categoriesPreview) {
    return categoriesPreview
  }

  return null
}

export function getToolDetailItems(
  block: Pick<ToolCallBlock, 'args'>,
  pathFormatter?: PathDisplayFormatter,
  locale?: AppLocale
): string[] {
  const args = asRecord(block.args)
  const cwd = readString(args, 'cwd')
  const cwdFormatter = wrapFormatterWithCwd(pathFormatter, cwd)
  const details: string[] = []
  const pathValues = [
    readString(args, 'path'),
    readString(args, 'targetPath'),
    readString(args, 'rootPath'),
    readString(args, 'fromPath'),
    readString(args, 'toPath'),
  ]
  const commandText = readString(args, 'command')
  const textValues = [
    readString(args, 'query'),
    readString(args, 'symbol'),
    commandText ? formatCommand(commandText, cwdFormatter) : null,
    readString(args, 'url'),
    readString(args, 'application'),
    readString(args, 'title'),
  ]
  const pushDetail = (detail: Nullable<string>): void => {
    if (!detail || detail.isBlank || details.includes(detail)) {
      return
    }

    details.push(detail)
  }

  readStringArray(args, 'paths').forEach((path) => pushDetail(formatPath(path, cwdFormatter)))
  pathValues.forEach((path) => pushDetail(path ? formatPath(path, cwdFormatter) : null))
  readStringArray(args, 'categories').forEach((category) =>
    pushDetail(formatCategory(category, locale))
  )

  if (details.length) {
    return details
  }

  textValues.forEach((text) => pushDetail(text ? normalizeInline(text) : null))

  return details
}

function buildResultSummary(
  result: Nullable<Record<string, unknown>>,
  locale: AppLocale
): Nullable<string> {
  if (!result) {
    return null
  }

  const count = readNumber(result, 'count')
  if (count != null) {
    return count === 0
      ? translateMessage(locale, 'toolSummary.noResults')
      : translateMessage(locale, 'toolSummary.resultCount', { count })
  }

  if (readBoolean(result, 'found') === false) {
    return translateMessage(locale, 'toolSummary.noResults')
  }

  return null
}

function readDurationFromResult(result: unknown): Nullable<number> {
  const record = asRecord(result)
  return readNumber(record, 'durationMs') ?? readNumber(record, 'elapsedMs')
}

function isFiniteTimestamp(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
}

export function getToolDurationMs(
  block: Pick<ToolCallBlock, 'startedAt' | 'finishedAt' | 'result'>
): Nullable<number> {
  if (isFiniteTimestamp(block.startedAt) && isFiniteTimestamp(block.finishedAt)) {
    return Math.max(0, block.finishedAt - block.startedAt)
  }

  return readDurationFromResult(block.result)
}

export function formatToolDurationMs(durationMs: number, locale: AppLocale): string {
  const safeDurationMs = Math.max(0, Math.round(durationMs))

  if (safeDurationMs < 1000) {
    return `${safeDurationMs}ms`
  }

  const totalSeconds = Math.max(1, Math.round(safeDurationMs / 1000))
  if (totalSeconds < 60) {
    return translateMessage(locale, 'status.elapsedSeconds', { seconds: totalSeconds })
  }

  const totalMinutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  if (totalMinutes < 60) {
    return translateMessage(locale, 'status.elapsedMinutesSeconds', {
      minutes: totalMinutes,
      seconds,
    })
  }

  return translateMessage(locale, 'status.elapsedHoursMinutes', {
    hours: Math.floor(totalMinutes / 60),
    minutes: totalMinutes % 60,
  })
}

export function getToolStatusLabel(
  block: Pick<ToolCallBlock, 'isRunning' | 'startedAt' | 'finishedAt' | 'result'>,
  locale: AppLocale
): Nullable<string> {
  if (block.isRunning) {
    return translateMessage(locale, 'toolSummary.running')
  }

  const durationMs = getToolDurationMs(block)
  return durationMs == null ? null : formatToolDurationMs(durationMs, locale)
}

export function getToolGroupStatusLabel(
  blocks: Array<Pick<ToolCallBlock, 'isRunning' | 'startedAt' | 'finishedAt' | 'result'>>,
  locale: AppLocale
): Nullable<string> {
  if (blocks.some((block) => block.isRunning)) {
    return translateMessage(locale, 'toolSummary.running')
  }

  const durations = blocks
    .map((block) => getToolDurationMs(block))
    .filter((duration): duration is number => duration != null)

  if (!durations.length) {
    return null
  }

  return formatToolDurationMs(
    durations.reduce((total, duration) => total + duration, 0),
    locale
  )
}

export function getToolEnglishName(toolName: string): string {
  return humanizeToolName(toolName)
}

export function getToolDisplayName(toolName: string, locale: AppLocale): string {
  return getLocalizedToolDisplayName(toolName, locale)
}

export function isFileChangeToolName(toolName: string): boolean {
  return isRenderedFileChangeToolName(toolName)
}

export function getToolActivitySummary(
  block: Pick<ToolCallBlock, 'toolName' | 'args' | 'isRunning'>,
  locale: AppLocale,
  pathFormatter?: PathDisplayFormatter
): Nullable<string> {
  const args = asRecord(block.args)
  const cwdFormatter = wrapFormatterWithCwd(pathFormatter, readString(args, 'cwd'))
  const displayName = getToolDisplayName(block.toolName, locale)
  const preview = getPrimaryArgPreview(args, cwdFormatter, locale)
  const action = preview ? `${displayName} · ${preview}` : displayName

  return block.isRunning
    ? translateMessage(locale, 'toolSummary.runningAction', { action })
    : action
}

export function getToolDetailSummary(
  block: Pick<ToolCallBlock, 'args'>,
  pathFormatter?: PathDisplayFormatter,
  locale?: AppLocale
): Nullable<string> {
  const args = asRecord(block.args)
  const cwdFormatter = wrapFormatterWithCwd(pathFormatter, readString(args, 'cwd'))
  return getPrimaryArgPreview(args, cwdFormatter, locale)
}

export function getToolResultSummary(
  block: Pick<ToolCallBlock, 'toolName' | 'result'>,
  locale: AppLocale
): Nullable<string> {
  return buildResultSummary(asRecord(block.result), locale)
}

export function getToolDescription(
  block: Pick<ToolCallBlock, 'toolName' | 'args' | 'result' | 'error' | 'isRunning'>,
  locale: AppLocale,
  pathFormatter?: PathDisplayFormatter
): string | undefined {
  const detail = getToolDetailSummary(block, pathFormatter, locale)
  const staticDescription = getToolDescriptionText(block.toolName, locale)

  if (block.error) {
    const compactError = truncateInline(block.error, 88)
    const description = [detail, compactError].filter((value) => !!value).join(' · ')
    return description.isBlank ? compactError : description
  }

  if (block.isRunning) {
    return detail ?? staticDescription ?? translateMessage(locale, 'toolSummary.running')
  }

  const resultSummary = getToolResultSummary(block, locale)
  const description = [detail, resultSummary].filter((value) => !!value).join(' · ')
  if (!description.isBlank) {
    return description
  }
  if (staticDescription == null) {
    return undefined
  }
  return staticDescription
}

export function getToolGroupPreview(
  blocks: ToolCallBlock[],
  locale: AppLocale,
  pathFormatter?: PathDisplayFormatter
): string | undefined {
  const previews = blocks
    .map((block) => getToolActivitySummary(block, locale, pathFormatter))
    .filter((value): value is string => typeof value === 'string' && !value.isBlank)
    .filter((value, index, items) => items.indexOf(value) === index)

  if (!previews.length) {
    return undefined
  }

  const primary = previews[0]
  return blocks.length > 1
    ? translateMessage(locale, 'toolSummary.groupMultiple', {
        primary,
        count: blocks.length,
      })
    : primary
}
