import React, { memo } from 'react'
import { CheckCircleIcon, WarningCircleIcon } from '@phosphor-icons/react'
import { StyleUtils } from '@utils'

import { Paragraph, Stack } from '@velaros/ui-foundation'
import { CompactToolRow, ToolDisclosureCard } from '@velaros/ui-velar'

import type { ToolCallBlock as ToolCallBlockType } from '@shared/types'
import {
  getToolDescription,
  getToolDetailSummary,
  getToolDisplayName,
  getToolResultSummary,
  getToolStatusLabel,
  humanizeToolName,
  normalizeInline,
} from '@utils/tool/toolCallSummary.utils'
import {
  DEFAULT_TOOL_JSON_PREVIEW_MAX_CHARS,
  formatUnknownPayload,
  truncateForDisplay,
} from '@utils/tool/toolDisplay.utils'
import { toolLeadingPhosphorIconForTool } from '@utils/tool/toolLeadingPhosphorIcon'
import { useI18n } from '@/i18n'

import styles from '@/styles/components/debug/toolRenders/ToolCallBlock.module.css'

const cx = StyleUtils.bindCx(styles)

interface DefaultToolRenderProps {
  block: ToolCallBlockType
  compact?: boolean
  /** Passed through for registry render parity; default JSON UI ignores it. */
  sessionId?: string
  formatPathForDisplay?: (path: string) => string
}

interface AutomaticBrowserScreenshot {
  path: string
  relativePath: string
  width: number
  height: number
  bytes: number
  capturedAt: number
  metadata: Nullable<Record<string, unknown>>
  diff: Nullable<Record<string, unknown>>
  loginGate: Nullable<Record<string, unknown>>
  modelImage: Nullable<Record<string, unknown>>
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return isPlainObject(value)
}

function readString(value: unknown): Nullable<string> {
  return isNonBlankString(value) ? value : null
}

function readNumber(value: unknown): Nullable<number> {
  return isFiniteNumber(value) ? value : null
}

function readBoolean(value: unknown): Nullable<boolean> {
  return typeof value === 'boolean' ? value : null
}

function readAutomaticBrowserScreenshot(result: unknown): Nullable<AutomaticBrowserScreenshot> {
  if (!isRecord(result) || !isRecord(result.automaticScreenshot)) {
    return null
  }

  const screenshot = result.automaticScreenshot
  if (!screenshot.ok) {
    return null
  }

  const path = readString(screenshot.path)
  if (!path) {
    return null
  }

  return {
    path,
    relativePath: readString(screenshot.relativePath) ?? path,
    width: readNumber(screenshot.width) ?? 0,
    height: readNumber(screenshot.height) ?? 0,
    bytes: readNumber(screenshot.bytes) ?? 0,
    capturedAt: readNumber(screenshot.capturedAt) ?? 0,
    metadata: isRecord(screenshot.metadata) ? screenshot.metadata : null,
    diff: isRecord(screenshot.diff) ? screenshot.diff : null,
    loginGate: isRecord(screenshot.loginGate) ? screenshot.loginGate : null,
    modelImage: isRecord(screenshot.modelImage) ? screenshot.modelImage : null,
  }
}

function toLocalImageUrl(path: string): string {
  const normalizedPath = path.replace(/\\/g, '/')
  const withLeadingSlash = /^[a-zA-Z]:\//.test(normalizedPath)
    ? `/${normalizedPath}`
    : normalizedPath

  return `file://${withLeadingSlash
    .split('/')
    .map((part, index) => (index === 0 ? part : encodeURIComponent(part)))
    .join('/')}`
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return ''
  }
  if (bytes < 1024) {
    return `${Math.round(bytes)} B`
  }
  if (bytes < 1024 * 1024) {
    return `${Math.round(bytes / 102.4) / 10} KB`
  }
  return `${Math.round(bytes / 1024 / 102.4) / 10} MB`
}

function getElementLabelCount(metadata: Nullable<Record<string, unknown>>): number {
  const labels = metadata?.elementLabels
  return isArray(labels) ? labels.length : 0
}

function getRecentEventCount(metadata: Nullable<Record<string, unknown>>): number {
  const events = metadata?.recentEvents
  return isArray(events) ? events.length : 0
}

function getStabilityLabel(metadata: Nullable<Record<string, unknown>>): string {
  const stability = isRecord(metadata?.stability) ? metadata.stability : null
  const reason = readString(stability?.reason)
  if (reason === 'stable') {
    return '页面稳定'
  }
  if (reason === 'timeout') {
    return '稳定超时'
  }
  return ''
}

function getDiffLabel(diff: Nullable<Record<string, unknown>>): string {
  const reason = readString(diff?.reason)
  const changedRatio = readNumber(diff?.changedRatio)
  const suffix = isNumber(changedRatio) ? ` ${Math.round(changedRatio * 1000) / 10}%` : ''
  if (reason === 'first-capture') {
    return '首次截图'
  }
  if (reason === 'unchanged') {
    return '无变化'
  }
  if (reason === 'changed') {
    return `已变化${suffix}`
  }
  return '已截图'
}

function getLoginLabel(
  metadata: Nullable<Record<string, unknown>>,
  loginGate: Nullable<Record<string, unknown>>
): string {
  const prompted = readBoolean(loginGate?.prompted) ?? false
  if (prompted) {
    return readBoolean(loginGate?.approved) ? '登录后继续' : '登录待处理'
  }

  const login = isRecord(metadata?.login) ? metadata.login : null
  if (readBoolean(login?.requiresLogin) !== true) {
    return ''
  }

  const confidence = readNumber(login?.confidence)
  return isNumber(confidence) ? `需登录 ${Math.round(confidence * 100)}%` : '需登录'
}

function AutomaticBrowserScreenshotPreview({
  screenshot,
}: {
  screenshot: AutomaticBrowserScreenshot
}): React.ReactElement {
  const sizeLabel =
    screenshot.width > 0 && screenshot.height > 0
      ? `${screenshot.width}×${screenshot.height}`
      : ''
  const bytesLabel = formatBytes(screenshot.bytes)
  const labelCount = getElementLabelCount(screenshot.metadata)
  const eventCount = getRecentEventCount(screenshot.metadata)
  const modelImageBytes = readNumber(screenshot.modelImage?.bytes)
  const modelImageLabel = modelImageBytes ? `模型图 ${formatBytes(modelImageBytes)}` : ''
  const metaLine = [
    sizeLabel,
    bytesLabel,
    getStabilityLabel(screenshot.metadata),
    getDiffLabel(screenshot.diff),
    getLoginLabel(screenshot.metadata, screenshot.loginGate),
    labelCount > 0 ? `元素 ${labelCount}` : '',
    eventCount > 0 ? `事件 ${eventCount}` : '',
    modelImageLabel,
  ]
    .filter((value) => !!value)
    .join(' · ')

  return (
    <div className={styles.automaticScreenshotPreview}>
      <div className={styles.automaticScreenshotFrame}>
        <img
          className={styles.automaticScreenshotImage}
          src={toLocalImageUrl(screenshot.path)}
          alt="浏览器自动截图"
          draggable={false}
        />
      </div>
      <div className={styles.automaticScreenshotMeta} title={screenshot.relativePath}>
        <span className={styles.automaticScreenshotName}>{screenshot.relativePath}</span>
        {metaLine ? <span className={styles.automaticScreenshotStats}>{metaLine}</span> : null}
      </div>
    </div>
  )
}

/**
 * 默认通用工具渲染（JSON 转储）
 * 各工具可通过 colocated tool-render registration 声明专属渲染组件来覆盖此行为。
 */
export const DefaultToolRender = memo(
  ({
    block,
    compact = false,
    formatPathForDisplay,
  }: DefaultToolRenderProps): React.ReactElement => {
    const { locale, t } = useI18n()
    const hasResult = !block.isRunning && isPresent(block.result)
    const hasError = !block.isRunning && isPresent(block.error)
    const tone = block.isRunning ? 'running' : hasError ? 'error' : 'success'
    const description = getToolDescription(block, locale, formatPathForDisplay)
    const detailSummary = getToolDetailSummary(block, formatPathForDisplay, locale)
    const statusLabel = getToolStatusLabel(block, locale)
    const displayName = getToolDisplayName(block.toolName, locale)
    const argsText = formatUnknownPayload(block.args)
    const formattedArgs = truncateForDisplay(
      argsText,
      DEFAULT_TOOL_JSON_PREVIEW_MAX_CHARS,
      String(argsText.length)
    )
    const resultText = formatUnknownPayload(block.result)
    const formattedResult = truncateForDisplay(
      resultText,
      DEFAULT_TOOL_JSON_PREVIEW_MAX_CHARS,
      String(resultText.length)
    )
    const errorText = formatUnknownPayload(block.error)
    const formattedError = truncateForDisplay(
      errorText,
      DEFAULT_TOOL_JSON_PREVIEW_MAX_CHARS,
      String(errorText.length)
    )
    const automaticScreenshot = readAutomaticBrowserScreenshot(block.result)
    const compactDescription = block.isRunning
      ? (detailSummary ?? description)
      : [
          detailSummary,
          hasError ? normalizeInline(formattedError) : getToolResultSummary(block, locale),
        ]
          .filter((value) => !!value)
          .join(' · ') || description

    if (compact) {
      return (
        <div className={styles.compactToolWithScreenshot}>
          <CompactToolRow
            tone={tone === 'success' ? 'success' : tone}
            icon={toolLeadingPhosphorIconForTool(block.toolName, 12)}
            label={displayName}
            detail={compactDescription}
            detailTitle={compactDescription}
            count={statusLabel}
          />
          {automaticScreenshot ? (
            <AutomaticBrowserScreenshotPreview screenshot={automaticScreenshot} />
          ) : null}
        </div>
      )
    }

    return (
      <ToolDisclosureCard
        statusTone={tone}
        statusIcon={
          block.isRunning ? (
            <span className={styles.runningStatusDot} aria-hidden="true" />
          ) : hasError ? (
            <WarningCircleIcon size={13} weight="fill" />
          ) : (
            <CheckCircleIcon size={13} weight="fill" />
          )
        }
        leadingIcon={toolLeadingPhosphorIconForTool(block.toolName, 12, styles.toolIcon)}
        title={displayName}
        meta={
          displayName === humanizeToolName(block.toolName) ? undefined : (
            <code className={styles.toolName}>{block.toolName}</code>
          )
        }
        subtitle={description}
        defaultOpen={false}
      >
        <Stack className={styles.sections} gap="sm">
          {automaticScreenshot ? (
            <AutomaticBrowserScreenshotPreview screenshot={automaticScreenshot} />
          ) : null}

          {!Object.keys(block.args).isEmpty && (
            <Stack className={styles.section} gap="xs">
              <Paragraph spacing="none" className={styles.sectionLabel}>
                {t('debug.toolArgs')}
              </Paragraph>
              <pre className={styles.code}>{formattedArgs}</pre>
            </Stack>
          )}

          {hasResult && (
            <Stack className={styles.section} gap="xs">
              <Paragraph spacing="none" className={styles.sectionLabel}>
                {t('debug.toolResult')}
              </Paragraph>
              <pre className={styles.code}>{formattedResult}</pre>
            </Stack>
          )}

          {hasError && (
            <Stack className={styles.section} gap="xs">
              <Paragraph spacing="none" className={cx('sectionLabel', 'errorLabel')}>
                {t('debug.toolError')}
              </Paragraph>
              <pre className={cx('code', 'errorCode')}>{formattedError}</pre>
            </Stack>
          )}
        </Stack>
      </ToolDisclosureCard>
    )
  }
)
DefaultToolRender.displayName = 'DefaultToolRender'
