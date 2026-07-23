import {
  asRecord,
  readNumber,
  readString,
  readStringArray,
} from '@utils'

import { isBlank, isEmpty, isFalse, isFiniteNumber, isNonBlankString,isPresent } from '@velaros/core'
import type { AppLocale, ToolCallBlock, ToolCategoryId } from '@velaros/core/types'
import { platformCompatibility } from '@velaros/core/utils/PlatformCompatibilityHelper'

import { translateMessage } from '@/i18n'

import {
  getToolCategoryLabel,
  getToolDescriptionText,
  getToolDisplayName,
} from './toolPresentation.utils'

export { getToolDisplayName, humanizeToolName } from './toolPresentation.utils'
export { isFileChangeToolName } from '@shared/constants/toolRendering'

type PathDisplayFormatter = (path: string) => string

/**
 * 把相对路径先 join 到 cwd 再交给 formatter，使路径显示与实际工作目录对齐。
 * 只有当 cwd 是绝对路径且 path 是相对路径时才 join，其余直接透传。
 */
function wrapFormatterWithCwd(
  formatter: PathDisplayFormatter | undefined,
  cwd: LooseOptional<string>
): PathDisplayFormatter | undefined {
  if (
    !formatter ||
    !isPresent(cwd) ||
    !cwd.trim() ||
    !platformCompatibility.isAbsolutePathText(cwd.trim())
  ) return formatter

  const normalizedCwd = cwd.trim()

  return (path: string) => {
    const normalizedPath = path.trim()
    const resolved =
      !normalizedPath ||
      platformCompatibility.isAbsolutePathText(normalizedPath) ||
      /^~[\\/]/.test(normalizedPath)
        ? normalizedPath
        : platformCompatibility.joinPathText(
            normalizedCwd,
            platformCompatibility.stripLeadingPathTextSeparators(normalizedPath)
          )

    return formatter(resolved)
  }
}

function truncateInline(text: string, maxLength = 64): string {
  const normalized = text.replaceAll(/\s+/g, ' ').trim()
  if (normalized.length <= maxLength) return normalized

  return `${normalized.slice(0, maxLength - 1)}…`
}

/** Collapse runs of whitespace to single spaces and trim (shared tool/debug display helper). */
export function normalizeInline(text: string): string {
  return text.replaceAll(/\s+/g, ' ').trim()
}

function compactPath(path: string, maxSegments = 2): string {
  const normalized = platformCompatibility.normalizePathTextForComparison(path)
  const segments = normalized.split('/').filter((value) => !!value)

  if (isEmpty(segments)) return path

  if (segments.length <= maxSegments) return segments.join('/')

  return `…/${segments.slice(-maxSegments).join('/')}`
}

function formatPath(path: string, formatter?: PathDisplayFormatter): string {
  return formatter ? formatter(path) : compactPath(path, 3)
}

function formatCommand(command: string, formatter?: PathDisplayFormatter): string {
  return formatter ? formatter(command) : command
}

const SensitiveCliArgNames = new Set([
  'api-key',
  'apikey',
  'auth-token',
  'authorization',
  'bearer',
  'client-secret',
  'password',
  'passwd',
  'private-key',
  'refresh-token',
  'secret',
  'token',
  'access-token',
])

function normalizeCliArgFlagName(flag: string): string {
  return flag.replace(/^-+/u, '').replaceAll('_', '-').toLowerCase()
}

function isSensitiveCliArgFlag(flag: string): boolean {
  return SensitiveCliArgNames.has(normalizeCliArgFlagName(flag))
}

function formatCliArgToken(token: string): string {
  const normalized = token.trim()
  if (!/[\s"'\\]/u.test(normalized)) return normalized

  return JSON.stringify(normalized)
}

function formatCliArgvPreview(argv: string[]): Nullable<string> {
  if (isEmpty(argv)) return null

  const parts: string[] = []
  let redactNextValue = false

  for (const arg of argv) {
    if (redactNextValue) {
      parts.push('[redacted]')
      redactNextValue = false
      continue
    }

    const inlineValueIndex = arg.indexOf('=')
    if (inlineValueIndex > 0) {
      const flag = arg.slice(0, inlineValueIndex)
      if (isSensitiveCliArgFlag(flag)) {
        parts.push(`${formatCliArgToken(flag)}=[redacted]`)
        continue
      }
    }

    parts.push(formatCliArgToken(arg))
    if (arg.startsWith('-') && isSensitiveCliArgFlag(arg)) redactNextValue = true
  }

  return truncateInline(parts.join(' '), 180)
}

function formatCategory(categoryId: string, locale?: AppLocale): string {
  return locale ? getToolCategoryLabel(categoryId as ToolCategoryId, locale) : categoryId
}

function formatCategories(categories: string[], locale?: AppLocale): Nullable<string> {
  if (isEmpty(categories)) return null

  const separator = locale ? translateMessage(locale, 'common.shortListSeparator') : ', '
  return categories.map((category) => formatCategory(category, locale)).join(separator)
}

function formatToolSpaceTarget(target: string, locale?: AppLocale): string {
  const match = /^(capability|category|tool|plugin):(.+)$/.exec(target)
  if (!match) return target

  const [, kind, id] = match
  if (kind === 'capability' || kind === 'category') return formatCategory(id, locale)

  return id
}

function formatToolSpaceTargets(targets: string[], locale?: AppLocale): Nullable<string> {
  if (isEmpty(targets)) return null

  const separator = locale ? translateMessage(locale, 'common.shortListSeparator') : ', '
  return targets.map((target) => formatToolSpaceTarget(target, locale)).join(separator)
}

function getToolReadSkillNames(toolName: string, args: Nullable<Record<string, any>>): string[] {
  if (toolName !== 'tool_read') return []

  return readStringArray(args, 'ids')
    .map((id) => id.trim().replace(/^skill:/iu, '').trim())
    .filter((id) => !isBlank(id))
}

function formatToolReadSkillNames(
  toolName: string,
  args: Nullable<Record<string, any>>,
  locale?: AppLocale
): Nullable<string> {
  const skillNames = getToolReadSkillNames(toolName, args)
  if (isEmpty(skillNames)) return null

  const separator = locale ? translateMessage(locale, 'common.shortListSeparator') : ', '
  return skillNames.join(separator)
}

function getPrimaryArgPreview(
  args: Nullable<Record<string, any>>,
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
    .filter((value): value is string => !!value && !isBlank(value))
    .map((value) => formatPath(value, pathFormatter))[0]

  if (pathPreview) return pathPreview

  const commandPreview = readString(args, 'command')
  const cliArgvPreview = formatCliArgvPreview(readStringArray(args, 'args'))
  const textPreview = [
    readString(args, 'query'),
    readString(args, 'symbol'),
    commandPreview ? formatCommand(commandPreview, pathFormatter) : null,
    cliArgvPreview,
    readString(args, 'url'),
    readString(args, 'application'),
    readString(args, 'title'),
  ].find((value): value is string => !!value && !isBlank(value))

  if (textPreview) return normalizeInline(textPreview)

  const paths = readStringArray(args, 'paths')
  if (paths.length) return formatPath(paths[0], pathFormatter)

  const categoriesPreview = formatCategories(readStringArray(args, 'categories'), locale)
  if (categoriesPreview) return categoriesPreview

  const toolSpaceTargetsPreview = formatToolSpaceTargets(
    [...readStringArray(args, 'pageIn'), ...readStringArray(args, 'pageOut')],
    locale
  )
  if (toolSpaceTargetsPreview) return toolSpaceTargetsPreview

  return null
}

export function getToolDetailItems(
  block: Pick<ToolCallBlock, 'toolName' | 'args'>,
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
  const cliArgvPreview = formatCliArgvPreview(readStringArray(args, 'args'))
  const textValues = [
    readString(args, 'query'),
    readString(args, 'symbol'),
    commandText ? formatCommand(commandText, cwdFormatter) : null,
    cliArgvPreview,
    readString(args, 'url'),
    readString(args, 'application'),
    readString(args, 'title'),
  ]
  const pushDetail = (detail: Nullable<string>): void => {
    if (!detail || isBlank(detail) || details.includes(detail)) return

    details.push(detail)
  }

  getToolReadSkillNames(block.toolName, args).forEach(pushDetail)
  if (!isEmpty(details)) return details

  readStringArray(args, 'paths').forEach((path) => pushDetail(formatPath(path, cwdFormatter)))
  pathValues.forEach((path) => pushDetail(path ? formatPath(path, cwdFormatter) : null))
  readStringArray(args, 'categories').forEach((category) =>
    pushDetail(formatCategory(category, locale))
  )
  ;[...readStringArray(args, 'pageIn'), ...readStringArray(args, 'pageOut')].forEach((target) =>
    pushDetail(formatToolSpaceTarget(target, locale))
  )

  if (!isEmpty(details)) return details

  textValues.forEach((text) => pushDetail(text ? normalizeInline(text) : null))

  return details
}

function buildResultSummary(
  result: Nullable<Record<string, any>>,
  locale: AppLocale
): Nullable<string> {
  if (!result) return null

  const count = readNumber(result, 'count')
  if (isPresent(count)) return count === 0
      ? translateMessage(locale, 'toolSummary.noResults')
      : translateMessage(locale, 'toolSummary.resultCount', { count })

  return isFalse(result?.found) ? translateMessage(locale, 'toolSummary.noResults') : null
}

function readDurationFromResult(result: any): Nullable<number> {
  const record = asRecord(result)
  return readNumber(record, 'durationMs') ?? readNumber(record, 'elapsedMs')
}

function isFiniteTimestamp(value: any): value is number {
  return isFiniteNumber(value) && value >= 0
}

export function getToolDurationMs(
  block: Pick<ToolCallBlock, 'startedAt' | 'finishedAt' | 'result'>
): Nullable<number> {
  const resultDurationMs = readDurationFromResult(block.result)
  if (isPresent(resultDurationMs)) return resultDurationMs

  if (isFiniteTimestamp(block.startedAt) && isFiniteTimestamp(block.finishedAt)) return Math.max(0, block.finishedAt - block.startedAt)

  return null
}

function shouldShowToolDurationMs(durationMs: Nullable<number>): durationMs is number {
  return isPresent(durationMs) && Math.max(0, Math.round(durationMs)) > 0
}

export function formatToolDurationMs(durationMs: number, locale: AppLocale): string {
  const safeDurationMs = Math.max(0, Math.round(durationMs))

  if (safeDurationMs < 1000) return `${safeDurationMs}ms`

  const totalSeconds = Math.max(1, Math.round(safeDurationMs / 1000))
  if (totalSeconds < 60) return translateMessage(locale, 'status.elapsedSeconds', { seconds: totalSeconds })

  const totalMinutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  if (totalMinutes < 60) return translateMessage(locale, 'status.elapsedMinutesSeconds', {
      minutes: totalMinutes,
      seconds,
    })

  return translateMessage(locale, 'status.elapsedHoursMinutes', {
    hours: Math.floor(totalMinutes / 60),
    minutes: totalMinutes % 60,
  })
}

export function getToolStatusLabel(
  block: Pick<ToolCallBlock, 'isRunning' | 'startedAt' | 'finishedAt' | 'result'>,
  locale: AppLocale
): Nullable<string> {
  if (block.isRunning) return translateMessage(locale, 'toolSummary.running')

  const durationMs = getToolDurationMs(block)
  return shouldShowToolDurationMs(durationMs) ? formatToolDurationMs(durationMs, locale) : null
}

export function getToolGroupStatusLabel(
  blocks: Array<Pick<ToolCallBlock, 'isRunning' | 'startedAt' | 'finishedAt' | 'result'>>,
  locale: AppLocale
): Nullable<string> {
  if (blocks.some((block) => block.isRunning)) return translateMessage(locale, 'toolSummary.running')

  const durations = blocks
    .map((block) => getToolDurationMs(block))
    .filter((duration): duration is number => isPresent(duration))

  const totalDurationMs = durations.reduce((total, duration) => total + duration, 0)

  return shouldShowToolDurationMs(totalDurationMs)
    ? formatToolDurationMs(totalDurationMs, locale)
    : null
}

export function getMergedToolGroupStatusLabel(
  blocks: Array<Pick<ToolCallBlock, 'isRunning' | 'startedAt' | 'finishedAt' | 'result'>>,
  locale: AppLocale
): Nullable<string> {
  const statusLabel = getToolGroupStatusLabel(blocks, locale)
  if (blocks.length <= 1) return statusLabel

  const countLabel = `×${blocks.length}`
  return statusLabel ? `${statusLabel} · ${countLabel}` : countLabel
}

export function getToolActivitySummary(
  block: Pick<ToolCallBlock, 'toolName' | 'args' | 'isRunning'>,
  locale: AppLocale,
  pathFormatter?: PathDisplayFormatter
): Nullable<string> {
  const args = asRecord(block.args)
  const cwdFormatter = wrapFormatterWithCwd(pathFormatter, readString(args, 'cwd'))
  const displayName = getToolDisplayName(block.toolName, locale)
  const preview =
    formatToolReadSkillNames(block.toolName, args, locale) ??
    getPrimaryArgPreview(args, cwdFormatter, locale)
  const action = preview ? `${displayName} · ${preview}` : displayName

  return block.isRunning
    ? translateMessage(locale, 'toolSummary.runningAction', { action })
    : action
}

export function getToolDetailSummary(
  block: Pick<ToolCallBlock, 'toolName' | 'args'>,
  pathFormatter?: PathDisplayFormatter,
  locale?: AppLocale
): Nullable<string> {
  const args = asRecord(block.args)
  const cwdFormatter = wrapFormatterWithCwd(pathFormatter, readString(args, 'cwd'))
  return (
    formatToolReadSkillNames(block.toolName, args, locale) ??
    getPrimaryArgPreview(args, cwdFormatter, locale)
  )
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
    return isBlank(description) ? compactError : description
  }

  if (block.isRunning) return detail ?? staticDescription ?? translateMessage(locale, 'toolSummary.running')

  const resultSummary = getToolResultSummary(block, locale)
  const description = [detail, resultSummary].filter((value) => !!value).join(' · ')
  if (!isBlank(description)) return description
  if (!isPresent(staticDescription)) return undefined
  return staticDescription
}

export function getToolGroupPreview(
  blocks: ToolCallBlock[],
  locale: AppLocale,
  pathFormatter?: PathDisplayFormatter
): string | undefined {
  const previews = blocks
    .map((block) => getToolActivitySummary(block, locale, pathFormatter))
    .filter((value): value is string => isNonBlankString(value))
    .filter((value, index, items) => items.indexOf(value) === index)

  if (isEmpty(previews)) return undefined

  const primary = previews[0]
  return blocks.length > 1
    ? translateMessage(locale, 'toolSummary.groupMultiple', {
        primary,
        count: blocks.length,
      })
    : primary
}
